import { layout, escapeHtml, textWrap, detailsTable, BRAND } from "./layout";
import { getAppBaseUrl, getAppOpenUrl } from "../mailer";

export type WalletRechargePayload = {
  patientName: string;
  patientEmail: string;
  // Both monetary fields are in PAISE (1 INR = 100 paise) to match the
  // wallet/Razorpay pipeline. formatINR converts for display.
  amount: number; // in paise
  newBalance: number; // in paise
  transactionId?: string; // razorpay payment id or internal tx id
  orderId?: string;
  paymentMethod?: "razorpay" | "wallet";
};

function formatINR(paise: number): string {
  const inr = paise / 100;
  try {
    return new Intl.NumberFormat("en-IN", { style: "currency", currency: "INR", maximumFractionDigits: 0 }).format(inr);
  } catch {
    return `₹${inr.toFixed(0)}`;
  }
}

export function walletRechargePatient(p: WalletRechargePayload) {
  const cta = getAppOpenUrl("/wallet");
  const subject = `Wallet recharged: ${formatINR(p.amount)} added`;
  const rows = [
    { label: "Amount Added", value: formatINR(p.amount) },
    { label: "New Wallet Balance", value: formatINR(p.newBalance) },
    { label: "Payment Method", value: p.paymentMethod === "razorpay" ? "Razorpay" : "Imperfectly Wallet" },
    ...(p.transactionId ? [{ label: "Transaction ID", value: p.transactionId }] : []),
    ...(p.orderId ? [{ label: "Order ID", value: p.orderId }] : []),
  ];
  const html = layout(
    `
    <h1 style="margin:0 0 8px;font-size:22px;font-weight:700;">Wallet recharged 💰</h1>
    <p style="margin:0 0 12px;color:${BRAND.muted};">
      Hi ${escapeHtml(p.patientName.split(" ")[0])}, your wallet top-up was successful.
      You can use this balance to book sessions with our experts.
    </p>
    ${detailsTable(rows)}
    <p style="margin:8px 0 0;color:${BRAND.muted};font-size:13px;">
      This receipt is for your records. Please keep the transaction ID handy if you need support.
    </p>
    `,
    {
      preheader: `${formatINR(p.amount)} added to your Imperfectly wallet`,
      ctaLabel: "Open Wallet",
      ctaHref: cta,
    },
  );
  const text = textWrap([
    `Wallet recharged`,
    ``,
    `Hi ${p.patientName}, ${formatINR(p.amount)} was added to your Imperfectly wallet.`,
    ``,
    ...rows.map((r) => `${r.label}: ${r.value}`),
    ``,
    `Open app: ${cta}`,
  ]);
  return { subject, html, text };
}

export function walletRechargeAdmin(p: WalletRechargePayload) {
  const subject = `[Ops] Wallet recharge ${formatINR(p.amount)} — ${p.patientName}`;
  const rows = [
    { label: "Patient", value: `${p.patientName} <${p.patientEmail}>` },
    { label: "Amount", value: formatINR(p.amount) },
    { label: "New Balance", value: formatINR(p.newBalance) },
    { label: "Payment Method", value: p.paymentMethod === "razorpay" ? "Razorpay" : "Wallet" },
    ...(p.transactionId ? [{ label: "Transaction ID", value: p.transactionId }] : []),
    ...(p.orderId ? [{ label: "Order ID", value: p.orderId }] : []),
  ];
  const html = layout(
    `
    <h2 style="margin:0 0 12px;font-size:20px;font-weight:700;">Wallet recharge</h2>
    ${detailsTable(rows)}
    `,
    { preheader: `${p.patientName} recharged ${formatINR(p.amount)}` },
  );
  const text = textWrap([`Wallet recharge`, ...rows.map((r) => `${r.label}: ${r.value}`)]);
  return { subject, html, text };
}
