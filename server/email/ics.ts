// Builds RFC 5545 VCALENDAR/VEVENT strings for booking confirmation,
// reminder, and reschedule emails. The .ics is attached to outgoing mail
// (and surfaced inline via nodemailer's `icalEvent` so Gmail/Apple Mail/
// Outlook render an "Add to Calendar" UI) — once the user taps it, their
// calendar app schedules its own native reminder, which is a useful backup
// to our SMTP reminders.
//
// Calendar updates rely on a stable UID per booking. Re-sending the same
// UID with a higher SEQUENCE makes well-behaved clients REPLACE the
// existing event in place rather than create a duplicate. SEQUENCE for
// the initial confirmation/reminder is 0; reschedules pass a strictly
// higher value derived from `Date.now()`.

import type { BookingPayload } from "./templates/booking";
import { getAppBaseUrl } from "./mailer";

const ICS_ORGANIZER_NAME = "Imperfectly";
const ICS_ORGANIZER_EMAIL = "notifications@imperfectlytech.com";
const ICS_DOMAIN = "imperfectly.co";

// Default 30-min duration — appointment rows don't carry an explicit
// duration column, but our consultations are slot-based at this length.
const DEFAULT_DURATION_MS = 30 * 60 * 1000;

export type IcsMethod = "REQUEST" | "CANCEL";

export type IcsAttendee = { name?: string; email: string };

export type IcsEventInput = {
  uid: string;
  // Strictly-monotonic-per-UID counter. Defaults to 0. Pass a higher value
  // (e.g. epoch seconds) when emitting an UPDATE for the same UID.
  sequence?: number;
  method?: IcsMethod;
  summary: string;
  description?: string;
  location?: string;
  url?: string;
  startUtc: Date;
  endUtc: Date;
  organizerName?: string;
  organizerEmail?: string;
  attendees?: IcsAttendee[];
};

function pad2(n: number): string {
  return String(n).padStart(2, "0");
}

// YYYYMMDDTHHMMSSZ — UTC form per RFC 5545.
function formatIcsUtc(d: Date): string {
  return (
    `${d.getUTCFullYear()}${pad2(d.getUTCMonth() + 1)}${pad2(d.getUTCDate())}` +
    `T${pad2(d.getUTCHours())}${pad2(d.getUTCMinutes())}${pad2(d.getUTCSeconds())}Z`
  );
}

// RFC 5545 §3.3.11 — escape backslash, semicolon, comma; collapse newlines to \n.
function escapeIcsText(v: string): string {
  return String(v ?? "")
    .replace(/\\/g, "\\\\")
    .replace(/\r\n|\r|\n/g, "\\n")
    .replace(/;/g, "\\;")
    .replace(/,/g, "\\,");
}

