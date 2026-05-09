/**
 * Portal Sync Dispatcher
 *
 * Background worker that reads pending rows from `outbound_events`, POSTs
 * each event to the portal's /api/sync/intake endpoint (HMAC-SHA256 signed),
 * and marks them delivered on 2xx or schedules exponential-backoff retries
 * on failure.  Events NEVER permanently stop retrying — after MAX_ATTEMPTS
 * they are marked "failed" (for admin visibility) but still scheduled for a
 * 24 h retry so no event silently disappears.
 *
 * enqueueEvent() is intentionally NOT wrapped in a try/catch — callers must
 * await it before sending the HTTP response.  If the insert throws, the route
 * returns 500 and the client retries the business operation; eventually both
 * the business write and the outbox row succeed.  For the highest-value paths
 * (user.created, appointment.created) callers pass a Drizzle transaction so
 * the business row and the outbox row are written atomically.
 *
 * Configuration (env vars):
 *   PORTAL_SYNC_URL      — full URL of the portal intake endpoint
 *                          (default: PORTAL_BASE_URL + /api/sync/intake)
 *   PORTAL_SYNC_SECRET   — HMAC-SHA256 signing key sent as X-Sync-Signature
 *                          (default: PORTAL_BRIDGE_SECRET)
 *   PORTAL_SYNC_ENABLED  — set to "false" to pause dispatch without redeploying
 *                          (default: true when a secret is configured)
 */

import { createHmac, randomUUID } from "crypto";
import { db, type DbOrTx } from "../db";
import { outboundEvents } from "@shared/schema";
import { eq, and, lte, or, isNull, inArray, desc } from "drizzle-orm";
import { sql } from "drizzle-orm";

// ── Configuration ─────────────────────────────────────────────────────────────

const PORTAL_SYNC_SECRET =
  process.env.PORTAL_SYNC_SECRET || process.env.PORTAL_BRIDGE_SECRET || "";

const PORTAL_SYNC_URL =
  process.env.PORTAL_SYNC_URL ||
  `${(process.env.PORTAL_BASE_URL || "https://portal.imperfectly.co").replace(/\/$/, "")}/api/sync/intake`;

export function isSyncEnabled(): boolean {
  if (!PORTAL_SYNC_SECRET) return false;
  const flag = process.env.PORTAL_SYNC_ENABLED;
  if (flag === "false" || flag === "0") return false;
  return true;
}

// ── Retry schedule ─────────────────────────────────────────────────────────────
//
// Events retry forever — they are never permanently abandoned.
// MAX_ATTEMPTS controls when the status flips to "failed" (admin visibility),
// but the dispatcher continues scheduling retries past that point.

const MAX_ATTEMPTS = 5;

// Delay in seconds before the nth retry (1-indexed attempt number).
// After MAX_ATTEMPTS, every subsequent retry uses the HOLD_DELAY (24 h).
const HOLD_DELAY_S = 86_400; // 24 h — for events in "failed" state

function retryDelaySeconds(attempt: number): number {
  const schedule = [60, 300, 1800, 7200, 28800]; // 1m, 5m, 30m, 2h, 8h
  return schedule[Math.min(attempt - 1, schedule.length - 1)];
}

// ── HMAC signing ───────────────────────────────────────────────────────────────

function signBody(body: string): string {
  return (
    "sha256=" +
    createHmac("sha256", PORTAL_SYNC_SECRET).update(body).digest("hex")
  );
}

// ── Event enqueueing ──────────────────────────────────────────────────────────
//
// IMPORTANT: no try/catch here.  Callers must await this function BEFORE
// sending the HTTP response.  If the insert fails the caller returns 500;
// the client can retry and eventually both writes succeed.  Pass `tx` (a
// Drizzle transaction) to wrap the business write and this insert atomically.
//
// Events are ALWAYS inserted regardless of whether the dispatcher is enabled.
// This decouples capture from delivery: PORTAL_SYNC_ENABLED=false pauses the
// dispatcher (no delivery attempts) but events still accumulate in outbound_events
// so nothing is lost during planned maintenance or before a secret is configured.

