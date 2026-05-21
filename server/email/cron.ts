import cron from "node-cron";
import { storage } from "../storage";
import {
  sendReminderForAppointment,
  sendStartingSoonReminderForAppointment,
  notifyPrescriptionExpiringSoon,
} from "./notifications";
import { sendStartingSoonPushForAppointment } from "../push/notifications";
import { sendMail, ADMIN_BCC, FROM_ADDRESS, getAppBaseUrl } from "./mailer";
import { buildDnsHealth } from "./dnsHealth";
import { dnsHealthAlert, syncStuckAlert } from "./templates";
import { getStuckEventCounts, getSyncAlertState, setSyncAlertState } from "../sync/dispatcher";
import { runOrphanPurge, recordAutoCleanupTimestamp, appendCleanupHistoryEntry, getOrphanCleanupSchedule, OrphanCleanupSchedule } from "../jobs/orphanCleanup";
import { captureStorageSnapshot } from "../lib/objectStorage";

// Parse "9:00 AM" / "14:30" into a Date relative to YYYY-MM-DD.
function parseAppointmentDateTime(dateStr: string, timeStr: string): Date | null {
  if (!dateStr || !timeStr) return null;
  const t = timeStr.trim();
  let hours = 0;
  let minutes = 0;
  const ampmMatch = t.match(/^(\d{1,2}):(\d{2})\s*(AM|PM)$/i);
  const h24Match = t.match(/^(\d{1,2}):(\d{2})$/);
  if (ampmMatch) {
    hours = parseInt(ampmMatch[1], 10);
    minutes = parseInt(ampmMatch[2], 10);
    const ampm = ampmMatch[3].toUpperCase();
    if (ampm === "PM" && hours < 12) hours += 12;
    if (ampm === "AM" && hours === 12) hours = 0;
  } else if (h24Match) {
    hours = parseInt(h24Match[1], 10);
    minutes = parseInt(h24Match[2], 10);
  } else {
    return null;
  }
  const [y, m, d] = dateStr.split("-").map((s) => parseInt(s, 10));
  if (!y || !m || !d) return null;
  return new Date(y, m - 1, d, hours, minutes, 0, 0);
}

// Picks appointments scheduled to start ~24h from now (window [+23h, +25h]) and
// sends reminderPatient + reminderExpert. Idempotent via reminderSent flag.
async function runReminderTick(): Promise<void> {
  try {
    const candidates = await storage.getAppointmentsNeedingReminder();
    if (candidates.length === 0) return;
    const now = Date.now();
    const windowStart = now + 23 * 3600 * 1000;
    const windowEnd = now + 25 * 3600 * 1000;

    for (const appt of candidates) {
      const when = parseAppointmentDateTime(appt.appointmentDate, appt.appointmentTime);
      if (!when) continue;
      const ts = when.getTime();
      if (ts < windowStart || ts > windowEnd) continue;

      // Atomic "claim then send then commit-or-rollback" pattern. We flip
      // reminderSent=true BEFORE sending so concurrent ticks/instances can't
      // race and double-deliver. If the actual send fails we revert the flag
      // so the next tick retries it. The claim itself also re-asserts that
      // status is still Pending/Confirmed at the DB level, so a row that was
      // cancelled between candidate fetch and claim is dropped here.
      const won = await storage.claimAppointmentForReminder(appt.id);
      if (!won) continue;

      // Re-fetch the live row right before sending. The candidate snapshot
      // could be stale if the appointment was cancelled/completed/rescheduled
      // between the initial query and now (e.g. a long-running tick, or the
      // user editing while we iterate). Skip without sending if the row is
      // no longer in a remindable state, and release the claim if the slot
      // moved out from under us so the next tick can pick it up again.
      const fresh = await storage.getAppointmentById(appt.id);
      if (!fresh) {
        console.log(`[email:reminder] skipping appt #${appt.id} — appointment no longer exists`);
        continue;
      }
      if (fresh.status !== "Pending" && fresh.status !== "Confirmed") {
        // Status moved to Cancelled / Completed / No-show / etc. Leave the
        // claim flipped — we never want to remind a non-active appointment,
        // and not flipping back avoids re-evaluating it on every future tick.
        console.log(`[email:reminder] skipping appt #${appt.id} — status=${fresh.status}`);
        continue;
      }
      if (
        fresh.appointmentDate !== appt.appointmentDate ||
        fresh.appointmentTime !== appt.appointmentTime
      ) {
        // Rescheduled to a different slot. Release the claim (without
        // sending) so the cron can re-evaluate it against the new date/time
        // on a future tick — per spec we skip "without flipping the flag".
        console.log(
          `[email:reminder] skipping appt #${appt.id} — rescheduled from ${appt.appointmentDate} ${appt.appointmentTime} to ${fresh.appointmentDate} ${fresh.appointmentTime}`,
        );
        try {
          await storage.releaseAppointmentReminderClaim(appt.id);
        } catch (err: any) {
          console.error(`[email:reminder] failed to release claim for #${appt.id}:`, err?.message || err);
        }
        continue;
      }

      // Pass the claimed snapshot's date/time into the send function so it
      // can perform one final recheck right before SMTP dispatch — this
      // closes the last sliver of TOCTOU between our recheck above and the
      // actual mail send. The send returns a tagged result so we know
      // whether to release or leave the claim flag.
      let result: Awaited<ReturnType<typeof sendReminderForAppointment>>;
      try {
        result = await sendReminderForAppointment(appt.id, {
          appointmentDate: appt.appointmentDate,
          appointmentTime: appt.appointmentTime,
        });
      } catch (err: any) {
        console.error(`[email:reminder] failed for appointment #${appt.id}:`, err?.message || err);
        result = { ok: false, reason: "send_failed" };
      }
      if (!result.ok) {
        // Release the claim only when retrying makes sense — i.e. a transient
        // SMTP failure or a slot reschedule we want the next tick to pick up
        // against the new date/time. For "cancelled" / "missing" we leave
        // the flag flipped so the row is never reconsidered.
        const shouldRelease = result.reason === "send_failed" || result.reason === "rescheduled";
        if (shouldRelease) {
          try {
            await storage.releaseAppointmentReminderClaim(appt.id);
          } catch (err: any) {
            console.error(`[email:reminder] failed to release claim for #${appt.id}:`, err?.message || err);
          }
        }
      }
    }
  } catch (err: any) {
    console.error("[email:reminder] tick error:", err?.message || err);
  }
}

