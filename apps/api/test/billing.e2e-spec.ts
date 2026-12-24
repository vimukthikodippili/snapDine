import * as bcrypt from 'bcrypt';
import * as request from 'supertest';
import {
  BillingOverview,
  BillingStatusSummary,
  ErrorCode,
  FloorTable,
  SubscribeResult,
  SuperAdminRestaurantDetail,
  SuperAdminRestaurantList,
} from '@snapdine/types';
import { MailService } from '../src/modules/mail/mail.service';
import { BillingScheduler } from '../src/modules/billing/billing.scheduler';
import { RazorpaySubscriptions } from '../src/modules/billing/gateway/razorpay-subscriptions';
import { SUBSCRIPTION_GATEWAY } from '../src/modules/billing/gateway/subscription-gateway';
import {
  HttpClient,
  HttpRequest,
} from '../src/modules/payments/gateway/http-client';
import { hmacHex } from '../src/modules/payments/gateway/razorpay-gateway';
import {
  addStaff,
  cleanupRestaurants,
  createTestApp,
  TestApp,
} from './utils/test-app';

const SLUG_PREFIX = 'e2e-billing-';
const PASSWORD = 'Passw0rd!';
const DAY = 86_400_000;
const RZP = {
  keyId: 'rzp_test_billing',
  keySecret: 'e2e-billing-key-secret',
  webhookSecret: 'e2e-billing-webhook-secret',
};
const PLAN_IDS = {
  plan_basic: 'plan_RZP_BASIC_M',
  plan_pro: 'plan_RZP_PRO_M',
} as const;
/** Diners must never read about money trouble. */
const BILLING_WORDS = /billing|payment|subscri|suspend|plan|invoice/i;

/** In-memory stand-in for Razorpay's Subscriptions API. */
class FakeRazorpaySubscriptions implements HttpClient {
  created: Array<Record<string, unknown>> = [];
  cancelled: Array<{ id: string; atCycleEnd: number }> = [];
  patched: Array<{ id: string; plan_id: string }> = [];
  private seq = 0;

  async request(req: HttpRequest) {
    const path = req.url.replace('https://api.razorpay.com/v1', '');
    const body = (req.body ?? {}) as Record<string, unknown>;
    if (req.method === 'POST' && path === '/subscriptions') {
      this.created.push(body);
      const id = `sub_E2E${++this.seq}`;
      return {
        status: 200,
        body: { id, status: 'created', plan_id: body.plan_id },
      };
    }
    let m = /^\/subscriptions\/([^/]+)\/cancel$/.exec(path);
    if (req.method === 'POST' && m) {
      this.cancelled.push({
        id: m[1]!,
        atCycleEnd: body.cancel_at_cycle_end as number,
      });
      return { status: 200, body: { id: m[1], status: 'cancelled' } };
    }
    m = /^\/subscriptions\/([^/]+)$/.exec(path);
    if (req.method === 'PATCH' && m) {
      this.patched.push({ id: m[1]!, plan_id: body.plan_id as string });
      return { status: 200, body: { id: m[1], plan_id: body.plan_id } };
    }
    if (req.method === 'GET' && m) {
      return {
        status: 200,
        body: { id: m[1], short_url: `https://rzp.io/i/${m[1]}` },
      };
    }
    return {
      status: 404,
      body: { error: { description: `unhandled ${req.method} ${path}` } },
    };
  }
}

