import { layout, escapeHtml, textWrap, detailsTable, BRAND } from "./layout";
import { getAppBaseUrl } from "../mailer";

export type BookingKind = "expert" | "service" | "package";

export type BookingPayload = {
  kind: BookingKind;
  bookingId: number | string;
  patientName: string;
  patientEmail: string;
  patientPhone?: string;
  expertName: string;
  expertEmail?: string;
  itemName: string; // e.g. doctor consultation type, service name, or package name
  appointmentDate: string;
  appointmentTime: string;
  mode: string;
  // Appointment status — "Join Now" CTA is only shown when Confirmed.
  status?: string | null;
  // For online sessions, the join URL surfaced in the "starting soon" reminder
  // as a prominent CTA. Optional — in-person/offline appointments won't have one.
  meetingLink?: string | null;
  notes?: string | null;
  // payment fields — all monetary values are in PAISE (1 INR = 100 paise),
  // matching the booking/payment pipeline. formatINR converts for display.
  paymentMethod?: "wallet" | "razorpay" | "free";
  amount?: number; // gross, in paise
  discount?: number; // in paise
  finalAmount?: number; // in paise
  transactionId?: string; // razorpay payment id or wallet tx id
};

function formatINR(paise?: number): string {
  if (paise === undefined || paise === null) return "—";
  const inr = paise / 100;
  try {
    return new Intl.NumberFormat("en-IN", { style: "currency", currency: "INR", maximumFractionDigits: 0 }).format(inr);
  } catch {
    return `₹${inr.toFixed(0)}`;
  }
}

function kindLabel(k: BookingKind): string {
  return k === "expert" ? "Expert Consultation" : k === "service" ? "Service Booking" : "Package Booking";
}

function commonRows(p: BookingPayload) {
  const rows: { label: string; value: string }[] = [
    { label: "Booking ID", value: `#${p.bookingId}` },
    { label: "Type", value: kindLabel(p.kind) },
    { label: p.kind === "expert" ? "Expert" : p.kind === "service" ? "Service" : "Package", value: p.itemName },
    { label: "Date", value: p.appointmentDate },
    { label: "Time", value: p.appointmentTime },
    { label: "Mode", value: p.mode },
  ];
  if (p.kind !== "expert" || p.expertName) {
    rows.splice(3, 0, { label: "With", value: p.expertName });
  }
  return rows;
}

function paymentRows(p: BookingPayload) {
  if (p.paymentMethod === "free" || !p.paymentMethod) return [];
  const rows: { label: string; value: string }[] = [];
  rows.push({ label: "Payment Method", value: p.paymentMethod === "wallet" ? "Imperfectly Wallet" : "Razorpay" });
  if (p.amount !== undefined) rows.push({ label: "Amount", value: formatINR(p.amount) });
  if (p.discount && p.discount > 0) rows.push({ label: "Discount", value: `− ${formatINR(p.discount)}` });
  if (p.finalAmount !== undefined) rows.push({ label: "Total Paid", value: formatINR(p.finalAmount) });
  if (p.transactionId) rows.push({ label: "Transaction ID", value: p.transactionId });
  return rows;
}

