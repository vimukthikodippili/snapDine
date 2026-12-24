import { Prisma } from '@prisma/client';
import { GatewayCheckout, PaymentProvider } from '@snapdine/types';

export const PAYMENT_GATEWAY = Symbol('PAYMENT_GATEWAY');

// Money crosses the gateway boundary in integer minor units (paise/cents):
// gateways take integers, and integers never drift.
export function toMinorUnits(amount: Prisma.Decimal): number {
  return amount
    .mul(100)
    .toDecimalPlaces(0, Prisma.Decimal.ROUND_HALF_UP)
    .toNumber();
}
export function fromMinorUnits(minor: number): Prisma.Decimal {
  return new Prisma.Decimal(minor).div(100);
}

export interface CreateIntentInput {
  /** What the guest is charged: share + tip, in minor units. */
  amountMinor: number;
  currency: string;
  /** Our Payment id — echoed back by the gateway (dashboard, webhooks). */
  reference: string;
  notes?: Record<string, string>;
}

export interface CreatedIntent {
  /** Gateway's id for this attempt (Razorpay order "order_…"). */
  providerRef: string;
  /** Opaque client secret (TEST) — null for gateways that use `checkout`. */
  clientSecret: string | null;
  checkout: GatewayCheckout;
}

/** A captured payment, as the gateway reports it. */
export interface CapturedPayment {
  providerPaymentId: string;
  providerRef: string;
  amountMinor: number;
  /** "UPI", "Visa ••4242", "Netbanking (HDFC)". */
  methodLabel: string | null;
}

/** Normalised webhook event (provider-specific shapes stay in the adapter). */
export type GatewayEvent =
  | ({ eventId: string; type: 'captured' } & CapturedPayment)
  | {
      eventId: string;
      type: 'failed';
      providerRef: string;
      providerPaymentId: string;
      reason: string;
    }
  | {
      eventId: string;
      type: 'refunded';
      refundId: string;
      providerPaymentId: string;
      amountMinor: number;
    }
  | { eventId: string; type: 'ignored'; name: string };

export interface ClientConfirmation {
  providerRef: string;
  providerPaymentId: string;
  signature: string;
}

// What every card/UPI processor looks like to SnapDine (Module 6 contract,
// extended in Module 8). Guest checkout and settlement never change when the
// processor does.
export interface PaymentGateway {
  readonly provider: PaymentProvider;
  createIntent(input: CreateIntentInput): Promise<CreatedIntent>;
  /** What the browser needs to (re)open checkout for an existing intent. */
  checkoutFor(
    providerRef: string,
    amountMinor: number,
    currency: string,
  ): GatewayCheckout;
  /** Checks the signature the browser got back, then fetches (and if needed captures) the payment. */
  confirmFromClient(
    input: ClientConfirmation,
    expected: { amountMinor: number; currency: string },
  ): Promise<CapturedPayment>;
  /** Verifies the webhook signature against the raw body; throws if it doesn't match. */
  parseWebhook(
    rawBody: Buffer,
    headers: Record<string, string | string[] | undefined>,
  ): GatewayEvent[];
  refund(
    providerPaymentId: string,
    amountMinor: number,
    reason: string,
  ): Promise<{ refundId: string; processed: boolean }>;
}
