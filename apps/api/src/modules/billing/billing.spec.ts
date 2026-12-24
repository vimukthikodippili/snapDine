import { ExecutionContext } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import {
  BILLING_TRANSITIONS,
  BillingStatus,
  canTransitionBilling,
  ErrorCode,
  hasBillingAccess,
  JwtPayload,
  UserRole,
} from '@snapdine/types';
import { AppException } from '../../common/errors';
import { hmacHex } from '../payments/gateway/razorpay-gateway';
import type { HttpClient } from '../payments/gateway/http-client';
import { ALLOW_WHEN_SUSPENDED_KEY } from './access/allow-when-suspended.decorator';
import {
  BillingAccessService,
  effectiveBillingStatus,
} from './access/billing-access.service';
import { SubscriptionGuard } from './access/subscription.guard';
import { RazorpaySubscriptions } from './gateway/razorpay-subscriptions';
import { TestSubscriptions } from './gateway/test-subscriptions';

const DAY = 86_400_000;
const NOW = new Date('2027-03-01T12:00:00Z');
const ago = (ms: number) => new Date(NOW.getTime() - ms);
const ahead = (ms: number) => new Date(NOW.getTime() + ms);

describe('billing state machine', () => {
  it('only lets trial, active and past-due restaurants in', () => {
    expect(Object.values(BillingStatus).filter(hasBillingAccess)).toEqual([
      BillingStatus.TRIALING,
      BillingStatus.ACTIVE,
      BillingStatus.PAST_DUE,
    ]);
  });

  it('allows the documented lifecycle and nothing silly', () => {
    expect(
      canTransitionBilling(BillingStatus.ACTIVE, BillingStatus.PAST_DUE),
    ).toBe(true);
    expect(
      canTransitionBilling(BillingStatus.PAST_DUE, BillingStatus.SUSPENDED),
    ).toBe(true);
    expect(
      canTransitionBilling(BillingStatus.SUSPENDED, BillingStatus.ACTIVE),
    ).toBe(true);
    expect(
      canTransitionBilling(BillingStatus.TRIALING, BillingStatus.PAST_DUE),
    ).toBe(true);
    expect(
      canTransitionBilling(BillingStatus.CANCELLED, BillingStatus.PAST_DUE),
    ).toBe(false);
    expect(
      canTransitionBilling(BillingStatus.SUSPENDED, BillingStatus.PAST_DUE),
    ).toBe(false);
    // Every status can eventually get back to ACTIVE (a restaurant is never stuck).
    for (const from of Object.values(BillingStatus)) {
      if (from === BillingStatus.ACTIVE) continue;
      const reachable = BILLING_TRANSITIONS[from].includes(
        BillingStatus.ACTIVE,
      );
      expect([from, reachable]).toEqual([from, true]);
    }
  });
});

