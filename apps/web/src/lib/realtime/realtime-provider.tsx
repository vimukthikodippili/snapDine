"use client";

import type { ApiErrorBody } from "@snapdine/types";
import {
  createContext,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { createRealtimeSocket } from "@/lib/socket-client";

export type RealtimeStatus = "connecting" | "live" | "offline";

type Handler = (payload: never) => void;

interface RealtimeContextValue {
  status: RealtimeStatus;
  /** Subscribe to a server event; returns the unsubscribe function. */
  subscribe: (event: string, handler: Handler) => () => void;
  /**
   * Called after every *re*-connect. Events emitted while disconnected are
   * lost, so consumers refetch their snapshot here.
   */
  onReconnect: (handler: () => void) => () => void;
}

const RealtimeContext = createContext<RealtimeContextValue | null>(null);

// One Socket.IO connection per tab, shared by every live view (header
// indicator, floor plan, kitchen strip). Owns authentication with a token
// provider — so an expired token is swapped for a fresh one on reconnect —
// and a gentle backoff when the server is unreachable.
export function RealtimeProvider({
  getToken,
  enabled,
  children,
}: {
  getToken: () => Promise<string | null>;
  enabled: boolean;
  children: React.ReactNode;
}) {
  const [status, setStatus] = useState<RealtimeStatus>("connecting");
  const handlers = useRef(new Map<string, Set<Handler>>());
  const reconnectHandlers = useRef(new Set<() => void>());
  const socketRef = useRef<ReturnType<typeof createRealtimeSocket> | null>(null);
  const getTokenRef = useRef(getToken);
  getTokenRef.current = getToken;

  useEffect(() => {
    if (!enabled) return;
    let disposed = false;
    let retries = 0;
    let connectedBefore = false;

    const socket = createRealtimeSocket("");
    socketRef.current = socket;

    // Fan every event out to the current subscribers.
    socket.onAny((event: string, payload: unknown) => {
      handlers.current.get(event)?.forEach((handler) => (handler as (p: unknown) => void)(payload));
    });
    socket.on("connect", () => {
      retries = 0;
      setStatus("live");
      if (connectedBefore) reconnectHandlers.current.forEach((h) => h());
      connectedBefore = true;
    });
    socket.on("disconnect", () => !disposed && setStatus("offline"));

    const connectWithFreshToken = async () => {
      const token = await getTokenRef.current();
      if (disposed || !token) return;
      socket.auth = { token };
      socket.connect();
    };
    const retry = async () => {
      if (disposed) return;
      setStatus("offline");
      const delay = Math.min(1000 * 2 ** retries++, 15_000);
      await new Promise((resolve) => setTimeout(resolve, delay));
      await connectWithFreshToken();
    };

    socket.on("connect_error", (error: Error & { data?: ApiErrorBody }) => {
      if (error.data?.code === "AUTH_TENANT_REQUIRED") {
        setStatus("offline"); // this account has no restaurant feed
        return;
      }
      void retry();
    });
    // The server closes sockets whose token expired; reconnect with a new one.
    socket.on("exception", (body: ApiErrorBody) => {
      if (body.code === "AUTH_TOKEN_EXPIRED") void retry();
    });

    void connectWithFreshToken();
    return () => {
      disposed = true;
      socket.removeAllListeners();
      socket.disconnect();
      socketRef.current = null;
    };
  }, [enabled]);

  const value = useMemo<RealtimeContextValue>(
    () => ({
      status,
      subscribe: (event, handler) => {
        const set = handlers.current.get(event) ?? new Set();
        set.add(handler);
        handlers.current.set(event, set);
        return () => set.delete(handler);
      },
      onReconnect: (handler) => {
        reconnectHandlers.current.add(handler);
        return () => reconnectHandlers.current.delete(handler);
      },
    }),
    [status],
  );

  return <RealtimeContext.Provider value={value}>{children}</RealtimeContext.Provider>;
}

export function useRealtime(): RealtimeContextValue {
  const context = useContext(RealtimeContext);
  if (!context) throw new Error("useRealtime must be used inside <RealtimeProvider>");
  return context;
}

/**
 * Subscribe to one realtime event for the lifetime of the component. The
 * handler may change between renders without resubscribing.
 */
export function useRealtimeEvent<T>(event: string, handler: (payload: T) => void) {
  const { subscribe } = useRealtime();
  const handlerRef = useRef(handler);
  handlerRef.current = handler;
  useEffect(
    () => subscribe(event, ((payload: T) => handlerRef.current(payload)) as Handler),
    [subscribe, event],
  );
}