export async function enqueueEvent(
  eventType: string,
  entityType: string,
  entityId: string,
  payload: object,
  tx?: DbOrTx,
): Promise<void> {
  const qb = tx ?? db;
  const eventId = randomUUID();
  await qb.insert(outboundEvents).values({
    eventId,
    eventType,
    entityType,
    entityId,
    payload: payload as Record<string, unknown>,
    status: "pending",
    attempts: 0,
  });
}

// ── Dispatch loop ──────────────────────────────────────────────────────────────

let dispatcherRunning = false;

async function dispatchOnce(): Promise<void> {
  if (!isSyncEnabled()) return;

  const now = new Date();

  // Fetch up to 20 rows that are due:
  //   • pending rows whose nextRetryAt is in the past (or null — first attempt)
  //   • failed rows whose nextRetryAt has elapsed (24 h hold retry)
  const rows = await db
    .select()
    .from(outboundEvents)
    .where(
      and(
        or(
          eq(outboundEvents.status, "pending"),
          eq(outboundEvents.status, "failed"),
        ),
        or(isNull(outboundEvents.nextRetryAt), lte(outboundEvents.nextRetryAt, now)),
      ),
    )
    .orderBy(outboundEvents.id)
    .limit(20);

  if (rows.length === 0) return;

  console.log(`[sync] dispatching ${rows.length} event(s) → ${PORTAL_SYNC_URL}`);

  for (const row of rows) {
    try {
      const envelope = {
        eventId: row.eventId,
        eventType: row.eventType,
        entityType: row.entityType,
        entityId: row.entityId,
        occurredAt: (row.occurredAt as Date).toISOString(),
        payload: row.payload,
      };
      const body = JSON.stringify(envelope);
      const sig = signBody(body);

      const resp = await fetch(PORTAL_SYNC_URL, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "X-Sync-Signature": sig,
        },
        body,
        signal: AbortSignal.timeout(10_000),
      });

      if (resp.ok) {
        await db
          .update(outboundEvents)
          .set({ status: "delivered", lastAttemptAt: new Date(), lastError: null })
          .where(eq(outboundEvents.id, row.id));
        console.log(`[sync] ✓ delivered ${row.eventType} ${row.eventId}`);
      } else {
        const errText = await resp.text().catch(() => `HTTP ${resp.status}`);
        await handleFailure(row, `HTTP ${resp.status}: ${errText.slice(0, 200)}`);
      }
    } catch (e: any) {
      await handleFailure(row, e?.message ?? String(e));
    }
  }
}

// Events are NEVER permanently abandoned.
// • Attempts < MAX_ATTEMPTS → status stays "pending" with backoff schedule.
// • Attempts >= MAX_ATTEMPTS → status flips to "failed" (admin visibility)
//   BUT nextRetryAt is still set (24 h) so the dispatcher picks it up again.
async function handleFailure(
  row: typeof outboundEvents.$inferSelect,
  error: string,
): Promise<void> {
  const attempts = (row.attempts ?? 0) + 1;

  if (attempts >= MAX_ATTEMPTS) {
    // Mark "failed" for admin visibility, but schedule a 24 h hold retry
    // so the event is never abandoned.
    const nextRetry = new Date(Date.now() + HOLD_DELAY_S * 1000);
    await db
      .update(outboundEvents)
      .set({
        status: "failed",
        attempts,
        lastAttemptAt: new Date(),
        lastError: error,
        nextRetryAt: nextRetry,
      })
      .where(eq(outboundEvents.id, row.id));
    console.warn(
      `[sync] ✗ ${row.eventType} ${row.eventId} marked failed after ${attempts} attempts ` +
      `(will auto-retry in 24 h): ${error}`,
    );
  } else {
    const delayMs = retryDelaySeconds(attempts) * 1000;
    const nextRetry = new Date(Date.now() + delayMs);
    await db
      .update(outboundEvents)
      .set({
        status: "pending",
        attempts,
        lastAttemptAt: new Date(),
        lastError: error,
        nextRetryAt: nextRetry,
      })
      .where(eq(outboundEvents.id, row.id));
    console.warn(
      `[sync] retry ${attempts}/${MAX_ATTEMPTS} for ${row.eventType} ${row.eventId} ` +
      `in ${retryDelaySeconds(attempts)}s: ${error}`,
    );
  }
}

