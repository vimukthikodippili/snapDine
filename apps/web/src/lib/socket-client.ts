import { io, type Socket } from "socket.io-client";

const WS_BASE_URL = process.env.NEXT_PUBLIC_WS_URL ?? "http://localhost:5001";

// Factory, not a singleton: staff and guest sessions authenticate with
// different JWTs, and a page may need to reconnect with a fresh token after
// login/refresh. Every later module (Module 2's useTableSocket, Module 6's
// order-status page, etc.) builds its subscription hooks on top of this.
export function createRealtimeSocket(token: string): Socket {
  return io(WS_BASE_URL, {
    autoConnect: false,
    transports: ["websocket"],
    auth: { token },
  });
}

/** Module 11: a pickup-token screen — no session, just the display link's token. */
export function createDisplaySocket(displayToken: string): Socket {
  return io(WS_BASE_URL, {
    autoConnect: false,
    transports: ["websocket"],
    auth: { display: displayToken },
  });
}