// Picks appointments scheduled to start ~1h from now (window [+45m, +75m]) and
// sends reminderStartingSoonPatient + reminderStartingSoonExpert. Idempotent
// via the startingSoonReminderSent flag, which is independent of the 24h
// reminderSent flag — so this fires exactly once per appointment regardless of
// whether the 24h reminder fired.
async function runStartingSoonReminderTick(): Promise<void> {
  try {
    const candidates = await storage.getAppointmentsNeedingStartingSoonReminder();
    if (candidates.length === 0) return;
    const now = Date.now();
    const windowStart = now + 45 * 60 * 1000;
    const windowEnd = now + 75 * 60 * 1000;

    for (const appt of candidates) {
      const when = parseAppointmentDateTime(appt.appointmentDate, appt.appointmentTime);
      if (!when) continue;
      const ts = when.getTime();
      if (ts < windowStart || ts > windowEnd) continue;

      // Same atomic claim/send/rollback pattern as the 24h reminder. Flip the
      // flag BEFORE sending so concurrent ticks/instances can't race and
      // double-deliver, then revert on failure so the next tick can retry.
      // The claim itself also re-asserts that status is still
      // Pending/Confirmed at the DB level — see claimAppointmentForStartingSoonReminder.
      const won = await storage.claimAppointmentForStartingSoonReminder(appt.id);
      if (!won) continue;

      // Re-fetch the live row right before sending to catch
      // cancellations/completions/reschedules that happened between the
      // candidate fetch and the actual send. Mirrors the 24h reminder logic.
      const fresh = await storage.getAppointmentById(appt.id);
      if (!fresh) {
        console.log(`[email:starting-soon] skipping appt #${appt.id} — appointment no longer exists`);
        continue;
      }
      if (fresh.status !== "Pending" && fresh.status !== "Confirmed") {
        // Cancelled / Completed / No-show / etc. — never want to remind for
        // these. Leave the claim flipped so we don't reconsider it forever.
        console.log(`[email:starting-soon] skipping appt #${appt.id} — status=${fresh.status}`);
        continue;
      }
      if (
        fresh.appointmentDate !== appt.appointmentDate ||
        fresh.appointmentTime !== appt.appointmentTime
      ) {
        // Rescheduled to a different slot — release the claim (without
        // flipping the flag) so the cron can re-evaluate it on a future tick.
        console.log(
          `[email:starting-soon] skipping appt #${appt.id} — rescheduled from ${appt.appointmentDate} ${appt.appointmentTime} to ${fresh.appointmentDate} ${fresh.appointmentTime}`,
        );
        try {
          await storage.releaseAppointmentStartingSoonReminderClaim(appt.id);
        } catch (err: any) {
          console.error(`[email:starting-soon] failed to release claim for #${appt.id}:`, err?.message || err);
        }
        continue;
      }

      // Same final-recheck-and-tagged-result handling as the 24h reminder.
      let result: Awaited<ReturnType<typeof sendStartingSoonReminderForAppointment>>;
      try {
        result = await sendStartingSoonReminderForAppointment(appt.id, {
          appointmentDate: appt.appointmentDate,
          appointmentTime: appt.appointmentTime,
        });
      } catch (err: any) {
        console.error(`[email:starting-soon] failed for appointment #${appt.id}:`, err?.message || err);
        result = { ok: false, reason: "send_failed" };
      }
      if (!result.ok) {
        const shouldRelease = result.reason === "send_failed" || result.reason === "rescheduled";
        if (shouldRelease) {
          try {
            await storage.releaseAppointmentStartingSoonReminderClaim(appt.id);
          } catch (err: any) {
            console.error(`[email:starting-soon] failed to release claim for #${appt.id}:`, err?.message || err);
          }
        }
      }
    }
  } catch (err: any) {
    console.error("[email:starting-soon] tick error:", err?.message || err);
  }
}

