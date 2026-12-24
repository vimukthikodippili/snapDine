// Module 11 — POS & counter sales. Shared by the API and the web register.
// Money and quantities travel as decimal strings; never do money maths in floats.

import { OrderStatus } from './enums';
import type { OrderSource, OrderType, PaymentMethod } from './enums';

export enum BusinessType {
  RESTAURANT = 'RESTAURANT',
  CAFE = 'CAFE',
  TAKEAWAY = 'TAKEAWAY',
  RETAIL = 'RETAIL',
}

export interface BusinessFeatures {
  tablesEnabled: boolean;
  kitchenEnabled: boolean;
  qrOrderingEnabled: boolean;
}

/** Presets fill the switches; every switch stays editable afterwards. */
export const BUSINESS_PRESETS: Record<BusinessType, BusinessFeatures & { label: string; description: string }> = {
  [BusinessType.RESTAURANT]: {
    label: 'Restaurant',
    description: 'Tables, QR ordering at the table and a kitchen screen.',
    tablesEnabled: true,
    kitchenEnabled: true,
    qrOrderingEnabled: true,
  },
  [BusinessType.CAFE]: {
    label: 'Café',
    description: 'Order at the counter, a few tables, drinks made to order.',
    tablesEnabled: true,
    kitchenEnabled: true,
    qrOrderingEnabled: true,
  },
  [BusinessType.TAKEAWAY]: {
    label: 'Takeaway',
    description: 'No tables. Customers get a token number and collect when it’s ready.',
    tablesEnabled: false,
    kitchenEnabled: true,
    qrOrderingEnabled: true,
  },
  [BusinessType.RETAIL]: {
    label: 'Retail shop',
    description: 'No tables, no kitchen. Scan barcodes, take payment, done.',
    tablesEnabled: false,
    kitchenEnabled: false,
    qrOrderingEnabled: false,
  },
};

/** Per-item tax treatment. STANDARD uses the restaurant's tax rate. */
export enum TaxClass {
  STANDARD = 'STANDARD',
  EXEMPT = 'EXEMPT',
}

export enum DiscountType {
  PERCENT = 'PERCENT',
  AMOUNT = 'AMOUNT',
}

export enum ShiftStatus {
  OPEN = 'OPEN',
  CLOSED = 'CLOSED',
}

export enum CashMovementType {
  PAID_IN = 'PAID_IN',
  PAID_OUT = 'PAID_OUT',
}

export const POS_LIMITS = {
  lineQtyMax: 999,
  linesMax: 200,
  noteMax: 140,
  modifiersMax: 10,
  modifierMax: 40,
  reasonMax: 200,
  /** Largest single amount the register accepts (₹10,00,000). */
  amountMax: 1_000_000,
  pinMinLength: 4,
  pinMaxLength: 6,
  pinMaxAttempts: 3,
  pinLockMinutes: 15,
  heldLabelMax: 40,
} as const;

export const PAYMENT_METHOD_LABEL: Record<PaymentMethod, string> = {
  CASH: 'Cash',
  CARD: 'Card',
  UPI: 'UPI / QR',
  WALLET: 'Wallet',
  OTHER: 'Other',
} as Record<PaymentMethod, string>;

/** Quick-cash notes per currency (the register adds "Exact" in front). */
export const QUICK_CASH: Record<string, number[]> = {
  INR: [10, 20, 50, 100, 200, 500, 2000],
  USD: [1, 5, 10, 20, 50, 100],
  EUR: [5, 10, 20, 50, 100],
  GBP: [5, 10, 20, 50],
  AED: [5, 10, 20, 50, 100, 200],
};

// --- Register setup -----------------------------------------------------------------

export interface RegisterView {
  id: string;
  name: string;
  code: string;
  isActive: boolean;
  /** Who is selling on it right now (open shift), if anyone. */
  openShift: { id: string; cashierName: string; openedAt: string } | null;
}

