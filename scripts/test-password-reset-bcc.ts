// Security regression test: password-reset emails MUST NOT be CC'd or BCC'd
// to operational/admin inboxes, because they carry a live single-use auth
// token. Run with: npx tsx scripts/test-password-reset-bcc.ts
//
// This test runs without SMTP configured: sendMail then takes the dry-run
// branch and logs the recipients. We capture that log and assert.

import { ADMIN_BCC, sendMail } from "../server/email/mailer";
import { notifyPasswordReset } from "../server/email/notifications";

const originalLog = console.log;
const originalSmtp = {
  host: process.env.SMTP_HOST,
  user: process.env.SMTP_USER,
  pass: process.env.SMTP_PASS,
};

async function captureLogs(fn: () => Promise<unknown>): Promise<string[]> {
  const lines: string[] = [];
  console.log = (...args: unknown[]) => {
    lines.push(args.map((a) => String(a)).join(" "));
  };
  try {
    await fn();
  } finally {
    console.log = originalLog;
  }
  return lines;
}

function assert(cond: boolean, msg: string): void {
  if (!cond) {
    console.error("FAIL:", msg);
    process.exitCode = 1;
  } else {
    console.log("PASS:", msg);
  }
}

async function main() {
  // Force dry-run by clearing SMTP env for this process only.
  delete process.env.SMTP_HOST;
  delete process.env.SMTP_USER;
  delete process.env.SMTP_PASS;

  // 1) Password reset MUST NOT be BCC'd to admins.
  const resetLogs = await captureLogs(() =>
    notifyPasswordReset({
      to: "victim@example.com",
      fullName: "Victim User",
      resetUrl: "https://imperfectly.co/reset-password?token=FAKE_TOKEN",
      expiresInMinutes: 30,
    }),
  );
  const resetLine = resetLogs.find((l) => l.includes("[email:noop]")) ?? "";
  assert(
    resetLine.includes("to=victim@example.com"),
    "password reset goes to the user only",
  );
  for (const admin of ADMIN_BCC) {
    assert(
      !resetLine.includes(admin),
      `password reset is NOT copied to admin BCC (${admin})`,
    );
  }
  assert(
    /bcc=\s*$/.test(resetLine) || resetLine.includes("bcc="),
    "password reset BCC list is empty",
  );
  // Stricter: bcc value should be empty.
  const bccPart = resetLine.split("bcc=")[1] ?? "";
  assert(bccPart.trim() === "", `password reset BCC is empty, got: "${bccPart.trim()}"`);

  // 2) Control: a regular sendMail call (no suppressAdminBcc) MUST still BCC
  //    admins, so we know we didn't accidentally disable it globally.
  const otherLogs = await captureLogs(() =>
    sendMail({
      to: "someone@example.com",
      subject: "Operational notice",
      html: "<p>hi</p>",
    }),
  );
  const otherLine = otherLogs.find((l) => l.includes("[email:noop]")) ?? "";
  assert(
    ADMIN_BCC.every((a) => otherLine.includes(a)),
    "non-sensitive sendMail still BCCs admins (control)",
  );

  // Restore env (purely cosmetic for this script's lifetime).
  if (originalSmtp.host) process.env.SMTP_HOST = originalSmtp.host;
  if (originalSmtp.user) process.env.SMTP_USER = originalSmtp.user;
  if (originalSmtp.pass) process.env.SMTP_PASS = originalSmtp.pass;

  if (process.exitCode === 1) {
    console.error("\nOne or more assertions failed.");
    process.exit(1);
  }
  console.log("\nAll password-reset BCC assertions passed.");
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
