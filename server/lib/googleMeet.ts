import { createSign } from "crypto";

function base64url(input: Buffer | string): string {
  const buf = typeof input === "string" ? Buffer.from(input) : input;
  return buf.toString("base64").replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

/**
 * Mints a Google OAuth2 access token for a service account (JWT flow).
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
async function getServiceAccountAccessToken(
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
 * Exchanges a stored OAuth2 refresh token for a short-lived access token.
 * Uses GOOGLE_OAUTH_CLIENT_ID + GOOGLE_OAUTH_CLIENT_SECRET + GOOGLE_OAUTH_REFRESH_TOKEN.
 * This is the alternative to a service-account JSON key when the organisation
 * policy blocks service-account key downloads.
 */
async function getOAuthAccessToken(): Promise<string> {
  const clientId     = process.env.GOOGLE_OAUTH_CLIENT_ID;
  const clientSecret = process.env.GOOGLE_OAUTH_CLIENT_SECRET;
  const refreshToken = process.env.GOOGLE_OAUTH_REFRESH_TOKEN;

  if (!clientId || !clientSecret || !refreshToken) {
    throw new Error("GOOGLE_OAUTH_CLIENT_ID / CLIENT_SECRET / REFRESH_TOKEN not all set");
  }

  const res = await fetch("https://oauth2.googleapis.com/token", {
    method:  "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body:    new URLSearchParams({
      client_id:     clientId,
      client_secret: clientSecret,
      refresh_token: refreshToken,
      grant_type:    "refresh_token",
    }).toString(),
  });
  const data = (await res.json()) as any;
  if (!data.access_token) {
    throw new Error("OAuth token refresh failed: " + JSON.stringify(data));
  }
  return data.access_token as string;
}

/**
 * Returns true when any set of Google credentials are present in env.
 * Used by tryCreateMeetLink to decide whether to attempt Google Meet.
 */
export function hasGoogleCredentials(): boolean {
  const hasServiceAccount = !!process.env.GOOGLE_SERVICE_ACCOUNT_KEY;
  const hasOAuth =
    !!process.env.GOOGLE_OAUTH_CLIENT_ID &&
    !!process.env.GOOGLE_OAUTH_CLIENT_SECRET &&
    !!process.env.GOOGLE_OAUTH_REFRESH_TOKEN;
  return hasServiceAccount || hasOAuth;
}

/**
 * Builds the Google OAuth consent URL for the one-time setup flow.
 * Admin visits this URL, authorises Google Calendar access, and the
 * callback endpoint receives the refresh token.
 *
 * @param redirectUri  - The full callback URL registered in the OAuth client
 * @param state        - CSRF state token
 */
export function buildGoogleOAuthUrl(redirectUri: string, state: string): string {
  const clientId = process.env.GOOGLE_OAUTH_CLIENT_ID;
  if (!clientId) throw new Error("GOOGLE_OAUTH_CLIENT_ID is not set");

  const url = new URL("https://accounts.google.com/o/oauth2/v2/auth");
  url.searchParams.set("client_id",     clientId);
  url.searchParams.set("redirect_uri",  redirectUri);
  url.searchParams.set("response_type", "code");
  url.searchParams.set("scope",         "https://www.googleapis.com/auth/calendar.events");
  url.searchParams.set("access_type",   "offline");
  url.searchParams.set("prompt",        "consent");
  url.searchParams.set("state",         state);
  return url.toString();
}

/**
 * Exchanges an authorisation code for OAuth tokens.
 * Returns { access_token, refresh_token }.
 */
export async function exchangeGoogleAuthCode(
  code:        string,
  redirectUri: string,
): Promise<{ access_token: string; refresh_token: string }> {
  const clientId     = process.env.GOOGLE_OAUTH_CLIENT_ID;
  const clientSecret = process.env.GOOGLE_OAUTH_CLIENT_SECRET;
  if (!clientId || !clientSecret) {
    throw new Error("GOOGLE_OAUTH_CLIENT_ID / CLIENT_SECRET not set");
  }

  const res = await fetch("https://oauth2.googleapis.com/token", {
    method:  "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body:    new URLSearchParams({
      code,
      client_id:     clientId,
      client_secret: clientSecret,
      redirect_uri:  redirectUri,
      grant_type:    "authorization_code",
    }).toString(),
  });
  const data = (await res.json()) as any;
  if (!data.refresh_token) {
    throw new Error("No refresh_token in response: " + JSON.stringify(data));
  }
  return { access_token: data.access_token, refresh_token: data.refresh_token };
}

/**
 * Creates a Google Meet-enabled Calendar event and returns the Meet join URL.
 * Throws on failure — callers that need a safe no-throw wrapper should use
 * `tryCreateMeetLink`.
 *
 * Credential priority (first set wins):
 *   1. Service-account JSON   — GOOGLE_SERVICE_ACCOUNT_KEY
 *   2. OAuth refresh token    — GOOGLE_OAUTH_CLIENT_ID + _CLIENT_SECRET + _REFRESH_TOKEN
 *
 * Optional env vars:
 *   - GOOGLE_CALENDAR_ID      — calendar to write events into (default: "primary")
 *   - GOOGLE_CALENDAR_SUBJECT — Workspace email to impersonate (service-account only)
 */
export async function createMeetLink(
  summary:  string,
  startIso: string,
  endIso:   string,
): Promise<string> {
  let accessToken: string;

  const hasOAuthToken =
    !!process.env.GOOGLE_OAUTH_CLIENT_ID &&
    !!process.env.GOOGLE_OAUTH_CLIENT_SECRET &&
    !!process.env.GOOGLE_OAUTH_REFRESH_TOKEN;

  if (hasOAuthToken) {
    accessToken = await getOAuthAccessToken();
    console.log("[googleMeet] Using OAuth refresh-token credentials");
  } else if (process.env.GOOGLE_SERVICE_ACCOUNT_KEY) {
    const key     = JSON.parse(process.env.GOOGLE_SERVICE_ACCOUNT_KEY) as { client_email: string; private_key: string };
    const subject = process.env.GOOGLE_CALENDAR_SUBJECT || undefined;
    accessToken   = await getServiceAccountAccessToken(key, subject);
    console.log("[googleMeet] Using service-account credentials");
  } else {
    accessToken = await getOAuthAccessToken();
    console.log("[googleMeet] Using OAuth refresh-token credentials");
  }

  const calendarId  = encodeURIComponent(process.env.GOOGLE_CALENDAR_ID || "primary");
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

/**
 * Safe wrapper around `createMeetLink` — parses an appointment date/time pair
 * into ISO strings, delegates to `createMeetLink`, and returns a Jitsi fallback
 * URL on any failure (including missing credentials) so bookings never fail.
 */
export async function tryCreateMeetLink(
  appointmentDate: string,
  appointmentTime: string,
): Promise<string | null> {
  if (hasGoogleCredentials()) {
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
    }
  }

  return jitsiFallbackLink();
}
