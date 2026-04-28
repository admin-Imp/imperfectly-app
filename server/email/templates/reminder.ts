import { layout, escapeHtml, textWrap, detailsTable, BRAND } from "./layout";
import { getAppBaseUrl, getAppOpenUrl } from "../mailer";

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
  // For online sessions, the join URL surfaced in the "starting soon" reminder
  // as a prominent CTA. Optional — in-person/offline appointments won't have one.
  meetingLink?: string | null;
  notes?: string | null;
};

// "Online" mode covers various spellings (Online, online, Video, Tele-consult, etc.)
// In practice patients only need the join button when there's a link to click,
// so we gate the CTA on `meetingLink` being present rather than the mode string.
function hasJoinLink(p: ReminderPayload): boolean {
  return typeof p.meetingLink === "string" && p.meetingLink.trim().length > 0;
}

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
  const cta = getAppOpenUrl("/");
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
      Tip: find a quiet, well-lit space and join a few minutes early. We've attached a calendar invite (.ics) again
      in case you'd like to add it now. If you need to reschedule, contact us at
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
    `A calendar invite (.ics) is attached — open it to add this appointment to your calendar.`,
    `Open app: ${cta}`,
  ]);
  return { subject, html, text };
}

export function reminderExpert(p: ReminderPayload) {
  const cta = getAppOpenUrl("/(expert)/appointments");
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
    <p style="margin:16px 0 0;color:${BRAND.muted};font-size:13px;">
      A calendar invite (.ics) is attached — open it to keep this session on your calendar.
    </p>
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
    ``,
    `A calendar invite (.ics) is attached — open it to keep this session on your calendar.`,
  ]);
  return { subject, html, text };
}

// ─────────────────────────────────────────────────────────────────────────────
// "Starting soon" reminder (~1 hour before the session). This is the second
// nudge after the 24h reminder and is tracked independently via the
// `startingSoonReminderSent` flag, so it always fires once even if the 24h
// reminder also fired earlier.
// ─────────────────────────────────────────────────────────────────────────────

export function reminderStartingSoonPatient(p: ReminderPayload) {
  // For online sessions with a join link, the primary CTA is the meeting link
  // itself — it's the single most useful thing in the email and we want it
  // unmissable. Falls back to "Open the App" when no link is available.
  const joinLink = hasJoinLink(p) ? p.meetingLink!.trim() : null;
  const fallbackCta = getAppOpenUrl("/");
  const subject = `Starting soon: your session at ${p.appointmentTime}`;
  const html = layout(
    `
    <h1 style="margin:0 0 8px;font-size:22px;font-weight:700;">Starting in about 1 hour ⏳</h1>
    <p style="margin:0 0 12px;color:${BRAND.muted};">
      Hi ${escapeHtml(p.patientName.split(" ")[0])}, your session with
      <strong style="color:${BRAND.text};">${escapeHtml(p.expertName)}</strong> starts in roughly 1 hour.
      ${joinLink ? `When you're ready, tap <strong style="color:${BRAND.text};">Join Now</strong> below.` : ""}
    </p>
    ${detailsTable(commonRows(p))}
    ${p.notes ? `<p style="margin:8px 0 0;color:${BRAND.muted};font-size:13px;"><strong>Your notes:</strong> ${escapeHtml(p.notes)}</p>` : ""}
    <p style="margin:16px 0 0;color:${BRAND.muted};font-size:13px;">
      Tip: join a couple of minutes early so you're settled in. A calendar invite (.ics) is attached again
      for your reference. If something has come up, please contact us at
      <a href="mailto:${BRAND.contactEmail}" style="color:${BRAND.primary};">${BRAND.contactEmail}</a>.
    </p>
    `,
    {
      preheader: joinLink
        ? `Your session with ${p.expertName} starts in ~1 hour — tap to join`
        : `Your session with ${p.expertName} starts in ~1 hour`,
      ctaLabel: joinLink ? "Join Now" : "Open the App",
      ctaHref: joinLink ?? fallbackCta,
    },
  );
  const text = textWrap([
    `Starting soon — session in about 1 hour`,
    ``,
    `Hi ${p.patientName}, your session with ${p.expertName} is about to start.`,
    ``,
    ...commonRows(p).map((r) => `${r.label}: ${r.value}`),
    ``,
    p.notes ? `Notes: ${p.notes}` : "",
    `A calendar invite (.ics) is attached.`,
    joinLink ? `Join now: ${joinLink}` : `Open app: ${fallbackCta}`,
  ]);
  return { subject, html, text };
}

export function reminderStartingSoonExpert(p: ReminderPayload) {
  const joinLink = hasJoinLink(p) ? p.meetingLink!.trim() : null;
  const fallbackCta = getAppOpenUrl("/(expert)/appointments");
  const subject = `Starting soon: ${p.patientName} at ${p.appointmentTime}`;
  const html = layout(
    `
    <h1 style="margin:0 0 8px;font-size:22px;font-weight:700;">Patient session in ~1 hour ⏳</h1>
    <p style="margin:0 0 12px;color:${BRAND.muted};">
      Hi Dr. ${escapeHtml(p.expertName.replace(/^Dr\.?\s*/, ""))}, your session with
      <strong style="color:${BRAND.text};">${escapeHtml(p.patientName)}</strong> begins in about 1 hour.
    </p>
    ${detailsTable([
      { label: "Booking ID", value: `#${p.bookingId}` },
      { label: "Patient", value: `${p.patientName} <${p.patientEmail}>` },
      { label: "Item", value: p.itemName },
      { label: "Date", value: p.appointmentDate },
      { label: "Time", value: p.appointmentTime },
      { label: "Mode", value: p.mode },
    ])}
    ${joinLink ? `<p style="margin:12px 0 0;color:${BRAND.muted};font-size:13px;">Use the same join link you shared with the patient — the button below opens it.</p>` : ""}
    ${p.notes ? `<p style="margin:8px 0 0;color:${BRAND.muted};font-size:13px;"><strong>Patient notes:</strong> ${escapeHtml(p.notes)}</p>` : ""}
    <p style="margin:12px 0 0;color:${BRAND.muted};font-size:13px;">
      A calendar invite (.ics) is attached.
    </p>
    `,
    {
      preheader: joinLink
        ? `Session with ${p.patientName} starts in ~1 hour — tap to join`
        : `Session with ${p.patientName} starts in ~1 hour`,
      ctaLabel: joinLink ? "Join Now" : "Open Expert Dashboard",
      ctaHref: joinLink ?? fallbackCta,
    },
  );
  const text = textWrap([
    `Starting soon — patient session in about 1 hour`,
    `Patient: ${p.patientName} <${p.patientEmail}>`,
    `Item: ${p.itemName}`,
    `Date: ${p.appointmentDate} ${p.appointmentTime}`,
    `Mode: ${p.mode}`,
    p.notes ? `Notes: ${p.notes}` : "",
    `A calendar invite (.ics) is attached.`,
    joinLink ? `Join now: ${joinLink}` : `Open dashboard: ${fallbackCta}`,
  ]);
  return { subject, html, text };
}
