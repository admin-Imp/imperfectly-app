/**
 * backupScheduler.ts
 *
 * Registers a node-cron job that runs a full pg_dump backup on a configurable
 * cadence (default: every hour). On failure, sends an alert email to the admin
 * team. Skips silently when cloud storage is not configured.
 */

import cron from "node-cron";
import { runBackup, listBackups, BACKUP_INTERVAL_HOURS, BACKUP_RETENTION_DAYS } from "./dbBackup";
import { isCloudEnabled } from "./objectStorage";
import { sendMail, ADMIN_BCC } from "../email/mailer";

// Build a cron expression that fires every N hours on the hour.
// For N=1 → "0 * * * *" (every hour)
// For N=6 → "0 [star]/6 * * *" (every 6 hours — [star] = asterisk)
function buildCronExpression(intervalHours: number): string {
  const h = Math.max(1, Math.round(intervalHours));
  if (h === 1) return "0 * * * *";
  return `0 */${h} * * *`;
}

/** Send an alert email to the admin team when a scheduled backup fails. */
async function sendBackupFailureAlert(error: Error): Promise<void> {
  try {
    const subject = `[Imperfectly] Scheduled DB Backup Failed`;
    const html = `<!DOCTYPE html><html>
<head><meta charset="UTF-8"/></head>
<body style="font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,sans-serif;background:#f5f5f5;padding:24px;">
<div style="max-width:520px;margin:0 auto;background:#fff;border-radius:16px;overflow:hidden;box-shadow:0 2px 12px rgba(0,0,0,.07);">
  <div style="background:#D32F2F;padding:24px 28px;">
    <h1 style="margin:0;color:#fff;font-size:20px;font-weight:700;">⚠ Database Backup Failed</h1>
  </div>
  <div style="padding:24px 28px;">
    <p style="color:#374151;font-size:14px;line-height:1.6;margin-top:0;">
      The scheduled database backup for <strong>Imperfectly</strong> failed at
      <strong>${new Date().toUTCString()}</strong>.
    </p>
    <div style="background:#FFF5F5;border-left:4px solid #D32F2F;border-radius:6px;padding:14px 16px;margin:16px 0;">
      <code style="font-size:12px;color:#B71C1C;word-break:break-all;">${error.message}</code>
    </div>
    <p style="color:#6b7280;font-size:13px;line-height:1.6;">
      Please check the server logs and verify that the S3 credentials and database connection are correct.
      You can also trigger a manual backup from the admin panel → <strong>Backups</strong> tab.
    </p>
  </div>
  <div style="background:#f9fafb;padding:14px 28px;border-top:1px solid #f0f0f0;text-align:center;">
    <p style="margin:0;font-size:12px;color:#9ca3af;">Sent by <strong style="color:#FF6B22;">Imperfectly</strong> admin alerts</p>
  </div>
</div>
</body></html>`;

    const text = `Database Backup Failed\n\nTime: ${new Date().toUTCString()}\nError: ${error.message}\n\nPlease check the server logs and verify S3 credentials and database connection.`;

    await sendMail({
      to: ADMIN_BCC[0] ?? "admin@imperfectly.co",
      bcc: ADMIN_BCC.slice(1),
      subject,
      html,
      text,
      suppressAdminBcc: true,
    });
  } catch (alertErr: any) {
    console.error("[backup] Failed to send failure alert email:", alertErr?.message ?? alertErr);
  }
}

