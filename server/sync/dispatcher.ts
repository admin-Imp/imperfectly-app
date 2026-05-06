/**
 * Portal Sync Dispatcher
 *
 * Background worker that reads pending rows from `outbound_events`, POSTs
 * each event to the portal's /api/sync/intake endpoint (HMAC-SHA256 signed),
 * and marks them delivered on 2xx or schedules exponential-backoff retries
 * on failure. After MAX_ATTEMPTS the event is marked "failed" and surfaced in
 * the admin panel for manual review / retry.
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
import { db } from "../db";
import { outboundEvents } from "@shared/schema";
import { eq, and, lte, or, isNull, inArray } from "drizzle-orm";

// ── Configuration ────────────────────────────────────────────────────────────

const PORTAL_SYNC_SECRET =
  process.env.PORTAL_SYNC_SECRET || process.env.PORTAL_BRIDGE_SECRET || "";

const PORTAL_SYNC_URL =
  process.env.PORTAL_SYNC_URL ||
  `${(process.env.PORTAL_BASE_URL || "https://portal.imperfectly.co").replace(/\/$/, "")}/api/sync/intake`;

function isSyncEnabled(): boolean {
  if (!PORTAL_SYNC_SECRET) return false;
  const flag = process.env.PORTAL_SYNC_ENABLED;
  if (flag === "false" || flag === "0") return false;
  return true;
}

// ── Retry schedule ───────────────────────────────────────────────────────────

const MAX_ATTEMPTS = 5;

// Delay in seconds before the nth retry (1-indexed attempt number)
function retryDelaySeconds(attempt: number): number {
  const schedule = [60, 300, 1800, 7200, 28800]; // 1m, 5m, 30m, 2h, 8h
  return schedule[Math.min(attempt - 1, schedule.length - 1)];
}

// ── HMAC signing ─────────────────────────────────────────────────────────────

function signBody(body: string): string {
  return (
    "sha256=" +
    createHmac("sha256", PORTAL_SYNC_SECRET).update(body).digest("hex")
  );
}

// ── Event enqueueing ─────────────────────────────────────────────────────────

export async function enqueueEvent(
  eventType: string,
  entityType: string,
  entityId: string,
  payload: object,
): Promise<void> {
  if (!isSyncEnabled()) return;
  try {
    const eventId = randomUUID();
    await db.insert(outboundEvents).values({
      eventId,
      eventType,
      entityType,
      entityId,
      payload: payload as any,
      status: "pending",
      attempts: 0,
    });
  } catch (e: any) {
    // Non-fatal — log and continue. The event will be missing from the queue
    // but the business write already succeeded. The admin backfill can recover.
    console.error(`[sync] enqueueEvent(${eventType} ${entityId}) failed:`, e?.message ?? e);
  }
}

// ── Dispatch loop ─────────────────────────────────────────────────────────────

let dispatcherRunning = false;

async function dispatchOnce(): Promise<void> {
  if (!isSyncEnabled()) return;

  const now = new Date();

  // Fetch up to 20 pending events whose nextRetryAt is in the past (or null)
  const rows = await db
    .select()
    .from(outboundEvents)
    .where(
      and(
        eq(outboundEvents.status, "pending"),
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
        // Non-2xx — schedule retry or give up
        const errText = await resp.text().catch(() => `HTTP ${resp.status}`);
        await handleFailure(row, `HTTP ${resp.status}: ${errText.slice(0, 200)}`);
      }
    } catch (e: any) {
      await handleFailure(row, e?.message ?? String(e));
    }
  }
}

async function handleFailure(
  row: typeof outboundEvents.$inferSelect,
  error: string,
): Promise<void> {
  const attempts = (row.attempts ?? 0) + 1;
  if (attempts >= MAX_ATTEMPTS) {
    await db
      .update(outboundEvents)
      .set({
        status: "failed",
        attempts,
        lastAttemptAt: new Date(),
        lastError: error,
      })
      .where(eq(outboundEvents.id, row.id));
    console.warn(`[sync] ✗ gave up on ${row.eventType} ${row.eventId} after ${attempts} attempts: ${error}`);
  } else {
    const delayMs = retryDelaySeconds(attempts) * 1000;
    const nextRetry = new Date(Date.now() + delayMs);
    await db
      .update(outboundEvents)
      .set({
        attempts,
        lastAttemptAt: new Date(),
        lastError: error,
        nextRetryAt: nextRetry,
      })
      .where(eq(outboundEvents.id, row.id));
    console.warn(
      `[sync] retry ${attempts}/${MAX_ATTEMPTS} for ${row.eventType} ${row.eventId} in ${retryDelaySeconds(attempts)}s: ${error}`,
    );
  }
}

// ── Stats & admin helpers ────────────────────────────────────────────────────

export async function getSyncStats(): Promise<{
  pending: number;
  delivered: number;
  failed: number;
  oldestPendingAge: number | null;
  lastDeliveredAt: Date | null;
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

  return { pending, delivered, failed, oldestPendingAge, lastDeliveredAt };
}

export async function getRecentEvents(limit = 50): Promise<typeof outboundEvents.$inferSelect[]> {
  return db
    .select()
    .from(outboundEvents)
    .orderBy(outboundEvents.id)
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

// ── Start ────────────────────────────────────────────────────────────────────

export function startSyncDispatcher(): void {
  if (dispatcherRunning) return;
  if (!isSyncEnabled()) {
    console.log("[sync] dispatcher disabled (no secret or PORTAL_SYNC_ENABLED=false)");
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
