import { Injectable, Logger } from '@nestjs/common';
import {
  BillingActorType as DbActor,
  BillingStatus as DbStatus,
  Prisma,
  Restaurant,
} from '@prisma/client';
import {
  AuditCategory,
  BillingActorType,
  BillingStatus,
  canTransitionBilling,
  ErrorCode,
  hasBillingAccess,
} from '@snapdine/types';
import { AppException } from '../../common/errors';
import { PrismaService } from '../../prisma/prisma.service';
import { AuditService } from '../audit/audit.service';
import { diffFields } from '../audit/lib/diff';
import { EventsService } from '../realtime/events.service';
import { BillingAccessService } from './access/billing-access.service';

const DAY_MS = 86_400_000;

export interface BillingActor {
  type: BillingActorType;
  userId?: string | null;
}

export interface BillingChange {
  restaurantId: string;
  /** New status; omit to change only fields (e.g. a renewal while ACTIVE). */
  to?: BillingStatus;
  actor: BillingActor;
  /** Audit action, e.g. WEBHOOK_INVOICE_PAID, SUPPORT_SUSPEND, CRON_GRACE_EXPIRED. */
  action: string;
  reason?: string | null;
  details?: Prisma.InputJsonValue;
  /** Extra restaurant fields written in the same update. */
  patch?: Prisma.RestaurantUncheckedUpdateInput;
  /**
   * Gateway time of the event. A status change older than the newest one
   * already applied is ignored (webhooks arrive out of order).
   */
  occurredAt?: Date;
  /**
   * Re-checked under the row lock; false = do nothing (the scheduler uses it
   * so a payment that landed a moment ago is never overridden).
   */
  onlyIf?: (restaurant: Restaurant) => boolean;
  /** More writes in the same transaction (invoice mirror, checkout row). */
  also?: (
    tx: Prisma.TransactionClient,
    restaurant: Restaurant,
  ) => Promise<void>;
}

export interface BillingChangeResult {
  /** false when `onlyIf` declined (nothing written). */
  applied: boolean;
  changed: boolean;
  stale: boolean;
  from: BillingStatus;
  to: BillingStatus;
  restaurant: Restaurant;
}

/**
 * The ONE writer of Restaurant.billingStatus (like TableStatusService for
 * tables). Every change — webhook, scheduler, owner, super admin — runs here:
 * row lock, transition check (BILLING_TRANSITIONS), audit row, cache
 * invalidation, then a realtime event so open dashboards lock/unlock live.
 */
@Injectable()
export class BillingStateService {
  private readonly logger = new Logger(BillingStateService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly access: BillingAccessService,
    private readonly events: EventsService,
    private readonly audit: AuditService,
  ) {}

