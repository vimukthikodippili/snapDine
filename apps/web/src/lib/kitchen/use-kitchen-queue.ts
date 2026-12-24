"use client";

import {
  ErrorCode,
  OrderStatus,
  SOCKET_EVENTS,
  type KitchenQueue,
  type KitchenTicket,
  type MenuItemUpdatedEvent,
  type OrderCookTimeSetEvent,
  type OrderCreatedEvent,
  type OrderStatusChangedEvent,
  type RejectionReason,
} from "@snapdine/types";
import { toast } from "@snapdine/ui";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useCallback, useEffect, useRef, useState } from "react";
import { ApiError, errorMessage } from "@/lib/api-client";
import { useAuth } from "@/lib/auth/auth-context";
import { useRealtime, useRealtimeEvent } from "@/lib/realtime/realtime-provider";
import { clockOffset } from "./kitchen-time";
import {
  applyCookTime,
  applyMenuEvent,
  applyStatusEvent,
  upsertTicket,
  type QueueState,
} from "./queue-cache";

export const KITCHEN_KEY = ["kitchen-queue"] as const;
const FLASH_MS = 4000;
const STARTED: OrderStatus[] = [OrderStatus.ACCEPTED, OrderStatus.PREPARING, OrderStatus.READY];

/** The status another screen already moved the order to, from a 409. */
export function conflictStatus(error: unknown): OrderStatus | undefined {
  if (!(error instanceof ApiError) || error.code !== ErrorCode.ORDER_STATUS_CONFLICT) return undefined;
  return error.details.find((d) => d.field === "status")?.current as OrderStatus | undefined;
}

// The live KDS board: one snapshot from the API, then kept current by socket
// events alone. Exposes the tickets that just arrived so the board can flash
// them and chime.
export function useKitchenQueue(
  options: {
    onNewTicket?: (ticket: KitchenTicket) => void;
    /** An order the kitchen had already started was cancelled (e.g. the table was cleared). */
    onCancelledWhileCooking?: (ticket: KitchenTicket) => void;
  } = {},
) {
  const { authFetch, status } = useAuth();
  const queryClient = useQueryClient();
  const { onReconnect } = useRealtime();
  const onNewTicket = useRef(options.onNewTicket);
  onNewTicket.current = options.onNewTicket;
  const onCancelled = useRef(options.onCancelledWhileCooking);
  onCancelled.current = options.onCancelledWhileCooking;

  const queue = useQuery({
    queryKey: KITCHEN_KEY,
    queryFn: async (): Promise<QueueState> => {
      const data = await authFetch<KitchenQueue>("/kitchen/orders");
      return { tickets: data.tickets, offset: clockOffset(data.serverTime) };
    },
    enabled: status === "authenticated",
  });

  const setQueue = useCallback(
    (fn: (state: QueueState) => QueueState) =>
      queryClient.setQueryData<QueueState>(KITCHEN_KEY, (state) => (state ? fn(state) : state)),
    [queryClient],
  );

  const [fresh, setFresh] = useState<ReadonlySet<string>>(new Set());
  const timers = useRef(new Map<string, ReturnType<typeof setTimeout>>());
  const flash = useCallback((id: string) => {
    setFresh((prev) => new Set(prev).add(id));
    clearTimeout(timers.current.get(id));
    timers.current.set(
      id,
      setTimeout(() => {
        setFresh((prev) => {
          const next = new Set(prev);
          next.delete(id);
          return next;
        });
      }, FLASH_MS),
    );
  }, []);
  useEffect(() => {
    const pending = timers.current;
    return () => pending.forEach(clearTimeout);
  }, []);

  useRealtimeEvent<OrderCreatedEvent>(SOCKET_EVENTS.ORDER_CREATED, (event) => {
    // The event is deliberately thin; fetch the full ticket.
    authFetch<KitchenTicket>(`/kitchen/orders/${event.orderId}`)
      .then((ticket) => {
        setQueue((state) => upsertTicket(state, ticket));
        flash(ticket.id);
        onNewTicket.current?.(ticket);
      })
      .catch(() => void queryClient.invalidateQueries({ queryKey: KITCHEN_KEY }));
  });
  useRealtimeEvent<OrderStatusChangedEvent>(SOCKET_EVENTS.ORDER_STATUS_CHANGED, (event) => {
    if (event.status === OrderStatus.CANCELLED && STARTED.includes(event.previousStatus)) {
      const ticket = queryClient.getQueryData<QueueState>(KITCHEN_KEY)?.tickets.find((t) => t.id === event.orderId);
      if (ticket) onCancelled.current?.(ticket);
    }
    setQueue((state) => applyStatusEvent(state, event));
  });
  useRealtimeEvent<OrderCookTimeSetEvent>(SOCKET_EVENTS.ORDER_COOK_TIME_SET, (event) =>
    setQueue((state) => ({ ...applyCookTime(state, event), offset: clockOffset(event.serverTime) })),
  );
  useRealtimeEvent<MenuItemUpdatedEvent>(SOCKET_EVENTS.MENU_ITEM_UPDATED, (event) =>
    setQueue((state) => applyMenuEvent(state, event)),
  );

  // Events emitted while we were offline are lost: resync from the source.
  useEffect(
    () => onReconnect(() => void queryClient.invalidateQueries({ queryKey: KITCHEN_KEY })),
    [onReconnect, queryClient],
  );

  return {
    queue,
    tickets: queue.data?.tickets ?? [],
    offset: queue.data?.offset ?? 0,
    fresh,
  };
}

// --- Actions -------------------------------------------------------------------------