/** Everything the register needs to price and print, in one call. */
export interface PosConfig {
  restaurantId: string;
  restaurantName: string;
  currency: string;
  timezone: string;
  businessType: BusinessType;
  features: BusinessFeatures;
  taxInclusive: boolean;
  taxRatePercent: string;
  serviceChargePercent: string;
  maxCashierDiscountPct: string;
  receiptHeader: string | null;
  receiptFooter: string | null;
  payAtCounterEnabled: boolean;
  registers: RegisterView[];
  /** Signed-in user: can they approve their own over-limit discounts/refunds? */
  canApprove: boolean;
  hasPin: boolean;
}

// --- Products -------------------------------------------------------------------------

export interface PosCategory {
  id: string | null;
  name: string;
}

export interface PosProduct {
  id: string;
  name: string;
  price: string;
  categoryId: string | null;
  photoUrl: string | null;
  barcode: string | null;
  sku: string | null;
  taxClass: TaxClass;
  isRetailProduct: boolean;
  quickKey: boolean;
  openPrice: boolean;
  isVegetarian: boolean;
  /** Parent product when this is a variant (size, flavour). */
  variantOf: string | null;
  variantName: string | null;
  isAvailable: boolean;
  /** Module 10: how many can still be sold (null = not tracked). */
  stockLeft: number | null;
}

export interface PosCatalog {
  categories: PosCategory[];
  products: PosProduct[];
}

// --- Cart & pricing -------------------------------------------------------------------

export interface PosLineInput {
  /** Omit for a quick sale (open item with no menu entry). */
  menuItemId?: string | null;
  quantity: number;
  notes?: string | null;
  modifiers?: string[];
  /** Required for open-price products and quick sales; ignored otherwise. */
  unitPrice?: string | null;
  /** Quick sale only: what to print, e.g. "Misc". */
  name?: string | null;
  /** Line discount (needs a reason on the order). */
  discount?: { type: DiscountType; value: string } | null;
}

export interface PosBillDiscountInput {
  type: DiscountType;
  value: string;
}

/**
 * Creates or replaces an open sale (DRAFT). The whole cart is sent every time;
 * the server reprices it and returns the authoritative totals.
 */
export interface UpsertPosOrderRequest {
  orderType: OrderType;
  lines: PosLineInput[];
  /** Only when tables are enabled (a dine-in tab). */
  tableId?: string | null;
  /** Whole-bill discount; null removes it. */
  discount?: PosBillDiscountInput | null;
  /** Required whenever the sale has any discount (bill or line). */
  discountReason?: string | null;
  /** A manager's PIN, when the discount is above the cashier's limit. */
  managerPin?: string | null;
}

export interface HoldPosOrderRequest {
  label?: string | null;
}

export interface PosTotals {
  /** Σ unit × qty, as rung up (tax-inclusive prices when taxInclusive). */
  subtotal: string;
  lineDiscounts: string;
  billDiscount: string;
  discountTotal: string;
  /** Net of discounts and tax. */
  taxableAmount: string;
  taxAmount: string;
  serviceCharge: string;
  total: string;
  taxInclusive: boolean;
  /** Tax by class (for the receipt and the tax summary). */
  taxBreakdown: Array<{ taxClass: TaxClass; ratePercent: string; taxable: string; tax: string }>;
}

export interface PosOrderLine {
  id: string;
  menuItemId: string;
  name: string;
  quantity: number;
  unitPrice: string;
  notes: string | null;
  modifiers: string[];
  lineDiscount: string;
  lineTotal: string;
  refundedQty: number;
  taxClass: TaxClass;
  /** Whether the kitchen cooks it (not retail / not quick sale). */
  goesToKitchen: boolean;
}

export interface PosPaymentView {
  id: string;
  method: PaymentMethod;
  amount: string;
  tendered: string | null;
  change: string | null;
  reference: string | null;
  refunded: string;
  createdAt: string;
}

export interface PosRefundView {
  id: string;
  amount: string;
  method: PaymentMethod;
  reason: string;
  restock: boolean;
  approvedBy: string | null;
  createdAt: string;
}

