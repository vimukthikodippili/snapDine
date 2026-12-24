import { BillingProvider, SubscriptionCheckout } from '@snapdine/types';

export const SUBSCRIPTION_GATEWAY = Symbol('SUBSCRIPTION_GATEWAY');

export interface CreateSubscriptionInput {
  /** The gateway's plan id for the chosen plan + interval. */
  providerPlanId: string;
  /** Billing cycles before the subscription completes (renewals). */
  totalCount: number;
  /** First charge at this time (end of a running trial), else now. */
  startAt: Date | null;
  customer: { name: string; email: string | null };
  /** Echoed back by the gateway (dashboard, webhooks). */
  notes: Record<string, string>;
}

export interface CreatedSubscription {
  subscriptionId: string;
  checkout: SubscriptionCheckout;
}

/** The browser's proof that the customer authorised the mandate. */
export interface SubscriptionAuthorisation {
  subscriptionId: string;
  paymentId?: string;
  signature?: string;
}

export interface GatewayInvoice {
  providerInvoiceId: string;
  number: string | null;
  amountMinor: number;
  currency: string;
  periodStart: Date | null;
  periodEnd: Date | null;
  paidAt: Date | null;
  hostedUrl: string | null;
}

/**
 * Normalised subscription webhook. Provider-specific names stay in the
 * adapter: Razorpay's `subscription.charged` and `invoice.paid` are both
 * `invoice_paid` here.
 */
export type SubscriptionEvent =
  | {
      eventId: string;
      type: 'authenticated' | 'activated' | 'cancelled';
      subscriptionId: string;
      providerPlanId: string | null;
      currentPeriodEnd: Date | null;
      occurredAt: Date;
    }
  | {
      eventId: string;
      type: 'invoice_paid';
      subscriptionId: string;
      providerPlanId: string | null;
      currentPeriodEnd: Date | null;
      invoice: GatewayInvoice;
      occurredAt: Date;
    }
  | {
      eventId: string;
      type: 'payment_failed';
      subscriptionId: string;
      providerPlanId: string | null;
      currentPeriodEnd: Date | null;
      invoice: GatewayInvoice | null;
      reason: string;
      occurredAt: Date;
    }
  | { eventId: string; type: 'ignored'; name: string };

/**
 * What SnapDine needs from a recurring-billing provider (Module 9). Same
 * shape as Module 8's PaymentGateway: a Razorpay adapter and a built-in
 * simulator for dev/CI, swapped by BILLING_PROVIDER.
 */
export interface SubscriptionGateway {
  readonly provider: BillingProvider;
  createSubscription(
    input: CreateSubscriptionInput,
  ): Promise<CreatedSubscription>;
  /** What the browser needs to (re)open checkout for a subscription. */
  checkoutFor(subscriptionId: string): SubscriptionCheckout;
  /** Verifies the browser's authorisation signature (throws if forged). */
  verifyAuthorisation(auth: SubscriptionAuthorisation): void;
  /** Switch plan, effective immediately. */
  changePlan(subscriptionId: string, providerPlanId: string): Promise<void>;
  cancel(subscriptionId: string, atCycleEnd: boolean): Promise<void>;
  /** A hosted page where the customer updates their card/UPI mandate. */
  manageUrl(subscriptionId: string): Promise<string | null>;
  parseWebhook(
    rawBody: Buffer,
    headers: Record<string, string | string[] | undefined>,
  ): SubscriptionEvent[];
}
