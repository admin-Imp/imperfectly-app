/**
 * backupScheduler.ts
 *
 * Registers a node-cron job that runs a full pg_dump backup on a configurable
 * cadence (default: every hour). On failure, sends an alert email to the admin
 * team. Skips silently when cloud storage is not configured.
 */

import cron from "node-cron";
import { runBackup, BACKUP_INTERVAL_HOURS } from "./dbBackup";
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
}
