import { Prisma } from '@prisma/client';
import { ErrorCode, PaymentProvider } from '@snapdine/types';
import { fiscalYearFor, receiptNumberFor } from '../receipts/receipt-number';
import {
  signReceiptToken,
  verifyReceiptToken,
} from '../receipts/receipt-token';
import { HttpClient, HttpRequest } from './http-client';
import { fromMinorUnits, toMinorUnits } from './payment-gateway';
import { hmacHex, methodLabelOf, RazorpayGateway } from './razorpay-gateway';

const config = {
  keyId: 'rzp_test_abc',
  keySecret: 'key-secret-123',
  webhookSecret: 'hook-secret-456',
};

function fakeHttp(
  responses: Record<string, { status: number; body: unknown }>,
) {
  const calls: HttpRequest[] = [];
  const http: HttpClient = {
    async request(req) {
      calls.push(req);
      const key = `${req.method} ${req.url.replace('https://api.razorpay.com/v1', '')}`;
      return (
        responses[key] ?? {
          status: 404,
          body: { error: { description: 'not found' } },
        }
      );
    },
  };
  return { http, calls };
}

describe('money at the gateway boundary', () => {
  it('converts to and from paise without float drift', () => {
    expect(toMinorUnits(new Prisma.Decimal('309.23'))).toBe(30923);
    expect(toMinorUnits(new Prisma.Decimal('0.1').add('0.2'))).toBe(30);
    expect(fromMinorUnits(30923).toFixed(2)).toBe('309.23');
  });
});

describe('RazorpayGateway', () => {
  it('creates an order in paise with Basic auth and returns the checkout config', async () => {
    const { http, calls } = fakeHttp({
      'POST /orders': {
        status: 200,
        body: { id: 'order_ABC', amount: 30923, currency: 'INR' },
      },
    });
    const gateway = new RazorpayGateway(config, http);
    const intent = await gateway.createIntent({
      amountMinor: 30923,
      currency: 'INR',
      reference: 'pay_1',
    });
    expect(intent).toEqual({
      providerRef: 'order_ABC',
      clientSecret: null,
      checkout: {
        provider: PaymentProvider.RAZORPAY,
        keyId: 'rzp_test_abc',
        orderId: 'order_ABC',
        amount: 30923,
        currency: 'INR',
      },
    });
    expect(calls[0]!.headers!.authorization).toBe(
      `Basic ${Buffer.from('rzp_test_abc:key-secret-123').toString('base64')}`,
    );
    expect(calls[0]!.body).toMatchObject({
      amount: 30923,
      currency: 'INR',
      receipt: 'pay_1',
    });
  });

  it('maps provider outages to 502 and our bad input to 422, never leaking provider text', async () => {
    const down = new RazorpayGateway(
      config,
      fakeHttp({ 'POST /orders': { status: 503, body: {} } }).http,
    );
    await expect(
      down.createIntent({ amountMinor: 100, currency: 'INR', reference: 'x' }),
    ).rejects.toMatchObject({
      code: ErrorCode.PAYMENT_PROVIDER_ERROR,
    });
    const rejected = new RazorpayGateway(
      config,
      fakeHttp({
        'POST /orders': {
          status: 400,
          body: { error: { description: 'secret internal detail' } },
        },
      }).http,
    );
    const error = await rejected
      .createIntent({ amountMinor: 100, currency: 'INR', reference: 'x' })
      .catch((e) => e);
    expect(error.code).toBe(ErrorCode.PAYMENT_PROVIDER_REJECTED);
    expect(error.message).not.toContain('secret internal detail');
  });

  describe('client confirmation', () => {
    const payment = {
      id: 'pay_XYZ',
      order_id: 'order_ABC',
      amount: 30923,
      currency: 'INR',
      method: 'upi',
    };
    const signature = hmacHex(config.keySecret, 'order_ABC|pay_XYZ');

    it('accepts a genuine signature and captures an authorized payment', async () => {
      const { http, calls } = fakeHttp({
        'GET /payments/pay_XYZ': {
          status: 200,
          body: { ...payment, status: 'authorized' },
        },
        'POST /payments/pay_XYZ/capture': {
          status: 200,
          body: { ...payment, status: 'captured' },
        },
      });
      const captured = await new RazorpayGateway(
        config,
        http,
      ).confirmFromClient(
        { providerRef: 'order_ABC', providerPaymentId: 'pay_XYZ', signature },
        { amountMinor: 30923, currency: 'INR' },
      );
      expect(captured).toEqual({
        providerPaymentId: 'pay_XYZ',
        providerRef: 'order_ABC',
        amountMinor: 30923,
        methodLabel: 'UPI',
      });
      expect(calls.map((c) => `${c.method} ${c.url.split('/v1')[1]}`)).toEqual([
        'GET /payments/pay_XYZ',
        'POST /payments/pay_XYZ/capture',
      ]);
    });

    it.each([
      [
        'a tampered signature',
        hmacHex(config.keySecret, 'order_ABC|pay_OTHER'),
      ],
      ['the wrong secret', hmacHex('not-the-secret', 'order_ABC|pay_XYZ')],
      ['garbage', 'not-hex'],
    ])('rejects %s without calling Razorpay', async (_l, sig) => {
      const { http, calls } = fakeHttp({});
      await expect(
        new RazorpayGateway(config, http).confirmFromClient(
          {
            providerRef: 'order_ABC',
            providerPaymentId: 'pay_XYZ',
            signature: sig,
          },
          { amountMinor: 30923, currency: 'INR' },
        ),
      ).rejects.toMatchObject({ code: ErrorCode.PAYMENT_SIGNATURE_INVALID });
      expect(calls).toHaveLength(0);
    });

    it('rejects a payment for a different amount', async () => {
      const { http } = fakeHttp({
        'GET /payments/pay_XYZ': {
          status: 200,
          body: { ...payment, amount: 100, status: 'captured' },
        },
      });
      await expect(
        new RazorpayGateway(config, http).confirmFromClient(
          { providerRef: 'order_ABC', providerPaymentId: 'pay_XYZ', signature },
          { amountMinor: 30923, currency: 'INR' },
        ),
      ).rejects.toMatchObject({ code: ErrorCode.PAYMENT_SIGNATURE_INVALID });
    });
  });

  describe('webhooks', () => {
    const gateway = new RazorpayGateway(config, fakeHttp({}).http);
    const signed = (body: object) => {
      const raw = Buffer.from(JSON.stringify(body));
      return {
        raw,
        headers: {
          'x-razorpay-signature': hmacHex(config.webhookSecret, raw),
          'x-razorpay-event-id': 'evt_1',
        },
      };
    };

    it('normalises a captured card payment', () => {
      const { raw, headers } = signed({
        event: 'payment.captured',
        payload: {
          payment: {
            entity: {
              id: 'pay_1',
              order_id: 'order_1',
              amount: 50000,
              method: 'card',
              card: { network: 'Visa', last4: '4242' },
            },
          },
        },
      });
      expect(gateway.parseWebhook(raw, headers)).toEqual([
        {
          eventId: 'evt_1',
          type: 'captured',
          providerPaymentId: 'pay_1',
          providerRef: 'order_1',
          amountMinor: 50000,
          methodLabel: 'Visa ••4242',
        },
      ]);
    });

    it('rejects a body that was changed after signing', () => {
      const { headers } = signed({ event: 'payment.captured', payload: {} });
      const tampered = Buffer.from(
        JSON.stringify({ event: 'payment.captured', payload: { evil: true } }),
      );
      expect(() => gateway.parseWebhook(tampered, headers)).toThrow(
        expect.objectContaining({ code: ErrorCode.PAYMENT_SIGNATURE_INVALID }),
      );
    });

    it('maps failures and refunds, and ignores other events', () => {
      const failed = signed({
        event: 'payment.failed',
        payload: {
          payment: {
            entity: {
              id: 'pay_2',
              order_id: 'order_2',
              error_reason: 'payment_timed_out',
            },
          },
        },
      });
      expect(gateway.parseWebhook(failed.raw, failed.headers)[0]).toMatchObject(
        { type: 'failed', reason: 'payment_timed_out' },
      );
      const refund = signed({
        event: 'refund.processed',
        payload: {
          refund: {
            entity: { id: 'rfnd_1', payment_id: 'pay_1', amount: 500 },
          },
        },
      });
      expect(gateway.parseWebhook(refund.raw, refund.headers)[0]).toMatchObject(
        { type: 'refunded', refundId: 'rfnd_1' },
      );
      const other = signed({ event: 'settlement.processed', payload: {} });
      expect(gateway.parseWebhook(other.raw, other.headers)[0]).toMatchObject({
        type: 'ignored',
        name: 'settlement.processed',
      });
    });
  });

  it('issues refunds in paise', async () => {
    const { http, calls } = fakeHttp({
      'POST /payments/pay_1/refund': {
        status: 200,
        body: { id: 'rfnd_9', status: 'processed' },
      },
    });
    expect(
      await new RazorpayGateway(config, http).refund(
        'pay_1',
        30923,
        'bill_changed',
      ),
    ).toEqual({ refundId: 'rfnd_9', processed: true });
    expect(calls[0]!.body).toMatchObject({ amount: 30923 });
  });

  it('labels payment methods for receipts', () => {
    expect(methodLabelOf({ method: 'netbanking', bank: 'HDFC' })).toBe(
      'Netbanking (HDFC)',
    );
    expect(methodLabelOf({ method: 'wallet', wallet: 'paytm' })).toBe(
      'Wallet (paytm)',
    );
    expect(methodLabelOf({ method: 'card', card: {} })).toBe('Card');
  });
});