  async apply(change: BillingChange): Promise<BillingChangeResult> {
    const result = await this.prisma.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT id FROM "Restaurant" WHERE id = ${change.restaurantId} FOR UPDATE`;
      const before = await tx.restaurant.findUnique({
        where: { id: change.restaurantId },
      });
      if (!before) {
        throw AppException.notFound(
          ErrorCode.RESTAURANT_NOT_FOUND,
          'Restaurant not found.',
        );
      }
      const from = before.billingStatus as BillingStatus;
      if (change.onlyIf && !change.onlyIf(before)) {
        return {
          applied: false,
          changed: false,
          stale: false,
          from,
          to: from,
          restaurant: before,
        };
      }
      const stale =
        !!change.occurredAt &&
        !!before.billingEventAt &&
        change.occurredAt < before.billingEventAt;
      let to = stale ? from : (change.to ?? from);

      if (to !== from && !canTransitionBilling(from, to)) {
        throw AppException.conflict(
          ErrorCode.BILLING_TRANSITION_INVALID,
          `A ${from.toLowerCase().replace('_', ' ')} account can’t be moved to ${to.toLowerCase().replace('_', ' ')}.`,
          [{ message: 'Invalid billing transition', from, to }],
        );
      }

      const data: Prisma.RestaurantUncheckedUpdateInput = stale
        ? {}
        : { ...change.patch };
      if (to !== from) data.billingStatus = to as DbStatus;
      // PAST_DUE always carries its grace end; leaving it clears it.
      if (to === BillingStatus.PAST_DUE && from !== BillingStatus.PAST_DUE) {
        data.graceEndsAt ??= new Date(
          Date.now() + this.access.graceDays * DAY_MS,
        );
      } else if (to !== BillingStatus.PAST_DUE) {
        data.graceEndsAt = null;
      }
      if (change.occurredAt && !stale) data.billingEventAt = change.occurredAt;
      if (stale) to = from;

      const restaurant = Object.keys(data).length
        ? await tx.restaurant.update({
            where: { id: change.restaurantId },
            data,
          })
        : before;
      if (change.also) await change.also(tx, restaurant);

      await tx.billingEvent.create({
        data: {
          restaurantId: change.restaurantId,
          actorType: change.actor.type as DbActor,
          actorUserId: change.actor.userId ?? null,
          action: stale ? `${change.action}_STALE` : change.action,
          fromStatus: from as DbStatus,
          toStatus: to as DbStatus,
          reason: change.reason?.trim() || null,
          details: change.details,
        },
      });
      // The owner-facing trail. BillingEvent stays the billing page's own
      // state history; this entry is what the activity log shows.
      if (!stale) await this.recordAudit(tx, change, before, restaurant);
      return {
        applied: true,
        changed: to !== from,
        stale,
        from,
        to,
        restaurant,
      };
    });

    this.access.invalidate(change.restaurantId);
    if (result.stale) {
      this.logger.warn(
        `Ignored stale ${change.action} for ${change.restaurantId} (older than the last applied event)`,
      );
    }
    if (result.changed) {
      this.logger.log(
        `Billing ${change.restaurantId}: ${result.from} → ${result.to} (${change.action})`,
      );
      this.events.emitBillingStatusChanged({
        restaurantId: change.restaurantId,
        status: result.to,
        previousStatus: result.from,
        hasAccess: hasBillingAccess(result.to),
        changedAt: new Date().toISOString(),
      });
    }
    return result;
  }

  private async recordAudit(
    tx: Prisma.TransactionClient,
    change: BillingChange,
    before: Restaurant,
    after: Restaurant,
  ): Promise<void> {
    const planChanged = before.subscriptionPlanId !== after.subscriptionPlanId;
    const plans = planChanged
      ? await tx.subscriptionPlan.findMany({
          where: {
            id: { in: [before.subscriptionPlanId, after.subscriptionPlanId] },
          },
          select: { id: true, name: true },
        })
      : [];
    const planName = (id: string) => plans.find((p) => p.id === id)?.name ?? id;
    const changes = diffFields(
      {
        status: before.billingStatus,
        plan: planName(before.subscriptionPlanId),
        interval: before.billingInterval,
        cancelAtPeriodEnd: before.cancelAtPeriodEnd,
        trialEndsAt: before.trialEndsAt,
        currentPeriodEnd: before.currentPeriodEnd,
      },
      {
        status: after.billingStatus,
        plan: planName(after.subscriptionPlanId),
        interval: after.billingInterval,
        cancelAtPeriodEnd: after.cancelAtPeriodEnd,
        trialEndsAt: after.trialEndsAt,
        currentPeriodEnd: after.currentPeriodEnd,
      },
    );
    const statusChanged = before.billingStatus !== after.billingStatus;
    const action = planChanged
      ? 'billing.plan_changed'
      : statusChanged
        ? 'billing.status_changed'
        : 'billing.subscription_updated';
    const word = (s: string | null) => s?.toLowerCase().replace(/_/g, ' ');
    await this.audit.record(
      {
        category: AuditCategory.BILLING,
        action,
        restaurantId: change.restaurantId,
        entity: { type: 'Restaurant', id: after.id, label: after.name },
        reason: change.reason?.trim() || undefined,
        changes,
        metadata: { billingAction: change.action },
        vars: planChanged
          ? {
              from: planName(before.subscriptionPlanId),
              to: planName(after.subscriptionPlanId),
            }
          : statusChanged
            ? {
                from: word(before.billingStatus),
                to: word(after.billingStatus),
              }
            : { detail: word(change.action.replace(/^[A-Z]+_/, '')) },
      },
      { db: tx },
    );
  }
}
