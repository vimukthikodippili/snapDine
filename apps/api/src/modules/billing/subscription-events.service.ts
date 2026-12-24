import { Inject, Injectable, Logger } from '@nestjs/common';
import {
  BillingCheckoutStatus,
  BillingInterval as DbInterval,
  BillingInvoiceStatus as DbInvoiceStatus,
  Prisma,
  SubscriptionPlan,
} from '@prisma/client';
import {
  BillingActorType,
  BillingInterval,
  BillingProvider,
  BillingStatus,
  ErrorCode,
} from '@snapdine/types';
import { AppException } from '../../common/errors';
import { PrismaService } from '../../prisma/prisma.service';
import { MailService } from '../mail/mail.service';
import { BillingStateService } from './billing-state.service';
import {
  GatewayInvoice,
  SUBSCRIPTION_GATEWAY,
  SubscriptionEvent,
  SubscriptionGateway,
} from './gateway/subscription-gateway';

/** The gateway's plan id for a plan + interval (test ids are synthetic). */
export function providerPlanIdFor(
  provider: BillingProvider,
  plan: SubscriptionPlan,
  interval: BillingInterval,
): string {
  if (provider === BillingProvider.TEST) return `${plan.id}:${interval}`;
  const id =
    interval === BillingInterval.YEARLY
      ? plan.providerPlanIdYearly
      : plan.providerPlanIdMonthly;
  if (!id) {
    throw AppException.unprocessable(
      ErrorCode.PLAN_NOT_FOUND,
      `${plan.name} (${interval.toLowerCase()}) isn’t available for online billing yet. Please contact SnapDine support.`,
    );
  }
  return id;
}

const fromMinor = (minor: number) => new Prisma.Decimal(minor).div(100);

type Located = {
  restaurantId: string;
  /**
   * The restaurant's current subscription, or a newer one being attached
   * (its webhook can beat the browser) — vs. an older, replaced one.
   */
  isCurrent: boolean;
  checkout: { id: string; planId: string; interval: DbInterval } | null;
};

/**
 * Applies normalised subscription events — from verified webhooks, the
 * browser's authorisation and the dev simulator alike — through
 * BillingStateService. Idempotent: replays converge on the same state.
 */
@Injectable()
export class SubscriptionEventsService {
  private readonly logger = new Logger(SubscriptionEventsService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly state: BillingStateService,
    private readonly mail: MailService,
    @Inject(SUBSCRIPTION_GATEWAY) private readonly gateway: SubscriptionGateway,
  ) {}