type TicketPatch = (ticket: KitchenTicket, serverNow: number) => KitchenTicket | null;

/**
 * Optimistic ticket mutation: patch the board immediately, roll back on
 * failure. A 409 whose current status is the one we were moving to means
 * another screen did the same thing first — that is success, not an error.
 */
function useTicketMutation<TVars extends { ticket: KitchenTicket }>(options: {
  request: (vars: TVars) => Promise<unknown>;
  optimistic: (vars: TVars) => TicketPatch;
  target?: (vars: TVars) => OrderStatus;
  errorTitle: string;
  success?: (vars: TVars) => string | undefined;
}) {
  const queryClient = useQueryClient();

  // Optimistic patches leave statusChangedAt alone, so the server's own event
  // (stamped with its real time) always passes the out-of-order guard.
  return useMutation({
    mutationFn: options.request,
    onMutate: async (vars: TVars) => {
      await queryClient.cancelQueries({ queryKey: KITCHEN_KEY });
      const previous = queryClient.getQueryData<QueueState>(KITCHEN_KEY);
      if (previous) {
        const patched = options.optimistic(vars)(vars.ticket, Date.now() + previous.offset);
        queryClient.setQueryData<QueueState>(KITCHEN_KEY, {
          ...previous,
          tickets: patched
            ? previous.tickets.map((t) => (t.id === patched.id ? patched : t))
            : previous.tickets.filter((t) => t.id !== vars.ticket.id),
        });
      }
      return { previous };
    },
    onError: (error, vars, context) => {
      const current = conflictStatus(error);
      if (current && options.target && current === options.target(vars)) {
        // Someone beat us to it; the board will catch up from their event.
        void queryClient.invalidateQueries({ queryKey: KITCHEN_KEY });
        return;
      }
      if (context?.previous) queryClient.setQueryData(KITCHEN_KEY, context.previous);
      if (current) {
        toast.info("Another screen got there first", { description: errorMessage(error) });
        void queryClient.invalidateQueries({ queryKey: KITCHEN_KEY });
        return;
      }
      toast.error(options.errorTitle, { description: errorMessage(error) });
    },
    onSuccess: (_result, vars) => {
      const message = options.success?.(vars);
      if (message) toast.success(message);
    },
  });
}

const iso = (ms: number) => new Date(ms).toISOString();
const plusMinutes = (ms: number, minutes: number) => iso(ms + minutes * 60_000);

export function useKitchenActions() {
  const { authFetch } = useAuth();

  const accept = useTicketMutation({
    request: ({ ticket, cookMinutes }: { ticket: KitchenTicket; cookMinutes: number }) =>
      authFetch(`/kitchen/orders/${ticket.id}/accept`, { method: "POST", body: { cookMinutes } }),
    optimistic:
      ({ cookMinutes }) =>
      (ticket, now) => ({
        ...ticket,
        status: OrderStatus.PREPARING,
        acceptedAt: iso(now),
        cookMinutes,
        estimatedReadyAt: plusMinutes(now, cookMinutes),
      }),
    target: () => OrderStatus.PREPARING,
    errorTitle: "Couldn't accept the order",
  });

  const reject = useTicketMutation({
    request: ({
      ticket,
      ...body
    }: {
      ticket: KitchenTicket;
      reason: RejectionReason;
      note?: string;
      soldOutItemIds?: string[];
    }) => authFetch(`/kitchen/orders/${ticket.id}/reject`, { method: "POST", body }),
    optimistic: () => () => null,
    target: () => OrderStatus.CANCELLED,
    errorTitle: "Couldn't reject the order",
    success: ({ ticket }) => `Order ${ticket.code} rejected — the table has been told`,
  });

  const extend = useTicketMutation({
    request: ({ ticket, minutes }: { ticket: KitchenTicket; minutes: number }) =>
      authFetch(`/kitchen/orders/${ticket.id}/cook-time`, { method: "PATCH", body: { minutes } }),
    optimistic:
      ({ minutes }) =>
      (ticket, now) => ({ ...ticket, cookMinutes: minutes, estimatedReadyAt: plusMinutes(now, minutes) }),
    errorTitle: "Couldn't update the cook time",
  });

  const setStatus = useTicketMutation({
    request: ({ ticket, status }: { ticket: KitchenTicket; status: OrderStatus.READY | OrderStatus.PREPARING }) =>
      authFetch(`/kitchen/orders/${ticket.id}/status`, {
        method: "PATCH",
        body: { status, expectedStatus: ticket.status },
      }),
    optimistic:
      ({ status }) =>
      (ticket, now) => ({
        ...ticket,
        status,
        readyAt: status === OrderStatus.READY ? iso(now) : null,
      }),
    target: ({ status }) => status,
    errorTitle: "Couldn't update the order",
  });

  return { accept, reject, extend, setStatus };
}

/** Kitchen "86": mark a dish sold out from a ticket (Module 3 endpoint). */
export function useEightySix() {
  const { authFetch } = useAuth();
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ menuItemId }: { menuItemId: string; name: string }) =>
      authFetch(`/admin/menu/items/${menuItemId}/availability`, {
        method: "PATCH",
        body: { isAvailable: false },
      }),
    onSuccess: (_r, { menuItemId, name }) => {
      queryClient.setQueryData<QueueState>(KITCHEN_KEY, (state) =>
        state
          ? applyMenuEvent(state, { restaurantId: "", menuItemId, visible: false, isAvailable: false })
          : state,
      );
      toast.success(`${name} marked sold out`, { description: "Guests no longer see it." });
    },
    onError: (error) => toast.error("Couldn't mark it sold out", { description: errorMessage(error) }),
  });
}