export function bookingPatient(p: BookingPayload) {
  const subject = `Your ${kindLabel(p.kind).toLowerCase()} is confirmed — #${p.bookingId}`;
  const isOnline = /online|video|audio|chat|phone/i.test(p.mode ?? "");
  const isConfirmed = p.status === "Confirmed";
  const meetCta = isConfirmed && p.meetingLink
    ? `<div style="margin:20px 0 0;text-align:center;">
        <a href="${escapeHtml(p.meetingLink)}" target="_blank"
           style="display:inline-block;padding:12px 28px;background-color:${BRAND.primary};color:#fff;text-decoration:none;border-radius:8px;font-weight:700;font-size:15px;">
          Join Now
        </a>
        <p style="margin:8px 0 0;color:${BRAND.muted};font-size:12px;">
          Your meeting link for this session. Save it or use it when the time comes.
        </p>
      </div>`
    : isOnline
      ? `<div style="margin:20px 0 0;padding:12px 16px;background-color:#E8F0FE;border-radius:8px;border-left:4px solid #1A73E8;">
          <p style="margin:0;font-size:13px;color:#1A73E8;font-weight:600;">Online session</p>
          <p style="margin:4px 0 0;font-size:12px;color:#444;">${isConfirmed ? "Your meeting link will be available in the app." : "Your meeting link will be shared once the expert confirms your appointment."}</p>
        </div>`
      : "";
  const html = layout(
    `
    <h1 style="margin:0 0 8px;font-size:22px;font-weight:700;">Booking confirmed ✅</h1>
    <p style="margin:0 0 12px;color:${BRAND.muted};">
      Hi ${escapeHtml(p.patientName.split(" ")[0])}, your ${escapeHtml(kindLabel(p.kind).toLowerCase())} with
      <strong style="color:${BRAND.text};">${escapeHtml(p.expertName)}</strong> is locked in.
    </p>
    ${detailsTable(commonRows(p))}
    ${paymentRows(p).length ? `<h3 style="margin:20px 0 8px;font-size:15px;color:${BRAND.text};">Payment receipt</h3>${detailsTable(paymentRows(p))}` : ""}
    ${p.notes ? `<p style="margin:8px 0 0;color:${BRAND.muted};font-size:13px;"><strong>Your notes:</strong> ${escapeHtml(p.notes)}</p>` : ""}
    ${meetCta}
    <p style="margin:16px 0 0;color:${BRAND.muted};font-size:13px;">
      We've attached a calendar invite (.ics) — tap it to add this appointment to Apple Calendar, Google Calendar,
      or Outlook so your phone reminds you on the day.
    </p>
    <p style="margin:8px 0 0;color:${BRAND.muted};font-size:13px;">
      We'll also send you a reminder 24 hours before your appointment. If you need to reschedule, please contact us at
      <a href="mailto:${BRAND.contactEmail}" style="color:${BRAND.primary};">${BRAND.contactEmail}</a>.
    </p>
    `,
    {
      preheader: `${kindLabel(p.kind)} confirmed for ${p.appointmentDate} at ${p.appointmentTime}`,
    },
  );
  const text = textWrap([
    `Booking confirmed (#${p.bookingId})`,
    ``,
    `Hi ${p.patientName}, your ${kindLabel(p.kind).toLowerCase()} with ${p.expertName} is confirmed.`,
    ``,
    ...commonRows(p).map((r) => `${r.label}: ${r.value}`),
    ``,
    ...(paymentRows(p).length ? ["Payment:", ...paymentRows(p).map((r) => `  ${r.label}: ${r.value}`), ""] : []),
    p.notes ? `Notes: ${p.notes}` : "",
    (isConfirmed && p.meetingLink) ? `\nJoin Now: ${p.meetingLink}` : (isOnline ? `\nThis is an online session.${isConfirmed ? " Your meeting link is available in the app." : " Your meeting link will be shared once the expert confirms."}` : ""),
    ``,
    `A calendar invite (.ics) is attached — tap it to add this appointment to your calendar.`,
  ]);
  return { subject, html, text };
}

export function bookingExpert(p: BookingPayload) {
  const subject = `New booking from ${p.patientName} — #${p.bookingId}`;
  const isOnline = /online|video|audio|chat|phone/i.test(p.mode ?? "");
  const isConfirmed = p.status === "Confirmed";
  const meetCta = isConfirmed && p.meetingLink
    ? `<div style="margin:20px 0 0;text-align:center;">
        <a href="${escapeHtml(p.meetingLink)}" target="_blank"
           style="display:inline-block;padding:12px 28px;background-color:${BRAND.primary};color:#fff;text-decoration:none;border-radius:8px;font-weight:700;font-size:15px;">
          Join Now
        </a>
        <p style="margin:8px 0 0;color:${BRAND.muted};font-size:12px;">
          Meeting link for this online session.
        </p>
      </div>`
    : isOnline
      ? `<div style="margin:20px 0 0;padding:12px 16px;background-color:#E8F0FE;border-radius:8px;border-left:4px solid #1A73E8;">
          <p style="margin:0;font-size:13px;color:#1A73E8;font-weight:600;">Online session</p>
          <p style="margin:4px 0 0;font-size:12px;color:#444;">${isConfirmed ? "Meeting link available in the app." : "Confirm this appointment to activate the meeting link."}</p>
        </div>`
      : "";
  const html = layout(
    `
    <h1 style="margin:0 0 8px;font-size:22px;font-weight:700;">New patient booking 🩺</h1>
    <p style="margin:0 0 12px;color:${BRAND.muted};">
      Hi Dr. ${escapeHtml(p.expertName.replace(/^Dr\.?\s*/, ""))}, you have a new ${escapeHtml(kindLabel(p.kind).toLowerCase())} booking.
    </p>
    ${detailsTable([
      { label: "Booking ID", value: `#${p.bookingId}` },
      { label: "Patient", value: p.patientName },
      { label: "Patient Email", value: p.patientEmail },
      ...(p.patientPhone ? [{ label: "Patient Phone", value: p.patientPhone }] : []),
      { label: "Type", value: kindLabel(p.kind) },
      { label: p.kind === "service" ? "Service" : p.kind === "package" ? "Package" : "Consultation", value: p.itemName },
      { label: "Date", value: p.appointmentDate },
      { label: "Time", value: p.appointmentTime },
      { label: "Mode", value: p.mode },
    ])}
    ${p.notes ? `<p style="margin:8px 0 0;color:${BRAND.muted};font-size:13px;"><strong>Patient notes:</strong> ${escapeHtml(p.notes)}</p>` : ""}
    ${meetCta}
    <p style="margin:16px 0 0;color:${BRAND.muted};font-size:13px;">
      A calendar invite (.ics) is attached — open it to add the session to your calendar.
    </p>
    `,
    {
      preheader: `${p.patientName} booked you on ${p.appointmentDate} at ${p.appointmentTime}`,
    },
  );
  const text = textWrap([
    `New patient booking (#${p.bookingId})`,
    `Patient: ${p.patientName} <${p.patientEmail}>`,
    p.patientPhone ? `Phone: ${p.patientPhone}` : "",
    `Type: ${kindLabel(p.kind)}`,
    `Item: ${p.itemName}`,
    `Date: ${p.appointmentDate} ${p.appointmentTime}`,
    `Mode: ${p.mode}`,
    p.notes ? `Notes: ${p.notes}` : "",
    (isConfirmed && p.meetingLink) ? `\nJoin Now: ${p.meetingLink}` : (isOnline ? `\nThis is an online session.${isConfirmed ? " Meeting link available in the app." : " Confirm this appointment to activate the meeting link."}` : ""),
    ``,
    `A calendar invite (.ics) is attached — open it to add the session to your calendar.`,
  ]);
  return { subject, html, text };
}

