// Hand-mirrors apps/api/prisma/schema.prisma enums.
// apps/web cannot import @prisma/client directly (server-only, would bloat
// the client bundle), so this is the single source of truth both apps share.
// Keep in sync with schema.prisma whenever an enum changes there.

export enum UserRole {
  SUPER_ADMIN = 'SUPER_ADMIN',
  // Owner and managers alike; the owner is the one with isOwner=true.
  RESTAURANT_ADMIN = 'RESTAURANT_ADMIN',
  WAITER = 'WAITER',
  KITCHEN = 'KITCHEN',
  // Module 11: works the POS register only (own shift, own sales).
  CASHIER = 'CASHIER',
  CUSTOMER = 'CUSTOMER',
}

export enum TableStatus {
  AVAILABLE = 'AVAILABLE',
  OCCUPIED = 'OCCUPIED',
  ORDERED = 'ORDERED',
  READY_TO_SERVE = 'READY_TO_SERVE',
  NEEDS_BILL = 'NEEDS_BILL',
  CLEANING = 'CLEANING',
}

export enum OrderType {
  DINE_IN = 'DINE_IN',
  // Module 11: counter sales. TAKEAWAY gets a pickup token (#42).
  TAKEAWAY = 'TAKEAWAY',
  COUNTER = 'COUNTER',
  DELIVERY = 'DELIVERY', // reserved for a future module, unused for now
}

export enum OrderStatus {
  PLACED = 'PLACED',
  ACCEPTED = 'ACCEPTED',
  PREPARING = 'PREPARING',
  READY = 'READY',
  SERVED = 'SERVED',
  BILLED = 'BILLED',
  CANCELLED = 'CANCELLED',
  // Module 11: a register sale before payment. Never shown to the kitchen,
  // never on a bill, never in reports.
  DRAFT = 'DRAFT',
  HELD = 'HELD',
  // Placed from a phone at the counter QR, waiting for the cashier to take payment.
  PENDING_PAYMENT = 'PENDING_PAYMENT',
  // A pay-at-counter order nobody paid for in time.
  EXPIRED = 'EXPIRED',
}

// Why the kitchen rejected an order (shown to the guest, used in reports).
export enum RejectionReason {
  OUT_OF_STOCK = 'OUT_OF_STOCK',
  KITCHEN_CLOSING = 'KITCHEN_CLOSING',
  TOO_BUSY = 'TOO_BUSY',
  OTHER = 'OTHER',
}

// Where an order came from. Both flow through the same pipeline (Module 5).
export enum OrderSource {
  QR_GUEST = 'QR_GUEST',
  WAITER_MANUAL = 'WAITER_MANUAL',
  // Module 11: rung up at the register / ordered from a phone at the counter QR.
  POS = 'POS',
  COUNTER_QR = 'COUNTER_QR',
}

// How money (or a tip) was collected: by staff at the table, or online by the guest.
export enum PaymentSource {
  WAITER_MANUAL = 'WAITER_MANUAL',
  ONLINE = 'ONLINE',
}

// Module 6: who processed a payment (TEST = built-in simulator, never prod).
export enum PaymentProvider {
  MANUAL = 'MANUAL',
  TEST = 'TEST',
  STRIPE = 'STRIPE',
  RAZORPAY = 'RAZORPAY',
}

// Module 6: what part of the table's bill a payment covers.
export enum PaymentShareKind {
  FULL = 'FULL',
  EQUAL_SHARE = 'EQUAL_SHARE',
  MY_ITEMS = 'MY_ITEMS',
}

export enum TableCallReason {
  WAITER = 'WAITER',
  BILL = 'BILL',
  HELP = 'HELP',
}

export enum TableCallStatus {
  OPEN = 'OPEN',
  ACKNOWLEDGED = 'ACKNOWLEDGED',
  RESOLVED = 'RESOLVED',
}

export enum PaymentStatus {
  PENDING = 'PENDING',
  PAID = 'PAID',
  FAILED = 'FAILED',
  REFUNDED = 'REFUNDED',
  PARTIALLY_REFUNDED = 'PARTIALLY_REFUNDED',
}

export enum PaymentMethod {
  CASH = 'CASH',
  CARD = 'CARD',
  UPI = 'UPI',
  WALLET = 'WALLET',
  OTHER = 'OTHER',
}
