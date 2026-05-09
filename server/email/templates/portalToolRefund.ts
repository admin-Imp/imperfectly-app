import { layout, escapeHtml, textWrap, detailsTable, BRAND } from "./layout";

export type PortalToolRefundPayload = {
  patientName: string;
  patientEmail: string;
  toolName: string;
  amountRefunded: number;
  newBalance: number;
};

function formatINR(paise: number): string {
  const inr = paise / 100;
  try {
    return new Intl.NumberFormat("en-IN", {
      style: "currency",
      currency: "INR",
      maximumFractionDigits: 0,
    }).format(inr);
  } catch {
    return `₹${inr.toFixed(0)}`;
  }
}

export function portalToolRefundPatient(p: PortalToolRefundPayload) {
  const subject = `Your refund for ${p.toolName} has been processed`;
  const rows = [
    { label: "Tool", value: p.toolName },
    { label: "Refund Amount", value: formatINR(p.amountRefunded) },
    { label: "Updated Wallet Balance", value: formatINR(p.newBalance) },
  ];
  const html = layout(
    `
    <h1 style="margin:0 0 8px;font-size:22px;font-weight:700;">Refund processed ✅</h1>
    <p style="margin:0 0 12px;color:${BRAND.muted};">
      Hi ${escapeHtml(p.patientName.split(" ")[0])}, your refund for <strong>${escapeHtml(p.toolName)}</strong> has been issued.
      The amount has been credited back to your Imperfectly wallet and is available immediately.
    </p>
    ${detailsTable(rows)}
    <p style="margin:8px 0 0;color:${BRAND.muted};font-size:13px;">
      If you have any questions about this refund, please contact us at
      <a href="mailto:${BRAND.contactEmail}" style="color:${BRAND.primary};text-decoration:none;">${BRAND.contactEmail}</a>.
    </p>
    `,
    {
      preheader: `${formatINR(p.amountRefunded)} refunded to your Imperfectly wallet`,
    },
  );
  const text = textWrap([
    `Refund processed`,
    ``,
    `Hi ${p.patientName}, your refund for "${p.toolName}" has been processed.`,
    ``,
    ...rows.map((r) => `${r.label}: ${r.value}`),
    ``,
    `If you have questions, contact us at ${BRAND.contactEmail}.`,
  ]);
  return { subject, html, text };
}
