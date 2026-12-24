// Module 9 — SaaS subscription & billing (SnapDine ↔ restaurant). Separate
// from Module 8's diner payments. The billing status decides whether a
// restaurant's staff and guests can use SnapDine at all.

export enum BillingStatus {
  TRIALING = 'TRIALING',
  ACTIVE = 'ACTIVE',
  /** A renewal failed: full access during the grace period, with a banner. */
  PAST_DUE = 'PAST_DUE',
  /** Locked: grace/trial ran out, or support suspended the account. */
  SUSPENDED = 'SUSPENDED',
  CANCELLED = 'CANCELLED',
}

export enum BillingInterval {
  MONTHLY = 'MONTHLY',
  YEARLY = 'YEARLY',
}

export enum BillingActorType {
  SYSTEM = 'SYSTEM',
  WEBHOOK = 'WEBHOOK',
  SUPER_ADMIN = 'SUPER_ADMIN',
  OWNER = 'OWNER',
}

export enum BillingInvoiceStatus {
  PAID = 'PAID',
  FAILED = 'FAILED',
  PENDING = 'PENDING',
}

export enum BillingProvider {
  TEST = 'TEST',
  RAZORPAY = 'RAZORPAY',
}

/** Plan codes; TRIAL is internal (never offered on the pricing table). */
export enum PlanCode {
  TRIAL = 'TRIAL',
  BASIC = 'BASIC',
  PRO = 'PRO',
}

/**
 * Who may move where. Only the API's BillingStateService applies these;
 * clients use them to decide which support actions to offer.
 */
export const BILLING_TRANSITIONS: Record<BillingStatus, readonly BillingStatus[]> = {
  // PAST_DUE: the first charge at the end of a trial failed.
  [BillingStatus.TRIALING]: [BillingStatus.ACTIVE, BillingStatus.PAST_DUE, BillingStatus.SUSPENDED, BillingStatus.CANCELLED],
  [BillingStatus.ACTIVE]: [BillingStatus.PAST_DUE, BillingStatus.SUSPENDED, BillingStatus.CANCELLED],
  [BillingStatus.PAST_DUE]: [BillingStatus.ACTIVE, BillingStatus.SUSPENDED, BillingStatus.CANCELLED],
  [BillingStatus.SUSPENDED]: [BillingStatus.ACTIVE, BillingStatus.TRIALING, BillingStatus.CANCELLED],
  [BillingStatus.CANCELLED]: [BillingStatus.ACTIVE, BillingStatus.TRIALING],
};

export function canTransitionBilling(from: BillingStatus, to: BillingStatus): boolean {
  return BILLING_TRANSITIONS[from].includes(to);
}

/** Statuses whose staff and guests may use SnapDine. */
export const ACCESS_STATUSES: readonly BillingStatus[] = [
  BillingStatus.TRIALING,
  BillingStatus.ACTIVE,
  BillingStatus.PAST_DUE,
];

export function hasBillingAccess(status: BillingStatus): boolean {
  return ACCESS_STATUSES.includes(status);
}

export const BILLING_GRACE_DAYS_DEFAULT = 5;
export const TRIAL_DAYS_DEFAULT = 14;
export const EXTEND_TRIAL_MAX_DAYS = 90;

// --- Restaurant-facing (owner billing page, staff banner) ---------------------------

/** Lightweight; any staff role may read it, even while suspended. */
export interface BillingStatusSummary {
  status: BillingStatus;
  hasAccess: boolean;
  planName: string;
  trialEndsAt: string | null;
  graceEndsAt: string | null;
  currentPeriodEnd: string | null;
  cancelAtPeriodEnd: boolean;
}

export interface PlanView {
  id: string;
  code: PlanCode;
  name: string;
  priceMonthly: string;
  priceYearly: string;
  currency: string;
  maxTables: number;
  maxStaff: number;
  marketplaceListing: boolean;
}

export interface UsageMeter {
  used: number;
  max: number;
}

