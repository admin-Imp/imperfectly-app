import { layout, escapeHtml, BRAND, ctaButton, textWrap } from "./layout";

export function syncStuckAlert(args: {
  pendingCount: number;
  failedCount: number;
  totalCount: number;
  adminSyncUrl: string;
  checkedAt: string;
}): { subject: string; html: string; text: string } {
  const { pendingCount, failedCount, totalCount, adminSyncUrl, checkedAt } = args;

  const subject = `[Imperfectly] ${totalCount} portal sync event${totalCount === 1 ? "" : "s"} stuck for >2 hours`;

  const rows: { label: string; value: string; highlight?: boolean }[] = [];
  if (pendingCount > 0) {
    rows.push({ label: "Pending (undelivered)", value: String(pendingCount), highlight: true });
  }
  if (failedCount > 0) {
    rows.push({ label: "Failed (exhausted retries)", value: String(failedCount), highlight: true });
  }

  const tableRows = rows
    .map(
      (r, i) => `
      <tr>
        <td style="padding:12px 16px;background:${i % 2 === 0 ? "#FAFAFA" : "#FFFFFF"};font-size:13px;color:${BRAND.muted};font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Helvetica,Arial,sans-serif;width:55%;border-bottom:1px solid ${BRAND.border};">
          ${escapeHtml(r.label)}
        </td>
        <td style="padding:12px 16px;background:${i % 2 === 0 ? "#FAFAFA" : "#FFFFFF"};font-size:14px;color:#991B1B;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Helvetica,Arial,sans-serif;font-weight:600;border-bottom:1px solid ${BRAND.border};">
          ${escapeHtml(r.value)}
        </td>
      </tr>`,
    )
    .join("");

  const body = `
    <h1 style="margin:0 0 8px;font-size:20px;color:${BRAND.text};font-weight:700;">Portal sync events stuck</h1>
    <p style="margin:0 0 16px;color:${BRAND.muted};font-size:14px;line-height:1.5;">
      <strong style="color:#991B1B;">${escapeHtml(String(totalCount))} event${totalCount === 1 ? "" : "s"}</strong>
      ha${totalCount === 1 ? "s" : "ve"} been in a non-delivered state for more than 2 hours.
      This usually means the portal is down or is rejecting events. Without action, the portal
      mirror will fall out of sync with the app.
    </p>

    <table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0"
      style="border:1px solid #FECACA;border-radius:10px;border-collapse:separate;overflow:hidden;margin:0 0 20px;">
      <tr>
        <td colspan="2" style="padding:10px 16px 8px;background:#FEF2F2;border-bottom:1px solid #FECACA;font-size:12px;font-weight:600;color:#991B1B;text-transform:uppercase;letter-spacing:0.4px;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Helvetica,Arial,sans-serif;">
          Stuck events breakdown
        </td>
      </tr>
      ${tableRows}
    </table>

    <p style="margin:0 0 4px;color:${BRAND.muted};font-size:13px;line-height:1.5;">
      Open the <strong>Admin → Portal Sync</strong> tab to inspect the queue, retry events manually,
      or investigate portal connectivity.
    </p>

    ${ctaButton(adminSyncUrl, "Open Portal Sync →")}

    <p style="margin:16px 0 0;color:${BRAND.muted};font-size:12px;line-height:1.5;">
      Checked at ${escapeHtml(checkedAt)}. This alert is sent at most once every 6 hours while events remain stuck.
    </p>
  `;

  const html = layout(body, {
    preheader: `${totalCount} portal sync event${totalCount === 1 ? "" : "s"} stuck for >2 hours`,
  });

  const text = textWrap([
    `Portal sync events stuck — ${totalCount} event${totalCount === 1 ? "" : "s"} undelivered for >2 hours`,
    "",
    pendingCount > 0 ? `  Pending (undelivered): ${pendingCount}` : "",
    failedCount > 0 ? `  Failed (exhausted retries): ${failedCount}` : "",
    "",
    `Open the Admin Portal Sync tab to review: ${adminSyncUrl}`,
    "",
    `Checked at ${checkedAt}. This alert fires at most once every 6 hours while events remain stuck.`,
  ]);

  return { subject, html, text };
}