// Push counterpart of runStartingSoonReminderTick. Same window
// (appointments starting in [+45m, +75m]) and same atomic
// claim/precheck/release pattern, but tracked via the independent
// startingSoonPushSent flag so a missing SMTP config or a missing push
// token can never starve the other channel.
async function runStartingSoonPushTick(): Promise<void> {
  try {
    const candidates = await storage.getAppointmentsNeedingStartingSoonPush();
    if (candidates.length === 0) return;
    const now = Date.now();
    const windowStart = now + 45 * 60 * 1000;
    const windowEnd = now + 75 * 60 * 1000;

    for (const appt of candidates) {
      const when = parseAppointmentDateTime(appt.appointmentDate, appt.appointmentTime);
      if (!when) continue;
      const ts = when.getTime();
      if (ts < windowStart || ts > windowEnd) continue;

      const won = await storage.claimAppointmentForStartingSoonPush(appt.id);
      if (!won) continue;

      // Mirrors the email path: re-fetch live row, drop on
      // missing/cancelled (leaving the flag flipped so we never reconsider
      // it), release on reschedule (so the new slot is re-evaluated).
      const fresh = await storage.getAppointmentById(appt.id);
      if (!fresh) {
        console.log(`[push:starting-soon] skipping appt #${appt.id} — appointment no longer exists`);
        continue;
      }
      if (fresh.status !== "Pending" && fresh.status !== "Confirmed") {
        console.log(`[push:starting-soon] skipping appt #${appt.id} — status=${fresh.status}`);
        continue;
      }
      if (
        fresh.appointmentDate !== appt.appointmentDate ||
        fresh.appointmentTime !== appt.appointmentTime
      ) {
        console.log(
          `[push:starting-soon] skipping appt #${appt.id} — rescheduled from ${appt.appointmentDate} ${appt.appointmentTime} to ${fresh.appointmentDate} ${fresh.appointmentTime}`,
        );
        try {
          await storage.releaseAppointmentStartingSoonPushClaim(appt.id);
        } catch (err: any) {
          console.error(`[push:starting-soon] failed to release claim for #${appt.id}:`, err?.message || err);
        }
        continue;
      }

      let result: Awaited<ReturnType<typeof sendStartingSoonPushForAppointment>>;
      try {
        result = await sendStartingSoonPushForAppointment(appt.id, {
          appointmentDate: appt.appointmentDate,
          appointmentTime: appt.appointmentTime,
        });
      } catch (err: any) {
        console.error(`[push:starting-soon] failed for appointment #${appt.id}:`, err?.message || err);
        result = { ok: false, reason: "send_failed" };
      }
      if (!result.ok) {
        // Same release policy as the email path. "missing"/"cancelled" leave
        // the flag flipped (no point retrying); "send_failed"/"rescheduled"
        // release so the next tick re-evaluates against the live row.
        const shouldRelease = result.reason === "send_failed" || result.reason === "rescheduled";
        if (shouldRelease) {
          try {
            await storage.releaseAppointmentStartingSoonPushClaim(appt.id);
          } catch (err: any) {
            console.error(`[push:starting-soon] failed to release claim for #${appt.id}:`, err?.message || err);
          }
        }
      }
    }
  } catch (err: any) {
    console.error("[push:starting-soon] tick error:", err?.message || err);
  }
}

