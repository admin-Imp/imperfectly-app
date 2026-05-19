// Expo push delivery via the public HTTPS API. We deliberately do NOT depend
// on `expo-server-sdk` so we can stay on a zero-extra-dependency footprint —
// the wire format documented at
// https://docs.expo.dev/push-notifications/sending-notifications/ is small
// enough to write directly. The HTTP API works for any Expo client (Expo Go
// and standalone builds) without a custom dev build.
//
// Mirrors the shape of `server/email/notifications.ts` so the cron tick can
// treat both channels with the same release/leave semantics.
import { storage } from "../storage";
import { buildBookingPayload } from "../email/notifications";
import type { ReminderSendResult } from "../email/notifications";

// Public Expo push endpoint. No auth header required for tokens issued by
// Expo's free push service. If the user has set EXPO_ACCESS_TOKEN we
// forward it (only required for projects that have enhanced security
// turned on in the Expo dashboard).
const EXPO_PUSH_URL = "https://exp.host/--/api/v2/push/send";
const EXPO_BATCH_SIZE = 100;

// Recognisable Expo token shape, e.g.
//   ExponentPushToken[xxxxxxxxxxxxxxxxxxxxxx]
//   ExpoPushToken[xxxxxxxxxxxxxxxxxxxxxx]
// We validate before sending so a stray garbage row in the DB can't make
// the whole batch fail.
function isExpoToken(token: string): boolean {
  return typeof token === "string" && /^Expo(nent)?PushToken\[[^\]]+\]$/.test(token);
}

export type ExpoPushMessage = {
  to: string;
  title?: string;
  body?: string;
  data?: Record<string, unknown>;
  sound?: "default" | null;
  badge?: number;
  channelId?: string;
  priority?: "default" | "normal" | "high";
  ttl?: number;
};

export type ExpoPushResult = {
  ok: boolean;
  // Tokens that Expo flagged as DeviceNotRegistered (uninstalled / opted-out).
  // Caller may choose to delete these so we stop targeting them.
  invalidTokens: string[];
  // Total accepted tickets (informational; useful for logging).
  delivered: number;
  // Set if the HTTP call itself failed (non-2xx, network error, etc.).
  error?: string;
};

// Sends one batch of push messages. Returns a normalised result so callers
// don't have to interpret Expo's tagged "data" array directly.
async function sendBatch(messages: ExpoPushMessage[]): Promise<ExpoPushResult> {
  if (messages.length === 0) return { ok: true, invalidTokens: [], delivered: 0 };

  let response: Response;
  try {
    const headers: Record<string, string> = {
      Accept: "application/json",
      "Accept-Encoding": "gzip, deflate",
      "Content-Type": "application/json",
    };
    if (process.env.EXPO_ACCESS_TOKEN) {
      headers.Authorization = `Bearer ${process.env.EXPO_ACCESS_TOKEN}`;
    }
    response = await fetch(EXPO_PUSH_URL, {
      method: "POST",
      headers,
      body: JSON.stringify(messages),
    });
  } catch (err: any) {
    return {
      ok: false,
      invalidTokens: [],
      delivered: 0,
      error: `network: ${err?.message || String(err)}`,
    };
  }

  if (!response.ok) {
    const text = await response.text().catch(() => "");
    return {
      ok: false,
      invalidTokens: [],
      delivered: 0,
      error: `http ${response.status}: ${text.slice(0, 500)}`,
    };
  }

  let body: any;
  try {
    body = await response.json();
  } catch (err: any) {
    return {
      ok: false,
      invalidTokens: [],
      delivered: 0,
      error: `json: ${err?.message || String(err)}`,
    };
  }

  // Expo wraps tickets under `data` (one entry per submitted message, in
  // order). Anything with status="error" is a per-message failure — most
  // commonly DeviceNotRegistered, which means the token should be evicted.
  const tickets: any[] = Array.isArray(body?.data) ? body.data : [];
  const invalidTokens: string[] = [];
  let delivered = 0;

  tickets.forEach((ticket, i) => {
    if (ticket?.status === "ok") {
      delivered += 1;
      return;
    }
    if (ticket?.status === "error") {
      const code = ticket?.details?.error;
      if (code === "DeviceNotRegistered") {
        const original = messages[i]?.to;
        if (original) invalidTokens.push(original);
      }
    }
  });

  return { ok: true, invalidTokens, delivered };
}