// ── Stats & admin helpers ──────────────────────────────────────────────────────

export async function getSyncStats(): Promise<{
  pending: number;
  delivered: number;
  failed: number;
  oldestPendingAge: number | null;
  lastDeliveredAt: Date | null;
  stuckCount: number;
}> {
  const { sql: rawSql } = await import("drizzle-orm");
  const rows = await db
    .select({
      status: outboundEvents.status,
      count: rawSql<number>`cast(count(*) as int)`,
      minOccurred: rawSql<Date | null>`min(${outboundEvents.occurredAt})`,
      maxLastAttempt: rawSql<Date | null>`max(${outboundEvents.lastAttemptAt})`,
    })
    .from(outboundEvents)
    .groupBy(outboundEvents.status);

  let pending = 0, delivered = 0, failed = 0;
  let oldestPendingAge: number | null = null;
  let lastDeliveredAt: Date | null = null;

  for (const r of rows) {
    if (r.status === "pending") {
      pending = r.count;
      if (r.minOccurred) {
        oldestPendingAge = Math.floor((Date.now() - new Date(r.minOccurred).getTime()) / 1000);
      }
    } else if (r.status === "delivered") {
      delivered = r.count;
      if (r.maxLastAttempt) lastDeliveredAt = new Date(r.maxLastAttempt);
    } else if (r.status === "failed") {
      failed = r.count;
    }
  }

  const TWO_HOURS_MS = 2 * 60 * 60 * 1000;
  const stuck = await getStuckEventCounts(TWO_HOURS_MS);

  return { pending, delivered, failed, oldestPendingAge, lastDeliveredAt, stuckCount: stuck.total };
}

// Returns the count of events that are still pending or failed and whose
// occurredAt timestamp is older than `olderThanMs` milliseconds — these are
// the "stuck" events that the sync-alert cron checks for.
export async function getStuckEventCounts(olderThanMs: number): Promise<{
  pending: number;
  failed: number;
  total: number;
}> {
  const { sql: rawSql, lt } = await import("drizzle-orm");
  const cutoff = new Date(Date.now() - olderThanMs);
  const rows = await db
    .select({
      status: outboundEvents.status,
      count: rawSql<number>`cast(count(*) as int)`,
    })
    .from(outboundEvents)
    .where(
      and(
        or(
          eq(outboundEvents.status, "pending"),
          eq(outboundEvents.status, "failed"),
        ),
        lt(outboundEvents.occurredAt, cutoff),
      ),
    )
    .groupBy(outboundEvents.status);

  let pending = 0, failed = 0;
  for (const r of rows) {
    if (r.status === "pending") pending = r.count;
    else if (r.status === "failed") failed = r.count;
  }
  return { pending, failed, total: pending + failed };
}

export async function getRecentEvents(limit = 50): Promise<typeof outboundEvents.$inferSelect[]> {
  return db
    .select()
    .from(outboundEvents)
    .orderBy(desc(outboundEvents.id))
    .limit(limit);
}

export async function retryFailedEvents(): Promise<number> {
  const rows = await db
    .select({ id: outboundEvents.id })
    .from(outboundEvents)
    .where(eq(outboundEvents.status, "failed"))
    .limit(200);

  if (rows.length === 0) return 0;

  await db
    .update(outboundEvents)
    .set({ status: "pending", attempts: 0, lastError: null, nextRetryAt: null })
    .where(inArray(outboundEvents.id, rows.map(r => r.id)));

  return rows.length;
}

