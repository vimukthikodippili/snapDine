"use client";

import {
  ErrorCode,
  OrderStatus,
  SOCKET_EVENTS,
  TableStatus,
  type GuestOrdersResponse,
  type OrderCookTimeSetEvent,
  type OrderStatusChangedEvent,
  type TableCallEvent,
  type TableCallState,
  type TableStatusChangedEvent,
} from "@snapdine/types";
import { useQueryClient } from "@tanstack/react-query";
import { createContext, useCallback, useContext, useEffect, useMemo, useState } from "react";
import { ApiError, apiFetch, type RequestOptions } from "@/lib/api-client";
import { isRestaurantUnavailable } from "@/components/guest/restaurant-unavailable";
import { clearGuestSession, type StoredGuestSession } from "@/lib/guest-session";
import { clockOffset } from "@/lib/kitchen/kitchen-time";
import { loadDraft, saveDraft, type Cart } from "@/lib/menu/cart";
import { useRealtime, useRealtimeEvent } from "@/lib/realtime/realtime-provider";

export const guestKeys = {
  all: ["guest"] as const,
  orders: ["guest", "orders"] as const,
  bill: ["guest", "bill"] as const,
  call: ["guest", "call"] as const,
  review: ["guest", "review"] as const,
};

interface GuestContextValue {
  session: StoredGuestSession;
  /** URL prefix of every guest page: /order/{qrToken}. */
  base: string;
  cart: Cart;
  setCart: (cart: Cart) => void;
  /** serverTime − device time, for countdowns that ignore a wrong phone clock. */
  offset: number;
  setOffsetFrom: (serverTime: string) => void;
  /** Authenticated fetch; a finished seating ends the session everywhere. */
  guestFetch: <T>(path: string, options?: RequestOptions) => Promise<T>;
  sessionEnded: boolean;
  endSession: () => void;
  /** The restaurant stopped taking orders mid-visit (e.g. account paused). */
  unavailable: boolean;
  markUnavailable: () => void;
}

const GuestContext = createContext<GuestContextValue | null>(null);

export function useGuest(): GuestContextValue {
  const context = useContext(GuestContext);
  if (!context) throw new Error("useGuest must be used inside <GuestProvider>");
  return context;
}

export function isSessionOver(error: unknown): boolean {
  return (
    error instanceof ApiError &&
    (error.code === ErrorCode.TABLE_SESSION_ENDED ||
      error.code === ErrorCode.AUTH_TOKEN_EXPIRED ||
      error.code === ErrorCode.AUTH_TOKEN_INVALID ||
      error.status === 401)
  );
}

export function GuestProvider({ session, children }: { session: StoredGuestSession; children: React.ReactNode }) {
  const draftScope = `guest.${session.table.id}.${session.expiresAt}`;
  const [cart, setCartState] = useState<Cart>([]);
  useEffect(() => setCartState(loadDraft(draftScope, true)), [draftScope]);
  const setCart = useCallback(
    (next: Cart) => {
      setCartState(next);
      saveDraft(draftScope, next, true);
    },
    [draftScope],
  );

  const [offset, setOffset] = useState(0);
  const setOffsetFrom = useCallback((serverTime: string) => setOffset(clockOffset(serverTime)), []);

  const [sessionEnded, setSessionEnded] = useState(false);
  const endSession = useCallback(() => {
    clearGuestSession();
    setSessionEnded(true);
  }, []);

  const [unavailable, setUnavailable] = useState(false);
  const markUnavailable = useCallback(() => setUnavailable(true), []);

  const guestFetch = useCallback(
    async <T,>(path: string, options: RequestOptions = {}) => {
      try {
        return await apiFetch<T>(path, { ...options, token: session.accessToken });
      } catch (error) {
        if (isSessionOver(error)) endSession();
        else if (error instanceof ApiError && isRestaurantUnavailable(error.code)) markUnavailable();
        throw error;
      }
    },
    [session.accessToken, endSession, markUnavailable],
  );

  const value = useMemo(
    () => ({
      session,
      base: `/order/${encodeURIComponent(session.qrToken)}`,
      cart,
      setCart,
      offset,
      setOffsetFrom,
      guestFetch,
      sessionEnded,
      endSession,
      unavailable,
      markUnavailable,
    }),
    [session, cart, setCart, offset, setOffsetFrom, guestFetch, sessionEnded, endSession, unavailable, markUnavailable],
  );
  return (
    <GuestContext.Provider value={value}>
      <GuestLive />
      {children}
    </GuestContext.Provider>
  );
}

