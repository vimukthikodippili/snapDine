import { OrderSource, OrderStatus, PaymentMethod, PaymentSource, TableStatus } from './enums';
import type { FloorTable } from './table-status';

// Module 5 — Waiter App contract (shared by apps/api and apps/web).
// Money is always a Decimal string ("249.50"): never parse to float for math.

// --- Shift -----------------------------------------------------------------------

export interface ShiftState {
  onShift: boolean;
  /** ISO-8601, when on shift. */
  startedAt: string | null;
}

// --- Tables ------------------------------------------------------------------------

/** Tables that need the waiter now: food waiting, or the guests want the bill. */
export const ATTENTION_STATUSES: readonly TableStatus[] = [
  TableStatus.READY_TO_SERVE,
  TableStatus.NEEDS_BILL,
];

export function needsAttention(table: Pick<FloorTable, 'status'>): boolean {
  return ATTENTION_STATUSES.includes(table.status);
}

export interface MyTablesResponse {
  shift: ShiftState;
  tables: FloorTable[];
  attentionCount: number;
}

// --- Manual orders -------------------------------------------------------------------

export interface ManualOrderItem {
  menuItemId: string;
  quantity: number;
  notes?: string;
}

export interface ManualOrderRequest {
  tableId: string;
  items: ManualOrderItem[];
}

export interface CreatedOrder {
  id: string;
  tableId: string | null;
  status: OrderStatus;
  source: OrderSource;
  subtotal: string;
  totalAmount: string;
  createdAt: string;
}

/** Quantity bounds per line, enforced by the API and the menu steppers. */
export const ORDER_LINE_QTY_MAX = 50;
export const ORDER_NOTE_MAX = 200;

// --- Bill & payment ---------------------------------------------------------------

export interface BillOrderLine {
  name: string;
  quantity: number;
  unitPrice: string;
  lineTotal: string;
}

export interface BillOrder {
  id: string;
  code: string;
  status: OrderStatus;
  source: OrderSource;
  createdAt: string;
  subtotal: string;
  items: BillOrderLine[];
  /** Paid already (e.g. a guest paid for their own items). */
  paid: boolean;
  /** Guest view only: ordered from this phone. */
  mine?: boolean;
}

export interface TableBill {
  table: { id: string; label: string; status: TableStatus };
  currency: string;
  tippingEnabled: boolean;
  taxRatePercent: string;
  serviceChargePercent: string;
  orders: BillOrder[];
  /** Orders still in the kitchen or waiting to be served: settle after serving. */
  blockingOrderIds: string[];
  subtotal: string;
  taxAmount: string;
  serviceCharge: string;
  total: string;
  /** Module 6: already paid by guests' phones (partial shares). */
  paidAmount: string;
  /** What's left to pay — a waiter settlement charges exactly this. */
  balance: string;
}

/** Methods a waiter can record at the table (online UPI/wallet go through guest checkout). */
export const MANUAL_PAYMENT_METHODS = [PaymentMethod.CASH, PaymentMethod.CARD] as const;
export type ManualPaymentMethod = (typeof MANUAL_PAYMENT_METHODS)[number];

export interface ManualPaymentRequest {
  tableId: string;
  method: ManualPaymentMethod;
  /** Must equal the bill total the waiter was shown (guards against a changed bill). */
  amount: string;
  /** Cash only: what the guest handed over (covers amount + tip). */
  tenderedAmount?: string;
  tipAmount?: string;
  /** One per payment attempt; a retry with the same key returns the first result. */
  idempotencyKey: string;
}

export interface ManualPaymentResult {
  paymentId: string;
  tableId: string;
  method: PaymentMethod;
  amount: string;
  tipAmount: string;
  tenderedAmount: string | null;
  changeGiven: string | null;
  paidOrderIds: string[];
  createdAt: string;
  /** True when this response replays an earlier attempt with the same key. */
  replayed: boolean;
  /** Module 8: sequential receipt number + signed link to the receipt. */
  receiptNumber: string | null;
  receiptToken: string | null;
}

export interface ManualTipRequest {
  orderId: string;
  amount: string;
  method: ManualPaymentMethod;
}

// --- Earnings -------------------------------------------------------------------------

export type EarningsRange = 'today' | 'week' | 'month';
export const EARNINGS_RANGES: readonly EarningsRange[] = ['today', 'week', 'month'];

export interface EarningsDay {
  /** YYYY-MM-DD in the restaurant's timezone. */
  date: string;
  total: string;
  count: number;
}

export interface WaiterEarnings {
  range: EarningsRange;
  currency: string;
  from: string;
  to: string;
  total: string;
  cash: string;
  card: string;
  online: string;
  tipCount: number;
  days: EarningsDay[];
  recent: Array<{
    id: string;
    amount: string;
    method: PaymentMethod | null;
    /** ONLINE = the guest tipped at checkout; WAITER_MANUAL = logged at the table. */
    source: PaymentSource;
    tableLabel: string | null;
    createdAt: string;
  }>;
}