/** Format bytes into a human-readable size string (B / KB / MB). */
function formatSize(bytes: number): string {
  if (bytes >= 1024 * 1024) return `${(bytes / 1024 / 1024).toFixed(2)} MB`;
  if (bytes >= 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${bytes} B`;
}

/** Format a Date as a readable UTC string, e.g. "2026-05-20 08:00 UTC". */
function formatUtc(d: Date): string {
  return d.toISOString().replace("T", " ").slice(0, 16) + " UTC";
}

/**
 * Compute the exact next UTC fire time for a "0 star/N * * *" cron expression.
 * Valid fire hours are 0, N, 2N, ... (wrapping at 24). If `now` lands exactly
 * on a boundary minute, the NEXT boundary is returned so the email always
 * shows a future time.
 */
function nextCronFireTime(intervalHours: number, now: Date): Date {
  const h = Math.max(1, Math.round(intervalHours));
  const nowHour = now.getUTCHours();
  const nowMin = now.getUTCMinutes();
  const nowSec = now.getUTCSeconds();

  // Find the next boundary: smallest multiple of h that is strictly > now.
  // E.g. h=6, nowHour=8 → currentSlot=1 (0..6), nextBoundaryHour=12
  const pastExactBoundary = nowMin === 0 && nowSec === 0 && nowHour % h === 0;
  const currentSlot = Math.floor(nowHour / h);
  const nextSlotStart = pastExactBoundary
    ? (currentSlot + 1) * h   // exactly on a boundary → jump to the one after
    : (currentSlot + 1) * h;  // normal case: next slot start

  const nextHour = nextSlotStart % 24;
  const daysAhead = nextSlotStart >= 24 ? 1 : 0;

  const next = new Date(Date.UTC(
    now.getUTCFullYear(),
    now.getUTCMonth(),
    now.getUTCDate() + daysAhead,
    nextHour,
    0,
    0,
    0,
  ));
  return next;
}

/**
 * Send a daily backup health summary to the admin team.
 * Styled green (success) when the last backup ran within 25 hours;
 * orange/warning otherwise or when no backups exist at all.
 */
async function sendDailyBackupSummary(): Promise<void> {
  try {
    // Fetch all retained backups — theoretical max is 24 * BACKUP_RETENTION_DAYS
    // (e.g. 720 for hourly/30-day). Use a ceiling well above that so the count
    // is never silently truncated.
    const fetchLimit = Math.max(10_000, 24 * BACKUP_RETENTION_DAYS + 100);
    const backups = await listBackups(fetchLimit);
    const now = new Date();

    const latest = backups[0] ?? null;
    const ageHours = latest
      ? (now.getTime() - latest.lastModified.getTime()) / 3600_000
      : Infinity;
    const isWarning = ageHours > 25;

    const headerBg = isWarning ? "#E65100" : "#1B5E20";
    const statusIcon = isWarning ? "⚠" : "✅";
    const statusLabel = isWarning ? "Warning" : "Healthy";
    const bannerText = isWarning
      ? `No backup in the last 25 hours — last backup was ${ageHours === Infinity ? "never" : `${Math.round(ageHours)}h ago`}.`
      : `Backups are running normally.`;

    const lastBackupLine = latest
      ? `${formatUtc(latest.lastModified)} (${Math.round(ageHours)}h ago) — ${formatSize(latest.size)}`
      : "No backups found";

    const nextBackupAt = nextCronFireTime(BACKUP_INTERVAL_HOURS, now);

    const retentionCount = backups.length;

    const subject = `[Imperfectly] ${statusIcon} Daily Backup Summary — ${statusLabel}`;

    const html = `<!DOCTYPE html><html>
<head><meta charset="UTF-8"/></head>
<body style="font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,sans-serif;background:#f5f5f5;padding:24px;">
<div style="max-width:520px;margin:0 auto;background:#fff;border-radius:16px;overflow:hidden;box-shadow:0 2px 12px rgba(0,0,0,.07);">
  <div style="background:${headerBg};padding:24px 28px;">
    <h1 style="margin:0;color:#fff;font-size:20px;font-weight:700;">${statusIcon} Daily Backup Summary</h1>
    <p style="margin:6px 0 0;color:rgba(255,255,255,.85);font-size:13px;">${bannerText}</p>
  </div>
  <div style="padding:24px 28px;">
    <table style="width:100%;border-collapse:collapse;font-size:14px;color:#374151;">
      <tr style="border-bottom:1px solid #f0f0f0;">
        <td style="padding:10px 0;font-weight:600;width:46%;">Last backup</td>
        <td style="padding:10px 0;color:#111827;">${lastBackupLine}</td>
      </tr>
      <tr style="border-bottom:1px solid #f0f0f0;">
        <td style="padding:10px 0;font-weight:600;">Backups retained</td>
        <td style="padding:10px 0;color:#111827;">${retentionCount} file(s) (${BACKUP_RETENTION_DAYS}-day window)</td>
      </tr>
      <tr>
        <td style="padding:10px 0;font-weight:600;">Next backup (approx)</td>
        <td style="padding:10px 0;color:#111827;">${formatUtc(nextBackupAt)}</td>
      </tr>
    </table>
    ${isWarning ? `
    <div style="background:#FFF3E0;border-left:4px solid #E65100;border-radius:6px;padding:14px 16px;margin-top:20px;">
      <p style="margin:0;font-size:13px;color:#BF360C;line-height:1.6;">
        Please check the server logs and verify the backup scheduler is running correctly.
        You can trigger a manual backup from the admin panel → <strong>Backups</strong> tab.
      </p>
    </div>` : ""}
  </div>
  <div style="background:#f9fafb;padding:14px 28px;border-top:1px solid #f0f0f0;text-align:center;">
    <p style="margin:0;font-size:12px;color:#9ca3af;">Sent daily at 08:00 UTC by <strong style="color:#FF6B22;">Imperfectly</strong> admin alerts</p>
  </div>
</div>
</body></html>`;

    const text = [
      `Daily Backup Summary — ${statusLabel}`,
      ``,
      `Status: ${bannerText}`,
      `Last backup: ${lastBackupLine}`,
      `Backups retained: ${retentionCount} file(s) (${BACKUP_RETENTION_DAYS}-day window)`,
      `Next backup (approx): ${formatUtc(nextBackupAt)}`,
      ``,
      `To view or manage backups, open the admin panel → Backups tab.`,
    ].join("\n");

    await sendMail({
      to: ADMIN_BCC[0] ?? "admin@imperfectly.co",
      bcc: ADMIN_BCC.slice(1),
      subject,
      html,
      text,
      suppressAdminBcc: true,
    });
  } catch (summaryErr: any) {
    console.error("[backup] Failed to send daily summary email:", summaryErr?.message ?? summaryErr);
  }
}

/**
 * Start the backup scheduler. Registers a cron job that fires every
 * BACKUP_INTERVAL_HOURS hours. Returns immediately; the cron task runs in the
 * background.
 *
 * Skips silently when cloud storage is not configured.
 */
export function startBackupScheduler(): void {
  if (!isCloudEnabled) {
    console.log("[backup] Cloud storage not configured — backup scheduler disabled");
    return;
  }

  const expr = buildCronExpression(BACKUP_INTERVAL_HOURS);
  console.log(
    `[backup] Scheduler started (every ${BACKUP_INTERVAL_HOURS}h, cron="${expr}", retention=${process.env.BACKUP_RETENTION_DAYS ?? 30} days)`,
  );

  cron.schedule(expr, async () => {
    console.log("[backup] Scheduled backup starting…");
    try {
      const result = await runBackup();
      console.log(
        `[backup] Scheduled backup complete — ${(result.size / 1024 / 1024).toFixed(2)} MB, pruned ${result.pruned} old file(s)`,
      );
    } catch (err: any) {
      const error = err instanceof Error ? err : new Error(String(err));
      console.error("[backup] Scheduled backup FAILED:", error.message);
      await sendBackupFailureAlert(error);
    }
  });

  // Daily health summary — fires every day at 08:00 UTC.
  cron.schedule("0 8 * * *", async () => {
    console.log("[backup] Sending daily backup health summary…");
    await sendDailyBackupSummary();
  }, { timezone: "UTC" });

  console.log("[backup] Daily health summary scheduled at 08:00 UTC");
}