export interface BillingInvoiceView {
  id: string;
  number: string | null;
  amount: string;
  currency: string;
  status: BillingInvoiceStatus;
  periodStart: string | null;
  periodEnd: string | null;
  paidAt: string | null;
  createdAt: string;
}

export interface BillingOverview extends BillingStatusSummary {
  plan: PlanView;
  interval: BillingInterval | null;
  provider: BillingProvider;
  hasSubscription: boolean;
  usage: { tables: UsageMeter; staff: UsageMeter };
  plans: PlanView[];
  invoices: BillingInvoiceView[];
}

export interface SubscribeRequest {
  planId: string;
  interval: BillingInterval;
  idempotencyKey: string;
}

/** What the browser needs to authorise the subscription's mandate. */
export type SubscriptionCheckout =
  | { provider: BillingProvider.RAZORPAY; keyId: string; subscriptionId: string }
  | { provider: BillingProvider.TEST; subscriptionId: string };

export interface SubscribeResult {
  checkout: SubscriptionCheckout;
  status: BillingStatus;
}

/** The browser's proof the owner authorised the mandate (Razorpay Checkout handler). */
export interface ConfirmSubscriptionRequest {
  subscriptionId: string;
  paymentId?: string;
  signature?: string;
}

/** Dev/test only (BILLING_PROVIDER=test): play the bank for this restaurant. */
export const BILLING_SIMULATIONS = ['invoice_paid', 'payment_failed', 'cancelled', 'expire_grace'] as const;
export type BillingSimulation = (typeof BILLING_SIMULATIONS)[number];

export interface ChangePlanRequest {
  planId: string;
  interval?: BillingInterval;
}

export interface CancelSubscriptionRequest {
  /** true = keep access until the paid period ends (default). */
  atPeriodEnd?: boolean;
}

export interface ManageUrlResult {
  url: string | null;
}

// --- Super admin ---------------------------------------------------------------------

export interface SuperAdminRestaurantRow {
  id: string;
  name: string;
  slug: string;
  city: string;
  ownerEmail: string | null;
  plan: { id: string; code: PlanCode; name: string };
  status: BillingStatus;
  interval: BillingInterval | null;
  trialEndsAt: string | null;
  graceEndsAt: string | null;
  currentPeriodEnd: string | null;
  /** Trial end, renewal date or grace end — whatever happens next. */
  nextBillingDate: string | null;
  /** Monthly recurring revenue from this restaurant (yearly / 12). */
  mrr: string;
  usage: { tables: UsageMeter; staff: UsageMeter };
  createdAt: string;
}

export const SUPER_ADMIN_SORTS = ['name', 'status', 'plan', 'nextBillingDate', 'mrr', 'createdAt'] as const;
export type SuperAdminSort = (typeof SUPER_ADMIN_SORTS)[number];

export interface SuperAdminRestaurantList {
  items: SuperAdminRestaurantRow[];
  total: number;
  page: number;
  pageSize: number;
  totals: {
    currency: string;
    mrr: string;
    byStatus: Record<BillingStatus, number>;
  };
}

export interface BillingEventView {
  id: string;
  actorType: BillingActorType;
  actorName: string | null;
  action: string;
  fromStatus: BillingStatus | null;
  toStatus: BillingStatus | null;
  reason: string | null;
  createdAt: string;
}

export interface SuperAdminRestaurantDetail extends SuperAdminRestaurantRow {
  billingSubscriptionId: string | null;
  cancelAtPeriodEnd: boolean;
  invoices: BillingInvoiceView[];
  events: BillingEventView[];
}

export interface SuperAdminActionRequest {
  reason: string;
}

export interface ExtendTrialRequest extends SuperAdminActionRequest {
  days: number;
}

export interface SuperAdminChangePlanRequest extends SuperAdminActionRequest {
  planId: string;
}

// --- Realtime ------------------------------------------------------------------------

export interface BillingStatusChangedEvent {
  restaurantId: string;
  status: BillingStatus;
  previousStatus: BillingStatus;
  hasAccess: boolean;
  changedAt: string;
}