// Param-text values (e.g. CN=...) — quote when they contain reserved chars.
// DQUOTE itself can't appear inside a quoted-string per RFC 5545 §3.2, so
// strip them rather than producing invalid ICS.
function escapeIcsParam(v: string): string {
  const cleaned = String(v ?? "").replace(/"/g, "");
  return /[:;,]/.test(cleaned) ? `"${cleaned}"` : cleaned;
}

// RFC 5545 §3.1 line folding: each line max 75 octets, continuation lines
// start with a single space. We approximate octets with chars (ASCII text
// in our use, plus escaped newlines), which is conservative enough.
function foldIcsLines(lines: string[]): string[] {
  const out: string[] = [];
  for (const raw of lines) {
    if (raw.length <= 75) {
      out.push(raw);
      continue;
    }
    out.push(raw.slice(0, 75));
    let rest = raw.slice(75);
    while (rest.length > 74) {
      out.push(" " + rest.slice(0, 74));
      rest = rest.slice(74);
    }
    if (rest.length) out.push(" " + rest);
  }
  return out;
}

export function buildIcs(input: IcsEventInput): string {
  const orgName = input.organizerName ?? ICS_ORGANIZER_NAME;
  const orgEmail = input.organizerEmail ?? ICS_ORGANIZER_EMAIL;
  const method = input.method ?? "REQUEST";
  const seq = Math.max(0, Math.floor(input.sequence ?? 0));

  const lines: string[] = [
    "BEGIN:VCALENDAR",
    "VERSION:2.0",
    "PRODID:-//Imperfectly//Booking//EN",
    "CALSCALE:GREGORIAN",
    `METHOD:${method}`,
    "BEGIN:VEVENT",
    `UID:${escapeIcsText(input.uid)}`,
    `SEQUENCE:${seq}`,
    `DTSTAMP:${formatIcsUtc(new Date())}`,
    `DTSTART:${formatIcsUtc(input.startUtc)}`,
    `DTEND:${formatIcsUtc(input.endUtc)}`,
    `SUMMARY:${escapeIcsText(input.summary)}`,
  ];

  if (input.description) lines.push(`DESCRIPTION:${escapeIcsText(input.description)}`);
  if (input.location) lines.push(`LOCATION:${escapeIcsText(input.location)}`);
  if (input.url) lines.push(`URL:${escapeIcsText(input.url)}`);

  lines.push(`ORGANIZER;CN=${escapeIcsParam(orgName)}:mailto:${orgEmail}`);

  for (const att of input.attendees ?? []) {
    if (!att.email) continue;
    const cn = att.name ? `;CN=${escapeIcsParam(att.name)}` : "";
    lines.push(
      `ATTENDEE${cn};CUTYPE=INDIVIDUAL;ROLE=REQ-PARTICIPANT;PARTSTAT=ACCEPTED;RSVP=FALSE:mailto:${att.email}`,
    );
  }

  lines.push(method === "CANCEL" ? "STATUS:CANCELLED" : "STATUS:CONFIRMED");
  lines.push("TRANSP:OPAQUE");
  lines.push("END:VEVENT");
  lines.push("END:VCALENDAR");

  // RFC 5545 mandates CRLF line endings.
  return foldIcsLines(lines).join("\r\n") + "\r\n";
}

// ─── Booking-specific helpers ────────────────────────────────────────────

export function bookingUid(bookingId: number | string): string {
  return `booking-${bookingId}@${ICS_DOMAIN}`;
}

// Parse the same date/time formats the reminder cron uses, returning a
// Date constructed in the SERVER'S local timezone. We deliberately mirror
// `parseAppointmentDateTime` in `email/cron.ts` so the calendar event aligns
// exactly with when the reminder cron fires — if the server's TZ shifts
// (or appointments are conceptually in a different zone), both code paths
// shift together, keeping calendar reminders and email reminders in sync.
function parseAppointmentStart(dateStr: string, timeStr: string): Date | null {
  if (!dateStr || !timeStr) return null;
  const t = timeStr.trim();
  let hours = 0;
  let minutes = 0;
  const ampm = t.match(/^(\d{1,2}):(\d{2})\s*(AM|PM)$/i);
  const h24 = t.match(/^(\d{1,2}):(\d{2})$/);
  if (ampm) {
    hours = parseInt(ampm[1], 10);
    minutes = parseInt(ampm[2], 10);
    const m = ampm[3].toUpperCase();
    if (m === "PM" && hours < 12) hours += 12;
    if (m === "AM" && hours === 12) hours = 0;
  } else if (h24) {
    hours = parseInt(h24[1], 10);
    minutes = parseInt(h24[2], 10);
  } else {
    return null;
  }
  const [y, mo, d] = dateStr.split("-").map((s) => parseInt(s, 10));
  if (!y || !mo || !d) return null;
  return new Date(y, mo - 1, d, hours, minutes, 0, 0);
}

export type BuildBookingIcsOptions = {
  // Pass a strictly higher value than any prior send for this UID when
  // emitting an updated event (e.g. on reschedule). Defaults to 0 for the
  // initial confirmation and reminder sends — re-sending with the same
  // SEQUENCE is a no-op for compliant calendar clients.
  sequence?: number;
  method?: IcsMethod;
};

export type BuildBookingIcsResult = {
  filename: string;
  content: string;
  method: IcsMethod;
};

// Returns null when the appointment date/time can't be parsed. Callers
// should treat that as "skip the attachment" and still send the email.
export function buildIcsForBooking(
  p: BookingPayload,
  opts: BuildBookingIcsOptions = {},
): BuildBookingIcsResult | null {
  const start = parseAppointmentStart(p.appointmentDate, p.appointmentTime);
  if (!start) return null;
  const end = new Date(start.getTime() + DEFAULT_DURATION_MS);

  const isOnline =
    typeof p.meetingLink === "string" && p.meetingLink.trim().length > 0;
  const meetingLink = isOnline ? p.meetingLink!.trim() : null;

  // For online sessions we want LOCATION + URL to be the join link so calendar
  // apps render it as a tappable element. For in-person/offline, fall back to
  // the mode label and the app URL.
  const location = meetingLink ?? (p.mode || "Imperfectly");
  const url = meetingLink ?? getAppBaseUrl();

  const summary = `${p.itemName} with ${p.expertName}`;

  const descLines: string[] = [];
  descLines.push(`Booking #${p.bookingId} — ${p.itemName}`);
  descLines.push(`With: ${p.expertName}`);
  descLines.push(`Mode: ${p.mode}`);
  if (meetingLink) descLines.push(`Join link: ${meetingLink}`);
  if (p.notes) descLines.push(`Your notes: ${p.notes}`);
  descLines.push("");
  descLines.push(`Open in app: ${getAppBaseUrl()}`);

  const method: IcsMethod = opts.method ?? "REQUEST";
  const content = buildIcs({
    uid: bookingUid(p.bookingId),
    sequence: opts.sequence,
    method,
    summary,
    description: descLines.join("\n"),
    location,
    url,
    startUtc: start,
    endUtc: end,
    organizerName: ICS_ORGANIZER_NAME,
    organizerEmail: ICS_ORGANIZER_EMAIL,
    attendees: [
      { name: p.patientName, email: p.patientEmail },
      ...(p.expertEmail ? [{ name: p.expertName, email: p.expertEmail }] : []),
    ],
  });

  return {
    filename: `imperfectly-booking-${p.bookingId}.ics`,
    content,
    method,
  };
}

// Convenience: SEQUENCE value for a reschedule send. Using epoch seconds
// guarantees monotonic ordering across reschedules without needing a
// dedicated DB column to track revisions.
export function rescheduleSequence(): number {
  return Math.floor(Date.now() / 1000);
}