// Public entry point. Accepts any number of messages and chunks into Expo's
// recommended batch size. Tokens that Expo says are dead are deleted from
// our DB so we don't keep targeting them.
export async function sendExpoPushMessages(
  messages: ExpoPushMessage[],
): Promise<ExpoPushResult> {
  // Drop messages with malformed tokens up front — they'd otherwise count
  // as a per-message error and Expo could reject the whole batch with 400.
  const valid = messages.filter((m) => isExpoToken(m.to));
  if (valid.length === 0) {
    return { ok: true, invalidTokens: [], delivered: 0 };
  }

  const aggregate: ExpoPushResult = { ok: true, invalidTokens: [], delivered: 0 };
  for (let i = 0; i < valid.length; i += EXPO_BATCH_SIZE) {
    const slice = valid.slice(i, i + EXPO_BATCH_SIZE);
    const r = await sendBatch(slice);
    if (!r.ok) {
      // First batch failure is a hard fail — caller decides whether to
      // release the claim. Don't keep hammering Expo if e.g. 5xx.
      return { ok: false, invalidTokens: aggregate.invalidTokens, delivered: aggregate.delivered, error: r.error };
    }
    aggregate.delivered += r.delivered;
    aggregate.invalidTokens.push(...r.invalidTokens);
  }

  // Evict dead tokens so the next send doesn't re-target them. Errors here
  // are best-effort — a failed delete just means we'll retry on the next
  // bounce, which is fine.
  if (aggregate.invalidTokens.length > 0) {
    await Promise.all(
      aggregate.invalidTokens.map((t) =>
        storage.deleteUserPushToken(t).catch((err: any) => {
          console.error(`[push] failed to evict dead token: ${err?.message || err}`);
        }),
      ),
    );
  }

  return aggregate;
}

// Pretty time formatter for the notification body. Mirrors what the
// reminder email shows (e.g. "10:30 AM"). Falls back to the raw string so
// a parse failure doesn't break the send.
function prettifyTime(t: string | undefined): string {
  if (!t) return "";
  const ampm = /^(\d{1,2}):(\d{2})\s*(AM|PM)$/i.exec(t);
  if (ampm) {
    const h = parseInt(ampm[1], 10);
    const m = ampm[2];
    return `${h}:${m} ${ampm[3].toUpperCase()}`;
  }
  const h24 = /^(\d{1,2}):(\d{2})$/.exec(t);
  if (h24) {
    let h = parseInt(h24[1], 10);
    const m = h24[2];
    const meridiem = h >= 12 ? "PM" : "AM";
    h = ((h + 11) % 12) + 1;
    return `${h}:${m} ${meridiem}`;
  }
  return t;
}

// Sends the ~1h push reminder. Returns the same tagged ReminderSendResult as
// the email path so the cron can use one shared release/leave-the-claim
// decision tree.
//
// Falls back to `ok: true` (and skips delivery) when the patient has no
// registered device tokens — there's nothing to retry, and we don't want to
// keep re-evaluating the row forever. The flag stays flipped so the next
// tick won't reconsider it.
export async function sendStartingSoonPushForAppointment(
  appointmentId: number,
  expected?: { appointmentDate: string; appointmentTime: string },
): Promise<ReminderSendResult> {
  // Final pre-send TOCTOU check, mirroring the email path. We re-fetch the
  // live row here so cancellations between claim and send are honoured.
  const live = await storage.getAppointmentById(appointmentId);
  if (!live) {
    console.log(`[push:starting-soon] aborting — appt #${appointmentId} no longer exists`);
    return { ok: false, reason: "missing" };
  }
  if (live.status !== "Pending" && live.status !== "Confirmed") {
    console.log(`[push:starting-soon] aborting — appt #${appointmentId} status=${live.status}`);
    return { ok: false, reason: "cancelled" };
  }
  if (
    expected &&
    (live.appointmentDate !== expected.appointmentDate ||
      live.appointmentTime !== expected.appointmentTime)
  ) {
    console.log(
      `[push:starting-soon] aborting — appt #${appointmentId} rescheduled from ${expected.appointmentDate} ${expected.appointmentTime} to ${live.appointmentDate} ${live.appointmentTime}`,
    );
    return { ok: false, reason: "rescheduled" };
  }

  // Reuse the same booking payload builder the email path uses so the
  // expert name + meeting link in the push match what the email shows.
  const payload = await buildBookingPayload({ appointmentId });
  if (!payload) return { ok: false, reason: "missing" };

  const tokens = await storage.getUserPushTokens(live.userId);
  if (tokens.length === 0) {
    // No registered devices — nothing to deliver. Treat as success so the
    // claim stays flipped and we never reconsider this row. This is the
    // "fall back gracefully" case from the spec.
    console.log(`[push:starting-soon] no push tokens for user ${live.userId}, skipping appt #${appointmentId}`);
    return { ok: true };
  }

  const expertName = payload.expertName || "your expert";
  const timeText = prettifyTime(payload.appointmentTime);
  const title = `Your session starts in 1 hour`;
  const body =
    `Your session with ${expertName}` +
    (timeText ? ` at ${timeText}` : "") +
    ` starts soon — tap to ${payload.meetingLink ? "join" : "open"}.`;

  // Data payload drives the deep-link tap-handler in the app
  // (see app/_layout.tsx). For online sessions we include the meeting link
  // so the app can open it directly; otherwise it routes to the
  // appointments list inside the profile tab.
  const data: Record<string, unknown> = {
    type: "appointment-starting-soon",
    appointmentId: payload.bookingId,
    mode: payload.mode,
    appointmentDate: payload.appointmentDate,
    appointmentTime: payload.appointmentTime,
    meetingLink: payload.meetingLink ?? null,
    deepLink: "/(tabs)/profile?view=appointments",
  };

  const messages: ExpoPushMessage[] = tokens.map((to) => ({
    to,
    title,
    body,
    data,
    sound: "default",
    priority: "high",
    channelId: "appointments",
  }));

  const result = await sendExpoPushMessages(messages);

  if (!result.ok) {
    console.error(
      `[push:starting-soon] send failed for appt #${appointmentId}: ${result.error || "unknown"}`,
    );
    return { ok: false, reason: "send_failed" };
  }

  console.log(
    `[push:starting-soon] sent ${result.delivered}/${tokens.length} for appt #${appointmentId}` +
      (result.invalidTokens.length ? ` (evicted ${result.invalidTokens.length} dead token(s))` : ""),
  );
  return { ok: true };
}

