import { HttpStatus, Injectable } from '@nestjs/common';
import { Prisma, UserRole } from '@prisma/client';
import { ErrorCode, UsageMeter } from '@snapdine/types';
import { AppException } from '../../../common/errors';
import { PrismaService } from '../../../prisma/prisma.service';

export type LimitedResource = 'tables' | 'staff';

type Db = PrismaService | Prisma.TransactionClient;

/**
 * Plan limits block adding NEW tables/staff only — a restaurant that
 * downgraded keeps everything it already has (usage simply shows over).
 *
 * Staff = active team members other than the owner, plus invites still
 * waiting to be accepted (so ten invites can't sneak past a limit of five).
 */
@Injectable()
export class PlanLimitsService {
  constructor(private readonly prisma: PrismaService) {}

  async usage(
    restaurantId: string,
    db: Db = this.prisma,
  ): Promise<{ tables: UsageMeter; staff: UsageMeter }> {
    const [restaurant, tables, staff] = await Promise.all([
      db.restaurant.findUniqueOrThrow({
        where: { id: restaurantId },
        select: {
          subscriptionPlan: { select: { maxTables: true, maxStaff: true } },
        },
      }),
      this.countTables(restaurantId, db),
      this.countStaff(restaurantId, db),
    ]);
    return {
      tables: { used: tables, max: restaurant.subscriptionPlan.maxTables },
      staff: { used: staff, max: restaurant.subscriptionPlan.maxStaff },
    };
  }

  /**
   * Throws PLAN_LIMIT_REACHED when one more would exceed the plan.
   * `excludeInviteId`: accepting an invite turns a counted invite into a
   * member, so it must not be counted twice.
   */
  async assertCanAdd(
    restaurantId: string,
    resource: LimitedResource,
    db: Db = this.prisma,
    opts: { excludeInviteId?: string } = {},
  ): Promise<void> {
    const { subscriptionPlan: plan } = await db.restaurant.findUniqueOrThrow({
      where: { id: restaurantId },
      select: {
        subscriptionPlan: {
          select: { name: true, maxTables: true, maxStaff: true },
        },
      },
    });
    const used =
      resource === 'tables'
        ? await this.countTables(restaurantId, db)
        : await this.countStaff(restaurantId, db, opts.excludeInviteId);
    const max = resource === 'tables' ? plan.maxTables : plan.maxStaff;
    if (used < max) return;

    const noun = resource === 'tables' ? 'tables' : 'team members';
    throw new AppException(
      ErrorCode.PLAN_LIMIT_REACHED,
      `Your ${plan.name} plan includes up to ${max} ${noun}. Upgrade your plan to add more.`,
      HttpStatus.FORBIDDEN,
      [{ field: resource, message: 'Plan limit reached', used, max }],
    );
  }

  private countTables(restaurantId: string, db: Db) {
    return db.restaurantTable.count({ where: { restaurantId } });
  }

  private async countStaff(
    restaurantId: string,
    db: Db,
    excludeInviteId?: string,
  ) {
    const [members, invites] = await Promise.all([
      db.user.count({
        where: {
          restaurantId,
          isActive: true,
          isOwner: false,
          role: { not: UserRole.SUPER_ADMIN },
        },
      }),
      db.staffInvite.count({
        where: {
          restaurantId,
          acceptedAt: null,
          revokedAt: null,
          expiresAt: { gt: new Date() },
          ...(excludeInviteId ? { id: { not: excludeInviteId } } : {}),
        },
      }),
    ]);
    return members + invites;
  }
}
