import { HttpStatus, Inject, Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import {
  BillingCheckoutStatus,
  BillingInterval as DbInterval,
  Prisma,
  SubscriptionPlan,
} from '@prisma/client';
import {
  BillingActorType,
  BillingInterval,
  BillingInvoiceStatus,
  BillingInvoiceView,
  BillingOverview,
  BillingProvider,
  BillingSimulation,
  BillingStatus,
  BillingStatusSummary,
  ConfirmSubscriptionRequest,
  ErrorCode,
  hasBillingAccess,
  JwtPayload,
  ManageUrlResult,
  PlanCode,
  PlanView,
  SubscribeRequest,
  SubscribeResult,
} from '@snapdine/types';
import { AppException } from '../../common/errors';
import { isUniqueViolation } from '../../common/utils/prisma-errors';
import { PrismaService } from '../../prisma/prisma.service';
import {
  BillingAccessService,
  effectiveBillingStatus,
} from './access/billing-access.service';
import { PlanLimitsService } from './access/plan-limits.service';
import { BillingStateService } from './billing-state.service';
import { BillingScheduler } from './billing.scheduler';
import {
  SUBSCRIPTION_GATEWAY,
  SubscriptionGateway,
} from './gateway/subscription-gateway';
import { TestSubscriptions } from './gateway/test-subscriptions';
import {
  providerPlanIdFor,
  SubscriptionEventsService,
} from './subscription-events.service';

const iso = (d: Date | null | undefined) => (d ? d.toISOString() : null);
const money = (d: Prisma.Decimal) => d.toFixed(2);
/** Renewals before a subscription completes (~10 years). */
const TOTAL_COUNT: Record<BillingInterval, number> = {
  [BillingInterval.MONTHLY]: 120,
  [BillingInterval.YEARLY]: 10,
};

export function toPlanView(plan: SubscriptionPlan): PlanView {
  return {
    id: plan.id,
    code: plan.code as PlanCode,
    name: plan.name,
    priceMonthly: money(plan.priceMonthly),
    priceYearly: money(plan.priceYearly),
    currency: plan.currency,
    maxTables: plan.maxTables,
    maxStaff: plan.maxStaff,
    marketplaceListing: plan.marketplaceListing,
  };
}

export function toInvoiceView(i: {
  id: string;
  number: string | null;
  amount: Prisma.Decimal;
  currency: string;
  status: string;
  periodStart: Date | null;
  periodEnd: Date | null;
  paidAt: Date | null;
  createdAt: Date;
}): BillingInvoiceView {
  return {
    id: i.id,
    number: i.number,
    amount: money(i.amount),
    currency: i.currency,
    status: i.status as BillingInvoiceStatus,
    periodStart: iso(i.periodStart),
    periodEnd: iso(i.periodEnd),
    paidAt: iso(i.paidAt),
    createdAt: i.createdAt.toISOString(),
  };
}

/**
 * The restaurant owner's side of billing: see the plan and usage, subscribe
 * (Razorpay mandate), change plan, cancel, update the card, invoices. Every
 * status change still goes through BillingStateService; the browser never
 * decides access — confirmations are verified, renewals come by webhook.
 */
@Injectable()
export class BillingService {
  private readonly logger = new Logger(BillingService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly access: BillingAccessService,
    private readonly limits: PlanLimitsService,
    private readonly state: BillingStateService,
    private readonly events: SubscriptionEventsService,
    private readonly scheduler: BillingScheduler,
    private readonly config: ConfigService,
    @Inject(SUBSCRIPTION_GATEWAY) private readonly gateway: SubscriptionGateway,
  ) {}

  // --- Read --------------------------------------------------------------------------

  async status(restaurantId: string): Promise<BillingStatusSummary> {
    const r = await this.prisma.restaurant.findUniqueOrThrow({
      where: { id: restaurantId },
      include: { subscriptionPlan: true },
    });
    return this.summary(r);
  }

  async overview(restaurantId: string): Promise<BillingOverview> {
    const [r, plans, invoices, usage] = await Promise.all([
      this.prisma.restaurant.findUniqueOrThrow({
        where: { id: restaurantId },
        include: { subscriptionPlan: true },
      }),
      this.prisma.subscriptionPlan.findMany({
        where: { isPublic: true, archivedAt: null },
        orderBy: { sortOrder: 'asc' },
      }),
      this.prisma.billingInvoice.findMany({
        where: { restaurantId },
        orderBy: { createdAt: 'desc' },
        take: 50,
      }),
      this.limits.usage(restaurantId),
    ]);
    return {
      ...this.summary(r),
      plan: toPlanView(r.subscriptionPlan),
      interval: (r.billingInterval as BillingInterval | null) ?? null,
      provider: this.gateway.provider,
      hasSubscription: !!r.billingSubscriptionId,
      usage,
      plans: plans.map(toPlanView),
      invoices: invoices.map(toInvoiceView),
    };
  }

  private summary(
    r: Prisma.RestaurantGetPayload<{ include: { subscriptionPlan: true } }>,
  ): BillingStatusSummary {
    const status = effectiveBillingStatus(
      { ...r, billingStatus: r.billingStatus as BillingStatus },
      this.access.graceDays,
    );
    return {
      status,
      hasAccess: hasBillingAccess(status),
      planName: r.subscriptionPlan.name,
      trialEndsAt: iso(r.trialEndsAt),
      graceEndsAt: iso(r.graceEndsAt),
      currentPeriodEnd: iso(r.currentPeriodEnd),
      cancelAtPeriodEnd: r.cancelAtPeriodEnd,
    };
  }

  // --- Subscribe ---------------------------------------------------------------------

  /**
   * Starts a subscription for a plan: returns what the browser needs to
   * authorise the mandate. Idempotent per key (a retried request reopens the
   * same gateway subscription instead of creating another).
   */
  async subscribe(
    user: JwtPayload,
    restaurantId: string,
    dto: SubscribeRequest,
  ): Promise<SubscribeResult> {
    const plan = await this.publicPlan(dto.planId);
    const restaurant = await this.prisma.restaurant.findUniqueOrThrow({
      where: { id: restaurantId },
      include: {
        users: {
          where: { id: user.sub },
          select: { email: true, firstName: true, lastName: true },
        },
      },
    });
    const status = effectiveBillingStatus(
      {
        ...restaurant,
        billingStatus: restaurant.billingStatus as BillingStatus,
      },
      this.access.graceDays,
    );
    const paying =
      !!restaurant.billingSubscriptionId &&
      !restaurant.cancelAtPeriodEnd &&
      (status === BillingStatus.ACTIVE || status === BillingStatus.PAST_DUE);
    if (paying) {
      throw AppException.conflict(
        ErrorCode.BILLING_ALREADY_SUBSCRIBED,
        status === BillingStatus.PAST_DUE
          ? 'You already have a subscription — update your payment method to settle it.'
          : 'You already have an active subscription. Use “Change plan” to switch.',
      );
    }
    const providerPlanId = providerPlanIdFor(
      this.gateway.provider,
      plan,
      dto.interval,
    );

    let checkout = await this.prisma.billingCheckout.findUnique({
      where: {
        restaurantId_idempotencyKey: {
          restaurantId,
          idempotencyKey: dto.idempotencyKey,
        },
      },
    });
    if (!checkout) {
      try {
        checkout = await this.prisma.billingCheckout.create({
          data: {
            restaurantId,
            idempotencyKey: dto.idempotencyKey,
            planId: plan.id,
            interval: dto.interval as DbInterval,
          },
        });
      } catch (error) {
        if (!isUniqueViolation(error)) throw error;
        checkout = await this.prisma.billingCheckout.findUniqueOrThrow({
          where: {
            restaurantId_idempotencyKey: {
              restaurantId,
              idempotencyKey: dto.idempotencyKey,
            },
          },
        });
      }
    }
    if (checkout.planId !== plan.id || checkout.interval !== dto.interval) {
      throw AppException.conflict(
        ErrorCode.RESOURCE_CONFLICT,
        'This checkout was started for a different plan. Please try again.',
      );
    }
    if (checkout.providerSubscriptionId) {
      return {
        checkout: this.gateway.checkoutFor(checkout.providerSubscriptionId),
        status,
      };
    }

    // The gateway call happens outside any transaction; if it fails the
    // checkout row stays without a subscription and a retry picks it up.
    const owner = restaurant.users[0];
    const trialRunning =
      status === BillingStatus.TRIALING &&
      !!restaurant.trialEndsAt &&
      restaurant.trialEndsAt > new Date();
    const created = await this.gateway.createSubscription({
      providerPlanId,
      totalCount: TOTAL_COUNT[dto.interval],
      startAt: trialRunning ? restaurant.trialEndsAt : null,
      customer: {
        name:
          [owner?.firstName, owner?.lastName].filter(Boolean).join(' ') ||
          restaurant.name,
        email: owner?.email ?? null,
      },
      notes: {
        restaurantId,
        planId: plan.id,
        interval: dto.interval,
        checkoutId: checkout.id,
      },
    });
    await this.prisma.billingCheckout.update({
      where: { id: checkout.id },
      data: { providerSubscriptionId: created.subscriptionId },
    });
    return { checkout: created.checkout, status };
  }

  /**
   * The browser's "mandate authorised" callback. Verified (signature), then
   * applied as if the gateway's `authenticated` webhook had arrived — the
   * webhook converges on the same state. The simulator also takes the first
   * payment here unless a trial is still running.
   */
  async confirm(
    user: JwtPayload,
    restaurantId: string,
    dto: ConfirmSubscriptionRequest,
  ): Promise<BillingOverview> {
    const checkout = await this.prisma.billingCheckout.findUnique({
      where: { providerSubscriptionId: dto.subscriptionId },
      include: { restaurant: { select: { billingSubscriptionId: true } } },
    });
    if (!checkout || checkout.restaurantId !== restaurantId) {
      throw AppException.notFound(
        ErrorCode.BILLING_NO_SUBSCRIPTION,
        'We couldn’t find that subscription. Please start again.',
      );
    }
    this.gateway.verifyAuthorisation({
      subscriptionId: dto.subscriptionId,
      paymentId: dto.paymentId,
      signature: dto.signature,
    });
    const previous = checkout.restaurant.billingSubscriptionId;

    if (checkout.status !== BillingCheckoutStatus.AUTHORIZED) {
      await this.events.apply(
        {
          eventId: `confirm:${dto.subscriptionId}`,
          type: 'authenticated',
          subscriptionId: dto.subscriptionId,
          providerPlanId: null,
          currentPeriodEnd: null,
          occurredAt: new Date(),
        },
        BillingActorType.OWNER,
      );
      if (this.gateway instanceof TestSubscriptions) {
        const r = await this.prisma.restaurant.findUniqueOrThrow({
          where: { id: restaurantId },
        });
        const trialRunning =
          r.billingStatus === 'TRIALING' &&
          !!r.trialEndsAt &&
          r.trialEndsAt > new Date();
        if (!trialRunning)
          await this.simulateCharge(restaurantId, 'invoice_paid');
      }
    }
    // Re-subscribing replaces an older mandate: stop it so nobody is billed twice.
    if (previous && previous !== dto.subscriptionId) {
      await this.gateway
        .cancel(previous, false)
        .catch((error) =>
          this.logger.warn(
            `Old subscription ${previous} not cancelled: ${error instanceof Error ? error.message : error}`,
          ),
        );
    }
    void user;
    return this.overview(restaurantId);
  }

  // --- Change / cancel / manage ------------------------------------------------------

  async changePlan(
    user: JwtPayload,
    restaurantId: string,
    dto: { planId: string; interval?: BillingInterval },
  ): Promise<BillingOverview> {
    const plan = await this.publicPlan(dto.planId);
    const r = await this.requireSubscription(restaurantId);
    const interval =
      dto.interval ??
      (r.billingInterval as BillingInterval | null) ??
      BillingInterval.MONTHLY;
    if (r.subscriptionPlanId === plan.id && r.billingInterval === interval) {
      throw AppException.conflict(
        ErrorCode.RESOURCE_CONFLICT,
        `You’re already on ${plan.name} (${interval.toLowerCase()}).`,
      );
    }
    await this.gateway.changePlan(
      r.billingSubscriptionId!,
      providerPlanIdFor(this.gateway.provider, plan, interval),
    );
    await this.state.apply({
      restaurantId,
      actor: { type: BillingActorType.OWNER, userId: user.sub },
      action: 'OWNER_CHANGE_PLAN',
      patch: {
        subscriptionPlanId: plan.id,
        billingInterval: interval as DbInterval,
      },
      details: { planId: plan.id, interval },
    });
    return this.overview(restaurantId);
  }

  async cancel(
    user: JwtPayload,
    restaurantId: string,
    atPeriodEnd = true,
  ): Promise<BillingOverview> {
    const r = await this.requireSubscription(restaurantId);
    await this.gateway.cancel(r.billingSubscriptionId!, atPeriodEnd);
    const actor = { type: BillingActorType.OWNER, userId: user.sub };

    if (r.billingStatus === 'TRIALING') {
      // Cancelling during the trial just withdraws the mandate; the trial runs out as normal.
      await this.state.apply({
        restaurantId,
        actor,
        action: 'OWNER_CANCEL_MANDATE',
        patch: { billingSubscriptionId: null, billingInterval: null },
      });
    } else if (
      atPeriodEnd &&
      r.currentPeriodEnd &&
      r.currentPeriodEnd > new Date()
    ) {
      await this.state.apply({
        restaurantId,
        actor,
        action: 'OWNER_CANCEL_AT_PERIOD_END',
        patch: { cancelAtPeriodEnd: true },
      });
    } else {
      await this.state.apply({
        restaurantId,
        to: BillingStatus.CANCELLED,
        actor,
        action: 'OWNER_CANCEL_NOW',
        patch: { cancelAtPeriodEnd: false },
      });
    }
    return this.overview(restaurantId);
  }

  async manageUrl(restaurantId: string): Promise<ManageUrlResult> {
    const r = await this.requireSubscription(restaurantId);
    return { url: await this.gateway.manageUrl(r.billingSubscriptionId!) };
  }

  async invoice(restaurantId: string, invoiceId: string) {
    const invoice = await this.prisma.billingInvoice.findFirst({
      where: { id: invoiceId, restaurantId },
      include: {
        restaurant: { select: { name: true, addressLine1: true, city: true } },
      },
    });
    if (!invoice) {
      throw AppException.notFound(
        ErrorCode.BILLING_INVOICE_NOT_FOUND,
        'Invoice not found.',
      );
    }
    return invoice;
  }

  // --- Dev simulator (BILLING_PROVIDER=test only) ------------------------------------

  async simulate(
    restaurantId: string,
    what: BillingSimulation,
  ): Promise<BillingOverview> {
    if (
      !(this.gateway instanceof TestSubscriptions) ||
      this.config.get('NODE_ENV') === 'production'
    ) {
      throw AppException.notFound(ErrorCode.NOT_FOUND, 'Not found.');
    }
    if (what === 'expire_grace') {
      // Fast-forward the clock for this restaurant: grace/trial end now.
      const past = new Date(Date.now() - 60_000);
      const r = await this.prisma.restaurant.findUniqueOrThrow({
        where: { id: restaurantId },
        select: { billingStatus: true },
      });
      await this.prisma.restaurant.update({
        where: { id: restaurantId },
        data:
          r.billingStatus === 'PAST_DUE'
            ? { graceEndsAt: past }
            : r.billingStatus === 'TRIALING'
              ? { trialEndsAt: past }
              : {},
      });
      this.access.invalidate(restaurantId);
      await this.scheduler.sweep();
    } else {
      await this.simulateCharge(restaurantId, what);
    }
    return this.overview(restaurantId);
  }

  private async simulateCharge(
    restaurantId: string,
    outcome: 'invoice_paid' | 'payment_failed' | 'cancelled',
  ) {
    const gateway = this.gateway as TestSubscriptions;
    const r = await this.requireSubscription(restaurantId, {
      allowLocked: true,
    });
    const plan = await this.prisma.subscriptionPlan.findUniqueOrThrow({
      where: { id: r.subscriptionPlanId },
    });
    const interval =
      (r.billingInterval as BillingInterval | null) ?? BillingInterval.MONTHLY;
    const price =
      interval === BillingInterval.YEARLY
        ? plan.priceYearly
        : plan.priceMonthly;
    const event = gateway.simulate(r.billingSubscriptionId!, outcome, {
      providerPlanId: providerPlanIdFor(BillingProvider.TEST, plan, interval),
      amountMinor: Math.round(Number(price) * 100),
      currency: plan.currency,
      intervalMonths: interval === BillingInterval.YEARLY ? 12 : 1,
    });
    await this.events.apply(event, BillingActorType.WEBHOOK);
  }

  // --- Helpers -----------------------------------------------------------------------

  private async publicPlan(planId: string) {
    const plan = await this.prisma.subscriptionPlan.findFirst({
      where: { id: planId, isPublic: true, archivedAt: null },
    });
    if (!plan) {
      throw AppException.notFound(
        ErrorCode.PLAN_NOT_FOUND,
        'That plan isn’t available.',
      );
    }
    return plan;
  }

  private async requireSubscription(
    restaurantId: string,
    opts: { allowLocked?: boolean } = {},
  ) {
    const r = await this.prisma.restaurant.findUniqueOrThrow({
      where: { id: restaurantId },
    });
    const locked = r.billingStatus === 'CANCELLED';
    if (!r.billingSubscriptionId || (locked && !opts.allowLocked)) {
      throw new AppException(
        ErrorCode.BILLING_NO_SUBSCRIPTION,
        'There’s no active subscription yet — choose a plan to subscribe.',
        HttpStatus.CONFLICT,
      );
    }
    return r;
  }
}