// Sweeps expired password-reset tokens from `users` and `doctors`. Tokens past
// their expiry can no longer be redeemed (the redeem path re-checks expiry in
// the WHERE clause), so this is purely housekeeping — it stops stale hashed
// tokens from accumulating in the table forever.
async function runPasswordResetCleanupTick(): Promise<void> {
  try {
    const cleared = await storage.cleanupExpiredPasswordResetTokens();
    if (cleared > 0) {
      console.log(`[email:cleanup] cleared ${cleared} expired password reset token(s)`);
    }
  } catch (err: any) {
    console.error("[email:cleanup] tick error:", err?.message || err);
  }
}

// ---------------------------------------------------------------------------
// Daily DNS health alert
// ---------------------------------------------------------------------------
// Runs the same MX/SPF/DKIM/DMARC checks the admin dashboard exposes via
// `GET /api/admin/email/dns-health`, but on a schedule. If anything is red,
// emails ADMIN_BCC so we hear about drift without an admin having to open
// the page. Stays silent when everything passes.
//
// Debounce: a simple in-memory check keeps us from emailing more than once
// per day for the same set of failures. The key is the sorted list of
// failing check names — if the failure set changes (e.g. SPF was already
// red and now DKIM also dropped), we send a fresh alert immediately so the
// admin sees the new failure instead of waiting up to ~24h for the next
// scheduled tick. The state is intentionally per-process — losing it on
// restart means at most one extra alert (and only if records are still
// failing), which is a fine trade-off for keeping this dependency-free.
let lastDnsAlert: { sentAt: number; failedKey: string } | null = null;
const DNS_ALERT_MIN_INTERVAL_MS = 23 * 60 * 60 * 1000;

async function runDnsHealthAlertTick(): Promise<void> {
  try {
    const health = await buildDnsHealth();
    const failed = health.checks.filter((c) => !c.ok);
    if (failed.length === 0) {
      // All checks pass — stay quiet (avoid noise) and clear any stale
      // debounce so the next failure alerts immediately rather than being
      // suppressed by an old "same failure set" key.
      lastDnsAlert = null;
      return;
    }

    // Stable key based on which checks are failing (not their values), so
    // transient changes in the resolved value (e.g. TTL refresh) don't
    // re-alert, but a new check going red does.
    const failedKey = failed
      .map((c) => `${c.type}:${c.name}`)
      .sort()
      .join("|");
    const now = Date.now();
    if (
      lastDnsAlert &&
      lastDnsAlert.failedKey === failedKey &&
      now - lastDnsAlert.sentAt < DNS_ALERT_MIN_INTERVAL_MS
    ) {
      console.log(
        `[email:dns-alert] suppressing duplicate alert for ${health.domain} (${failed.length} failing, debounced)`,
      );
      return;
    }

    const passed = health.checks.filter((c) => c.ok);
    const tpl = dnsHealthAlert({
      domain: health.domain,
      checkedAt: health.checkedAt,
      failed,
      passed,
    });

    // Address the message to our own FROM mailbox and put the admin
    // operations list in BCC. This gives true BCC delivery semantics so
    // each admin's address isn't exposed to the other recipients in the
    // To header. `suppressAdminBcc: true` prevents `sendMail` from then
    // re-adding ADMIN_BCC on top (which would duplicate every address).
    const result = await sendMail({
      to: FROM_ADDRESS,
      bcc: ADMIN_BCC,
      subject: tpl.subject,
      html: tpl.html,
      text: tpl.text,
      suppressAdminBcc: true,
    });

    if (result.ok || result.skipped) {
      // Treat "skipped because SMTP not configured" as a successful debounce
      // tick so a misconfigured environment doesn't log-spam every day.
      lastDnsAlert = { sentAt: now, failedKey };
      console.log(
        `[email:dns-alert] alerted on ${failed.length} failing record(s) for ${health.domain}`,
      );
    } else {
      // Send genuinely failed (SMTP error). Don't update the debounce so the
      // next tick retries instead of staying silent for ~24h.
      console.error(
        `[email:dns-alert] failed to send alert for ${health.domain}: ${result.error}`,
      );
    }
  } catch (err: any) {
    console.error("[email:dns-alert] tick error:", err?.message || err);
  }
}

