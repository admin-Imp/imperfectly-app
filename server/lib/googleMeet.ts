import { createSign } from "crypto";

function base64url(input: Buffer | string): string {
  const buf = typeof input === "string" ? Buffer.from(input) : input;
  return buf.toString("base64").replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

/**
 * Mints a Google OAuth2 access token for a service account.
 *
 * Two modes are supported:
 *   1. **Shared calendar** (default): leave `subject` unset. Share a specific
 *      Google Calendar with the service account's `client_email` (grant at
 *      least "Make changes to events"), then set `GOOGLE_CALENDAR_ID` to that
 *      calendar's ID.  `primary` will not work for service accounts that are
 *      not domain users.
 *
 *   2. **Domain-wide delegation**: set `GOOGLE_CALENDAR_SUBJECT` to the
 *      Google Workspace user email to impersonate. The service account must
 *      have DWD configured in the Google Workspace Admin console with the
 *      `calendar.events` scope.  In this mode `GOOGLE_CALENDAR_ID` may be
 *      left unset (defaults to `primary`, which resolves to the impersonated
 *      user's primary calendar).
 */
async function getGoogleAccessToken(
  key: { client_email: string; private_key: string },
  subject?: string,
): Promise<string> {
  const now     = Math.floor(Date.now() / 1000);
  const jwtClaims: Record<string, unknown> = {
    iss:   key.client_email,
    scope: "https://www.googleapis.com/auth/calendar.events",
    aud:   "https://oauth2.googleapis.com/token",
    iat:   now,
    exp:   now + 3600,
  };
  if (subject) jwtClaims.sub = subject;

  const header    = base64url(JSON.stringify({ alg: "RS256", typ: "JWT" }));
  const payload   = base64url(JSON.stringify(jwtClaims));
  const sigInput  = `${header}.${payload}`;
  const sign      = createSign("RSA-SHA256");
  sign.update(sigInput);
  const signature = base64url(sign.sign(key.private_key));
  const jwt       = `${sigInput}.${signature}`;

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
 * Env vars consumed:
 *   - `GOOGLE_SERVICE_ACCOUNT_KEY`  — required; full service-account JSON
 *   - `GOOGLE_CALENDAR_ID`          — optional; calendar to create events in.
 *       Set to the ID of a calendar that has been shared with the service
 *       account. Defaults to `primary`, which only works when
 *       `GOOGLE_CALENDAR_SUBJECT` is also set (domain-wide delegation).
 *   - `GOOGLE_CALENDAR_SUBJECT`     — optional; a Google Workspace user email
 *       to impersonate via domain-wide delegation. When set, events are
 *       created in that user's calendar (or `GOOGLE_CALENDAR_ID` within it).
 *
 * @param summary   - Calendar event title
 * @param startIso  - ISO-8601 start datetime string (e.g. "2026-05-15T10:00:00Z")
 * @param endIso    - ISO-8601 end datetime string   (e.g. "2026-05-15T11:00:00Z")
 */
export async function createMeetLink(
  summary:  string,
  startIso: string,
  endIso:   string,
): Promise<string> {
  const keyRaw = process.env.GOOGLE_SERVICE_ACCOUNT_KEY;
  if (!keyRaw) throw new Error("GOOGLE_SERVICE_ACCOUNT_KEY is not set");

  const key        = JSON.parse(keyRaw) as { client_email: string; private_key: string };
  const subject    = process.env.GOOGLE_CALENDAR_SUBJECT || undefined;
  const calendarId = encodeURIComponent(process.env.GOOGLE_CALENDAR_ID || "primary");

  const accessToken = await getGoogleAccessToken(key, subject);
  const requestId   = Date.now().toString(36) + Math.random().toString(36).slice(2, 11);

  const apiUrl = `https://www.googleapis.com/calendar/v3/calendars/${calendarId}/events?conferenceDataVersion=1`;
  const eventRes = await fetch(apiUrl, {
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
  });

  const event = (await eventRes.json()) as any;
  const link: string | undefined =
    event?.hangoutLink ??
    (event?.conferenceData?.entryPoints as any[] | undefined)?.find(
      (ep: any) => ep.entryPointType === "video",
    )?.uri;

  if (!link) {
    throw new Error(
      "Event created but no hangoutLink found — check calendar permissions. Response: " +
      JSON.stringify(event),
    );
  }
  console.log("[googleMeet] Meet link created successfully");
  return link;
}

/**
 * Generates a unique Jitsi Meet room URL that requires no credentials.
 * Used as a fallback when Google Calendar is not configured.
 */
function jitsiFallbackLink(): string {
  const suffix = Date.now().toString(36) + Math.random().toString(36).slice(2, 8);
  const room   = `Imperfectly${suffix}`;
  console.log("[meet] Using Jitsi fallback room:", room);
  return `https://meet.jit.si/${room}`;
}

export async function tryCreateMeetLink(
  appointmentDate: string,
  appointmentTime: string,
): Promise<string | null> {
  // If a Google service account is available, prefer Google Meet.
  if (process.env.GOOGLE_SERVICE_ACCOUNT_KEY) {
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
      console.error("[googleMeet] Failed to create Google Meet link:", err?.message ?? err);
      // Fall through to Jitsi so bookings never fail due to Meet errors.
    }
  }

  // No Google credentials — use Jitsi Meet (free, zero-config).
  return jitsiFallbackLink();
}
