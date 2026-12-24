// Socket.IO event contract shared by apps/api's realtime gateway and any
// socket client (apps/web). Keeps event names and payload shapes typed on
// both ends of the wire.
import { OrderSource, OrderStatus, PaymentMethod, RejectionReason, TableStatus } from './enums';
import type { TableCallState } from './customer';
import { FloorTable, TableActorType } from './table-status';

export const SOCKET_EVENTS = {
  TABLE_STATUS_CHANGED: 'table.status_changed',
  ORDER_CREATED: 'order.created',
  ORDER_STATUS_CHANGED: 'order.status_changed',
  ORDER_COOK_TIME_SET: 'order.cook_time_set',
  // Non-status table changes (label, section, assigned waiter): full snapshot.
  TABLE_UPDATED: 'table.updated',
  // Availability/price/name changes, so open guest menus update live.
  MENU_ITEM_UPDATED: 'menu.item_updated',
  TABLE_REMOVED: 'table.removed',
  // Module 5: a table changed hands (auto-balancing or shift end).
  WAITER_ASSIGNED: 'waiter.assigned',
  // Module 5: the table's bill was settled.
  TABLE_PAID: 'table.paid',
  // Module 5: a waiter clocked in or out.
  SHIFT_CHANGED: 'shift.changed',
  // Module 6: payments against a table's bill (guest phones + staff).
  BILL_UPDATED: 'bill.updated',
  // Module 6: "Call waiter".
  TABLE_CALL_CREATED: 'table.call_created',
  TABLE_CALL_UPDATED: 'table.call_updated',
  // Module 9: the restaurant's subscription status changed (staff only).
  BILLING_STATUS_CHANGED: 'billing.status_changed',
  // Module 10: stock crossed a threshold downward / recovered (ADMIN + KITCHEN).
  INVENTORY_LOW_STOCK: 'inventory.low_stock',
  INVENTORY_RESTOCKED: 'inventory.restocked',
  INVENTORY_ITEM_CHANGED: 'inventory.item_changed',
  // Module 10: a bell notification for one user.
  NOTIFICATION_CREATED: 'notification.created',
  // Module 11: register feed (cashiers + admins).
  POS_ORDER_PAID: 'pos.order_paid',
  POS_PENDING_ORDER: 'pos.pending_order',
  POS_PENDING_RESOLVED: 'pos.pending_resolved',
  // Module 11: customer-facing pickup token board (display sockets only).
  BOARD_TOKEN: 'board.token',
  // Module 12: new audit entries (live view) and security alerts (owners/managers).
  AUDIT_CREATED: 'audit.created',
  AUDIT_ALERT: 'audit.alert',
} as const;

export type SocketEventName = (typeof SOCKET_EVENTS)[keyof typeof SOCKET_EVENTS];

export interface TableStatusChangedEvent {
  restaurantId: string;
  tableId: string;
  status: TableStatus;
  previousStatus: TableStatus;
  /** ISO-8601. Clients ignore events older than what they already show. */
  changedAt: string;
  isOverride: boolean;
  reason?: string;
  actor: { type: TableActorType; userId?: string; name?: string };
}

export interface TableUpdatedEvent {
  restaurantId: string;
  table: FloorTable;
}

export interface TableRemovedEvent {
  restaurantId: string;
  tableId: string;
}

// Public-safe: sent to guests' menus as well as staff.
export interface MenuItemUpdatedEvent {
  restaurantId: string;
  menuItemId: string;
  /** False when unavailable or archived: remove it from the visible menu. */
  visible: boolean;
  isAvailable: boolean;
  /** Module 10: auto-86'd by inventory and shown greyed out ("Sold out"). */
  soldOut?: boolean;
  /** Module 10: only set when few are left ("Only 3 left"); null clears the tag. */
  portionsLeft?: number | null;
}

export interface OrderCreatedEvent {
  restaurantId: string;
  orderId: string;
  tableId: string | null;
  status: OrderStatus;
  /** Same payload whichever way the order came in. */
  source: OrderSource;
}

export type AssignmentReason = 'SEATED' | 'MANUAL_ORDER' | 'SHIFT_ENDED';

export interface WaiterAssignedEvent {
  restaurantId: string;
  tableId: string;
  tableLabel: string;
  waiterId: string;
  waiterName: string;
  previousWaiterId: string | null;
  reason: AssignmentReason;
}

export interface TablePaidEvent {
  restaurantId: string;
  tableId: string;
  paymentId: string;
  /** Decimal string. */
  total: string;
  method: PaymentMethod;
}

// Sent to staff and the table's guests whenever money comes in.
export interface BillUpdatedEvent {
  restaurantId: string;
  tableId: string;
  total: string;
  paidAmount: string;
  balance: string;
  settled: boolean;
}

export interface TableCallEvent {
  restaurantId: string;
  tableId: string;
  tableLabel: string;
  call: TableCallState;
}

export interface ShiftChangedEvent {
  restaurantId: string;
  userId: string;
  onShift: boolean;
  /** ISO-8601 start of the open shift, when on shift. */
  startedAt: string | null;
}

export interface OrderStatusChangedEvent {
  restaurantId: string;
  orderId: string;
  tableId: string | null;
  status: OrderStatus;
  previousStatus: OrderStatus;
  /** ISO-8601; clients ignore events older than what they show. */
  changedAt: string;
  estimatedReadyAt?: string | null;
  rejectionReason?: RejectionReason;
  /** Staff only — stripped from the guest copy. */
  rejectionNote?: string;
}

// Starts / re-times the guest-facing countdown. serverTime lets clients
// correct for their own clock skew: remaining = estimatedReadyAt - serverTime
// at the moment of receipt, independent of the device clock.
export interface OrderCookTimeSetEvent {
  restaurantId: string;
  orderId: string;
  tableId: string | null;
  cookMinutes: number;
  estimatedReadyAt: string;
  serverTime: string;
}

// Room-naming helpers. The realtime gateway scopes clients via Socket.IO
// rooms (not literal dynamic namespaces — see Module 1 plan rationale), so
// both the server and any client helper derive room names from here.
//
// Staff join the whole-restaurant room; guests join only their own table's
// room, so one table's diners never see another table's orders.
export function restaurantRoom(restaurantId: string): string {
  return `restaurant:${restaurantId}`;
}

export function tableRoom(restaurantId: string, tableId: string): string {
  return `restaurant:${restaurantId}:table:${tableId}`;
}

// Module 10: staff of one role (inventory alerts go to ADMIN + KITCHEN only).
export function roleRoom(restaurantId: string, role: string): string {
  return `restaurant:${restaurantId}:role:${role}`;
}

// Module 10: one staff member (bell notifications).
export function userRoom(userId: string): string {
  return `user:${userId}`;
}

// Everyone viewing the restaurant's public menu (guests at any table).
/** Module 11: pickup-token screens. They hear token numbers and nothing else. */
export function boardRoom(restaurantId: string): string {
  return `restaurant:${restaurantId}:board`;
}

export function menuRoom(restaurantId: string): string {
  return `restaurant:${restaurantId}:menu`;
}