export async function retryEvent(id: number): Promise<boolean> {
  const [row] = await db
    .select()
    .from(outboundEvents)
    .where(eq(outboundEvents.id, id))
    .limit(1);

  if (!row) return false;
  await db
    .update(outboundEvents)
    .set({ status: "pending", attempts: 0, lastError: null, nextRetryAt: null })
    .where(eq(outboundEvents.id, id));
  return true;
}

// ── Alert state persistence ────────────────────────────────────────────────────
//
// The sync-stuck alert cooldown is stored in the `system_settings` table so it
// survives server restarts. Without this, every restart would reset the 6-hour
// debounce and potentially fire a duplicate alert immediately if the queue is
// still stuck. The helpers below provide a simple read/write interface; the
// cron in server/email/cron.ts uses them as a write-through cache.

const SYNC_ALERT_STATE_KEY = "sync_alert_state";

// Returns a tagged result so callers can distinguish a confirmed "no row"
// (ok: true, state: null) from a transient DB error (ok: false). This prevents
// the cron from permanently marking syncAlertStateLoaded=true when the table
// isn't ready yet or a transient connection error occurs on first boot.
export async function getSyncAlertState(): Promise<
  | { ok: true; state: { sentAt: number; totalKey: number } | null }
  | { ok: false }
> {
  try {
    const result = await db.execute(
      sql`SELECT value FROM system_settings WHERE key = ${SYNC_ALERT_STATE_KEY} LIMIT 1`,
    );
    if (result.rows.length === 0) return { ok: true, state: null };
    const val = result.rows[0].value as { sentAt: number; totalKey: number } | null;
    if (!val || typeof val.sentAt !== "number" || typeof val.totalKey !== "number") {
      return { ok: true, state: null };
    }
    return { ok: true, state: val };
  } catch (e: any) {
    console.error("[sync-alert] failed to read alert state from DB:", e?.message ?? e);
    return { ok: false };
  }
}

export async function setSyncAlertState(
  state: { sentAt: number; totalKey: number } | null,
): Promise<void> {
  try {
    if (state === null) {
      await db.execute(
        sql`DELETE FROM system_settings WHERE key = ${SYNC_ALERT_STATE_KEY}`,
      );
    } else {
      await db.execute(sql`
        INSERT INTO system_settings (key, value, updated_at)
        VALUES (${SYNC_ALERT_STATE_KEY}, ${JSON.stringify(state)}::jsonb, CURRENT_TIMESTAMP)
        ON CONFLICT (key) DO UPDATE
          SET value = EXCLUDED.value,
              updated_at = CURRENT_TIMESTAMP
      `);
    }
  } catch (e: any) {
    console.error("[sync-alert] failed to persist alert state to DB:", e?.message ?? e);
  }
}

// ── Start ──────────────────────────────────────────────────────────────────────

export function startSyncDispatcher(): void {
  if (dispatcherRunning) return;

  if (!PORTAL_SYNC_SECRET) {
    if (process.env.NODE_ENV === "production") {
      console.warn(
        "[sync] WARNING: PORTAL_SYNC_SECRET is not set in production. " +
        "Outbound events will queue but never be delivered. " +
        "Set PORTAL_SYNC_SECRET (or PORTAL_BRIDGE_SECRET) to enable sync.",
      );
    } else {
      console.log("[sync] dispatcher disabled (no secret or PORTAL_SYNC_ENABLED=false)");
    }
    return;
  }

  if (!isSyncEnabled()) {
    console.log("[sync] dispatcher paused (PORTAL_SYNC_ENABLED=false)");
    return;
  }

  dispatcherRunning = true;
  console.log(`[sync] dispatcher started → ${PORTAL_SYNC_URL}`);

  // Run immediately on boot, then every 30 s
  dispatchOnce().catch(e => console.error("[sync] dispatchOnce error:", e?.message ?? e));
  setInterval(() => {
    dispatchOnce().catch(e => console.error("[sync] dispatchOnce error:", e?.message ?? e));
  }, 30_000);
}