// Sends a push notification to the recipient of a new DM message.
// Fire-and-forget — callers should not await this; any delivery failure
// is logged but never surfaces to the sender.
//
// Token lookup:
//   patient sender  → notify the expert via doctors.userId
//   expert sender   → notify the patient via users.id (patientUserId)
//
// Both roles store their device tokens in user_push_tokens keyed by userId,
// so the same getUserPushTokens call works for both.
export async function sendDmPushNotification(opts: {
  conversationId: number;
  senderRole: "patient" | "expert";
  senderId: string;
  content: string | null | undefined;
  fileUrl: string | null | undefined;
}): Promise<void> {
  const { conversationId, senderRole, senderId, content, fileUrl } = opts;

  try {
    const conv = await storage.getDmConversationById(conversationId);
    if (!conv) return;

    // Determine the recipient's userId for token lookup, and the sender's
    // display name for the notification title.
    let recipientUserId: string | null = null;
    let senderName = "Someone";

    if (senderRole === "patient") {
      // Patient sent the message → push the expert.
      // The expert's push tokens live under doctors.userId.
      const expertDoctor = await storage.getDoctorById(conv.doctorId);
      recipientUserId = expertDoctor?.userId ?? null;

      // Sender display name from the patient's user row.
      const senderUser = await storage.getUserById(senderId);
      senderName = senderUser?.fullName || "A patient";
    } else {
      // Sender is an expert → recipient is the patient.
      recipientUserId = conv.patientUserId;

      // Sender name from the doctor row.
      const senderDoctor = await storage.getDoctorById(Number(senderId));
      senderName = senderDoctor?.name || "Your expert";
    }

    if (!recipientUserId) {
      console.log(`[push:dm] no userId for recipient of conv #${conversationId}, skipping`);
      return;
    }

    const tokens = await storage.getUserPushTokens(recipientUserId);
    if (tokens.length === 0) return;

    // Build the notification body. Attachment messages use a paperclip emoji
    // to signal a file without exposing the raw URL.
    const MAX_PREVIEW = 100;
    const body = fileUrl
      ? "📎 Attachment"
      : content
        ? content.length > MAX_PREVIEW
          ? content.slice(0, MAX_PREVIEW) + "…"
          : content
        : "";

    const messages: ExpoPushMessage[] = tokens.map((to) => ({
      to,
      title: senderName,
      body,
      data: {
        type: "dm-message",
        conversationId,
        deepLink: `/dm/${conversationId}`,
      },
      sound: "default",
      priority: "high",
      channelId: "messages",
    }));

    const result = await sendExpoPushMessages(messages);
    if (!result.ok) {
      console.error(`[push:dm] send failed for conv #${conversationId}: ${result.error || "unknown"}`);
    } else {
      console.log(
        `[push:dm] sent ${result.delivered}/${tokens.length} for conv #${conversationId}` +
          (result.invalidTokens.length ? ` (evicted ${result.invalidTokens.length} dead token(s))` : ""),
      );
    }
  } catch (err: any) {
    console.error(`[push:dm] unexpected error for conv #${conversationId}: ${err?.message || err}`);
  }
}
