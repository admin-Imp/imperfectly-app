// Thin orchestration layer for DM message creation.
// Keeps storage (pure data) and push (delivery) decoupled while providing
// a single authoritative path that fires a push notification whenever a
// message is persisted — regardless of whether it arrived via Socket.IO or
// the REST API.
import { storage } from "../storage";
import { sendDmPushNotification } from "../push/notifications";

export async function createDmMessageAndNotify(data: {
  conversationId: number;
  senderRole: "patient" | "expert";
  senderId: string;
  content?: string | null;
  fileUrl?: string | null;
  fileName?: string | null;
  fileMimeType?: string | null;
}) {
  const msg = await storage.createDmMessage(data);

  // Best-effort push — never throws back to the caller.
  sendDmPushNotification({
    conversationId: data.conversationId,
    senderRole: data.senderRole,
    senderId: data.senderId,
    content: data.content,
    fileUrl: data.fileUrl,
  }).catch(() => {});

  return msg;
}
