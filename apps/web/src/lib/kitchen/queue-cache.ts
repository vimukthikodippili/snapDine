import {
  KITCHEN_ACTIVE_STATUSES,
  OrderStatus,
  type KitchenTicket,
  type MenuItemUpdatedEvent,
  type OrderCookTimeSetEvent,
  type OrderStatusChangedEvent,
} from "@snapdine/types";

// Pure reducers for the KDS cache. Each returns the same array when nothing
// changed, so React skips re-rendering.

export interface QueueState {
  tickets: KitchenTicket[];
  /** serverTime − device time, for skew-free timers. */
  offset: number;
}

export function upsertTicket(state: QueueState, ticket: KitchenTicket): QueueState {
  if (!KITCHEN_ACTIVE_STATUSES.includes(ticket.status)) {
    return { ...state, tickets: state.tickets.filter((t) => t.id !== ticket.id) };
  }
  const index = state.tickets.findIndex((t) => t.id === ticket.id);
  if (index === -1) return { ...state, tickets: [...state.tickets, ticket] };
  const tickets = [...state.tickets];
  tickets[index] = ticket;
  return { ...state, tickets };
}

export function applyStatusEvent(state: QueueState, event: OrderStatusChangedEvent): QueueState {
  const current = state.tickets.find((t) => t.id === event.orderId);
  if (!current) return state;
  // Out-of-order delivery: ignore anything older than what we show.
  if (Date.parse(event.changedAt) < Date.parse(current.statusChangedAt)) return state;
  if (!KITCHEN_ACTIVE_STATUSES.includes(event.status)) {
    // Served, cancelled, billed: off the board.
    return { ...state, tickets: state.tickets.filter((t) => t.id !== event.orderId) };
  }
  if (current.status === event.status && current.statusChangedAt === event.changedAt) return state;
  return upsertTicket(state, {
    ...current,
    status: event.status,
    statusChangedAt: event.changedAt,
    readyAt: event.status === OrderStatus.READY ? event.changedAt : event.status === OrderStatus.PREPARING ? null : current.readyAt,
    ...(event.estimatedReadyAt !== undefined ? { estimatedReadyAt: event.estimatedReadyAt } : {}),
  });
}

export function applyCookTime(state: QueueState, event: OrderCookTimeSetEvent): QueueState {
  const current = state.tickets.find((t) => t.id === event.orderId);
  if (!current) return state;
  return upsertTicket(state, {
    ...current,
    cookMinutes: event.cookMinutes,
    estimatedReadyAt: event.estimatedReadyAt,
    // A re-time restarts the window the urgency colours are measured over.
    acceptedAt: current.acceptedAt ?? event.serverTime,
  });
}

export function applyMenuEvent(state: QueueState, event: MenuItemUpdatedEvent): QueueState {
  let changed = false;
  const tickets = state.tickets.map((t) => {
    if (!t.items.some((i) => i.menuItemId === event.menuItemId && i.isAvailable !== event.visible)) return t;
    changed = true;
    return {
      ...t,
      items: t.items.map((i) => (i.menuItemId === event.menuItemId ? { ...i, isAvailable: event.visible } : i)),
    };
  });
  return changed ? { ...state, tickets } : state;
}