export interface PosOrderView {
  id: string;
  status: OrderStatus;
  orderType: OrderType;
  source: OrderSource;
  lines: PosOrderLine[];
  totals: PosTotals;
  discount: {
    type: DiscountType;
    value: string;
    reason: string;
    approvedBy: string | null;
  } | null;
  table: { id: string; label: string } | null;
  heldLabel: string | null;
  pickupToken: number | null;
  counterCode: string | null;
  /** Name a phone customer gave (pay at the counter). */
  customerName: string | null;
  receiptNo: string | null;
  offlineRef: string | null;
  cashier: string | null;
  payments: PosPaymentView[];
  refunds: PosRefundView[];
  paidAt: string | null;
  createdAt: string;
  expiresAt: string | null;
}

export interface PosTenderInput {
  method: PaymentMethod;
  /** What this tender pays towards the bill. */
  amount: string;
  /** Cash handed over (≥ amount); the difference is change. */
  tendered?: string | null;
  /** Card slip / UPI transaction id. */
  reference?: string | null;
}

export interface PosPayRequest {
  /** Client-generated per sale attempt; a retry returns the first result. */
  idempotencyKey: string;
  payments: PosTenderInput[];
  receiptEmail?: string | null;
}

export interface PosPayResult {
  order: PosOrderView;
  change: string;
  /** True when this response replays an earlier identical request. */
  replayed: boolean;
}

export interface PosVoidRequest {
  reason: string;
}

export interface PosRefundRequest {
  /** Lines and quantities to refund; omit for a plain amount refund. */
  lines?: Array<{ lineId: string; quantity: number }>;
  /** Amount-only refund (no lines), e.g. a goodwill refund. */
  amount?: string;
  reason: string;
  managerPin?: string;
  /** Put refunded items back into stock (Module 10). */
  restock: boolean;
}

// --- Business settings ------------------------------------------------------------

export interface BusinessSettings extends BusinessFeatures {
  businessType: BusinessType;
  taxInclusive: boolean;
  maxCashierDiscountPct: string;
  receiptHeader: string | null;
  receiptFooter: string | null;
  payAtCounterEnabled: boolean;
  sendToKitchenBeforePayment: boolean;
  pendingOrderTtlMinutes: number;
  /** Public pickup-token board, if one has been created. */
  boardPath: string | null;
}

export type UpdateBusinessSettingsRequest = Partial<
  Omit<BusinessSettings, 'boardPath'>
>;

export interface UpsertRegisterRequest {
  name: string;
  code: string;
  isActive?: boolean;
}

// --- Shifts ---------------------------------------------------------------------------

export interface OpenShiftRequest {
  registerId: string;
  openingFloat: string;
}

export interface CashMovementRequest {
  type: CashMovementType;
  amount: string;
  reason: string;
}

export interface CloseShiftRequest {
  countedCash: string;
  note?: string | null;
}

export interface ShiftView {
  id: string;
  status: ShiftStatus;
  register: { id: string; name: string; code: string };
  cashier: { id: string; name: string };
  openedAt: string;
  closedAt: string | null;
  openingFloat: string;
  expectedCash: string | null;
  countedCash: string | null;
  variance: string | null;
  note: string | null;
  /** Live running figures for an open shift. */
  salesCount: number;
  salesTotal: string;
  cashMovements: Array<{ id: string; type: CashMovementType; amount: string; reason: string; createdAt: string; actor: string | null }>;
}

/** End-of-shift (Z) report. */
export interface ZReport {
  shift: ShiftView;
  restaurantName: string;
  currency: string;
  generatedAt: string;
  sales: { count: number; gross: string; discounts: string; net: string; tax: string; serviceCharge: string; total: string };
  byMethod: Array<{ method: PaymentMethod; count: number; amount: string }>;
  byOrderType: Array<{ orderType: OrderType; count: number; amount: string }>;
  refunds: { count: number; amount: string; byMethod: Array<{ method: PaymentMethod; amount: string }> };
  voids: { count: number; amount: string };
  discounts: { count: number; amount: string; approved: number };
  cash: {
    openingFloat: string;
    cashSales: string;
    cashRefunds: string;
    paidIn: string;
    paidOut: string;
    expected: string;
    counted: string | null;
    variance: string | null;
  };
  tax: PosTotals['taxBreakdown'];
  receipts: { first: string | null; last: string | null };
}