// Patient/expert "rescheduled" emails. Same shape as the confirmation emails
// but with copy that flags the change and references the attached updated
// calendar invite. We don't re-emit the admin/payment rows — the booking is
// not new from an ops/payment standpoint, only the slot moved.
export function bookingRescheduledPatient(
  p: BookingPayload,
  prev?: { appointmentDate?: string; appointmentTime?: string },
) {
  const subject = `Updated: your ${kindLabel(p.kind).toLowerCase()} time changed — #${p.bookingId}`;
  const prevLine =
    prev?.appointmentDate || prev?.appointmentTime
      ? `<p style="margin:0 0 12px;color:${BRAND.muted};font-size:13px;">Previously: <s>${escapeHtml(prev.appointmentDate ?? "")} ${escapeHtml(prev.appointmentTime ?? "")}</s></p>`
      : "";
  const html = layout(
    `
    <h1 style="margin:0 0 8px;font-size:22px;font-weight:700;">Appointment rescheduled 📅</h1>
    <p style="margin:0 0 12px;color:${BRAND.muted};">
      Hi ${escapeHtml(p.patientName.split(" ")[0])}, your ${escapeHtml(kindLabel(p.kind).toLowerCase())} with
      <strong style="color:${BRAND.text};">${escapeHtml(p.expertName)}</strong> has moved to a new time.
    </p>
    ${prevLine}
    ${detailsTable(commonRows(p))}
    ${p.notes ? `<p style="margin:8px 0 0;color:${BRAND.muted};font-size:13px;"><strong>Your notes:</strong> ${escapeHtml(p.notes)}</p>` : ""}
    <p style="margin:16px 0 0;color:${BRAND.muted};font-size:13px;">
      We've attached an updated calendar invite (.ics). Opening it will replace the old event in your calendar
      with the new time.
    </p>
    `,
    {
      preheader: `New time: ${p.appointmentDate} at ${p.appointmentTime}`,
    },
  );
  const text = textWrap([
    `Appointment rescheduled (#${p.bookingId})`,
    ``,
    `Hi ${p.patientName}, your ${kindLabel(p.kind).toLowerCase()} with ${p.expertName} has been rescheduled.`,
    prev?.appointmentDate || prev?.appointmentTime
      ? `Previously: ${prev.appointmentDate ?? ""} ${prev.appointmentTime ?? ""}`
      : "",
    ``,
    ...commonRows(p).map((r) => `${r.label}: ${r.value}`),
    ``,
    p.notes ? `Notes: ${p.notes}` : "",
    `An updated calendar invite (.ics) is attached — opening it will replace the old event with the new time.`,
  ]);
  return { subject, html, text };
}

