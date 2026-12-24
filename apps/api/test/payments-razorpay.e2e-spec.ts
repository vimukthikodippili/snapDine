import * as request from 'supertest';
import {
  ErrorCode,
  FloorTable,
  GuestBill,
  PaymentConfirmResult,
  PaymentIntentResult,
  ReceiptView,
  WaiterEarnings,
} from '@snapdine/types';
import { MailService } from '../src/modules/mail/mail.service';
import {
  HttpClient,
  HttpRequest,
} from '../src/modules/payments/gateway/http-client';
import { PAYMENT_GATEWAY } from '../src/modules/payments/gateway/payment-gateway';
import { GuestPaymentsService } from '../src/modules/payments/guest-payments.service';
import {
  hmacHex,
  RazorpayGateway,
} from '../src/modules/payments/gateway/razorpay-gateway';
import {
  addStaff,
  cleanupRestaurants,
  createTestApp,
  TestApp,
} from './utils/test-app';

const SLUG_PREFIX = 'e2e-rzp-';
const RZP = {
  keyId: 'rzp_test_e2e',
  keySecret: 'e2e-key-secret',
  webhookSecret: 'e2e-webhook-secret',
};

/** An in-memory stand-in for Razorpay's REST API. */
class FakeRazorpay implements HttpClient {
  orders = new Map<
    string,
    { amount: number; currency: string; receipt: string }
  >();
  payments = new Map<
    string,
    {
      id: string;
      order_id: string;
      amount: number;
      currency: string;
      status: string;
      method: string;
    }
  >();
  refunds: Array<{ paymentId: string; amount: number }> = [];
  failNextOrder = false;
  private seq = 0;

  async request(req: HttpRequest) {
    const path = req.url.replace('https://api.razorpay.com/v1', '');
    const body = req.body as Record<string, unknown>;
    if (req.method === 'POST' && path === '/orders') {
      if (this.failNextOrder) {
        this.failNextOrder = false;
        return {
          status: 503,
          body: { error: { description: 'Service unavailable' } },
        };
      }
      const id = `order_E2E${++this.seq}`;
      this.orders.set(id, {
        amount: body.amount as number,
        currency: body.currency as string,
        receipt: body.receipt as string,
      });
      return {
        status: 200,
        body: { id, amount: body.amount, currency: body.currency },
      };
    }
    let m = /^\/payments\/([^/]+)$/.exec(path);
    if (req.method === 'GET' && m) {
      const p = this.payments.get(m[1]!);
      return p
        ? { status: 200, body: p }
        : { status: 404, body: { error: { description: 'no such payment' } } };
    }
    m = /^\/payments\/([^/]+)\/capture$/.exec(path);
    if (req.method === 'POST' && m) {
      const p = this.payments.get(m[1]!)!;
      p.status = 'captured';
      return { status: 200, body: p };
    }
    m = /^\/payments\/([^/]+)\/refund$/.exec(path);
    if (req.method === 'POST' && m) {
      this.refunds.push({ paymentId: m[1]!, amount: body.amount as number });
      return {
        status: 200,
        body: { id: `rfnd_E2E${++this.seq}`, status: 'processed' },
      };
    }
    return {
      status: 404,
      body: { error: { description: `unhandled ${req.method} ${path}` } },
    };
  }

  /** The guest completes Razorpay Checkout for an order. */
  pay(orderId: string, method = 'upi', status = 'captured') {
    const order = this.orders.get(orderId)!;
    const id = `pay_E2E${++this.seq}`;
    this.payments.set(id, {
      id,
      order_id: orderId,
      amount: order.amount,
      currency: order.currency,
      status,
      method,
    });
    return {
      razorpayOrderId: orderId,
      razorpayPaymentId: id,
      razorpaySignature: hmacHex(RZP.keySecret, `${orderId}|${id}`),
    };
  }
}