describe('receipts', () => {
  it('numbers receipts per Indian financial year, in restaurant-local time', () => {
    expect(receiptNumberFor(42, '2026-27')).toBe('SD/2026-27/000042');
    expect(receiptNumberFor(1234567, '2026-27')).toBe('SD/2026-27/1234567');
    // 31 March 20:00 UTC is already 1 April in Kolkata: a new year.
    expect(
      fiscalYearFor(new Date('2027-03-31T20:00:00Z'), 'Asia/Kolkata'),
    ).toBe('2027-28');
    expect(
      fiscalYearFor(new Date('2027-03-31T17:00:00Z'), 'Asia/Kolkata'),
    ).toBe('2026-27');
    expect(fiscalYearFor(new Date('2027-01-15T08:00:00Z'), 'UTC')).toBe(
      '2026-27',
    );
    expect(fiscalYearFor(new Date('2099-04-01T00:00:00Z'), 'UTC')).toBe(
      '2099-00',
    );
  });

  it('signs receipt links that expire and resist tampering', () => {
    const token = signReceiptToken('pay_abc', 'secret', 1_000);
    expect(verifyReceiptToken(token, 'secret', 2_000)).toBe('pay_abc');
    expect(verifyReceiptToken(token, 'other-secret', 2_000)).toBeNull();
    expect(
      verifyReceiptToken(token, 'secret', 1_000 + 91 * 86_400_000),
    ).toBeNull();
    const [payload, sig] = token.split('.');
    const forged = Buffer.from('pay_other.9999999999999').toString('base64url');
    expect(verifyReceiptToken(`${forged}.${sig}`, 'secret', 2_000)).toBeNull();
    expect(verifyReceiptToken(`${payload}`, 'secret', 2_000)).toBeNull();
  });
});