export function bookingRescheduledExpert(
  p: BookingPayload,
  prev?: { appointmentDate?: string; appointmentTime?: string },
) {
  const subject = `Updated: ${p.patientName} rescheduled — #${p.bookingId}`;
  const prevLine =
    prev?.appointmentDate || prev?.appointmentTime
      ? `<p style="margin:0 0 12px;color:${BRAND.muted};font-size:13px;">Previously: <s>${escapeHtml(prev.appointmentDate ?? "")} ${escapeHtml(prev.appointmentTime ?? "")}</s></p>`
      : "";
  const html = layout(
    `
    <h1 style="margin:0 0 8px;font-size:22px;font-weight:700;">Patient session rescheduled 📅</h1>
    <p style="margin:0 0 12px;color:${BRAND.muted};">
      Hi Dr. ${escapeHtml(p.expertName.replace(/^Dr\.?\s*/, ""))},
      <strong style="color:${BRAND.text};">${escapeHtml(p.patientName)}</strong>'s ${escapeHtml(kindLabel(p.kind).toLowerCase())} has moved to a new slot.
    </p>
    ${prevLine}
    ${detailsTable([
      { label: "Booking ID", value: `#${p.bookingId}` },
      { label: "Patient", value: `${p.patientName} <${p.patientEmail}>` },
      ...(p.patientPhone ? [{ label: "Patient Phone", value: p.patientPhone }] : []),
      { label: "Item", value: p.itemName },
      { label: "Date", value: p.appointmentDate },
      { label: "Time", value: p.appointmentTime },
      { label: "Mode", value: p.mode },
    ])}
    ${p.notes ? `<p style="margin:8px 0 0;color:${BRAND.muted};font-size:13px;"><strong>Patient notes:</strong> ${escapeHtml(p.notes)}</p>` : ""}
    <p style="margin:16px 0 0;color:${BRAND.muted};font-size:13px;">
      An updated calendar invite (.ics) is attached — opening it will replace the prior event in your calendar.
    </p>
    `,
    {
      preheader: `New time: ${p.appointmentDate} at ${p.appointmentTime}`,
    },
  );
  const text = textWrap([
    `Patient session rescheduled (#${p.bookingId})`,
    `Patient: ${p.patientName} <${p.patientEmail}>`,
    prev?.appointmentDate || prev?.appointmentTime
      ? `Previously: ${prev.appointmentDate ?? ""} ${prev.appointmentTime ?? ""}`
      : "",
    `Item: ${p.itemName}`,
    `Date: ${p.appointmentDate} ${p.appointmentTime}`,
    `Mode: ${p.mode}`,
    p.notes ? `Notes: ${p.notes}` : "",
    ``,
    `An updated calendar invite (.ics) is attached — opening it will replace the prior event.`,
  ]);
  return { subject, html, text };
}

export function bookingAdmin(p: BookingPayload) {
  const subject = `[Ops] ${kindLabel(p.kind)} booked — #${p.bookingId}`;
  const adminMeetCta = p.meetingLink
    ? `<div style="margin:16px 0 0;text-align:center;">
        <a href="${escapeHtml(p.meetingLink)}" target="_blank"
           style="display:inline-block;padding:10px 24px;background-color:${BRAND.primary};color:#fff;text-decoration:none;border-radius:8px;font-weight:700;font-size:14px;">
          Join Meeting
        </a>
        <p style="margin:6px 0 0;color:${BRAND.muted};font-size:12px;">
          Google Meet link for this session · <a href="${escapeHtml(p.meetingLink)}" style="color:${BRAND.muted};">${escapeHtml(p.meetingLink)}</a>
        </p>
      </div>`
    : "";
  const html = layout(
    `
    <h2 style="margin:0 0 12px;font-size:20px;font-weight:700;">Booking summary</h2>
    ${detailsTable([
      { label: "Booking ID", value: `#${p.bookingId}` },
      { label: "Type", value: kindLabel(p.kind) },
      { label: "Item", value: p.itemName },
      { label: "Patient", value: `${p.patientName} <${p.patientEmail}>` },
      ...(p.patientPhone ? [{ label: "Patient Phone", value: p.patientPhone }] : []),
      { label: "Expert", value: `${p.expertName}${p.expertEmail ? ` <${p.expertEmail}>` : ""}` },
      { label: "Date", value: p.appointmentDate },
      { label: "Time", value: p.appointmentTime },
      { label: "Mode", value: p.mode },
      ...paymentRows(p),
    ])}
    ${adminMeetCta}
    `,
    { preheader: `${kindLabel(p.kind)} booked by ${p.patientName}` },
  );
  const text = textWrap([
    `Booking summary (#${p.bookingId})`,
    `Type: ${kindLabel(p.kind)}`,
    `Item: ${p.itemName}`,
    `Patient: ${p.patientName} <${p.patientEmail}>`,
    `Expert: ${p.expertName}${p.expertEmail ? ` <${p.expertEmail}>` : ""}`,
    `Date: ${p.appointmentDate} ${p.appointmentTime}`,
    `Mode: ${p.mode}`,
    p.meetingLink ? `Meet Link: ${p.meetingLink}` : "",
    ...paymentRows(p).map((r) => `${r.label}: ${r.value}`),
  ]);
  return { subject, html, text };
}