describe('SaaS billing (e2e)', () => {
  let t: TestApp;
  const rzp = new FakeRazorpaySubscriptions();
  const sentMail: Array<{ to: string; subject: string }> = [];
  const EVT = `evt_bill_${Date.now().toString(36)}_`;
  let eventSeq = 0;
  let clock = Math.floor(Date.now() / 1000);
  let keySeq = 0;
  const key = () => `bill-key-${Date.now()}-${++keySeq}`;
  let superToken: string;
  let regSeq = 0;

  const api = (
    method: 'get' | 'post' | 'patch',
    path: string,
    token?: string,
  ) => {
    const req = request(t.baseUrl)[method](t.api(path));
    return token ? req.set('Authorization', `Bearer ${token}`) : req;
  };

  const register = async (name: string) => {
    const n = ++regSeq;
    const res = await api('post', '/auth/register')
      .send({
        restaurant: {
          name,
          addressLine1: '1 SaaS Street',
          city: 'Pune',
        },
        owner: {
          email: `e2e-billing-owner-${n}-${Date.now()}@test.local`,
          password: PASSWORD,
          firstName: 'Asha',
          lastName: 'Owner',
        },
      })
      .expect(201);
    return {
      token: res.body.accessToken as string,
      id: res.body.user.restaurantId as string,
      slug: res.body.user.restaurant?.slug as string | undefined,
      email: res.body.user.email as string,
    };
  };

  /** A signed Razorpay webhook; `at` = event time (seconds), monotonic by default. */
  const webhook = (
    event: string,
    payload: object,
    opts: { eventId?: string; at?: number; secret?: string } = {},
  ) => {
    const raw = JSON.stringify({
      entity: 'event',
      event,
      payload,
      created_at: opts.at ?? (clock += 60),
    });
    return api('post', '/billing/webhooks/razorpay')
      .set('content-type', 'application/json')
      .set('x-razorpay-event-id', opts.eventId ?? `${EVT}${++eventSeq}`)
      .set(
        'x-razorpay-signature',
        hmacHex(opts.secret ?? RZP.webhookSecret, raw),
      )
      .send(raw);
  };
  const subEntity = (id: string, plan: string, status: string) => ({
    subscription: {
      entity: {
        id,
        plan_id: plan,
        status,
        current_start: Math.floor(Date.now() / 1000),
        current_end: Math.floor((Date.now() + 30 * DAY) / 1000),
      },
    },
  });
  const charged = (id: string, plan: string, amount = 249900) => ({
    ...subEntity(id, plan, 'active'),
    payment: {
      entity: {
        id: `pay_${id}_${++eventSeq}`,
        amount,
        currency: 'INR',
        invoice_id: `inv_${id}_${eventSeq}`,
        created_at: Math.floor(Date.now() / 1000),
      },
    },
  });
  const status = async (token: string) =>
    (await api('get', '/billing/status', token).expect(200))
      .body as BillingStatusSummary;

  /** Owner subscribes to a plan and authorises the mandate in "Checkout". */
  const subscribe = async (owner: string, planId: keyof typeof PLAN_IDS) => {
    const res = (
      await api('post', '/billing/subscribe', owner)
        .send({ planId, interval: 'MONTHLY', idempotencyKey: key() })
        .expect(201)
    ).body as SubscribeResult;
    const subscriptionId = res.checkout.subscriptionId;
    const paymentId = `pay_auth_${subscriptionId}`;
    await api('post', '/billing/subscribe/confirm', owner)
      .send({
        subscriptionId,
        paymentId,
        signature: hmacHex(RZP.keySecret, `${paymentId}|${subscriptionId}`),
      })
      .expect(200);
    return subscriptionId;
  };

  beforeAll(async () => {
    t = await createTestApp((builder) =>
      builder
        .overrideProvider(SUBSCRIPTION_GATEWAY)
        .useValue(new RazorpaySubscriptions(RZP, rzp)),
    );
    jest.spyOn(t.app.get(MailService), 'send').mockImplementation(async (m) => {
      sentMail.push(m);
      return true;
    });
    await cleanupRestaurants(t.prisma, SLUG_PREFIX);
    for (const [id, providerPlanIdMonthly] of Object.entries(PLAN_IDS)) {
      await t.prisma.subscriptionPlan.update({
        where: { id },
        data: { providerPlanIdMonthly },
      });
    }
    const superEmail = 'e2e-billing-super@test.local';
    await t.prisma.user.deleteMany({ where: { email: superEmail } });
    await t.prisma.user.create({
      data: {
        role: 'SUPER_ADMIN',
        email: superEmail,
        passwordHash: await bcrypt.hash(PASSWORD, 4),
        firstName: 'Sam',
        lastName: 'Platform',
      },
    });
    superToken = (
      await api('post', '/auth/login')
        .send({ email: superEmail, password: PASSWORD })
        .expect(200)
    ).body.accessToken;
  });

  afterAll(async () => {
    await cleanupRestaurants(t.prisma, SLUG_PREFIX);
    await t.prisma.subscriptionPlan.updateMany({
      where: { id: { in: Object.keys(PLAN_IDS) } },
      data: { providerPlanIdMonthly: null },
    });
    await t.prisma.user.deleteMany({
      where: { email: 'e2e-billing-super@test.local' },
    });
    await t.app.close();
  });

  it('payment fails → PAST_DUE keeps everything working; grace ends → locked; next payment → restored, no manual step', async () => {
    const owner = await register('E2E Billing Bistro');
    const r = await t.prisma.restaurant.findUniqueOrThrow({
      where: { id: owner.id },
    });
    const slug = r.slug;
    // New sign-ups start a 14-day no-card trial.
    const trial = await status(owner.token);
    expect(trial.status).toBe('TRIALING');
    expect(new Date(trial.trialEndsAt!).getTime()).toBeGreaterThan(
      Date.now() + 13 * DAY,
    );

    const waiter = await addStaff(t, owner.token, {
      email: `e2e-billing-w-${Date.now()}@test.local`,
      role: 'WAITER',
    });
    const kitchen = await addStaff(t, owner.token, {
      email: `e2e-billing-k-${Date.now()}@test.local`,
      role: 'KITCHEN',
    });
    const manager = await addStaff(t, owner.token, {
      email: `e2e-billing-m-${Date.now()}@test.local`,
      role: 'RESTAURANT_ADMIN',
    });
    const table = (
      await api('post', '/admin/tables', owner.token)
        .send({ label: 'B1', capacity: 4 })
        .expect(201)
    ).body as FloorTable;
    await t.prisma.menuItem.create({
      data: { restaurantId: owner.id, name: 'Paneer Tikka', price: '299' },
    });
    await t.prisma.restaurant.update({
      where: { id: owner.id },
      data: { latitude: 18.52, longitude: 73.85 },
    });
    const qr = (
      await api('post', `/admin/tables/${table.id}/qr`, owner.token).expect(201)
    ).body.qrToken as string;

    // Subscribing during the trial: the mandate is authorised now, the first
    // charge is scheduled for the end of the trial.
    const subscribeKey = key();
    const first = (
      await api('post', '/billing/subscribe', owner.token)
        .send({
          planId: 'plan_pro',
          interval: 'MONTHLY',
          idempotencyKey: subscribeKey,
        })
        .expect(201)
    ).body as SubscribeResult;
    expect(first.checkout).toMatchObject({
      provider: 'RAZORPAY',
      keyId: RZP.keyId,
    });
    const replay = (
      await api('post', '/billing/subscribe', owner.token)
        .send({
          planId: 'plan_pro',
          interval: 'MONTHLY',
          idempotencyKey: subscribeKey,
        })
        .expect(201)
    ).body as SubscribeResult;
    expect(replay.checkout.subscriptionId).toBe(first.checkout.subscriptionId);
    expect(rzp.created).toHaveLength(1);
    expect(rzp.created[0]).toMatchObject({
      plan_id: PLAN_IDS.plan_pro,
      total_count: 120,
    });
    expect(rzp.created[0]!.start_at).toBeGreaterThan(
      Date.now() / 1000 + 13 * 86_400,
    );

    const subId = first.checkout.subscriptionId;
    const forged = await api('post', '/billing/subscribe/confirm', owner.token)
      .send({
        subscriptionId: subId,
        paymentId: 'pay_x',
        signature: hmacHex('guess', `pay_x|${subId}`),
      })
      .expect(401);
    expect(forged.body.code).toBe(ErrorCode.PAYMENT_SIGNATURE_INVALID);
    const paymentId = 'pay_auth_1';
    await api('post', '/billing/subscribe/confirm', owner.token)
      .send({
        subscriptionId: subId,
        paymentId,
        signature: hmacHex(RZP.keySecret, `${paymentId}|${subId}`),
      })
      .expect(200);
    expect((await status(owner.token)).status).toBe('TRIALING'); // still on the trial

    // The first charge lands → ACTIVE, invoice mirrored.
    await webhook(
      'subscription.charged',
      charged(subId, PLAN_IDS.plan_pro),
    ).expect(200);
    const active = (await api('get', '/billing', owner.token).expect(200))
      .body as BillingOverview;
    expect(active).toMatchObject({
      status: 'ACTIVE',
      hasSubscription: true,
      interval: 'MONTHLY',
      trialEndsAt: null,
    });
    expect(active.plan.code).toBe('PRO');
    expect(active.invoices[0]).toMatchObject({
      status: 'PAID',
      amount: '2499.00',
    });

    // --- The renewal fails: PAST_DUE, but nothing is blocked (grace period).
    const failedId = `${EVT}failed`;
    await webhook(
      'subscription.pending',
      subEntity(subId, PLAN_IDS.plan_pro, 'pending'),
      { eventId: failedId },
    ).expect(200);
    const pastDue = await status(waiter.token);
    expect(pastDue.status).toBe('PAST_DUE');
    expect(pastDue.hasAccess).toBe(true);
    const graceEnd = new Date(pastDue.graceEndsAt!).getTime();
    expect(graceEnd).toBeGreaterThan(Date.now() + 4.9 * DAY);
    expect(graceEnd).toBeLessThan(Date.now() + 5.1 * DAY);
    await api('get', '/admin/tables', owner.token).expect(200);
    await api('get', '/waiter/my-tables', waiter.token).expect(200);
    await api('get', '/kitchen/orders', kitchen.token).expect(200);
    const guest = (await api('post', `/auth/tables/${qr}/session`).expect(201))
      .body.accessToken as string;
    await api('get', '/customer/bill', guest).expect(200);
    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(sentMail.find((m) => m.to === owner.email)?.subject).toMatch(
      /payment didn’t go through/,
    );

    // --- Grace runs out (the scheduler's sweep, 6 days later) → SUSPENDED.
    const sweep = await t.app
      .get(BillingScheduler)
      .sweep(new Date(Date.now() + 6 * DAY));
    expect(sweep.suspended).toContain(owner.id);

    const blocked = await api('get', '/admin/tables', owner.token).expect(403);
    expect(blocked.body.code).toBe(ErrorCode.SUBSCRIPTION_INACTIVE);
    expect(blocked.body.message).toMatch(/Billing/);
    const waiterBlocked = await api(
      'get',
      '/waiter/my-tables',
      waiter.token,
    ).expect(403);
    expect(waiterBlocked.body).toMatchObject({
      code: ErrorCode.SUBSCRIPTION_INACTIVE,
    });
    expect(waiterBlocked.body.message).toMatch(/contact the owner/);
    await api('get', '/kitchen/orders', kitchen.token).expect(403);
    // Still reachable: who am I, the banner status, and billing for the owner only.
    await api('get', '/auth/me', waiter.token).expect(200);
    expect((await status(kitchen.token)).status).toBe('SUSPENDED');
    await api('get', '/billing', owner.token).expect(200);
    expect(
      (await api('get', '/billing', manager.token).expect(403)).body.code,
    ).toBe(ErrorCode.AUTH_OWNER_ONLY);

    // Diners: neutral "not taking orders", never billing words; table untouched.
    const scan = await api('post', `/auth/tables/${qr}/session`).expect(403);
    expect(scan.body.code).toBe(ErrorCode.RESTAURANT_UNAVAILABLE);
    expect(scan.body.message).not.toMatch(BILLING_WORDS);
    const midVisit = await api('get', '/customer/bill', guest).expect(403);
    expect(midVisit.body.code).toBe(ErrorCode.RESTAURANT_UNAVAILABLE);
    expect(midVisit.body.message).not.toMatch(BILLING_WORDS);
    expect(
      (await api('get', `/public/restaurants/${owner.id}/menu`).expect(403))
        .body.code,
    ).toBe(ErrorCode.RESTAURANT_UNAVAILABLE);
    await api('get', `/public/restaurants/${slug}`).expect(404); // gone from the marketplace

    // --- The retry charge succeeds → ACTIVE again, everything restored automatically.
    await webhook(
      'subscription.charged',
      charged(subId, PLAN_IDS.plan_pro),
    ).expect(200);
    const restored = await status(owner.token);
    expect(restored).toMatchObject({
      status: 'ACTIVE',
      hasAccess: true,
      graceEndsAt: null,
    });
    await api('get', '/admin/tables', owner.token).expect(200);
    await api('get', '/waiter/my-tables', waiter.token).expect(200);
    await api('get', '/kitchen/orders', kitchen.token).expect(200);
    await api('post', `/auth/tables/${qr}/session`).expect(201);
    await api('get', '/customer/bill', guest).expect(200);
    await api('get', `/public/restaurants/${slug}`).expect(200);

    // Replays and stale deliveries change nothing.
    const again = await webhook(
      'subscription.pending',
      subEntity(subId, PLAN_IDS.plan_pro, 'pending'),
      {
        eventId: failedId,
      },
    ).expect(200);
    expect(again.body.processed).toBe(0);
    await webhook(
      'subscription.pending',
      subEntity(subId, PLAN_IDS.plan_pro, 'pending'),
      {
        at: clock - 3600,
      },
    ).expect(200);
    expect((await status(owner.token)).status).toBe('ACTIVE');

    // The audit log saw every step.
    const actions = (
      await t.prisma.billingEvent.findMany({
        where: { restaurantId: owner.id },
        orderBy: { createdAt: 'asc' },
      })
    ).map((e) => `${e.action}:${e.toStatus}`);
    expect(actions).toEqual(
      expect.arrayContaining([
        'OWNER_AUTHENTICATED:TRIALING',
        'WEBHOOK_INVOICE_PAID:ACTIVE',
        'WEBHOOK_PAYMENT_FAILED:PAST_DUE',
        'CRON_ACCESS_EXPIRED:SUSPENDED',
        'WEBHOOK_PAYMENT_FAILED_STALE:ACTIVE',
      ]),
    );
  });

  it('refuses forged and unknown webhooks', async () => {
    const bad = await webhook(
      'subscription.charged',
      charged('sub_x', PLAN_IDS.plan_pro),
      {
        secret: 'wrong-secret',
      },
    ).expect(401);
    expect(bad.body.code).toBe(ErrorCode.PAYMENT_SIGNATURE_INVALID);
    await api('post', '/billing/webhooks/stripe').send({}).expect(404);
    // A signed event for a subscription we never created is acknowledged and ignored.
    const unknown = await webhook(
      'subscription.charged',
      charged('sub_unknown', PLAN_IDS.plan_pro),
    ).expect(200);
    expect(unknown.body.processed).toBe(1);
  });

  it('a trial that ends without a subscription locks the account (lazily, then persisted by the sweep)', async () => {
    const owner = await register('E2E Billing Trial Cafe');
    await t.prisma.restaurant.update({
      where: { id: owner.id },
      data: { trialEndsAt: new Date(Date.now() - 60_000) },
    });
    // Enforced even before the scheduler runs (stored status is still TRIALING).
    const res = await api('get', '/admin/tables', owner.token).expect(403);
    expect(res.body.code).toBe(ErrorCode.SUBSCRIPTION_INACTIVE);
    expect((await status(owner.token)).status).toBe('SUSPENDED');
    const sweep = await t.app.get(BillingScheduler).sweep();
    expect(sweep.suspended).toContain(owner.id);
    expect(
      (await t.prisma.restaurant.findUniqueOrThrow({ where: { id: owner.id } }))
        .billingStatus,
    ).toBe('SUSPENDED');

    // Subscribing from the lock screen: no trial left → charged at once.
    const subId = await subscribe(owner.token, 'plan_basic');
    expect(rzp.created.at(-1)!.start_at).toBeUndefined();
    await webhook(
      'subscription.charged',
      charged(subId, PLAN_IDS.plan_basic, 99900),
    ).expect(200);
    expect((await status(owner.token)).status).toBe('ACTIVE');
    await api('get', '/admin/tables', owner.token).expect(200);
  });

  it('enforces plan limits on new tables only, and lets the owner upgrade and cancel', async () => {
    const owner = await register('E2E Billing Limits Diner');
    const subId = await subscribe(owner.token, 'plan_basic');
    await webhook(
      'subscription.charged',
      charged(subId, PLAN_IDS.plan_basic, 99900),
    ).expect(200);
    const overview = (await api('get', '/billing', owner.token).expect(200))
      .body as BillingOverview;
    expect(overview.plan.code).toBe('BASIC');
    const max = overview.usage.tables.max; // Basic: 10

    for (let i = 0; i < max; i++) {
      await api('post', '/admin/tables', owner.token)
        .send({ label: `L${i}`, capacity: 2 })
        .expect(201);
    }
    const over = await api('post', '/admin/tables', owner.token)
      .send({ label: 'One too many', capacity: 2 })
      .expect(403);
    expect(over.body.code).toBe(ErrorCode.PLAN_LIMIT_REACHED);
    expect(over.body.message).toMatch(/Upgrade/);

    // Upgrade → limit lifts immediately.
    const upgraded = (
      await api('post', '/billing/change-plan', owner.token)
        .send({ planId: 'plan_pro' })
        .expect(200)
    ).body as BillingOverview;
    expect(upgraded.plan.code).toBe('PRO');
    expect(rzp.patched.at(-1)).toEqual({
      id: subId,
      plan_id: PLAN_IDS.plan_pro,
    });
    await api('post', '/admin/tables', owner.token)
      .send({ label: 'Now fine', capacity: 2 })
      .expect(201);
    // Downgrade is allowed even over the limit; nothing is removed.
    const down = (
      await api('post', '/billing/change-plan', owner.token)
        .send({ planId: 'plan_basic' })
        .expect(200)
    ).body as BillingOverview;
    expect(down.usage.tables).toEqual({ used: max + 1, max });

    expect(
      (await api('get', '/billing/manage-url', owner.token).expect(200)).body
        .url,
    ).toContain(subId);

    // Cancel at period end: access until then, then CANCELLED by the gateway.
    const cancelled = (
      await api('post', '/billing/cancel', owner.token).send({}).expect(200)
    ).body as BillingOverview;
    expect(cancelled).toMatchObject({
      status: 'ACTIVE',
      cancelAtPeriodEnd: true,
    });
    expect(rzp.cancelled.at(-1)).toEqual({ id: subId, atCycleEnd: 1 });
    await webhook(
      'subscription.cancelled',
      subEntity(subId, PLAN_IDS.plan_basic, 'cancelled'),
    ).expect(200);
    expect((await status(owner.token)).status).toBe('CANCELLED');
    await api('get', '/admin/tables', owner.token).expect(403);

    // Invoices are downloadable as PDF.
    const invoice = (await api('get', '/billing', owner.token).expect(200)).body
      .invoices[0];
    const pdf = await api(
      'get',
      `/billing/invoices/${invoice.id}/pdf`,
      owner.token,
    )
      .buffer(true)
      .parse((res, cb) => {
        const chunks: Buffer[] = [];
        res.on('data', (c: Buffer) => chunks.push(c));
        res.on('end', () => cb(null, Buffer.concat(chunks)));
      })
      .expect(200);
    expect((pdf.body as Buffer).subarray(0, 4).toString()).toBe('%PDF');
  });

  it('super admin: list, filter, and audited support actions; nobody else gets in', async () => {
    const owner = await register('E2E Billing Support Kitchen');
    await api('get', '/super-admin/restaurants', owner.token).expect(403);

    const list = (
      await api(
        'get',
        '/super-admin/restaurants?q=Support%20Kitchen&sort=mrr&dir=desc',
        superToken,
      ).expect(200)
    ).body as SuperAdminRestaurantList;
    expect(list.items).toHaveLength(1);
    expect(list.items[0]).toMatchObject({
      id: owner.id,
      status: 'TRIALING',
      mrr: '0.00',
      plan: { code: 'TRIAL' },
    });
    expect(list.totals.byStatus.TRIALING).toBeGreaterThan(0);
    await api('get', '/super-admin/restaurants?status=NOPE', superToken).expect(
      400,
    );

    // A reason is mandatory.
    const noReason = await api(
      'post',
      `/super-admin/restaurants/${owner.id}/suspend`,
      superToken,
    )
      .send({})
      .expect(400);
    expect(noReason.body.code).toBe(ErrorCode.VALIDATION_FAILED);

    let detail = (
      await api(
        'post',
        `/super-admin/restaurants/${owner.id}/suspend`,
        superToken,
      )
        .send({ reason: 'Chargeback investigation' })
        .expect(200)
    ).body as SuperAdminRestaurantDetail;
    expect(detail.status).toBe('SUSPENDED');
    await api('get', '/admin/tables', owner.token).expect(403);
    const twice = await api(
      'post',
      `/super-admin/restaurants/${owner.id}/suspend`,
      superToken,
    )
      .send({ reason: 'Again' })
      .expect(409);
    expect(twice.body.code).toBe(ErrorCode.BILLING_TRANSITION_INVALID);

    detail = (
      await api(
        'post',
        `/super-admin/restaurants/${owner.id}/reactivate`,
        superToken,
      )
        .send({ reason: 'Resolved with the owner' })
        .expect(200)
    ).body;
    expect(detail.status).toBe('TRIALING'); // no subscription → back to a short trial
    await api('get', '/admin/tables', owner.token).expect(200);

    const before = new Date(detail.trialEndsAt!).getTime();
    detail = (
      await api(
        'post',
        `/super-admin/restaurants/${owner.id}/extend-trial`,
        superToken,
      )
        .send({ days: 10, reason: 'Onboarding call' })
        .expect(200)
    ).body;
    expect(
      new Date(detail.trialEndsAt!).getTime() - before,
    ).toBeGreaterThanOrEqual(10 * DAY - 1000);
    await api(
      'post',
      `/super-admin/restaurants/${owner.id}/extend-trial`,
      superToken,
    )
      .send({ days: 365, reason: 'Too long' })
      .expect(400);

    detail = (
      await api(
        'post',
        `/super-admin/restaurants/${owner.id}/change-plan`,
        superToken,
      )
        .send({ planId: 'plan_basic', reason: 'Small café' })
        .expect(200)
    ).body;
    expect(detail.plan.code).toBe('BASIC');

    expect(detail.events.map((e) => e.action)).toEqual(
      expect.arrayContaining([
        'SUPPORT_SUSPEND',
        'SUPPORT_REACTIVATE',
        'SUPPORT_EXTEND_TRIAL',
        'SUPPORT_CHANGE_PLAN',
      ]),
    );
    const suspendEvent = detail.events.find(
      (e) => e.action === 'SUPPORT_SUSPEND',
    )!;
    expect(suspendEvent).toMatchObject({
      actorType: 'SUPER_ADMIN',
      actorName: 'Sam Platform',
      reason: 'Chargeback investigation',
      fromStatus: 'TRIALING',
      toStatus: 'SUSPENDED',
    });
  });
});