  async apply(
    event: SubscriptionEvent,
    actor: BillingActorType = BillingActorType.WEBHOOK,
  ): Promise<void> {
    if (event.type === 'ignored') return;
    const where = await this.locate(event.subscriptionId);
    if (!where) {
      this.logger.warn(
        `Subscription event ${event.type} for unknown subscription ${event.subscriptionId}`,
      );
      return;
    }
    // A replaced subscription (owner re-subscribed) can't change the new
    // one's state; a late charge on it is still mirrored for the record.
    if (!where.isCurrent && event.type !== 'invoice_paid') {
      this.logger.log(
        `Ignored ${event.type} for replaced subscription ${event.subscriptionId}`,
      );
      return;
    }

    const plan = await this.planFor(event.providerPlanId, where);
    const attach: Prisma.RestaurantUncheckedUpdateInput = {
      billingSubscriptionId: event.subscriptionId,
      ...(plan
        ? {
            subscriptionPlanId: plan.plan.id,
            billingInterval: plan.interval as DbInterval,
          }
        : {}),
    };
    const markCheckout = async (tx: Prisma.TransactionClient) => {
      if (!where.checkout || !where.isCurrent) return;
      await tx.billingCheckout.update({
        where: { id: where.checkout.id },
        data: { status: BillingCheckoutStatus.AUTHORIZED },
      });
    };
    const action = `${actor === BillingActorType.WEBHOOK ? 'WEBHOOK' : actor}_${event.type.toUpperCase()}`;

    switch (event.type) {
      case 'authenticated':
        await this.state.apply({
          restaurantId: where.restaurantId,
          actor: { type: actor },
          action,
          patch: attach,
          details: { subscriptionId: event.subscriptionId },
          also: markCheckout,
        });
        return;

      case 'activated':
      case 'invoice_paid': {
        const invoice = event.type === 'invoice_paid' ? event.invoice : null;
        await this.state.apply({
          restaurantId: where.restaurantId,
          to: where.isCurrent ? BillingStatus.ACTIVE : undefined,
          actor: { type: actor },
          action,
          occurredAt: event.occurredAt,
          patch: {
            ...(where.isCurrent
              ? {
                  ...attach,
                  trialEndsAt: null,
                  ...(event.currentPeriodEnd
                    ? { currentPeriodEnd: event.currentPeriodEnd }
                    : {}),
                }
              : {}),
          },
          details: {
            subscriptionId: event.subscriptionId,
            ...(invoice ? { invoiceId: invoice.providerInvoiceId } : {}),
          },
          also: async (tx) => {
            await markCheckout(tx);
            if (invoice)
              await this.mirrorInvoice(
                tx,
                where.restaurantId,
                invoice,
                DbInvoiceStatus.PAID,
              );
          },
        });
        return;
      }

      case 'payment_failed': {
        const result = await this.state.apply({
          restaurantId: where.restaurantId,
          to: await this.failedTarget(where.restaurantId),
          actor: { type: actor },
          action,
          reason: event.reason,
          occurredAt: event.occurredAt,
          details: { subscriptionId: event.subscriptionId },
          also: async (tx) => {
            if (event.invoice)
              await this.mirrorInvoice(
                tx,
                where.restaurantId,
                event.invoice,
                DbInvoiceStatus.FAILED,
              );
          },
        });
        if (result.changed)
          void this.emailOwner(
            where.restaurantId,
            result.restaurant.graceEndsAt,
          );
        return;
      }

      case 'cancelled':
        await this.state.apply({
          restaurantId: where.restaurantId,
          to: BillingStatus.CANCELLED,
          actor: { type: actor },
          action,
          occurredAt: event.occurredAt,
          patch: { cancelAtPeriodEnd: false },
          details: { subscriptionId: event.subscriptionId },
        });
        return;
    }
  }

  /** A failed renewal: PAST_DUE with grace — unless already locked or cancelled. */
  private async failedTarget(restaurantId: string) {
    const r = await this.prisma.restaurant.findUniqueOrThrow({
      where: { id: restaurantId },
      select: { billingStatus: true },
    });
    const status = r.billingStatus as BillingStatus;
    return status === BillingStatus.SUSPENDED ||
      status === BillingStatus.CANCELLED
      ? status
      : BillingStatus.PAST_DUE;
  }

  private async locate(subscriptionId: string): Promise<Located | null> {
    const [restaurant, checkout] = await Promise.all([
      this.prisma.restaurant.findUnique({
        where: { billingSubscriptionId: subscriptionId },
        select: { id: true },
      }),
      this.prisma.billingCheckout.findUnique({
        where: { providerSubscriptionId: subscriptionId },
        select: { id: true, restaurantId: true, planId: true, interval: true },
      }),
    ]);
    if (restaurant) {
      return { restaurantId: restaurant.id, isCurrent: true, checkout };
    }
    if (!checkout) return null;
    // Not attached yet: it becomes current unless the restaurant already has
    // a subscription from a NEWER checkout (then this one is the old one).
    const owner = await this.prisma.restaurant.findUniqueOrThrow({
      where: { id: checkout.restaurantId },
      select: { billingSubscriptionId: true },
    });
    let isCurrent = !owner.billingSubscriptionId;
    if (!isCurrent) {
      const [mine, theirs] = await Promise.all([
        this.prisma.billingCheckout.findUniqueOrThrow({
          where: { id: checkout.id },
          select: { createdAt: true },
        }),
        this.prisma.billingCheckout.findUnique({
          where: { providerSubscriptionId: owner.billingSubscriptionId! },
          select: { createdAt: true },
        }),
      ]);
      isCurrent = !theirs || mine.createdAt > theirs.createdAt;
    }
    return { restaurantId: checkout.restaurantId, isCurrent, checkout };
  }

