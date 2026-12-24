import { Injectable, Logger } from '@nestjs/common';
import { Cron } from '@nestjs/schedule';
import { BillingStatus as DbStatus, Restaurant } from '@prisma/client';
import { BillingActorType, BillingStatus } from '@snapdine/types';
import { AuditService } from '../audit/audit.service';
import { PrismaService } from '../../prisma/prisma.service';
import {
  BillingAccessService,
  effectiveBillingStatus,
} from './access/billing-access.service';
import { BillingStateService } from './billing-state.service';

const DAY_MS = 86_400_000;
/** Arbitrary constant: one billing sweep at a time across all API instances. */
const SWEEP_LOCK_KEY = 909_001;

export interface SweepResult {
  suspended: string[];
  cancelled: string[];
}

/**
 * Persists what the clock decides (BillingAccessService already enforces it
 * lazily on every request, so a late sweep never grants extra access):
 *  - PAST_DUE past its grace period → SUSPENDED
 *  - TRIALING past its trial (and post-trial grace, if a mandate exists) → SUSPENDED
 *  - cancel-at-period-end once the paid period is over → CANCELLED
 */
@Injectable()
export class BillingScheduler {
  private readonly logger = new Logger(BillingScheduler.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly access: BillingAccessService,
    private readonly state: BillingStateService,
    private readonly audit: AuditService,
  ) {}

  @Cron('0 */15 * * * *', { name: 'billing-sweep' })
  async scheduledSweep(): Promise<void> {
    try {
      const result = await this.audit.runAsSystem('Billing scheduler', () =>
        this.sweep(),
      );
      if (result.suspended.length || result.cancelled.length) {
        this.logger.log(
          `Billing sweep: suspended ${result.suspended.length}, cancelled ${result.cancelled.length}`,
        );
      }
    } catch (error) {
      this.logger.error(
        `Billing sweep failed: ${error instanceof Error ? error.message : error}`,
      );
    }
  }

  async sweep(now = new Date()): Promise<SweepResult> {
    const result: SweepResult = { suspended: [], cancelled: [] };
    await this.prisma.$transaction(
      async (tx) => {
        // Transaction-scoped advisory lock: released automatically, even if
        // this instance dies mid-sweep. Another instance just skips.
        const [{ locked }] = await tx.$queryRaw<Array<{ locked: boolean }>>`
          SELECT pg_try_advisory_xact_lock(${SWEEP_LOCK_KEY}) AS locked`;
        if (!locked) return;

        const graceMs = this.access.graceDays * DAY_MS;
        const candidates = await tx.restaurant.findMany({
          where: {
            OR: [
              { billingStatus: DbStatus.PAST_DUE, graceEndsAt: { lte: now } },
              { billingStatus: DbStatus.TRIALING, trialEndsAt: { lte: now } },
              {
                billingStatus: { in: [DbStatus.ACTIVE, DbStatus.PAST_DUE] },
                cancelAtPeriodEnd: true,
                currentPeriodEnd: { lte: now },
              },
            ],
          },
          select: { id: true },
          take: 500,
        });

        for (const { id } of candidates) {
          try {
            await this.settle(id, now, graceMs, result);
          } catch (error) {
            // One bad row never stops the sweep for everyone else.
            this.logger.error(
              `Billing sweep for ${id} failed: ${error instanceof Error ? error.message : error}`,
            );
          }
        }
      },
      { timeout: 120_000 },
    );
    return result;
  }

  private async settle(
    restaurantId: string,
    now: Date,
    graceMs: number,
    result: SweepResult,
  ) {
    const periodOver = (r: Restaurant) =>
      r.cancelAtPeriodEnd &&
      !!r.currentPeriodEnd &&
      r.currentPeriodEnd <= now &&
      (r.billingStatus === DbStatus.ACTIVE ||
        r.billingStatus === DbStatus.PAST_DUE);
    const expired = (r: Restaurant) =>
      effectiveBillingStatus(
        { ...r, billingStatus: r.billingStatus as BillingStatus },
        graceMs / DAY_MS,
        now,
      ) === BillingStatus.SUSPENDED && r.billingStatus !== DbStatus.SUSPENDED;

    const cancelled = await this.state.apply({
      restaurantId,
      to: BillingStatus.CANCELLED,
      actor: { type: BillingActorType.SYSTEM },
      action: 'CRON_PERIOD_ENDED',
      reason: 'Cancelled at the end of the paid period',
      patch: { cancelAtPeriodEnd: false },
      onlyIf: periodOver,
    });
    if (cancelled.changed) {
      result.cancelled.push(restaurantId);
      return;
    }

    const suspended = await this.state.apply({
      restaurantId,
      to: BillingStatus.SUSPENDED,
      actor: { type: BillingActorType.SYSTEM },
      action: 'CRON_ACCESS_EXPIRED',
      reason: 'Grace period or trial ended without payment',
      onlyIf: expired,
    });
    if (suspended.changed) result.suspended.push(restaurantId);
  }
}
