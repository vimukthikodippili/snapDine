import {
  OrderSource,
  OrderStatus,
  PaymentProvider,
  PaymentShareKind,
  PaymentStatus,
  RejectionReason,
  TableCallReason,
  TableCallStatus,
} from './enums';
import type { BillOrder } from './waiter';

// Module 6 — Customer Ordering PWA contract (guest JWT routes).
// Money is always a Decimal string ("249.50").

// --- Orders ---------------------------------------------------------------------

export interface GuestOrderItem {
  id: string;
  menuItemId: string;
  name: string;
  quantity: number;
  notes: string | null;
  unitPrice: string;
}

export interface GuestOrder {
  id: string;
  code: string;
  status: OrderStatus;
  source: OrderSource;
  /** Placed from this phone. */
  mine: boolean;
  paid: boolean;
  items: GuestOrderItem[];
  subtotal: string;
  createdAt: string;
  statusChangedAt: string;
  acceptedAt: string | null;
  readyAt: string | null;
  servedAt: string | null;
  cookMinutes: number | null;
  estimatedReadyAt: string | null;
  rejectionReason: RejectionReason | null;
}

export interface GuestOrdersResponse {
  orders: GuestOrder[];
  /** For skew-free countdowns on the guest's own clock. */
  serverTime: string;
}

// --- Bill & payments --------------------------------------------------------------

export const SPLIT_PARTS_MIN = 2;
export const SPLIT_PARTS_MAX = 20;

/** Simulator cards (test provider only — never accepted in production). */
export const TEST_CARDS = {
  success: '4242424242424242',
  decline: '4000000000000002',
} as const;

export interface GuestBillSplit {
  parts: number;
  /** Every share but the last; the last share takes the rounding remainder. */
  shareAmount: string;
  lastShareAmount: string;
  paidShares: number;
}

export interface GuestBill {
  table: { id: string; label: string };
  currency: string;
  tippingEnabled: boolean;
  /** First name of the table's waiter, for "your tip goes to …". */
  waiterName: string | null;
  taxRatePercent: string;
  serviceChargePercent: string;
  orders: BillOrder[];
  subtotal: string;
  taxAmount: string;
  serviceCharge: string;
  total: string;
  paidAmount: string;
  balance: string;
  settled: boolean;
  /** Once a share has been paid the table is locked to that way of splitting. */
  lockedMode: PaymentShareKind.EQUAL_SHARE | PaymentShareKind.MY_ITEMS | null;
  split: GuestBillSplit | null;
  /** What "pay for my items" would charge this phone (incl. tax/service), if anything. */
  myItems: { amount: string; orderIds: string[] } | null;
  /** Module 8: which processor takes card/UPI payments here. */
  paymentProvider: PaymentProvider;
  /** Module 8: this phone's paid receipts for the visit. */
  myReceipts: Array<{ paymentId: string; receiptNumber: string; charged: string; token: string }>;
}

export interface GuestPaymentRequest {
  mode: PaymentShareKind;
  /** Optional: where to email the receipt. */
  receiptEmail?: string;
  /** EQUAL_SHARE: number of people (fixed once the first share is paid). */
  parts?: number;
  tipAmount?: string;
  idempotencyKey: string;
}

/** What the browser needs to open the gateway's checkout (Module 8). */
export type GatewayCheckout =
  | { provider: PaymentProvider.TEST }
  | {
      provider: PaymentProvider.RAZORPAY;
      keyId: string;
      orderId: string;
      /** Minor units (paise). */
      amount: number;
      currency: string;
    };

export interface PaymentIntentResult {
  paymentId: string;
  status: PaymentStatus;
  provider: PaymentProvider;
  /** Hand to the provider's client SDK (Module 8); opaque for the test provider. */
  clientSecret: string | null;
  /** How to open the provider's checkout; null once the payment is final. */
  checkout: GatewayCheckout | null;
  mode: PaymentShareKind;
  amount: string;
  tipAmount: string;
  /** amount + tip — what the card is charged. */
  charge: string;
  currency: string;
  replayed: boolean;
}

export interface ConfirmTestPaymentRequest {
  /** Test provider only: card number entered in the simulator form. */
  cardNumber: string;
}

export interface PaymentConfirmResult {
  paymentId: string;
  status: PaymentStatus;
  amount: string;
  tipAmount: string;
  balance: string;
  settled: boolean;
  receiptNumber: string | null;
  /** Signed link to the public receipt page (survives the table session). */
  receiptToken: string | null;
  /** Set when the money came in after someone else paid: it's being refunded. */
  refunded: boolean;
}

/** Razorpay Checkout's success handler payload, passed to /verify. */
export interface RazorpayVerifyRequest {
  razorpayOrderId: string;
  razorpayPaymentId: string;
  razorpaySignature: string;
}

// --- Receipts (Module 8) ------------------------------------------------------------

export interface ReceiptLine {
  name: string;
  quantity: number;
  unitPrice: string;
  total: string;
}

export interface ReceiptView {
  paymentId: string;
  receiptNumber: string;
  issuedAt: string;
  /** Formatted in the restaurant's timezone, e.g. "22 Oct 2026, 8:41 pm". */
  issuedAtLocal: string;
  restaurant: { name: string; address: string; phone: string | null };
  table: string | null;
  currency: string;
  /** What this payment covered. */
  kind: PaymentShareKind;
  /** "Your share 1 of 3" for an equal split. */
  shareLabel: string | null;
  lines: ReceiptLine[];
  subtotal: string;
  taxLabel: string | null;
  taxAmount: string;
  serviceLabel: string | null;
  serviceCharge: string;
  /** The bill total this payment was part of. */
  billTotal: string;
  amount: string;
  tipAmount: string;
  charged: string;
  refundedAmount: string;
  method: string;
  providerReference: string | null;
  status: PaymentStatus;
}

// --- Call waiter ------------------------------------------------------------------

export const TABLE_CALL_COOLDOWN_SECONDS = 60;

export interface TableCallState {
  id: string;
  reason: TableCallReason;
  status: TableCallStatus;
  createdAt: string;
  acknowledgedAt: string | null;
  /** First name of the waiter on the way. */
  acknowledgedBy: string | null;
  resolvedAt: string | null;
}

export interface TableCallRequest {
  reason: TableCallReason;
}

// --- Reviews & ratings ------------------------------------------------------------

export const REVIEW_COMMENT_MAX = 500;
/** Dish ratings are shown publicly only from this many ratings up. */
export const RATING_MIN_COUNT = 3;

export interface ReviewRequest {
  rating: number;
  comment?: string;
  dishes?: Array<{ menuItemId: string; rating: number; comment?: string }>;
}

export interface ReviewState {
  /** Already reviewed this visit from this phone. */
  submitted: boolean;
  /** Something of mine has been served, so a review makes sense. */
  reviewable: boolean;
  /** Dishes served to this phone, to rate one by one. */
  dishes: Array<{ menuItemId: string; name: string; photoUrl: string | null }>;
}

export interface MenuItemRating {
  average: number;
  count: number;
}