  /** Plan + interval from the gateway's plan id, else from our checkout row. */
  private async planFor(
    providerPlanId: string | null,
    where: Located,
  ): Promise<{ plan: SubscriptionPlan; interval: BillingInterval } | null> {
    if (providerPlanId) {
      if (this.gateway.provider === BillingProvider.TEST) {
        const [planId, interval] = providerPlanId.split(':');
        const plan = await this.prisma.subscriptionPlan.findUnique({
          where: { id: planId },
        });
        if (plan && interval)
          return { plan, interval: interval as BillingInterval };
      } else {
        const plan = await this.prisma.subscriptionPlan.findFirst({
          where: {
            OR: [
              { providerPlanIdMonthly: providerPlanId },
              { providerPlanIdYearly: providerPlanId },
            ],
          },
        });
        if (plan) {
          return {
            plan,
            interval:
              plan.providerPlanIdYearly === providerPlanId
                ? BillingInterval.YEARLY
                : BillingInterval.MONTHLY,
          };
        }
      }
    }
    if (where.checkout) {
      const plan = await this.prisma.subscriptionPlan.findUnique({
        where: { id: where.checkout.planId },
      });
      if (plan)
        return { plan, interval: where.checkout.interval as BillingInterval };
    }
    return null;
  }

  private async mirrorInvoice(
    tx: Prisma.TransactionClient,
    restaurantId: string,
    invoice: GatewayInvoice,
    status: DbInvoiceStatus,
  ) {
    const data = {
      number: invoice.number,
      amount: fromMinor(invoice.amountMinor),
      currency: invoice.currency,
      status,
      periodStart: invoice.periodStart,
      periodEnd: invoice.periodEnd,
      paidAt:
        status === DbInvoiceStatus.PAID ? (invoice.paidAt ?? new Date()) : null,
      hostedUrl: invoice.hostedUrl,
    };
    await tx.billingInvoice.upsert({
      where: { providerInvoiceId: invoice.providerInvoiceId },
      // A later "paid" wins over an earlier "failed" for the same invoice.
      update:
        status === DbInvoiceStatus.PAID ? data : { hostedUrl: data.hostedUrl },
      create: {
        ...data,
        restaurantId,
        providerInvoiceId: invoice.providerInvoiceId,
        number:
          invoice.number ?? (await this.nextInvoiceNumber(tx, restaurantId)),
      },
    });
  }

  /** "INV-000123" per restaurant when the gateway doesn't number invoices. */
  private async nextInvoiceNumber(
    tx: Prisma.TransactionClient,
    restaurantId: string,
  ) {
    const count = await tx.billingInvoice.count({ where: { restaurantId } });
    return `INV-${String(count + 1).padStart(6, '0')}`;
  }

  private async emailOwner(restaurantId: string, graceEndsAt: Date | null) {
    try {
      const owner = await this.prisma.user.findFirst({
        where: { restaurantId, isOwner: true, isActive: true },
        select: {
          email: true,
          firstName: true,
          restaurant: { select: { name: true } },
        },
      });
      if (!owner) return;
      const by = graceEndsAt
        ? graceEndsAt.toLocaleDateString('en-IN', {
            day: 'numeric',
            month: 'long',
            year: 'numeric',
          })
        : 'soon';
      await this.mail.send({
        to: owner.email,
        subject: `Action needed: your SnapDine payment didn’t go through`,
        text: `Hi ${owner.firstName ?? 'there'},\n\nWe couldn’t charge the renewal for ${owner.restaurant?.name ?? 'your restaurant'}. Everything keeps working until ${by} — please update your payment method in SnapDine → Settings → Billing before then to avoid interruption.\n\nThe SnapDine team`,
        html: `<p>Hi ${owner.firstName ?? 'there'},</p><p>We couldn’t charge the renewal for <strong>${owner.restaurant?.name ?? 'your restaurant'}</strong>. Everything keeps working until <strong>${by}</strong> — please update your payment method in <em>SnapDine → Settings → Billing</em> before then to avoid interruption.</p><p>The SnapDine team</p>`,
      });
    } catch (error) {
      this.logger.warn(
        `Payment-failed email for ${restaurantId} not sent: ${error instanceof Error ? error.message : error}`,
      );
    }
  }
}
