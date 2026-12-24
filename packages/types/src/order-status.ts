import { OrderSource, OrderStatus, OrderType, RejectionReason, UserRole } from './enums';
import type { TransitionActor } from './table-status';

// The order lifecycle, shared by the API (which enforces it) and the KDS
// (which uses it to decide which buttons to show):
//
//   PLACED ─accept─▶ ACCEPTED ─▶ PREPARING ─▶ READY ─▶ SERVED ─▶ BILLED
//      └──reject──▶ CANCELLED          ▲         │
//                                      └─recall──┘
//
// "Accept" is one kitchen action that passes through ACCEPTED straight to
// PREPARING (both logged) — accepting an order means starting to cook it.

export interface OrderTransitionRule {
  to: OrderStatus;
  by: readonly TransitionActor[];
}

const KITCHEN = [UserRole.KITCHEN, UserRole.RESTAURANT_ADMIN] as const;
const POS = [UserRole.CASHIER, UserRole.RESTAURANT_ADMIN] as const;

export const ORDER_TRANSITIONS: Record<OrderStatus, readonly OrderTransitionRule[]> = {
  [OrderStatus.PLACED]: [
    { to: OrderStatus.ACCEPTED, by: KITCHEN },
    { to: OrderStatus.CANCELLED, by: KITCHEN },
  ],
  [OrderStatus.ACCEPTED]: [
    { to: OrderStatus.PREPARING, by: KITCHEN },
    { to: OrderStatus.CANCELLED, by: KITCHEN },
  ],
  [OrderStatus.PREPARING]: [{ to: OrderStatus.READY, by: KITCHEN }],
  [OrderStatus.READY]: [
    { to: OrderStatus.PREPARING, by: KITCHEN }, // recall a mistaken "ready"
    // Handed over: at the table (waiter) or at the counter (cashier, "Collected").
    { to: OrderStatus.SERVED, by: [UserRole.WAITER, UserRole.RESTAURANT_ADMIN, UserRole.CASHIER, 'SYSTEM'] },
  ],
  [OrderStatus.SERVED]: [{ to: OrderStatus.BILLED, by: ['SYSTEM'] }],
  [OrderStatus.BILLED]: [],
  [OrderStatus.CANCELLED]: [],
  // --- Module 11: register sales. Paying moves a sale on (to the kitchen, or
  // straight to BILLED when nothing needs cooking) — done by the POS service.
  [OrderStatus.DRAFT]: [
    { to: OrderStatus.HELD, by: POS },
    { to: OrderStatus.PLACED, by: POS },
    { to: OrderStatus.BILLED, by: POS },
    { to: OrderStatus.CANCELLED, by: POS },
  ],
  [OrderStatus.HELD]: [
    { to: OrderStatus.DRAFT, by: POS },
    { to: OrderStatus.CANCELLED, by: POS },
  ],
  [OrderStatus.PENDING_PAYMENT]: [
    { to: OrderStatus.PLACED, by: POS },
    { to: OrderStatus.BILLED, by: POS },
    { to: OrderStatus.CANCELLED, by: POS },
    { to: OrderStatus.EXPIRED, by: ['SYSTEM'] },
  ],
  [OrderStatus.EXPIRED]: [],
};

/** Not yet a real order: never on the KDS, a bill or a report. */
export const PRE_SALE_STATUSES: readonly OrderStatus[] = [
  OrderStatus.DRAFT,
  OrderStatus.HELD,
  OrderStatus.PENDING_PAYMENT,
  OrderStatus.EXPIRED,
];

/** Excluded from sales figures, bills and "what's on the table". */
export const NON_SALE_STATUSES: readonly OrderStatus[] = [...PRE_SALE_STATUSES, OrderStatus.CANCELLED];

export function findOrderTransition(from: OrderStatus, to: OrderStatus) {
  return ORDER_TRANSITIONS[from].find((rule) => rule.to === to);
}

/** Orders the kitchen still has work on (shown on the KDS). */
export const KITCHEN_ACTIVE_STATUSES: readonly OrderStatus[] = [
  OrderStatus.PLACED,
  OrderStatus.ACCEPTED,
  OrderStatus.PREPARING,
  OrderStatus.READY,
];

/** Orders being cooked or waiting to start — the table is still "ordered". */
export const IN_KITCHEN_STATUSES: readonly OrderStatus[] = [
  OrderStatus.PLACED,
  OrderStatus.ACCEPTED,
  OrderStatus.PREPARING,
];

export const COOK_MINUTES_MIN = 1;
export const COOK_MINUTES_MAX = 180;

export const REJECTION_REASON_LABELS: Record<RejectionReason, string> = {
  [RejectionReason.OUT_OF_STOCK]: 'An item is out of stock',
  [RejectionReason.KITCHEN_CLOSING]: 'The kitchen is closing',
  [RejectionReason.TOO_BUSY]: 'The kitchen is too busy right now',
  [RejectionReason.OTHER]: 'The kitchen could not take this order',
};

// --- KDS ticket (GET /kitchen/orders) ----------------------------------------

export interface KitchenTicketItem {
  id: string;
  menuItemId: string;
  name: string;
  quantity: number;
  notes: string | null;
  /** Current menu availability — false = sold out since the order was placed. */
  isAvailable: boolean;
  /** Module 11: options chosen at the register ("Oat milk", "No ice"). */
  modifiers?: string[];
}

export interface KitchenTicket {
  id: string;
  code: string; // short human reference, e.g. "A1B2"
  status: OrderStatus;
  table: { id: string; label: string } | null;
  items: KitchenTicketItem[];
  createdAt: string;
  statusChangedAt: string;
  acceptedAt: string | null;
  readyAt: string | null;
  cookMinutes: number | null;
  estimatedReadyAt: string | null;
  /** "Waiter" tag on the ticket; everything else is identical. */
  source: OrderSource;
  /** Module 11: counter orders show "TAKEAWAY #42" instead of a table. */
  orderType?: OrderType;
  pickupToken?: number | null;
  /** Already paid at the counter. */
  paid?: boolean;
}

export interface KitchenQueue {
  tickets: KitchenTicket[];
  /** For clock-skew correction of every timer on the board. */
  serverTime: string;
}