// Test-only hook: lets unit tests reset the in-memory debounce between cases
// without exporting `lastDnsAlert` directly.
export function _resetDnsAlertDebounceForTests(): void {
  lastDnsAlert = null;
}

// ---------------------------------------------------------------------------
// Daily prescription-expiry push reminder
// ---------------------------------------------------------------------------
// Runs once a day. Finds all non-draft prescriptions whose `expiryDate` falls
// within the next EXPIRY_REMINDER_DAYS days AND whose `expiryReminderSentAt`
// is NULL (not yet reminded). For each candidate it atomically marks the row
// as reminded BEFORE sending so concurrent ticks can't double-deliver. If the
// push fails, the row is left marked (we prefer one missed reminder over
// spamming the patient on every subsequent tick).
const EXPIRY_REMINDER_DAYS = 3;

async function runPrescriptionExpiryReminderTick(): Promise<void> {
  try {
    const candidates = await storage.getPrescriptionsExpiringSoon(EXPIRY_REMINDER_DAYS);
    if (candidates.length === 0) return;

    for (const rx of candidates) {
      if (!rx.linkedUserId || !rx.expiryDate) continue;

      // Claim first — mark as sent before we attempt delivery. The UPDATE uses
      // a WHERE expiry_reminder_sent_at IS NULL guard so only one concurrent
      // tick can win per prescription. If the claim returns false, another tick
      // already claimed this row; skip to avoid a duplicate push.
      const claimed = await storage.markPrescriptionExpiryReminderSent(rx.id);
      if (!claimed) {
        console.log(`[push:prescription-expiry] skipping prescription #${rx.id} — already claimed by another tick`);
        continue;
      }

      const result = await notifyPrescriptionExpiringSoon({
        prescriptionId: rx.id,
        linkedUserId: rx.linkedUserId,
        patientName: rx.patientName ?? "Patient",
        expiryDate: rx.expiryDate,
        doctorName: rx.doctorName ?? "Your Expert",
      }).catch((err: unknown) => {
        const msg = err instanceof Error ? err.message : String(err);
        console.error(`[push:prescription-expiry] unexpected error for prescription #${rx.id}: ${msg}`);
        return { ok: false };
      });

      if (!result.ok && !result.skipped) {
        console.error(`[push:prescription-expiry] failed for prescription #${rx.id} (patient ${rx.linkedUserId})`);
      }
    }
  } catch (err: any) {
    console.error("[push:prescription-expiry] tick error:", err?.message || err);
  }
}

// ---------------------------------------------------------------------------
// Hourly portal-sync stuck-events alert
// ---------------------------------------------------------------------------
// Checks if any outbound_events row has been in `pending` or `failed` state
// for more than 2 hours. If so, emails the admin team so they can investigate
// without having to manually check the Portal Sync tab.
//
// Cooldown: at most one alert every 6 hours per "stuck" state. The in-memory
// key is the total stuck count — if the count changes (e.g. more events pile
// up) a fresh alert is sent immediately to reflect the new severity.
//
// Persistence: the last-alerted timestamp and count are stored in the
// `system_settings` DB table so the 6-hour cooldown survives server restarts.
// Without this, every restart would reset the debounce and potentially fire
// a duplicate alert immediately if the queue is still stuck. The in-memory
// variable acts as a write-through cache — it is populated lazily on the
// first tick and updated alongside the DB on every state change.

const SYNC_STUCK_THRESHOLD_MS = 2 * 60 * 60 * 1000;  // 2 hours
const SYNC_ALERT_COOLDOWN_MS  = 6 * 60 * 60 * 1000;  // 6 hours
let lastSyncAlert: { sentAt: number; totalKey: number } | null = null;
let syncAlertStateLoaded = false;

