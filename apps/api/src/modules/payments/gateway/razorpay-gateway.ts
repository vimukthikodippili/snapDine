import { HttpStatus, Logger } from '@nestjs/common';
import { createHmac, timingSafeEqual } from 'crypto';
import { ErrorCode, GatewayCheckout, PaymentProvider } from '@snapdine/types';
import { AppException } from '../../../common/errors';
import { HttpClient, NetworkError } from './http-client';
import type {
  CapturedPayment,
  ClientConfirmation,
  CreatedIntent,
  CreateIntentInput,
  GatewayEvent,
  PaymentGateway,
} from './payment-gateway';

export interface RazorpayConfig {
  keyId: string;
  keySecret: string;
  webhookSecret: string;
  baseUrl?: string;
}

/** Constant-time comparison of two hex HMACs (no early exit on mismatch). */
export function hmacMatches(expectedHex: string, receivedHex: string): boolean {
  const a = Buffer.from(expectedHex, 'hex');
  const b = Buffer.from(String(receivedHex ?? ''), 'hex');
  return a.length === b.length && a.length > 0 && timingSafeEqual(a, b);
}

export const hmacHex = (secret: string, data: string | Buffer) =>
  createHmac('sha256', secret).update(data).digest('hex');

interface RzpPayment {
  id: string;
  order_id: string;
  amount: number;
  currency: string;
  status: 'created' | 'authorized' | 'captured' | 'refunded' | 'failed';
  method?: string;
  card?: { network?: string; last4?: string };
  bank?: string;
  wallet?: string;
  vpa?: string;
  error_description?: string;
  error_reason?: string;
}

/** "UPI", "Visa ••4242", "Netbanking (HDFC)" — for receipts. */
export function methodLabelOf(
  p: Pick<RzpPayment, 'method' | 'card' | 'bank' | 'wallet'>,
): string | null {
  switch (p.method) {
    case 'card':
      return (
        [p.card?.network, p.card?.last4 ? `••${p.card.last4}` : null]
          .filter(Boolean)
          .join(' ') || 'Card'
      );
    case 'upi':
      return 'UPI';
    case 'netbanking':
      return p.bank ? `Netbanking (${p.bank})` : 'Netbanking';
    case 'wallet':
      return p.wallet ? `Wallet (${p.wallet})` : 'Wallet';
    case 'emi':
      return 'EMI';
    default:
      return p.method ? p.method.toUpperCase() : null;
  }
}

// Razorpay (India: UPI, cards, netbanking, wallets) over its REST API.
// Flow: we create an Order → the browser opens Razorpay Checkout with it →
// on success the browser hands us {order_id, payment_id, signature}, which
// we verify (HMAC with the key secret) and capture; the `payment.captured`
// webhook (HMAC with the webhook secret) confirms the same payment
// server-to-server, so a guest closing the tab never loses a payment.
export class RazorpayGateway implements PaymentGateway {
  readonly provider = PaymentProvider.RAZORPAY;
  private readonly logger = new Logger(RazorpayGateway.name);
  private readonly baseUrl: string;

  constructor(
    private readonly config: RazorpayConfig,
    private readonly http: HttpClient,
  ) {
    this.baseUrl = (config.baseUrl ?? 'https://api.razorpay.com/v1').replace(
      /\/+$/,
      '',
    );
  }

  private async call<T>(
    method: 'GET' | 'POST',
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
    // The provider's own wording stays in our logs, never in front of guests.
    const detail = (res.body as { error?: { description?: string } } | null)
      ?.error?.description;
    this.logger.warn(
      `Razorpay ${method} ${path} → ${res.status}: ${detail ?? 'no detail'}`,
    );
    if (res.status >= 500 || res.status === 401) throw this.unavailable();
    throw new AppException(
      ErrorCode.PAYMENT_PROVIDER_REJECTED,
      'The payment couldn’t be set up. Please try again or pay your waiter.',
      HttpStatus.UNPROCESSABLE_ENTITY,
    );
  }

  private unavailable() {
    return new AppException(
      ErrorCode.PAYMENT_PROVIDER_ERROR,
      'Online payments are having a moment. Please try again — nothing was charged.',
      HttpStatus.BAD_GATEWAY,
    );
  }

  async createIntent(input: CreateIntentInput): Promise<CreatedIntent> {
    const order = await this.call<{
      id: string;
      amount: number;
      currency: string;
    }>('POST', '/orders', {
      amount: input.amountMinor,
      currency: input.currency,
      receipt: input.reference.slice(0, 40),
      notes: input.notes ?? {},
    });
    return {
      providerRef: order.id,
      clientSecret: null,
      checkout: {
        provider: PaymentProvider.RAZORPAY,
        keyId: this.config.keyId,
        orderId: order.id,
        amount: order.amount,
        currency: order.currency,
      },
    };
  }

