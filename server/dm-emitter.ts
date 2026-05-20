import type { Server } from "socket.io";

let _io: Server | null = null;

export function setDmIo(io: Server) {
  _io = io;
}

export function dmEmitToRoom(room: string, event: string, data: unknown) {
  _io?.to(room).emit(event, data);
}

/**
 * Returns true when the given user (identified by role + actorId) currently
 * has at least one socket joined to the conversation room `conv:<conversationId>`.
 * Used to suppress push notifications for recipients who are actively reading.
 */
export function isDmRecipientActiveInRoom(
  conversationId: number,
  recipientRole: "patient" | "expert",
  recipientActorId: string,
): boolean {
  if (!_io) return false;
  const roomName = `conv:${conversationId}`;
  const socketsInRoom = _io.sockets.adapter.rooms.get(roomName);
  if (!socketsInRoom) return false;
  for (const sid of socketsInRoom) {
    const s = _io.sockets.sockets.get(sid);
    if (
      s &&
      (s as any).role === recipientRole &&
      (s as any).actorId === recipientActorId
    ) {
      return true;
    }
  }
  return false;
}
