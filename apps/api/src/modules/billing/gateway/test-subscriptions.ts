import { HttpStatus } from '@nestjs/common';
import { randomUUID } from 'crypto';
import { BillingProvider, ErrorCode } from '@snapdine/types';
import { AppException } from '../../../common/errors';
import { hmacHex, hmacMatches } from '../../payments/gateway/razorpay-gateway';
import type {
  CreatedSubscription,
  CreateSubscriptionInput,
  SubscriptionEvent,
  SubscriptionGateway,
} from './subscription-gateway';

/** Signs simulator webhooks (dev/CI only — never a real secret). */
export const TEST_BILLING_WEBHOOK_SECRET = 'snapdine-test-billing-webhooks';

export type SimulatedOutcome = 'invoice_paid' | 'payment_failed' | 'cancelled';

export interface SimulatedPlan {
  providerPlanId: string;
  amountMinor: number;
  currency: string;
  intervalMonths: number;
}

/**
 * Built-in stand-in for a subscriptions provider (BILLING_PROVIDER=test):
 * every call succeeds instantly and the billing service plays the bank with
 * `simulate()`. Refused in production, like Module 8's TestGateway.
 */
export class TestSubscriptions implements SubscriptionGateway {
  readonly provider = BillingProvider.TEST;

  constructor(private readonly isProduction: boolean) {}

  private assertAllowed() {
    if (this.isProduction) {
      throw new AppException(
        ErrorCode.BILLING_PROVIDER_ERROR,
        'Test billing is disabled in production.',
        HttpStatus.SERVICE_UNAVAILABLE,
      );
    }
  }

  async createSubscription(
    input: CreateSubscriptionInput,
  ): Promise<CreatedSubscription> {
    this.assertAllowed();
    void input;
    const subscriptionId = `sub_test_${randomUUID().replace(/-/g, '').slice(0, 14)}`;
    return {
      subscriptionId,
      checkout: { provider: BillingProvider.TEST, subscriptionId },
    };
  }

  checkoutFor(subscriptionId: string) {
    return { provider: BillingProvider.TEST as const, subscriptionId };
  }

  verifyAuthorisation(): void {
    this.assertAllowed();
  }

  async changePlan(): Promise<void> {
    this.assertAllowed();
  }

  async cancel(): Promise<void> {
    this.assertAllowed();
  }

  async manageUrl(): Promise<string | null> {
    return null; // nothing to manage: no real card on file
  }

  /** The event a real gateway would send next (charge, decline, cancel). */
  simulate(
    subscriptionId: string,
    outcome: SimulatedOutcome,
    plan: SimulatedPlan,
    now = new Date(),
  ): SubscriptionEvent {
    this.assertAllowed();
    const periodEnd = new Date(now);
    periodEnd.setMonth(periodEnd.getMonth() + plan.intervalMonths);
    const eventId = `evt_test_${randomUUID()}`;
    const base = {
      eventId,
      subscriptionId,
      providerPlanId: plan.providerPlanId,
      occurredAt: now,
    };
    const invoice = {
      providerInvoiceId: `inv_test_${randomUUID().replace(/-/g, '').slice(0, 14)}`,
      number: null,
      amountMinor: plan.amountMinor,
      currency: plan.currency,
      periodStart: now,
      periodEnd,
      paidAt: outcome === 'invoice_paid' ? now : null,
      hostedUrl: null,
    };
    switch (outcome) {
      case 'invoice_paid':
        return {
          ...base,
          type: 'invoice_paid',
          currentPeriodEnd: periodEnd,
          invoice,
        };
      case 'payment_failed':
        return {
          ...base,
          type: 'payment_failed',
          currentPeriodEnd: null,
          invoice,
          reason: 'card_declined',
        };
      default:
        return { ...base, type: 'cancelled', currentPeriodEnd: null };
    }
  }

  /** Simulator webhooks: `{ events: SubscriptionEvent[] }`, HMAC-signed. */
  parseWebhook(
    rawBody: Buffer,
    headers: Record<string, string | string[] | undefined>,
  ): SubscriptionEvent[] {
    this.assertAllowed();
    const raw = headers['x-snapdine-signature'];
    const signature = (Array.isArray(raw) ? raw[0] : raw) ?? '';
    if (
      !hmacMatches(hmacHex(TEST_BILLING_WEBHOOK_SECRET, rawBody), signature)
    ) {
      throw new AppException(
        ErrorCode.PAYMENT_SIGNATURE_INVALID,
        'We couldn’t verify this request.',
        HttpStatus.UNAUTHORIZED,
      );
    }
    const body = JSON.parse(rawBody.toString('utf8')) as {
      events: Array<Record<string, unknown>>;
    };
    const date = (v: unknown) => (typeof v === 'string' ? new Date(v) : null);
    return body.events.map((e) => {
      const invoice = e.invoice as Record<string, unknown> | undefined;
      return {
        ...e,
        occurredAt: date(e.occurredAt) ?? new Date(),
        currentPeriodEnd: date(e.currentPeriodEnd),
        ...(invoice
          ? {
              invoice: {
                ...invoice,
                periodStart: date(invoice.periodStart),
                periodEnd: date(invoice.periodEnd),
                paidAt: date(invoice.paidAt),
              },
            }
          : {}),
      } as unknown as SubscriptionEvent;
    });
  }
}
