import { layout, escapeHtml, BRAND, textWrap } from "./layout";
import type { DnsCheck } from "../dnsHealth";

// Email body for the daily DNS-drift alert. The cron in `cron.ts` only calls
// this when at least one check has gone red, so this template assumes the
// failed list is non-empty. We still render the passing list below so the
// admin can see at a glance what's still healthy.
export function dnsHealthAlert(args: {
  domain: string;
  checkedAt: string;
  failed: DnsCheck[];
  passed: DnsCheck[];
}): { subject: string; html: string; text: string } {
  const { domain, checkedAt, failed, passed } = args;
  const failedCount = failed.length;
  const subject = `[Imperfectly] ${failedCount} email DNS record${failedCount === 1 ? "" : "s"} failing for ${domain}`;

  const failedRows = failed
    .map(
      (c) => `
        <tr>
          <td style="padding:12px 14px;background:#FEF2F2;border-bottom:1px solid #FECACA;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Helvetica,Arial,sans-serif;vertical-align:top;">
            <div style="font-weight:600;color:#991B1B;font-size:14px;">${escapeHtml(c.label)}</div>
            <div style="color:${BRAND.muted};font-size:12px;margin-top:2px;">${escapeHtml(c.type)} · ${escapeHtml(c.name)}</div>
            ${c.detail ? `<div style="color:#7F1D1D;font-size:12px;margin-top:6px;font-style:italic;">${escapeHtml(c.detail)}</div>` : ""}
            <div style="margin-top:8px;padding:8px 10px;background:#ffffff;border:1px solid #FECACA;border-radius:6px;font-family:ui-monospace,SFMono-Regular,Menlo,Monaco,Consolas,monospace;font-size:12px;color:${BRAND.text};word-break:break-all;">${escapeHtml(c.value)}</div>
          </td>
        </tr>`,
    )
    .join("");

  const passedRows = passed
    .map(
      (c) => `
        <tr>
          <td style="padding:10px 14px;background:#FFFFFF;border-bottom:1px solid ${BRAND.border};font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Helvetica,Arial,sans-serif;vertical-align:top;">
            <div style="color:${BRAND.text};font-size:13px;"><span style="color:#15803D;font-weight:600;">✓</span> ${escapeHtml(c.label)}</div>
            <div style="color:${BRAND.muted};font-size:12px;margin-top:2px;font-family:ui-monospace,SFMono-Regular,Menlo,Monaco,Consolas,monospace;word-break:break-all;">${escapeHtml(c.value)}</div>
          </td>
        </tr>`,
    )
    .join("");

  const body = `
    <h1 style="margin:0 0 8px;font-size:20px;color:${BRAND.text};font-weight:700;">Email DNS drift detected</h1>
    <p style="margin:0 0 16px;color:${BRAND.muted};font-size:14px;line-height:1.5;">
      The daily DNS health check for <strong style="color:${BRAND.text};">${escapeHtml(domain)}</strong>
      found ${failedCount} failing record${failedCount === 1 ? "" : "s"}. Outgoing mail may stop
      delivering if this isn't fixed.
    </p>

    <div style="margin:0 0 8px;font-size:13px;font-weight:600;color:#991B1B;text-transform:uppercase;letter-spacing:0.4px;">
      Failing (${failedCount})
    </div>
    <table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0"
      style="border:1px solid #FECACA;border-radius:10px;border-collapse:separate;overflow:hidden;margin:0 0 20px;">
      ${failedRows}
    </table>

    ${
      passed.length
        ? `
    <div style="margin:0 0 8px;font-size:13px;font-weight:600;color:#15803D;text-transform:uppercase;letter-spacing:0.4px;">
      Passing (${passed.length})
    </div>
    <table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0"
      style="border:1px solid ${BRAND.border};border-radius:10px;border-collapse:separate;overflow:hidden;margin:0 0 20px;">
      ${passedRows}
    </table>`
        : ""
    }

    <p style="margin:16px 0 0;color:${BRAND.muted};font-size:12px;line-height:1.5;">
      Checked at ${escapeHtml(checkedAt)} (UTC). To recheck or fix, open the
      Admin → Email DNS Health card. This alert is sent at most once per day
      while a record is failing.
    </p>
  `;

  const html = layout(body, {
    preheader: `${failedCount} email DNS record${failedCount === 1 ? "" : "s"} failing for ${domain}`,
  });

  const text = textWrap([
    `Email DNS drift detected for ${domain}`,
    `Checked at ${checkedAt}`,
    "",
    `Failing (${failedCount}):`,
    ...failed.map(
      (c) =>
        `  - [${c.type}] ${c.label} (${c.name})\n      value: ${c.value}${c.detail ? `\n      detail: ${c.detail}` : ""}`,
    ),
    "",
    passed.length ? `Passing (${passed.length}):` : "",
    ...passed.map((c) => `  - [${c.type}] ${c.label}: ${c.value}`),
  ]);

  return { subject, html, text };
}