describe('Payments with Razorpay (e2e)', () => {
  let t: TestApp;
  const rzp = new FakeRazorpay();
  let owner: string;
  let restaurantId: string;
  let waiter: { id: string; token: string };
  let dosaId: string;
  let tableSeq = 0;
  let keySeq = 0;
  // Webhook event ids are de-duplicated forever, so make them unique per run.
  const EVT = `evt_${Date.now().toString(36)}_`;
  let eventSeq = 0;
  const key = () => `rzp-key-${Date.now()}-${++keySeq}`;
  const sentMail: Array<{ to: string; subject: string; html: string }> = [];

  const api = (
    method: 'get' | 'post' | 'patch',
    path: string,
    token?: string,
  ) => {
    const req = request(t.baseUrl)[method](t.api(path));
    return token ? req.set('Authorization', `Bearer ${token}`) : req;
  };
  const newTable = async () =>
    (
      await api('post', '/admin/tables', owner)
        .send({ label: `R${++tableSeq}`, capacity: 6 })
        .expect(201)
    ).body as FloorTable;
  const phonesAt = async (table: FloorTable, n: number) => {
    const qr = (
      await api('post', `/admin/tables/${table.id}/qr`, owner).expect(201)
    ).body.qrToken;
    const phones: string[] = [];
    for (let i = 0; i < n; i++) {
      phones.push(
        (await api('post', `/auth/tables/${qr}/session`).expect(201)).body
          .accessToken,
      );
    }
    return phones;
  };
  const order = (guest: string, quantity = 1) =>
    api('post', '/customer/orders', guest)
      .send({ items: [{ menuItemId: dosaId, quantity }] })
      .expect(201);
  const intent = async (guest: string, body: Record<string, unknown>) =>
    (
      await api('post', '/customer/payments', guest)
        .send({ idempotencyKey: key(), ...body })
        .expect(201)
    ).body as PaymentIntentResult;
  const orderOf = (pi: PaymentIntentResult) =>
    (pi.checkout as { orderId: string }).orderId;
  const webhook = (
    event: string,
    payload: object,
    eventId = `${EVT}${++eventSeq}`,
    secret = RZP.webhookSecret,
  ) => {
    const raw = JSON.stringify({ entity: 'event', event, payload });
    return api('post', '/payments/webhooks/razorpay')
      .set('content-type', 'application/json')
      .set('x-razorpay-event-id', eventId)
      .set('x-razorpay-signature', hmacHex(secret, raw))
      .send(raw);
  };
  const capturedWebhook = (
    orderId: string,
    paymentId: string,
    eventId?: string,
  ) => {
    const p = rzp.payments.get(paymentId)!;
    return webhook(
      'payment.captured',
      { payment: { entity: { ...p, status: 'captured' } } },
      eventId,
    );
  };

  beforeAll(async () => {
    t = await createTestApp((builder) =>
      builder
        .overrideProvider(PAYMENT_GATEWAY)
        .useValue(new RazorpayGateway(RZP, rzp)),
    );
    jest.spyOn(t.app.get(MailService), 'send').mockImplementation(async (m) => {
      sentMail.push(m);
      return true;
    });
    await cleanupRestaurants(t.prisma, SLUG_PREFIX);
    await t.prisma.paymentWebhookEvent.deleteMany({
      where: { eventId: { startsWith: EVT } },
    });
    const reg = (
      await api('post', '/auth/register')
        .send({
          restaurant: {
            name: 'E2E Rzp Dosa House',
            addressLine1: '1 UPI Rd',
            city: 'Chennai',
          },
          owner: {
            email: 'e2e-rzp-owner@test.local',
            password: 'Passw0rd!',
            firstName: 'Ravi',
            lastName: 'Owner',
          },
        })
        .expect(201)
    ).body;
    owner = reg.accessToken;
    restaurantId = reg.user.restaurantId;
    await t.prisma.restaurant.update({
      where: { id: restaurantId },
      data: { taxRatePercent: 5 },
    });
    waiter = await addStaff(t, owner, {
      email: 'e2e-rzp-waiter@test.local',
      role: 'WAITER',
      firstName: 'Meena',
    });
    await api('post', '/waiter/shift/start', waiter.token).expect(200);
    dosaId = (
      await t.prisma.menuItem.create({
        data: { restaurantId, name: 'Masala Dosa', price: '133.33' },
      })
    ).id;
  });

  afterAll(async () => {
    await cleanupRestaurants(t.prisma, SLUG_PREFIX);
    await t.app.close();
  });

  it('settles a 3-way split only when all three shares are paid, crediting the tip to the table’s waiter', async () => {
    const table = await newTable();
    const [a, b, c] = await phonesAt(table, 3);
    for (const phone of [a!, b!, c!]) await order(phone);
    // 3 × 133.33 = 399.99 + 5% tax 20.00 = 419.99 → shares 140.00 / 140.00 / 139.99
    const bill = (await api('get', '/customer/bill', a!).expect(200))
      .body as GuestBill;
    expect(bill.total).toBe('419.99');

    const first = await intent(a!, {
      mode: 'EQUAL_SHARE',
      parts: 3,
      tipAmount: '30',
      receiptEmail: 'Ana@Example.com ',
    });
    const second = await intent(b!, { mode: 'EQUAL_SHARE' });
    const third = await intent(c!, { mode: 'EQUAL_SHARE' });
    expect(first.checkout).toMatchObject({
      provider: 'RAZORPAY',
      keyId: RZP.keyId,
      amount: 17000,
      currency: 'INR',
    });
    // Each share is its own Razorpay order; the shares add up exactly to the bill.
    const shares = [first, second, third].map((i) => Number(i.amount));
    expect(shares.reduce((x, y) => x + y, 0).toFixed(2)).toBe('419.99');
    expect(new Set([first, second, third].map((i) => orderOf(i))).size).toBe(3);

    const r1 = (
      await api('post', `/customer/payments/${first.paymentId}/verify`, a!)
        .send(rzp.pay(orderOf(first)))
        .expect(200)
    ).body as PaymentConfirmResult;
    expect(r1).toMatchObject({ settled: false, refunded: false });
    expect(r1.receiptNumber).toMatch(/^SD\/\d{4}-\d{2}\/\d{6}$/);
    await api('post', `/customer/payments/${second.paymentId}/verify`, b!)
      .send(rzp.pay(orderOf(second)))
      .expect(200);

    const orders = () =>
      t.prisma.order.findMany({ where: { tableId: table.id } });
    expect((await orders()).every((o) => o.paidAt === null)).toBe(true); // 2 of 3: not paid yet

    // Third guest closes the tab after paying — only the webhook confirms it.
    const thirdPay = rzp.pay(orderOf(third));
    const hook = await capturedWebhook(
      thirdPay.razorpayOrderId,
      thirdPay.razorpayPaymentId,
    ).expect(200);
    expect(hook.body).toEqual({ received: true, processed: 1 });

    expect((await orders()).every((o) => o.paidAt !== null)).toBe(true);
    const settled = (await api('get', '/customer/bill', c!).expect(200))
      .body as GuestBill;
    expect(settled).toMatchObject({
      settled: true,
      balance: '0.00',
      split: { parts: 3, paidShares: 3 },
    });

    // The tip from share 1 belongs to the table's waiter.
    const tip = await t.prisma.tip.findFirstOrThrow({
      where: { paymentId: first.paymentId },
    });
    expect(tip.recipientUserId).toBe(waiter.id);
    expect(tip.method).toBe('UPI');
    const earnings = (
      await api('get', '/waiter/earnings', waiter.token).expect(200)
    ).body as WaiterEarnings;
    expect(earnings.online).toBe('30.00');
    expect(earnings.recent[0]).toMatchObject({
      amount: '30.00',
      source: 'ONLINE',
      method: 'UPI',
    });

    // Receipt emailed to the address given at checkout (normalised).
    await new Promise((r) => setTimeout(r, 50));
    expect(sentMail.find((m) => m.to === 'ana@example.com')?.subject).toContain(
      r1.receiptNumber!,
    );
  });

  it('settles once when the browser and the webhook both confirm, and ignores replays', async () => {
    const table = await newTable();
    const [guest] = await phonesAt(table, 1);
    await order(guest!, 2);
    const pi = await intent(guest!, { mode: 'FULL', tipAmount: '10' });
    const paid = rzp.pay(orderOf(pi), 'card');
    rzp.payments.get(paid.razorpayPaymentId)!.status = 'authorized'; // manual-capture account

    await capturedWebhook(
      paid.razorpayOrderId,
      paid.razorpayPaymentId,
      `${EVT}dup`,
    ).expect(200);
    const viaBrowser = (
      await api('post', `/customer/payments/${pi.paymentId}/verify`, guest!)
        .send(paid)
        .expect(200)
    ).body;
    expect(viaBrowser).toMatchObject({ settled: true, refunded: false });
    const replay = await capturedWebhook(
      paid.razorpayOrderId,
      paid.razorpayPaymentId,
      `${EVT}dup`,
    ).expect(200);
    expect(replay.body.processed).toBe(0);

    expect(
      await t.prisma.tip.count({ where: { paymentId: pi.paymentId } }),
    ).toBe(1);
    const payment = await t.prisma.payment.findUniqueOrThrow({
      where: { id: pi.paymentId },
    });
    expect(payment).toMatchObject({
      status: 'PAID',
      providerPaymentId: paid.razorpayPaymentId,
    });
  });

  it('refuses forged confirmations and webhooks', async () => {
    const table = await newTable();
    const [guest, other] = await phonesAt(table, 2);
    await order(guest!);
    const pi = await intent(guest!, { mode: 'FULL' });
    const real = rzp.pay(orderOf(pi));

    const forged = await api(
      'post',
      `/customer/payments/${pi.paymentId}/verify`,
      guest!,
    )
      .send({
        ...real,
        razorpaySignature: hmacHex(
          'guessed-secret',
          `${real.razorpayOrderId}|${real.razorpayPaymentId}`,
        ),
      })
      .expect(401);
    expect(forged.body.code).toBe(ErrorCode.PAYMENT_SIGNATURE_INVALID);
    expect(
      (
        await t.prisma.payment.findUniqueOrThrow({
          where: { id: pi.paymentId },
        })
      ).status,
    ).toBe('PENDING');

    await api('post', `/customer/payments/${pi.paymentId}/verify`, other!)
      .send(real)
      .expect(404); // not their payment
    const badHook = await webhook(
      'payment.captured',
      { payment: { entity: rzp.payments.get(real.razorpayPaymentId) } },
      `${EVT}bad`,
      'wrong-secret',
    ).expect(401);
    expect(badHook.body.code).toBe(ErrorCode.PAYMENT_SIGNATURE_INVALID);
    await api('post', '/payments/webhooks/stripe').send({}).expect(404);
    const invalidBody = await api(
      'post',
      `/customer/payments/${pi.paymentId}/verify`,
      guest!,
    )
      .send({ razorpayOrderId: 'x' })
      .expect(400);
    expect(invalidBody.body.code).toBe(ErrorCode.VALIDATION_FAILED);
  });

  it('refunds a payment that lands after someone else already paid', async () => {
    const table = await newTable();
    const [a, b] = await phonesAt(table, 2);
    await order(a!);
    const first = await intent(a!, { mode: 'FULL' });
    const second = await intent(b!, { mode: 'FULL', tipAmount: '5' });
    await api('post', `/customer/payments/${first.paymentId}/verify`, a!)
      .send(rzp.pay(orderOf(first)))
      .expect(200);

    const late = rzp.pay(orderOf(second));
    const result = (
      await api('post', `/customer/payments/${second.paymentId}/verify`, b!)
        .send(late)
        .expect(200)
    ).body;
    expect(result).toMatchObject({
      status: 'REFUNDED',
      refunded: true,
      receiptNumber: null,
    });
    expect(rzp.refunds).toContainEqual({
      paymentId: late.razorpayPaymentId,
      amount: Math.round((Number(second.amount) + 5) * 100),
    });
    const refund = await t.prisma.refund.findFirstOrThrow({
      where: { paymentId: second.paymentId },
    });
    expect(refund).toMatchObject({
      status: 'PROCESSED',
      reason: 'bill_changed',
    });
    expect(
      await t.prisma.tip.count({ where: { paymentId: second.paymentId } }),
    ).toBe(0);
  });

  it('survives a gateway outage: 502, then the same attempt succeeds on retry', async () => {
    const table = await newTable();
    const [guest] = await phonesAt(table, 1);
    await order(guest!);
    const idempotencyKey = key();
    rzp.failNextOrder = true;
    // FetchHttpClient would retry once; the fake fails the whole call to show the 502 path.
    const down = await api('post', '/customer/payments', guest!)
      .send({ mode: 'FULL', idempotencyKey })
      .expect(502);
    expect(down.body.code).toBe(ErrorCode.PAYMENT_PROVIDER_ERROR);
    expect(down.body.message).not.toContain('Service unavailable');
    const retry = (
      await api('post', '/customer/payments', guest!)
        .send({ mode: 'FULL', idempotencyKey })
        .expect(201)
    ).body;
    expect(retry.checkout).toMatchObject({ provider: 'RAZORPAY' });
    expect(await t.prisma.payment.count({ where: { idempotencyKey } })).toBe(1);
  });

  it('settles a retry that succeeds after a declined attempt on the same order', async () => {
    const failedHook = (pay: { razorpayPaymentId: string }) => {
      const p = rzp.payments.get(pay.razorpayPaymentId)!;
      return webhook('payment.failed', {
        payment: {
          entity: { ...p, status: 'failed', error_reason: 'card_declined' },
        },
      }).expect(200);
    };

    // Browser path: decline → retry in the same Razorpay popup → verify.
    const table = await newTable();
    const [guest] = await phonesAt(table, 1);
    await order(guest!);
    const pi = await intent(guest!, { mode: 'FULL', tipAmount: '12' });
    await failedHook(rzp.pay(orderOf(pi), 'card', 'failed'));
    expect(
      (
        await t.prisma.payment.findUniqueOrThrow({
          where: { id: pi.paymentId },
        })
      ).status,
    ).toBe('FAILED');
    const ok = (
      await api('post', `/customer/payments/${pi.paymentId}/verify`, guest!)
        .send(rzp.pay(orderOf(pi)))
        .expect(200)
    ).body as PaymentConfirmResult;
    expect(ok).toMatchObject({
      status: 'PAID',
      settled: true,
      refunded: false,
    });
    expect(
      await t.prisma.tip.findFirstOrThrow({
        where: { paymentId: pi.paymentId },
      }),
    ).toMatchObject({ recipientUserId: waiter.id });

    // Webhook path: the guest closed the tab after the successful retry.
    const table2 = await newTable();
    const [guest2] = await phonesAt(table2, 1);
    await order(guest2!);
    const pi2 = await intent(guest2!, { mode: 'FULL' });
    await failedHook(rzp.pay(orderOf(pi2), 'card', 'failed'));
    const retry = rzp.pay(orderOf(pi2));
    const hook = await capturedWebhook(
      retry.razorpayOrderId,
      retry.razorpayPaymentId,
    ).expect(200);
    expect(hook.body.processed).toBe(1);
    expect(
      await t.prisma.payment.findUniqueOrThrow({
        where: { id: pi2.paymentId },
      }),
    ).toMatchObject({ status: 'PAID', failureReason: null });
  });

  it('reprocesses a webhook delivery whose handling failed (gateway retry)', async () => {
    const table = await newTable();
    const [guest] = await phonesAt(table, 1);
    await order(guest!);
    const pi = await intent(guest!, { mode: 'FULL' });
    const paid = rzp.pay(orderOf(pi));
    const eventId = `${EVT}retry`;

    const settle = jest
      .spyOn(t.app.get(GuestPaymentsService), 'applyPaid')
      .mockRejectedValueOnce(new Error('connection reset'));
    try {
      await capturedWebhook(
        paid.razorpayOrderId,
        paid.razorpayPaymentId,
        eventId,
      ).expect(500);
    } finally {
      settle.mockRestore();
    }
    // Razorpay redelivers the same event id: it must settle, not be skipped.
    const again = await capturedWebhook(
      paid.razorpayOrderId,
      paid.razorpayPaymentId,
      eventId,
    ).expect(200);
    expect(again.body.processed).toBe(1);
    expect(
      (
        await t.prisma.payment.findUniqueOrThrow({
          where: { id: pi.paymentId },
        })
      ).status,
    ).toBe('PAID');
  });

  it('serves receipts to the guest, by signed link, as PDF, and numbers them in order', async () => {
    const table = await newTable();
    const [guest] = await phonesAt(table, 1);
    await order(guest!, 3);
    const pi = await intent(guest!, { mode: 'FULL', tipAmount: '20' });
    const res = (
      await api('post', `/customer/payments/${pi.paymentId}/verify`, guest!)
        .send(rzp.pay(orderOf(pi), 'card'))
        .expect(200)
    ).body as PaymentConfirmResult;

    const receipt = (
      await api(
        'get',
        `/customer/payments/${pi.paymentId}/receipt`,
        guest!,
      ).expect(200)
    ).body as ReceiptView;
    expect(receipt).toMatchObject({
      receiptNumber: res.receiptNumber,
      lines: [
        {
          name: 'Masala Dosa',
          quantity: 3,
          unitPrice: '133.33',
          total: '399.99',
        },
      ],
      subtotal: '399.99',
      taxLabel: 'Tax (5%)',
      taxAmount: '20.00',
      tipAmount: '20.00',
      charged: '439.99',
      table: table.label,
    });

    const pdf = await api(
      'get',
      `/customer/payments/${pi.paymentId}/receipt/pdf`,
      guest!,
    )
      .buffer(true)
      .expect(200);
    expect(pdf.headers['content-type']).toContain('application/pdf');
    expect((pdf.body as Buffer).subarray(0, 4).toString()).toBe('%PDF');

    const publicView = (
      await api('get', `/public/receipts/${res.receiptToken}`).expect(200)
    ).body;
    expect(publicView.receiptNumber).toBe(res.receiptNumber);
    const tampered = `${res.receiptToken!.slice(0, -2)}xx`;
    expect(
      (await api('get', `/public/receipts/${tampered}`).expect(404)).body.code,
    ).toBe(ErrorCode.RECEIPT_NOT_FOUND);
    await api(
      'get',
      `/waiter/payments/${pi.paymentId}/receipt`,
      waiter.token,
    ).expect(200);

    // Sequential per restaurant: this is the newest number issued.
    const numbers = (
      await t.prisma.payment.findMany({
        where: { restaurantId, receiptNumber: { not: null } },
        select: { receiptNumber: true },
      })
    )
      .map((p) => Number(p.receiptNumber!.split('/')[2]))
      .sort((x, y) => x - y);
    expect(numbers).toEqual(numbers.map((_, i) => i + 1));
    expect(Number(res.receiptNumber!.split('/')[2])).toBe(numbers.length);
  });
});
