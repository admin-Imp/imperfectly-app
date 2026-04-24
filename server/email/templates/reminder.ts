import { layout, escapeHtml, textWrap, detailsTable, BRAND } from "./layout";
import { getAppBaseUrl } from "../mailer";

export type ReminderPayload = {
  bookingId: number | string;
  patientName: string;
  patientEmail: string;
  expertName: string;
  expertEmail?: string;
  itemName: string;
  appointmentDate: string;
  appointmentTime: string;
  mode: string;
  notes?: string | null;
};

function commonRows(p: ReminderPayload) {
  return [
    { label: "Booking ID", value: `#${p.bookingId}` },
    { label: "With", value: p.expertName },
    { label: "Date", value: p.appointmentDate },
    { label: "Time", value: p.appointmentTime },
    { label: "Mode", value: p.mode },
  ];
}

export function reminderPatient(p: ReminderPayload) {
  const cta = getAppBaseUrl();
  const subject = `Reminder: your session tomorrow at ${p.appointmentTime}`;
  const html = layout(
    `
    <h1 style="margin:0 0 8px;font-size:22px;font-weight:700;">See you tomorrow ⏰</h1>
    <p style="margin:0 0 12px;color:${BRAND.muted};">
      Hi ${escapeHtml(p.patientName.split(" ")[0])}, this is a friendly reminder that your session with
      <strong style="color:${BRAND.text};">${escapeHtml(p.expertName)}</strong> is coming up in about 24 hours.
    </p>
    ${detailsTable(commonRows(p))}
    ${p.notes ? `<p style="margin:8px 0 0;color:${BRAND.muted};font-size:13px;"><strong>Your notes:</strong> ${escapeHtml(p.notes)}</p>` : ""}
    <p style="margin:16px 0 0;color:${BRAND.muted};font-size:13px;">
      Tip: find a quiet, well-lit space and join a few minutes early. If you need to reschedule, contact us at
      <a href="mailto:${BRAND.contactEmail}" style="color:${BRAND.primary};">${BRAND.contactEmail}</a>.
    </p>
    `,
    {
      preheader: `Your session with ${p.expertName} is in 24 hours`,
      ctaLabel: "Open the App",
      ctaHref: cta,
    },
  );
  const text = textWrap([
    `Reminder — session tomorrow`,
    ``,
    `Hi ${p.patientName}, this is a reminder for your session with ${p.expertName}.`,
    ``,
    ...commonRows(p).map((r) => `${r.label}: ${r.value}`),
    ``,
    p.notes ? `Notes: ${p.notes}` : "",
    `Open app: ${cta}`,
  ]);
  return { subject, html, text };
}

export function reminderExpert(p: ReminderPayload) {
  const cta = getAppBaseUrl();
  const subject = `Reminder: ${p.patientName} tomorrow at ${p.appointmentTime}`;
  const html = layout(
    `
    <h1 style="margin:0 0 8px;font-size:22px;font-weight:700;">Upcoming patient session ⏰</h1>
    <p style="margin:0 0 12px;color:${BRAND.muted};">
      Hi Dr. ${escapeHtml(p.expertName.replace(/^Dr\.?\s*/, ""))}, this is a reminder for your upcoming session.
    </p>
    ${detailsTable([
      { label: "Booking ID", value: `#${p.bookingId}` },
      { label: "Patient", value: `${p.patientName} <${p.patientEmail}>` },
      { label: "Item", value: p.itemName },
      { label: "Date", value: p.appointmentDate },
      { label: "Time", value: p.appointmentTime },
      { label: "Mode", value: p.mode },
    ])}
    ${p.notes ? `<p style="margin:8px 0 0;color:${BRAND.muted};font-size:13px;"><strong>Patient notes:</strong> ${escapeHtml(p.notes)}</p>` : ""}
    `,
    {
      preheader: `Reminder: session with ${p.patientName}`,
      ctaLabel: "Open Expert Dashboard",
      ctaHref: cta,
    },
  );
  const text = textWrap([
    `Reminder — patient session tomorrow`,
    `Patient: ${p.patientName} <${p.patientEmail}>`,
    `Item: ${p.itemName}`,
    `Date: ${p.appointmentDate} ${p.appointmentTime}`,
    `Mode: ${p.mode}`,
    p.notes ? `Notes: ${p.notes}` : "",
  ]);
  return { subject, html, text };
}