async function runSyncStuckAlertTick(): Promise<void> {
  try {
    // Lazy-load the persisted state from the DB on the first tick so that the
    // 6-hour cooldown is respected even after a server restart. Only mark the
    // state as loaded on a confirmed read (ok: true) — a transient DB error
    // returns ok: false and leaves syncAlertStateLoaded=false so the next
    // tick retries instead of silently running without persisted cooldown.
    if (!syncAlertStateLoaded) {
      const loaded = await getSyncAlertState();
      if (loaded.ok) {
        lastSyncAlert = loaded.state;
        syncAlertStateLoaded = true;
      }
      // If ok: false (DB error), fall through using in-memory state (null on
      // first boot) — the tick may over-alert on a truly transient error, but
      // the next tick will retry the load and restore correct behaviour.
    }

    const counts = await getStuckEventCounts(SYNC_STUCK_THRESHOLD_MS);
    if (counts.total === 0) {
      // Nothing stuck — clear debounce so the next alert fires immediately.
      if (lastSyncAlert !== null) {
        lastSyncAlert = null;
        await setSyncAlertState(null);
      }
      return;
    }

    const now = Date.now();
    if (
      lastSyncAlert &&
      lastSyncAlert.totalKey === counts.total &&
      now - lastSyncAlert.sentAt < SYNC_ALERT_COOLDOWN_MS
    ) {
      console.log(
        `[sync-alert] suppressing duplicate alert (${counts.total} stuck, debounced)`,
      );
      return;
    }

    const checkedAt = new Date().toUTCString();
    const adminSyncUrl = `${getAppBaseUrl()}/admin#sync`;
    const tpl = syncStuckAlert({
      pendingCount: counts.pending,
      failedCount: counts.failed,
      totalCount: counts.total,
      adminSyncUrl,
      checkedAt,
    });

    const result = await sendMail({
      to: FROM_ADDRESS,
      bcc: ADMIN_BCC,
      subject: tpl.subject,
      html: tpl.html,
      text: tpl.text,
      suppressAdminBcc: true,
    });

    if (result.ok || result.skipped) {
      const newState = { sentAt: now, totalKey: counts.total };
      lastSyncAlert = newState;
      await setSyncAlertState(newState);
      console.log(
        `[sync-alert] alerted on ${counts.total} stuck event(s) ` +
        `(pending=${counts.pending}, failed=${counts.failed})`,
      );
    } else {
      console.error(`[sync-alert] failed to send alert: ${result.error}`);
    }
  } catch (err: any) {
    console.error("[sync-alert] tick error:", err?.message || err);
  }
}

// Test-only hook to reset the sync-alert debounce between cases.
export function _resetSyncAlertDebounceForTests(): void {
  lastSyncAlert = null;
  syncAlertStateLoaded = false;
}

// ---------------------------------------------------------------------------
// Orphan-file cleanup — configurable schedule
// ---------------------------------------------------------------------------
// Default: every Sunday at 02:00 UTC (weekly). Admins can change the cadence
// from the Storage panel without a code deploy. The selected schedule is
// persisted in system_settings (key: orphan_cleanup_schedule). Supported
// values: "daily" | "weekly" | "monthly" | "disabled".
//
// We deliberately skip a boot tick here: the job is destructive and should
// only fire on the scheduled cadence so an accidental server restart does
// not trigger an unexpected purge.

function fmtBytes(bytes: number): string {
  if (bytes >= 1_073_741_824) return (bytes / 1_073_741_824).toFixed(2) + " GB";
  if (bytes >= 1_048_576)     return (bytes / 1_048_576).toFixed(2) + " MB";
  if (bytes >= 1_024)         return (bytes / 1_024).toFixed(1) + " KB";
  return bytes + " B";
}

function cronExpressionForSchedule(schedule: OrphanCleanupSchedule): string | null {
  switch (schedule) {
    case "daily":    return "0 2 * * *";
    case "weekly":   return "0 2 * * 0";
    case "monthly":  return "0 2 1 * *";
    case "disabled": return null;
  }
}

// Module-level handle so rescheduleOrphanCleanup() can destroy the old task.
let orphanCleanupTask: ReturnType<typeof cron.schedule> | null = null;

export function rescheduleOrphanCleanup(schedule: OrphanCleanupSchedule): void {
  if (orphanCleanupTask) {
    orphanCleanupTask.destroy();
    orphanCleanupTask = null;
  }
  const expr = cronExpressionForSchedule(schedule);
  if (!expr) {
    console.log("[orphan-cleanup] auto-cleanup disabled by admin");
    return;
  }
  orphanCleanupTask = cron.schedule(expr, () => {
    void runOrphanCleanupTick();
  }, { timezone: "UTC" });
  console.log(`[orphan-cleanup] rescheduled to ${schedule} (${expr})`);
}