// --- Receipts -----------------------------------------------------------------------------

/** One receipt model; the web renders it as 58/80 mm HTML or ESC/POS bytes. */
export interface PosReceipt {
  copy: boolean;
  restaurant: { name: string; address: string; phone: string | null; taxId: string | null };
  header: string | null;
  footer: string | null;
  receiptNo: string | null;
  offlineRef: string | null;
  issuedAt: string;
  cashier: string | null;
  register: string | null;
  orderType: OrderType;
  pickupToken: number | null;
  table: string | null;
  lines: Array<{ name: string; quantity: number; unitPrice: string; total: string; discount: string; modifiers: string[]; notes: string | null }>;
  totals: PosTotals;
  discountReason: string | null;
  payments: Array<{ method: PaymentMethod; amount: string; tendered: string | null; change: string | null; reference: string | null }>;
  refunds: Array<{ amount: string; method: PaymentMethod; reason: string; createdAt: string }>;
  currency: string;
  /** Public link to the digital copy (also printed as a QR). */
  publicUrl: string | null;
}

// --- Reports ------------------------------------------------------------------------------

export const POS_REPORT_RANGES = ['today', '7d', '30d'] as const;
export type PosReportRange = (typeof POS_REPORT_RANGES)[number];

export interface PosReport {
  range: PosReportRange;
  currency: string;
  totals: { count: number; gross: string; discounts: string; tax: string; total: string; refunds: string; average: string };
  byHour: Array<{ hour: number; count: number; amount: string }>;
  byProduct: Array<{ menuItemId: string; name: string; quantity: number; amount: string }>;
  byCategory: Array<{ name: string; quantity: number; amount: string }>;
  byCashier: Array<{ userId: string | null; name: string; count: number; amount: string }>;
  byMethod: Array<{ method: PaymentMethod; count: number; amount: string }>;
  byOrderType: Array<{ orderType: OrderType; count: number; amount: string }>;
  discounts: Array<{ orderId: string; receiptNo: string | null; amount: string; reason: string; approvedBy: string | null; at: string }>;
  voids: Array<{ orderId: string; amount: string; reason: string | null; by: string | null; at: string }>;
  refunds: Array<{ orderId: string; receiptNo: string | null; amount: string; reason: string; approvedBy: string | null; at: string }>;
  shifts: Array<{ id: string; cashier: string; register: string; openedAt: string; closedAt: string | null; total: string; variance: string | null }>;
  tax: PosTotals['taxBreakdown'];
}

// --- Offline selling (sales made while the network was down) ---------------------------

/** A range of provisional numbers this register may use offline ("R1-000101"…). */
export interface ReceiptBlockView {
  registerId: string;
  registerCode: string;
  fromNo: number;
  toNo: number;
}

export const offlineRefFor = (registerCode: string, n: number) => `${registerCode}-${String(n).padStart(6, '0')}`;
export const OFFLINE_REF_PATTERN = /^([A-Z0-9-]{1,8})-(\d{6})$/;

export interface OfflineSale {
  /** The till's own id for this sale (echoed in the result). */
  clientId: string;
  /** Doubles as the pay idempotency key: a resend never sells twice. */
  idempotencyKey: string;
  offlineRef: string;
  /** When it was rung up (the till's clock). */
  soldAt: string;
  /** A server draft this sale replaced (voided when it syncs). */
  draftId?: string | null;
  orderType: OrderType;
  lines: PosLineInput[];
  discount?: PosBillDiscountInput | null;
  discountReason?: string | null;
  /** Offline sales are cash only. */
  payments: PosTenderInput[];
}

export interface SyncRequest {
  sales: OfflineSale[];
}

export type SyncOutcome = 'SYNCED' | 'DUPLICATE' | 'REJECTED';