describe('effectiveBillingStatus (lazy expiry)', () => {
  const base = {
    billingStatus: BillingStatus.ACTIVE,
    graceEndsAt: null,
    trialEndsAt: null,
    billingSubscriptionId: null,
  };

  it('suspends a past-due account once its grace period ends', () => {
    expect(
      effectiveBillingStatus(
        {
          ...base,
          billingStatus: BillingStatus.PAST_DUE,
          graceEndsAt: ahead(DAY),
        },
        5,
        NOW,
      ),
    ).toBe(BillingStatus.PAST_DUE);
    expect(
      effectiveBillingStatus(
        { ...base, billingStatus: BillingStatus.PAST_DUE, graceEndsAt: ago(1) },
        5,
        NOW,
      ),
    ).toBe(BillingStatus.SUSPENDED);
  });

  it('ends a trial without a subscription at once, with one after the grace period', () => {
    const trial = {
      ...base,
      billingStatus: BillingStatus.TRIALING,
      trialEndsAt: ago(2 * DAY),
    };
    expect(effectiveBillingStatus(trial, 5, NOW)).toBe(BillingStatus.SUSPENDED);
    expect(
      effectiveBillingStatus(
        { ...trial, billingSubscriptionId: 'sub_1' },
        5,
        NOW,
      ),
    ).toBe(BillingStatus.TRIALING);
    expect(
      effectiveBillingStatus(
        { ...trial, trialEndsAt: ago(6 * DAY), billingSubscriptionId: 'sub_1' },
        5,
        NOW,
      ),
    ).toBe(BillingStatus.SUSPENDED);
    expect(
      effectiveBillingStatus({ ...trial, trialEndsAt: null }, 5, NOW),
    ).toBe(BillingStatus.TRIALING);
  });

  it('never changes active, suspended or cancelled accounts', () => {
    for (const s of [
      BillingStatus.ACTIVE,
      BillingStatus.SUSPENDED,
      BillingStatus.CANCELLED,
    ]) {
      expect(
        effectiveBillingStatus(
          { ...base, billingStatus: s, graceEndsAt: ago(DAY) },
          5,
          NOW,
        ),
      ).toBe(s);
    }
  });
});

describe('RazorpaySubscriptions', () => {
  const config = {
    keyId: 'rzp_test_x',
    keySecret: 'key-secret',
    webhookSecret: 'hook-secret',
  };
  const http: HttpClient = { request: jest.fn() };
  const gateway = new RazorpaySubscriptions(config, http);
  const signed = (body: object, secret = config.webhookSecret) => {
    const raw = Buffer.from(JSON.stringify(body));
    return {
      raw,
      headers: {
        'x-razorpay-signature': hmacHex(secret, raw),
        'x-razorpay-event-id': 'evt_1',
      },
    };
  };
  const sub = {
    id: 'sub_1',
    plan_id: 'plan_P',
    status: 'active',
    current_start: 1_800_000_000,
    current_end: 1_802_592_000,
  };

  it('verifies the Checkout signature over payment_id|subscription_id', () => {
    const signature = hmacHex(config.keySecret, 'pay_1|sub_1');
    expect(() =>
      gateway.verifyAuthorisation({
        subscriptionId: 'sub_1',
        paymentId: 'pay_1',
        signature,
      }),
    ).not.toThrow();
    expect(() =>
      gateway.verifyAuthorisation({
        subscriptionId: 'sub_2',
        paymentId: 'pay_1',
        signature,
      }),
    ).toThrow(AppException);
    expect(() =>
      gateway.verifyAuthorisation({ subscriptionId: 'sub_1' }),
    ).toThrow(AppException);
  });

  it('maps Razorpay events onto paid / failed / cancelled', () => {
    const charged = signed({
      event: 'subscription.charged',
      created_at: 1_800_000_100,
      payload: {
        subscription: { entity: sub },
        payment: {
          entity: {
            id: 'pay_9',
            amount: 249900,
            currency: 'INR',
            invoice_id: 'inv_9',
            created_at: 1_800_000_050,
          },
        },
      },
    });
    const [paid] = gateway.parseWebhook(charged.raw, charged.headers);
    expect(paid).toMatchObject({
      type: 'invoice_paid',
      eventId: 'evt_1',
      subscriptionId: 'sub_1',
      providerPlanId: 'plan_P',
      currentPeriodEnd: new Date(1_802_592_000 * 1000),
      occurredAt: new Date(1_800_000_100 * 1000),
      invoice: { providerInvoiceId: 'inv_9', amountMinor: 249900 },
    });

    for (const [event, type] of [
      ['subscription.pending', 'payment_failed'],
      ['subscription.halted', 'payment_failed'],
      ['subscription.cancelled', 'cancelled'],
      ['subscription.completed', 'cancelled'],
      ['subscription.authenticated', 'authenticated'],
    ] as const) {
      const w = signed({ event, payload: { subscription: { entity: sub } } });
      expect(gateway.parseWebhook(w.raw, w.headers)[0]!.type).toBe(type);
    }
    const other = signed({ event: 'order.paid', payload: {} });
    expect(gateway.parseWebhook(other.raw, other.headers)).toEqual([
      { eventId: 'evt_1', type: 'ignored', name: 'order.paid' },
    ]);
  });

  it('rejects webhooks signed with anything but the webhook secret', () => {
    const forged = signed(
      { event: 'subscription.charged', payload: {} },
      config.keySecret,
    );
    expect(() => gateway.parseWebhook(forged.raw, forged.headers)).toThrow(
      expect.objectContaining({ code: ErrorCode.PAYMENT_SIGNATURE_INVALID }),
    );
  });

  it('never shows the provider’s wording to the owner', async () => {
    (http.request as jest.Mock).mockResolvedValueOnce({
      status: 400,
      body: { error: { description: 'internal detail' } },
    });
    await expect(
      gateway.createSubscription({
        providerPlanId: 'p',
        totalCount: 1,
        startAt: null,
        customer: { name: 'A', email: null },
        notes: {},
      }),
    ).rejects.toMatchObject({
      code: ErrorCode.BILLING_PROVIDER_ERROR,
      message: expect.not.stringContaining('internal'),
    });
  });
});