async function runOrphanCleanupTick(): Promise<void> {
  console.log("[orphan-cleanup] weekly scan starting…");
  try {
    const result = await runOrphanPurge();

    // Persist the auto-run timestamp — called ONLY from this scheduled tick so
    // the "Last auto-cleanup" value in the Storage panel always reflects a
    // scheduled run, never a manual admin-panel purge.
    await recordAutoCleanupTimestamp(result.ranAt);

    // Append to rolling history (last 10 runs, shared with manual purges).
    await appendCleanupHistoryEntry({
      ranAt: result.ranAt,
      deletedCount: result.deletedCount,
      deletedBytes: result.deletedBytes,
      errorCount: result.errors.length,
      source: "scheduled",
    });

    const summary =
      result.deletedCount === 0
        ? "No orphaned files found — storage is already clean."
        : `Deleted ${result.deletedCount} orphaned file${result.deletedCount !== 1 ? "s" : ""} (${fmtBytes(result.deletedBytes)} freed).`;

    console.log(`[orphan-cleanup] ${summary}`);
    if (result.errors.length > 0) {
      console.warn(`[orphan-cleanup] ${result.errors.length} deletion error(s):`, result.errors);
    }

    // Email ADMIN_BCC a brief summary. This is best-effort — a failed send
    // should never prevent the cleanup result from being logged.
    if (ADMIN_BCC && ADMIN_BCC.length > 0) {
      const errorBlock =
        result.errors.length > 0
          ? `<p style="color:#E53935;font-size:13px;margin:8px 0 0"><strong>${result.errors.length} deletion error(s):</strong><br>${result.errors.map(e => `• ${e}`).join("<br>")}</p>`
          : "";
      const html = `
        <div style="font-family:sans-serif;max-width:520px;margin:0 auto">
          <h2 style="font-size:18px;color:#333;margin:0 0 12px">Weekly orphan storage cleanup</h2>
          <p style="font-size:14px;color:#555;margin:0 0 8px">${summary}</p>
          ${result.deletedCount > 0 ? `<p style="font-size:13px;color:#777;margin:0">Ran at: ${result.ranAt}</p>` : ""}
          ${errorBlock}
        </div>`;
      const text =
        `Weekly orphan storage cleanup\n\n${summary}` +
        (result.deletedCount > 0 ? `\nRan at: ${result.ranAt}` : "") +
        (result.errors.length > 0 ? `\n\nErrors:\n${result.errors.map(e => `  • ${e}`).join("\n")}` : "");
      await sendMail({
        to: FROM_ADDRESS,
        bcc: ADMIN_BCC,
        subject: `[Imperfectly] Weekly storage cleanup — ${summary}`,
        html,
        text,
        suppressAdminBcc: true,
      }).catch((err: unknown) => {
        console.error("[orphan-cleanup] failed to send summary email:", err instanceof Error ? err.message : String(err));
      });
    }
  } catch (err: any) {
    console.error("[orphan-cleanup] tick error:", err?.message || err);
  }
}