/** Pure: apply a status event to the guest's order list (newer events only). */
export function applyGuestStatus(
  data: GuestOrdersResponse | undefined,
  event: OrderStatusChangedEvent,
): GuestOrdersResponse | undefined {
  if (!data) return data;
  let changed = false;
  const orders = data.orders.map((o) => {
    if (o.id !== event.orderId || Date.parse(event.changedAt) < Date.parse(o.statusChangedAt)) return o;
    changed = true;
    return {
      ...o,
      status: event.status,
      statusChangedAt: event.changedAt,
      ...(event.estimatedReadyAt !== undefined ? { estimatedReadyAt: event.estimatedReadyAt } : {}),
      ...(event.status === OrderStatus.READY ? { readyAt: event.changedAt } : {}),
      ...(event.status === OrderStatus.PREPARING && event.previousStatus === OrderStatus.READY ? { readyAt: null } : {}),
      ...(event.status === OrderStatus.SERVED ? { servedAt: event.changedAt } : {}),
      ...(event.status === OrderStatus.BILLED ? { paid: true } : {}),
      ...(event.rejectionReason ? { rejectionReason: event.rejectionReason } : {}),
    };
  });
  return changed ? { ...data, orders } : data;
}

export function applyGuestCookTime(
  data: GuestOrdersResponse | undefined,
  event: OrderCookTimeSetEvent,
): GuestOrdersResponse | undefined {
  if (!data) return data;
  return {
    ...data,
    orders: data.orders.map((o) =>
      o.id === event.orderId
        ? {
            ...o,
            cookMinutes: event.cookMinutes,
            estimatedReadyAt: event.estimatedReadyAt,
            acceptedAt: o.acceptedAt ?? event.serverTime,
          }
        : o,
    ),
  };
}

// Keeps every guest screen live from the table's socket room — the status
// ring, the bill and the waiter call update with no polling.
function GuestLive() {
  const { setOffsetFrom, endSession, session } = useGuest();
  const queryClient = useQueryClient();
  const { onReconnect } = useRealtime();

  useRealtimeEvent<OrderStatusChangedEvent>(SOCKET_EVENTS.ORDER_STATUS_CHANGED, (event) => {
    queryClient.setQueryData<GuestOrdersResponse>(guestKeys.orders, (d) => applyGuestStatus(d, event));
    void queryClient.invalidateQueries({ queryKey: guestKeys.bill });
    void queryClient.invalidateQueries({ queryKey: guestKeys.review });
  });
  useRealtimeEvent<OrderCookTimeSetEvent>(SOCKET_EVENTS.ORDER_COOK_TIME_SET, (event) => {
    setOffsetFrom(event.serverTime);
    queryClient.setQueryData<GuestOrdersResponse>(guestKeys.orders, (d) => applyGuestCookTime(d, event));
  });
  // Another phone at the table ordered: fetch the new order.
  useRealtimeEvent(SOCKET_EVENTS.ORDER_CREATED, () => {
    void queryClient.invalidateQueries({ queryKey: guestKeys.orders });
    void queryClient.invalidateQueries({ queryKey: guestKeys.bill });
  });
  useRealtimeEvent(SOCKET_EVENTS.BILL_UPDATED, () => void queryClient.invalidateQueries({ queryKey: guestKeys.bill }));
  useRealtimeEvent(SOCKET_EVENTS.TABLE_PAID, () => {
    void queryClient.invalidateQueries({ queryKey: guestKeys.bill });
    void queryClient.invalidateQueries({ queryKey: guestKeys.orders });
  });
  const onCall = (event: TableCallEvent) => queryClient.setQueryData<TableCallState | null>(guestKeys.call, event.call);
  useRealtimeEvent<TableCallEvent>(SOCKET_EVENTS.TABLE_CALL_CREATED, onCall);
  useRealtimeEvent<TableCallEvent>(SOCKET_EVENTS.TABLE_CALL_UPDATED, onCall);
  // The table was cleared: this party's session is over.
  useRealtimeEvent<TableStatusChangedEvent>(SOCKET_EVENTS.TABLE_STATUS_CHANGED, (event) => {
    if (
      event.tableId === session.table.id &&
      (event.status === TableStatus.CLEANING || event.status === TableStatus.AVAILABLE)
    ) {
      endSession();
    }
  });

  useEffect(
    () => onReconnect(() => void queryClient.invalidateQueries({ queryKey: guestKeys.all })),
    [onReconnect, queryClient],
  );
  return null;
}