describe('TestSubscriptions', () => {
  it('is refused in production', async () => {
    await expect(
      new TestSubscriptions(true).createSubscription({
        providerPlanId: 'p',
        totalCount: 1,
        startAt: null,
        customer: { name: 'A', email: null },
        notes: {},
      }),
    ).rejects.toMatchObject({ code: ErrorCode.BILLING_PROVIDER_ERROR });
  });
});

describe('SubscriptionGuard', () => {
  const blocked = new AppException(ErrorCode.SUBSCRIPTION_INACTIVE, 'x', 403);
  const access = {
    assertStaffAccess: jest.fn(),
  } as unknown as BillingAccessService;
  const ctx = (
    user: Partial<JwtPayload> | undefined,
    meta: Record<string, boolean> = {},
  ) => {
    const handler = () => undefined;
    for (const [k, v] of Object.entries(meta))
      Reflect.defineMetadata(k, v, handler);
    return {
      getType: () => 'http',
      getHandler: () => handler,
      getClass: () => class {},
      switchToHttp: () => ({ getRequest: () => ({ user }) }),
    } as unknown as ExecutionContext;
  };
  const guard = new SubscriptionGuard(new Reflector(), access);
  const staff = (role: UserRole): Partial<JwtPayload> => ({
    typ: 'staff',
    role,
    restaurantId: 'r1',
    sub: 'u1',
  });

  beforeEach(() =>
    (access.assertStaffAccess as jest.Mock)
      .mockReset()
      .mockRejectedValue(blocked),
  );

  it('blocks admin, waiter and kitchen of a locked restaurant', async () => {
    for (const role of [
      UserRole.RESTAURANT_ADMIN,
      UserRole.WAITER,
      UserRole.KITCHEN,
    ]) {
      await expect(guard.canActivate(ctx(staff(role)))).rejects.toBe(blocked);
    }
  });

  it('lets super admins, public routes and @AllowWhenSuspended routes through', async () => {
    await expect(
      guard.canActivate(
        ctx({
          typ: 'staff',
          role: UserRole.SUPER_ADMIN,
          restaurantId: null,
          sub: 's',
        }),
      ),
    ).resolves.toBe(true);
    await expect(
      guard.canActivate(
        ctx(staff(UserRole.RESTAURANT_ADMIN), {
          [ALLOW_WHEN_SUSPENDED_KEY]: true,
        }),
      ),
    ).resolves.toBe(true);
    await expect(
      guard.canActivate(ctx(undefined, { isPublic: true })),
    ).resolves.toBe(true);
    expect(access.assertStaffAccess).not.toHaveBeenCalled();
  });
});