  checkoutFor(
    providerRef: string,
    amountMinor: number,
    currency: string,
  ): GatewayCheckout {
    return {
      provider: PaymentProvider.RAZORPAY,
      keyId: this.config.keyId,
      orderId: providerRef,
      amount: amountMinor,
      currency,
    };
  }

  async confirmFromClient(
    input: ClientConfirmation,
    expected: { amountMinor: number; currency: string },
  ): Promise<CapturedPayment> {
    const genuine = hmacMatches(
      hmacHex(
        this.config.keySecret,
        `${input.providerRef}|${input.providerPaymentId}`,
      ),
      input.signature,
    );
    if (!genuine) throw this.badSignature();

    let payment = await this.call<RzpPayment>(
      'GET',
      `/payments/${encodeURIComponent(input.providerPaymentId)}`,
    );
    if (
      payment.order_id !== input.providerRef ||
      payment.amount !== expected.amountMinor
    ) {
      this.logger.error(
        `Razorpay payment ${payment.id} does not match order ${input.providerRef} / amount ${expected.amountMinor}`,
      );
      throw this.badSignature();
    }
    // Accounts set to manual capture leave payments "authorized": capture now.
    if (payment.status === 'authorized') {
      payment = await this.call<RzpPayment>(
        'POST',
        `/payments/${encodeURIComponent(payment.id)}/capture`,
        {
          amount: expected.amountMinor,
          currency: expected.currency,
        },
      );
    }
    if (payment.status !== 'captured') {
      throw new AppException(
        ErrorCode.PAYMENT_DECLINED,
        'Your payment didn’t go through. No money was taken — please try again.',
        HttpStatus.PAYMENT_REQUIRED,
      );
    }
    return {
      providerPaymentId: payment.id,
      providerRef: payment.order_id,
      amountMinor: payment.amount,
      methodLabel: methodLabelOf(payment),
    };
  }

  parseWebhook(
    rawBody: Buffer,
    headers: Record<string, string | string[] | undefined>,
  ): GatewayEvent[] {
    const header = (name: string) => {
      const v = headers[name];
      return Array.isArray(v) ? v[0] : v;
    };
    const signature = header('x-razorpay-signature') ?? '';
    if (!hmacMatches(hmacHex(this.config.webhookSecret, rawBody), signature))
      throw this.badSignature();

    const body = JSON.parse(rawBody.toString('utf8')) as {
      event: string;
      payload: {
        payment?: { entity: RzpPayment };
        refund?: {
          entity: {
            id: string;
            payment_id: string;
            amount: number;
            status: string;
          };
        };
      };
      created_at?: number;
    };
    // Razorpay sends a unique id per event; fall back to a content hash.
    const eventId =
      header('x-razorpay-event-id') ?? hmacHex('event', rawBody).slice(0, 32);
    const payment = body.payload.payment?.entity;

    switch (body.event) {
      case 'payment.captured':
      case 'order.paid':
        if (!payment) return [];
        return [
          {
            eventId,
            type: 'captured',
            providerPaymentId: payment.id,
            providerRef: payment.order_id,
            amountMinor: payment.amount,
            methodLabel: methodLabelOf(payment),
          },
        ];
      case 'payment.failed':
        if (!payment) return [];
        return [
          {
            eventId,
            type: 'failed',
            providerPaymentId: payment.id,
            providerRef: payment.order_id,
            reason:
              payment.error_reason ??
              payment.error_description ??
              'payment_failed',
          },
        ];
      case 'refund.processed': {
        const refund = body.payload.refund?.entity;
        if (!refund) return [];
        return [
          {
            eventId,
            type: 'refunded',
            refundId: refund.id,
            providerPaymentId: refund.payment_id,
            amountMinor: refund.amount,
          },
        ];
      }
      default:
        return [{ eventId, type: 'ignored', name: body.event }];
    }
  }

  async refund(providerPaymentId: string, amountMinor: number, reason: string) {
    const refund = await this.call<{ id: string; status: string }>(
      'POST',
      `/payments/${encodeURIComponent(providerPaymentId)}/refund`,
      {
        amount: amountMinor,
        speed: 'normal',
        notes: { reason: reason.slice(0, 250) },
      },
    );
    return { refundId: refund.id, processed: refund.status === 'processed' };
  }

  private badSignature() {
    return new AppException(
      ErrorCode.PAYMENT_SIGNATURE_INVALID,
      'We couldn’t verify this payment.',
      HttpStatus.UNAUTHORIZED,
    );
  }
}
