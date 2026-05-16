import type { Server } from "socket.io";

let _io: Server | null = null;

export function setDmIo(io: Server) {
  _io = io;
}

export function dmEmitToRoom(room: string, event: string, data: unknown) {
  _io?.to(room).emit(event, data);
}