export interface SyncResult {
  clientId: string;
  outcome: SyncOutcome;
  /** SYNCED / DUPLICATE: the official sale (receipt number assigned now). */
  order: PosOrderView | null;
  /** REJECTED: why — the till keeps it for a manager to sort out. */
  error: { code: string; message: string; status: number } | null;
}

export const OFFLINE_LIMITS = {
  blockSize: 100,
  syncBatch: 25,
  /** A sale older than this can't be synced (its day was closed). */
  maxAgeDays: 7,
} as const;

// --- Pay at the counter (customer orders from the counter QR) ------------------------

/** The printable counter QR (owner settings). */
export interface CounterQr {
  url: string;
  token: string;
  /** PNG data URL, ready to print. */
  imageDataUrl: string;
}

/** What the customer's phone needs before showing the menu. */
export interface CounterInfo {
  restaurantId: string;
  restaurantName: string;
  currency: string;
  /** false → show `closedReason` instead of the menu. */
  open: boolean;
  closedReason: string | null;
  taxInclusive: boolean;
  /** How long the order waits for payment before it lapses. */
  ttlMinutes: number;
}

export interface CreateCounterOrderRequest {
  items: Array<{ menuItemId: string; quantity: number; notes?: string | null }>;
  /** One per checkout; a retried request returns the same order. */
  idempotencyKey: string;
  customerName?: string | null;
}

export interface CounterOrderStatus {
  orderId: string;
  /** Signed, for polling this order's status (kept on the phone). */
  statusToken: string;
  status: OrderStatus;
  /** What the customer shows the cashier, e.g. "K7QD". */
  counterCode: string;
  pickupToken: number | null;
  expiresAt: string | null;
  paid: boolean;
  restaurantName: string;
  currency: string;
  customerName: string | null;
  lines: Array<{ name: string; quantity: number; lineTotal: string }>;
  total: string;
  receiptUrl: string | null;
  serverTime: string;
}

export const COUNTER_LIMITS = {
  maxLines: 30,
  // Same cap as table orders (ORDER_LINE_QTY_MAX), so the shared cart never overshoots.
  maxQuantity: 50,
  codeLength: 4,
  /** No 0/O, 1/I/L: the code is read aloud and typed. */
  codeAlphabet: 'ABCDEFGHJKMNPQRSTUVWXYZ23456789',
} as const;

// --- Pickup token board (public, opened with the restaurant's display link) -------------

export type BoardTokenState = 'PREPARING' | 'READY' | 'GONE';

export interface BoardSnapshot {
  restaurantName: string;
  preparing: number[];
  ready: number[];
  serverTime: string;
}

/** `board.token` — the only thing a display socket ever receives. */
export interface BoardTokenEvent {
  token: number;
  state: BoardTokenState;
}

/** Order status → what the customer screen shows. */
export function boardStateFor(status: OrderStatus): BoardTokenState {
  if (status === OrderStatus.READY) return 'READY';
  if (status === OrderStatus.PLACED || status === OrderStatus.ACCEPTED || status === OrderStatus.PREPARING) {
    return 'PREPARING';
  }
  return 'GONE';
}

// --- Realtime ---------------------------------------------------------------------------

export interface PosOrderPaidEvent {
  restaurantId: string;
  orderId: string;
  receiptNo: string | null;
  total: string;
  shiftId: string | null;
  pickupToken: number | null;
}

export interface PosPendingResolvedEvent {
  restaurantId: string;
  orderId: string;
  /** PAID, EXPIRED or CANCELLED — the register drops it from Pending. */
  outcome: 'PAID' | 'EXPIRED' | 'CANCELLED';
}

export interface PosPendingOrderEvent {
  restaurantId: string;
  orderId: string;
  counterCode: string;
  pickupToken: number | null;
  total: string;
  status: OrderStatus;
}

export interface SetPinRequest {
  /** Your account password, to prove it's really you. */
  password: string;
  pin: string;
}

export interface PinStatus {
  hasPin: boolean;
  lockedUntil: string | null;
}
