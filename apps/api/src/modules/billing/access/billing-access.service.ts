import { HttpStatus, Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import {
  BillingStatus,
  BILLING_GRACE_DAYS_DEFAULT,
  ErrorCode,
  hasBillingAccess,
  JwtPayload,
  UserRole,
} from '@snapdine/types';
import { AppException } from '../../../common/errors';
import { PrismaService } from '../../../prisma/prisma.service';

const DAY_MS = 86_400_000;
/** Short enough that a suspension bites within seconds on every instance. */
const CACHE_TTL_MS = 15_000;

export interface BillingSnapshot {
  billingStatus: BillingStatus;
  graceEndsAt: Date | null;
  trialEndsAt: Date | null;
  billingSubscriptionId: string | null;
}

/**
 * The status that actually applies right now. The scheduler flips expired
 * grace periods and trials to SUSPENDED every few minutes; this makes access
 * correct in between (and if the scheduler is down):
 *  - PAST_DUE past its grace end → SUSPENDED
 *  - TRIALING past its trial end with no subscription → SUSPENDED
 *  - TRIALING with a subscription whose first charge never arrived → SUSPENDED
 *    once the grace period after the trial has also passed
 */
export function effectiveBillingStatus(
  r: BillingSnapshot,
  graceDays: number,
  now = new Date(),
): BillingStatus {
  if (r.billingStatus === BillingStatus.PAST_DUE) {
    return r.graceEndsAt && r.graceEndsAt <= now
      ? BillingStatus.SUSPENDED
      : BillingStatus.PAST_DUE;
  }
  if (r.billingStatus === BillingStatus.TRIALING && r.trialEndsAt) {
    const endsAt = r.billingSubscriptionId
      ? r.trialEndsAt.getTime() + graceDays * DAY_MS
      : r.trialEndsAt.getTime();
    if (endsAt <= now.getTime()) return BillingStatus.SUSPENDED;
  }
  return r.billingStatus;
}

export interface BillingAccess {
  /** Stored status (what the gateway and support last decided). */
  status: BillingStatus;
  /** Status after lazy expiry — the one that decides access. */
  effectiveStatus: BillingStatus;
  hasAccess: boolean;
}

/**
 * "May this restaurant use SnapDine right now?" — for the subscription
 * guard, guest tokens, QR scans, the public menu, staff invites and sockets.
 * Cached briefly per process; BillingStateService invalidates on every change.
 */
@Injectable()
export class BillingAccessService {
  private readonly cache = new Map<
    string,
    { value: BillingSnapshot | null; expiresAt: number }
  >();
  readonly graceDays: number;

  constructor(
    private readonly prisma: PrismaService,
    config: ConfigService,
  ) {
    this.graceDays = Number(
      config.get('BILLING_GRACE_DAYS') ?? BILLING_GRACE_DAYS_DEFAULT,
    );
  }

  async check(restaurantId: string): Promise<BillingAccess | null> {
    const snapshot = await this.snapshot(restaurantId);
    if (!snapshot) return null;
    const effectiveStatus = effectiveBillingStatus(snapshot, this.graceDays);
    return {
      status: snapshot.billingStatus,
      effectiveStatus,
      hasAccess: hasBillingAccess(effectiveStatus),
    };
  }

  invalidate(restaurantId: string): void {
    this.cache.delete(restaurantId);
  }

  /** Staff of a locked restaurant: 403 with the status (owners are told why). */
  async assertStaffAccess(user: JwtPayload): Promise<void> {
    if (!user.restaurantId) return;
    const access = await this.check(user.restaurantId);
    if (!access || access.hasAccess) return;
    const isOwner = user.role === UserRole.RESTAURANT_ADMIN && user.isOwner;
    const what =
      access.effectiveStatus === BillingStatus.CANCELLED
        ? 'cancelled'
        : 'paused';
    throw new AppException(
      ErrorCode.SUBSCRIPTION_INACTIVE,
      isOwner
        ? `Your SnapDine subscription is ${what}. Open Billing to restore access.`
        : `This restaurant’s SnapDine account is ${what}. Please contact the owner.`,
      HttpStatus.FORBIDDEN,
      [{ message: 'Subscription inactive', status: access.effectiveStatus }],
    );
  }

  /** Diners: a neutral "not taking orders" — never a word about billing. */
  async assertGuestAccess(restaurantId: string): Promise<void> {
    const access = await this.check(restaurantId);
    if (!access || access.hasAccess) return;
    throw guestUnavailable();
  }

  private async snapshot(restaurantId: string) {
    const hit = this.cache.get(restaurantId);
    if (hit && hit.expiresAt > Date.now()) return hit.value;
    const value = await this.prisma.restaurant.findUnique({
      where: { id: restaurantId },
      select: {
        billingStatus: true,
        graceEndsAt: true,
        trialEndsAt: true,
        billingSubscriptionId: true,
      },
    });
    const snapshot = value
      ? { ...value, billingStatus: value.billingStatus as BillingStatus }
      : null;
    this.cache.set(restaurantId, {
      value: snapshot,
      expiresAt: Date.now() + CACHE_TTL_MS,
    });
    return snapshot;
  }
}

export function guestUnavailable(): AppException {
  return AppException.forbidden(
    ErrorCode.RESTAURANT_UNAVAILABLE,
    'This restaurant isn’t taking orders right now.',
  );
}