export function startReminderCron(): void {
  // Run every 30 minutes, on the hour and half-hour, to keep the 23-25h window snug.
  cron.schedule("*/30 * * * *", () => {
    void runReminderTick();
  });
  // First-run tick a few seconds after boot to catch anything immediately.
  setTimeout(() => {
    void runReminderTick();
  }, 5_000);
  console.log("[email:reminder] cron scheduled (every 30 min)");

  // Run the "starting soon" (~1h) reminder every 15 minutes. With ticks at
  // :00 / :15 / :30 / :45 and a 30-minute send window of [+45m, +75m], every
  // appointment is guaranteed to fall inside at least one tick's window — and
  // the idempotent claim flag prevents duplicate sends if it falls in two.
  cron.schedule("*/15 * * * *", () => {
    void runStartingSoonReminderTick();
    // Push fires alongside the email in the same tick window so the user
    // gets both channels at the ~same moment. Distinct claim flag keeps
    // the two channels independent — see runStartingSoonPushTick.
    void runStartingSoonPushTick();
  });
  // First-run tick a few seconds after boot. If the server restarted mid-window
  // for an upcoming appointment, this catches it instead of waiting up to 15 min.
  setTimeout(() => {
    void runStartingSoonReminderTick();
    void runStartingSoonPushTick();
  }, 7_000);
  console.log("[email:starting-soon] cron scheduled (every 15 min)");
  console.log("[push:starting-soon] cron scheduled (every 15 min)");

  // Hourly housekeeping for expired password-reset tokens. Reset tokens live
  // for 30 minutes, so hourly is plenty — the goal is just to keep the table
  // tidy, not to enforce expiry (the redeem path already does that).
  cron.schedule("17 * * * *", () => {
    void runPasswordResetCleanupTick();
  });
  // Run a sweep shortly after boot too, so a freshly restarted server doesn't
  // wait up to an hour to clean rows that were already stale at startup.
  setTimeout(() => {
    void runPasswordResetCleanupTick();
  }, 10_000);
  console.log("[email:cleanup] password-reset cleanup scheduled (hourly)");

  // Daily DNS health alert at 09:15 UTC. Once-per-day cadence is enough to
  // catch overnight DNS drift the next morning, and well below DNS resolver
  // rate limits. We deliberately do *not* run a boot tick here — every
  // server restart would otherwise re-fire the alert (the in-memory
  // debounce resets with the process), so the cron-only schedule is what
  // enforces the "at most once per day" guarantee on its own.
  cron.schedule("15 9 * * *", () => {
    void runDnsHealthAlertTick();
  });
  console.log("[email:dns-alert] DNS health alert scheduled (daily 09:15 UTC)");

  // Hourly portal-sync stuck-events alert. Checks for any event that has been
  // in pending or failed state for more than 2 hours and emails the admin team.
  // The 6-hour in-memory cooldown prevents flooding if the portal stays down.
  // We deliberately skip a boot tick here — the same restart-resets-debounce
  // concern applies: a stuck queue at restart would fire immediately otherwise,
  // and if events are truly stuck the first scheduled tick (within 1 hour) will
  // catch it. The 2-hour threshold already provides plenty of buffer.
  cron.schedule("45 * * * *", () => {
    void runSyncStuckAlertTick();
  });
  console.log("[sync-alert] stuck-events alert scheduled (hourly)");

  // Daily prescription-expiry push reminder at 08:00 UTC. Finds prescriptions
  // whose expiryDate is within the next 3 days and whose expiryReminderSentAt
  // is NULL (not yet reminded). Each eligible prescription is marked as
  // reminded atomically before the push is sent so concurrent instances (or a
  // restart mid-tick) cannot double-deliver. We deliberately skip a boot tick
  // here — every restart would otherwise re-evaluate the same zero-notified
  // rows, and the daily schedule is tight enough to ensure timely delivery.
  cron.schedule("0 8 * * *", () => {
    void runPrescriptionExpiryReminderTick();
  });
  console.log("[push:prescription-expiry] expiry reminder cron scheduled (daily 08:00 UTC)");

  // Orphan-file cleanup — schedule read from system_settings at startup.
  // Default is weekly (Sundays 02:00 UTC). Admins can change the cadence
  // from the Storage panel; changes take effect immediately via
  // rescheduleOrphanCleanup() without a server restart.
  // Boot tick deliberately skipped — the job is destructive and should only
  // fire on the scheduled cadence, not on every server restart.
  getOrphanCleanupSchedule().then((schedule) => {
    rescheduleOrphanCleanup(schedule);
  }).catch((err: unknown) => {
    const msg = err instanceof Error ? err.message : String(err);
    console.error("[orphan-cleanup] failed to read schedule at startup, defaulting to weekly:", msg);
    rescheduleOrphanCleanup("weekly");
  });

  // Daily storage snapshot at 03:00 UTC. Captures a point-in-time row of
  // (totalBytes, objectCount, byPrefix) into `storage_snapshots` so the
  // admin Storage panel can render 30/90-day growth trends. The insert is
  // idempotent (ON CONFLICT DO NOTHING on the unique snapshot_date), so a
  // restart or duplicate tick never creates double entries. Rows older than
  // 90 days are pruned after each successful capture.
  // Boot tick is deliberately skipped — we don't want every restart to
  // trigger a potentially expensive full-bucket scan.
  cron.schedule("0 3 * * *", () => {
    void runStorageSnapshotTick();
  }, { timezone: "UTC" });
  console.log("[storage-snapshot] daily snapshot scheduled (03:00 UTC)");
}

async function runStorageSnapshotTick(): Promise<void> {
  try {
    await captureStorageSnapshot();
    console.log("[storage-snapshot] daily snapshot captured");
  } catch (err: any) {
    console.error("[storage-snapshot] tick error:", err?.message || err);
  }
}
