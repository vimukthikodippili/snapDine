import { HttpStatus, Logger } from '@nestjs/common';
import { BillingProvider, ErrorCode } from '@snapdine/types';
import { AppException } from '../../../common/errors';
import { HttpClient, NetworkError } from '../../payments/gateway/http-client';
import { hmacHex, hmacMatches } from '../../payments/gateway/razorpay-gateway';
import type {
  CreatedSubscription,
  CreateSubscriptionInput,
  GatewayInvoice,
  SubscriptionAuthorisation,
  SubscriptionEvent,
  SubscriptionGateway,
} from './subscription-gateway';

export interface RazorpaySubscriptionsConfig {
  keyId: string;
  keySecret: string;
  webhookSecret: string;
  baseUrl?: string;
}

interface RzpSubscription {
  id: string;
  plan_id: string;
  status: string;
  current_start?: number | null;
  current_end?: number | null;
  short_url?: string | null;
}

interface RzpPayment {
  id: string;
  amount: number;
  currency: string;
  invoice_id?: string | null;
  created_at?: number;
  error_description?: string | null;
}

interface RzpInvoice {
  id: string;
  subscription_id?: string | null;
  amount?: number;
  amount_paid?: number;
  currency?: string;
  billing_start?: number | null;
  billing_end?: number | null;
  paid_at?: number | null;
  short_url?: string | null;
  receipt?: string | null;
}

const fromUnix = (s?: number | null) => (s ? new Date(s * 1000) : null);

// Razorpay Subscriptions over REST (no SDK), the same way Module 8 talks to
// Razorpay Orders. Flow: we create a subscription for the plan → the owner
// authorises the mandate in Razorpay Checkout (card / UPI AutoPay) → the
// browser hands us {payment_id, subscription_id, signature}, verified with
// the key secret → renewals arrive as signed webhooks (webhook secret):
// `subscription.charged` (paid), `subscription.pending`/`halted` (failed),
// `subscription.cancelled`/`completed`.
export class RazorpaySubscriptions implements SubscriptionGateway {
  readonly provider = BillingProvider.RAZORPAY;
  private readonly logger = new Logger(RazorpaySubscriptions.name);
  private readonly baseUrl: string;

  constructor(
    private readonly config: RazorpaySubscriptionsConfig,
    private readonly http: HttpClient,
  ) {
    this.baseUrl = (config.baseUrl ?? 'https://api.razorpay.com/v1').replace(
      /\/+$/,
      '',
    );
  }

  private async call<T>(
    method: 'GET' | 'POST' | 'PATCH',
    path: string,
    body?: unknown,
  ): Promise<T> {
    const auth = Buffer.from(
      `${this.config.keyId}:${this.config.keySecret}`,
    ).toString('base64');
    let res;
    try {
      res = await this.http.request({
        method,
        url: `${this.baseUrl}${path}`,
        headers: { authorization: `Basic ${auth}` },
        body,
      });
    } catch (error) {
      this.logger.error(
        `Razorpay ${method} ${path} failed: ${error instanceof NetworkError ? error.message : error}`,
      );
      throw this.unavailable();
    }
    if (res.status >= 200 && res.status < 300) return res.body as T;
    // Provider wording stays in our logs; owners get our own message.
    const detail = (res.body as { error?: { description?: string } } | null)
      ?.error?.description;
    this.logger.warn(
      `Razorpay ${method} ${path} → ${res.status}: ${detail ?? 'no detail'}`,
    );
    if (res.status >= 500 || res.status === 401) throw this.unavailable();
    throw new AppException(
      ErrorCode.BILLING_PROVIDER_ERROR,
      'We couldn’t update your subscription with our payment partner. Please try again, or contact SnapDine support.',
      HttpStatus.UNPROCESSABLE_ENTITY,
    );
  }

  private unavailable() {
    return new AppException(
      ErrorCode.BILLING_PROVIDER_ERROR,
      'Our payment partner isn’t responding right now. Nothing was charged — please try again in a minute.',
      HttpStatus.BAD_GATEWAY,
    );
  }

  private badSignature() {
    return new AppException(
      ErrorCode.PAYMENT_SIGNATURE_INVALID,
      'We couldn’t verify this request.',
      HttpStatus.UNAUTHORIZED,
    );
  }

  async createSubscription(
    input: CreateSubscriptionInput,
  ): Promise<CreatedSubscription> {
    const sub = await this.call<RzpSubscription>('POST', '/subscriptions', {
      plan_id: input.providerPlanId,
      total_count: input.totalCount,
      quantity: 1,
      customer_notify: 1,
      // A running trial: authorise the mandate now, first charge at trial end.
      ...(input.startAt && input.startAt.getTime() > Date.now() + 60_000
        ? { start_at: Math.floor(input.startAt.getTime() / 1000) }
        : {}),
      notes: input.notes,
    });
    return {
      subscriptionId: sub.id,
      checkout: this.checkoutFor(sub.id),
    };
  }

