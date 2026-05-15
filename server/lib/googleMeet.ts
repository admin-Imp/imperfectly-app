import { createSign } from "crypto";

function base64url(input: Buffer | string): string {
  const buf = typeof input === "string" ? Buffer.from(input) : input;
  return buf.toString("base64").replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

async function getGoogleAccessToken(key: { client_email: string; private_key: string }): Promise<string> {
  const now = Math.floor(Date.now() / 1000);
  const header  = base64url(JSON.stringify({ alg: "RS256", typ: "JWT" }));
  const payload = base64url(JSON.stringify({
    iss: key.client_email,
    scope: "https://www.googleapis.com/auth/calendar.events",
    aud: "https://oauth2.googleapis.com/token",
    iat: now,
    exp: now + 3600,
  }));
  const sigInput = `${header}.${payload}`;
  const sign = createSign("RSA-SHA256");
  sign.update(sigInput);
  const signature = base64url(sign.sign(key.private_key));
  const jwt = `${sigInput}.${signature}`;

  const res  = await fetch("https://oauth2.googleapis.com/token", {
    method:  "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body:    new URLSearchParams({
      grant_type: "urn:ietf:params:oauth:grant-type:jwt-bearer",
      assertion:  jwt,
    }).toString(),
  });
  const data = (await res.json()) as any;
  if (!data.access_token) {
    throw new Error("No access_token returned: " + JSON.stringify(data));
  }
  return data.access_token as string;
}

/**
 * Creates a Google Meet-enabled Calendar event and returns the Meet join URL.
 * Throws on failure — callers that need a safe no-throw wrapper should use
 * `tryCreateMeetLink`.
 *
 * @param summary   - Calendar event title
 * @param startIso  - ISO-8601 start datetime string (e.g. "2026-05-15T10:00:00")
 * @param endIso    - ISO-8601 end datetime string   (e.g. "2026-05-15T11:00:00")
 */
export async function createMeetLink(
  summary:  string,
  startIso: string,
  endIso:   string,
): Promise<string> {
  const keyRaw = process.env.GOOGLE_SERVICE_ACCOUNT_KEY;
  if (!keyRaw) throw new Error("GOOGLE_SERVICE_ACCOUNT_KEY is not set");

  const key        = JSON.parse(keyRaw) as { client_email: string; private_key: string };
  const accessToken = await getGoogleAccessToken(key);
  const requestId  = Date.now().toString(36) + Math.random().toString(36).slice(2, 11);

  const eventRes = await fetch(
    "https://www.googleapis.com/calendar/v3/calendars/primary/events?conferenceDataVersion=1",
    {
      method:  "POST",
      headers: {
        Authorization:  `Bearer ${accessToken}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        summary,
        start: { dateTime: startIso, timeZone: "Asia/Kolkata" },
        end:   { dateTime: endIso,   timeZone: "Asia/Kolkata" },
        conferenceData: {
          createRequest: {
            requestId,
            conferenceSolutionKey: { type: "hangoutsMeet" },
          },
        },
      }),
    },
  );

  const event = (await eventRes.json()) as any;
  const link: string | undefined =
    event?.hangoutLink ??
    (event?.conferenceData?.entryPoints as any[] | undefined)?.find(
      (ep: any) => ep.entryPointType === "video",
    )?.uri;

  if (!link) {
    throw new Error("Event created but no hangoutLink found: " + JSON.stringify(event));
  }
  console.log(`[googleMeet] Meet link created: ${link}`);
  return link;
}

/**
 * Safe wrapper around `createMeetLink` — parses a date/time pair into ISO
 * strings, delegates to `createMeetLink`, and returns `null` on any failure
 * (including missing env var) so bookings never fail because of Meet errors.
 */
export async function tryCreateMeetLink(
  appointmentDate: string,
  appointmentTime: string,
): Promise<string | null> {
  if (!process.env.GOOGLE_SERVICE_ACCOUNT_KEY) return null;

  try {
    const [year, month, day] = appointmentDate.split("-").map(Number);
    const match = appointmentTime.match(/^(\d+):(\d+)\s*(AM|PM)$/i);
    let hours = 0, minutes = 0;
    if (match) {
      hours   = parseInt(match[1], 10);
      minutes = parseInt(match[2], 10);
      const ampm = match[3].toUpperCase();
      if (ampm === "PM" && hours !== 12) hours += 12;
      if (ampm === "AM" && hours === 12) hours  = 0;
    }
    const start = new Date(year, month - 1, day, hours, minutes, 0);
    const end   = new Date(start.getTime() + 60 * 60 * 1000);

    return await createMeetLink(
      "Imperfectly Consultation",
      start.toISOString(),
      end.toISOString(),
    );
  } catch (err: any) {
    console.error("[googleMeet] Failed to create Meet link:", err?.message ?? err);
    return null;
  }
}