  checkoutFor(subscriptionId: string) {
    return {
      provider: BillingProvider.RAZORPAY as const,
      keyId: this.config.keyId,
      subscriptionId,
    };
  }

  verifyAuthorisation(auth: SubscriptionAuthorisation): void {
    if (!auth.paymentId || !auth.signature) throw this.badSignature();
    // Razorpay: HMAC_SHA256(key_secret, payment_id + "|" + subscription_id).
    const expected = hmacHex(
      this.config.keySecret,
      `${auth.paymentId}|${auth.subscriptionId}`,
    );
    if (!hmacMatches(expected, auth.signature)) throw this.badSignature();
  }

  async changePlan(subscriptionId: string, providerPlanId: string) {
    await this.call('PATCH', `/subscriptions/${subscriptionId}`, {
      plan_id: providerPlanId,
      schedule_change_at: 'now',
      customer_notify: 1,
    });
  }

  async cancel(subscriptionId: string, atCycleEnd: boolean) {
    await this.call('POST', `/subscriptions/${subscriptionId}/cancel`, {
      cancel_at_cycle_end: atCycleEnd ? 1 : 0,
    });
  }

  async manageUrl(subscriptionId: string): Promise<string | null> {
    const sub = await this.call<RzpSubscription>(
      'GET',
      `/subscriptions/${subscriptionId}`,
    );
    return sub.short_url ?? null;
  }

  parseWebhook(
    rawBody: Buffer,
    headers: Record<string, string | string[] | undefined>,
  ): SubscriptionEvent[] {
    const header = (name: string) => {
      const v = headers[name];
      return Array.isArray(v) ? v[0] : v;
    };
    const signature = header('x-razorpay-signature') ?? '';
    if (!hmacMatches(hmacHex(this.config.webhookSecret, rawBody), signature))
      throw this.badSignature();

    let body: {
      event: string;
      created_at?: number;
      payload: {
        subscription?: { entity: RzpSubscription };
        payment?: { entity: RzpPayment };
        invoice?: { entity: RzpInvoice };
      };
    };
    try {
      body = JSON.parse(rawBody.toString('utf8'));
    } catch {
      throw AppException.badRequest(ErrorCode.BAD_REQUEST, 'Invalid webhook.');
    }
    const eventId =
      header('x-razorpay-event-id') ?? hmacHex('event', rawBody).slice(0, 32);
    const occurredAt = fromUnix(body.created_at) ?? new Date();
    const sub = body.payload?.subscription?.entity;
    const payment = body.payload?.payment?.entity;
    const invoice = body.payload?.invoice?.entity;
    const common = sub
      ? {
          eventId,
          subscriptionId: sub.id,
          providerPlanId: sub.plan_id ?? null,
          currentPeriodEnd: fromUnix(sub.current_end),
          occurredAt,
        }
      : null;

    switch (body.event) {
      case 'subscription.authenticated':
        return common ? [{ ...common, type: 'authenticated' }] : [];
      case 'subscription.activated':
        return common ? [{ ...common, type: 'activated' }] : [];
      case 'subscription.charged':
        if (!common || !payment) return [];
        return [
          {
            ...common,
            type: 'invoice_paid',
            invoice: {
              providerInvoiceId: payment.invoice_id ?? payment.id,
              number: null,
              amountMinor: payment.amount,
              currency: payment.currency,
              periodStart: fromUnix(sub!.current_start),
              periodEnd: fromUnix(sub!.current_end),
              paidAt: fromUnix(payment.created_at) ?? occurredAt,
              hostedUrl: null,
            },
          },
        ];
      case 'invoice.paid': {
        if (!invoice?.subscription_id) return [];
        return [
          {
            eventId,
            type: 'invoice_paid',
            subscriptionId: invoice.subscription_id,
            providerPlanId: null,
            currentPeriodEnd: fromUnix(invoice.billing_end),
            occurredAt,
            invoice: this.toInvoice(invoice),
          },
        ];
      }
      case 'subscription.pending':
      case 'subscription.halted':
        if (!common) return [];
        return [
          {
            ...common,
            type: 'payment_failed',
            invoice: invoice ? this.toInvoice(invoice) : null,
            reason:
              body.event === 'subscription.halted'
                ? 'retries_exhausted'
                : (payment?.error_description ?? 'renewal_failed'),
          },
        ];
      case 'subscription.cancelled':
      case 'subscription.completed':
        return common ? [{ ...common, type: 'cancelled' }] : [];
      default:
        return [{ eventId, type: 'ignored', name: body.event }];
    }
  }

  private toInvoice(invoice: RzpInvoice): GatewayInvoice {
    return {
      providerInvoiceId: invoice.id,
      number: invoice.receipt ?? null,
      amountMinor: invoice.amount_paid ?? invoice.amount ?? 0,
      currency: invoice.currency ?? 'INR',
      periodStart: fromUnix(invoice.billing_start),
      periodEnd: fromUnix(invoice.billing_end),
      paidAt: fromUnix(invoice.paid_at),
      hostedUrl: invoice.short_url ?? null,
    };
  }
}
