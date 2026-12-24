import { Injectable } from '@nestjs/common';
import { Prisma, UserRole } from '@prisma/client';
import {
  BillingActorType,
  BillingEventView,
  BillingInterval,
  BillingStatus,
  ErrorCode,
  JwtPayload,
  PlanCode,
  PlanView,
  SuperAdminRestaurantDetail,
  SuperAdminRestaurantList,
  SuperAdminRestaurantRow,
  SuperAdminSort,
} from '@snapdine/types';
import { AppException } from '../../common/errors';
import { PrismaService } from '../../prisma/prisma.service';
import {
  BillingAccessService,
  effectiveBillingStatus,
} from '../billing/access/billing-access.service';
import { BillingStateService } from '../billing/billing-state.service';
import { toInvoiceView, toPlanView } from '../billing/billing.service';

const DAY_MS = 86_400_000;
const iso = (d: Date | null | undefined) => (d ? d.toISOString() : null);

const rowInclude = {
  subscriptionPlan: true,
  users: {
    where: { isOwner: true },
    select: { email: true },
    take: 1,
  },
} satisfies Prisma.RestaurantInclude;
type RowSource = Prisma.RestaurantGetPayload<{ include: typeof rowInclude }>;

export interface ListQuery {
  status?: BillingStatus;
  plan?: PlanCode;
  q?: string;
  sort?: SuperAdminSort;
  dir?: 'asc' | 'desc';
  page?: number;
  pageSize?: number;
}

/**
 * Platform back-office (SUPER_ADMIN only): every restaurant's plan, billing
 * status, next billing date and MRR, plus support actions. Every action goes
 * through BillingStateService, so it is validated and lands in the audit log
 * with the super admin's id and a required reason.
 */
@Injectable()
export class SuperAdminService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly access: BillingAccessService,
    private readonly state: BillingStateService,
  ) {}

  async plans(): Promise<PlanView[]> {
    const plans = await this.prisma.subscriptionPlan.findMany({
      where: { archivedAt: null },
      orderBy: { sortOrder: 'asc' },
    });
    return plans.map(toPlanView);
  }

  async list(query: ListQuery): Promise<SuperAdminRestaurantList> {
    const q = query.q?.trim();
    const where: Prisma.RestaurantWhereInput = {
      ...(query.plan ? { subscriptionPlan: { code: query.plan } } : {}),
      ...(q
        ? {
            OR: [
              { name: { contains: q, mode: 'insensitive' } },
              { slug: { contains: q, mode: 'insensitive' } },
              { city: { contains: q, mode: 'insensitive' } },
              {
                users: {
                  some: {
                    isOwner: true,
                    email: { contains: q, mode: 'insensitive' },
                  },
                },
              },
            ],
          }
        : {}),
    };
    // An ops tool over at most a few thousand tenants: compute derived
    // columns (effective status, MRR, next date) in memory, then sort/page.
    const restaurants = await this.prisma.restaurant.findMany({
      where,
      include: rowInclude,
    });
    const usage = await this.usageFor(restaurants.map((r) => r.id));
    const all = restaurants.map((r) => this.toRow(r, usage));

    const byStatus = Object.fromEntries(
      Object.values(BillingStatus).map((s) => [s, 0]),
    ) as Record<BillingStatus, number>;
    let mrr = new Prisma.Decimal(0);
    for (const row of all) {
      byStatus[row.status] += 1;
      mrr = mrr.add(row.mrr);
    }

    const filtered = query.status
      ? all.filter((r) => r.status === query.status)
      : all;
    const sorted = this.sort(
      filtered,
      query.sort ?? 'name',
      query.dir ?? 'asc',
    );
    const pageSize = Math.min(Math.max(query.pageSize ?? 50, 1), 200);
    const page = Math.max(query.page ?? 1, 1);
    return {
      items: sorted.slice((page - 1) * pageSize, page * pageSize),
      total: filtered.length,
      page,
      pageSize,
      totals: { currency: 'INR', mrr: mrr.toFixed(2), byStatus },
    };
  }

  async detail(id: string): Promise<SuperAdminRestaurantDetail> {
    const r = await this.prisma.restaurant.findUnique({
      where: { id },
      include: {
        ...rowInclude,
        billingInvoices: { orderBy: { createdAt: 'desc' }, take: 50 },
        billingEvents: {
          orderBy: { createdAt: 'desc' },
          take: 100,
          include: {
            actor: { select: { firstName: true, lastName: true, email: true } },
          },
        },
      },
    });
    if (!r) {
      throw AppException.notFound(
        ErrorCode.RESTAURANT_NOT_FOUND,
        'Restaurant not found.',
      );
    }
    const usage = await this.usageFor([r.id]);
    return {
      ...this.toRow(r, usage),
      billingSubscriptionId: r.billingSubscriptionId,
      cancelAtPeriodEnd: r.cancelAtPeriodEnd,
      invoices: r.billingInvoices.map(toInvoiceView),
      events: r.billingEvents.map((e): BillingEventView => ({
        id: e.id,
        actorType: e.actorType as BillingActorType,
        actorName: e.actor
          ? [e.actor.firstName, e.actor.lastName].filter(Boolean).join(' ') ||
            e.actor.email
          : null,
        action: e.action,
        fromStatus: (e.fromStatus as BillingStatus | null) ?? null,
        toStatus: (e.toStatus as BillingStatus | null) ?? null,
        reason: e.reason,
        createdAt: e.createdAt.toISOString(),
      })),
    };
  }

  // --- Support actions ---------------------------------------------------------------

  async suspend(admin: JwtPayload, id: string, reason: string) {
    await this.state.apply({
      restaurantId: id,
      to: BillingStatus.SUSPENDED,
      actor: { type: BillingActorType.SUPER_ADMIN, userId: admin.sub },
      action: 'SUPPORT_SUSPEND',
      reason,
      onlyIf: (r) =>
        this.assertNot(
          r.billingStatus,
          [BillingStatus.SUSPENDED],
          'is already suspended',
        ),
    });
    return this.detail(id);
  }

  /**
   * Back to ACTIVE when there's a subscription (support confirmed payment),
   * otherwise a short trial so the restaurant can subscribe itself.
   */
  async reactivate(admin: JwtPayload, id: string, reason: string) {
    const r = await this.prisma.restaurant.findUnique({ where: { id } });
    if (!r)
      throw AppException.notFound(
        ErrorCode.RESTAURANT_NOT_FOUND,
        'Restaurant not found.',
      );
    const status = this.effective(r);
    if (status === BillingStatus.ACTIVE || status === BillingStatus.TRIALING) {
      throw AppException.conflict(
        ErrorCode.BILLING_TRANSITION_INVALID,
        'This restaurant already has access.',
      );
    }
    const paying =
      !!r.billingSubscriptionId && status !== BillingStatus.CANCELLED;
    await this.state.apply({
      restaurantId: id,
      to: paying ? BillingStatus.ACTIVE : BillingStatus.TRIALING,
      actor: { type: BillingActorType.SUPER_ADMIN, userId: admin.sub },
      action: 'SUPPORT_REACTIVATE',
      reason,
      patch: paying
        ? { cancelAtPeriodEnd: false }
        : {
            trialEndsAt: new Date(Date.now() + 7 * DAY_MS),
            cancelAtPeriodEnd: false,
          },
    });
    return this.detail(id);
  }

  async extendTrial(
    admin: JwtPayload,
    id: string,
    days: number,
    reason: string,
  ) {
    const r = await this.prisma.restaurant.findUnique({ where: { id } });
    if (!r)
      throw AppException.notFound(
        ErrorCode.RESTAURANT_NOT_FOUND,
        'Restaurant not found.',
      );
    const status = this.effective(r);
    if (status === BillingStatus.ACTIVE || status === BillingStatus.PAST_DUE) {
      throw AppException.conflict(
        ErrorCode.BILLING_TRANSITION_INVALID,
        'This restaurant is on a paid subscription — a trial can’t be extended.',
      );
    }
    const from = Math.max(Date.now(), r.trialEndsAt?.getTime() ?? 0);
    const trialEndsAt = new Date(from + days * DAY_MS);
    await this.state.apply({
      restaurantId: id,
      to: BillingStatus.TRIALING,
      actor: { type: BillingActorType.SUPER_ADMIN, userId: admin.sub },
      action: 'SUPPORT_EXTEND_TRIAL',
      reason,
      patch: { trialEndsAt },
      details: { days, trialEndsAt: trialEndsAt.toISOString() },
    });
    return this.detail(id);
  }

  /**
   * A local override of the plan (limits, marketplace) for support cases.
   * Nothing is charged; a paying restaurant's next renewal follows its own
   * subscription's plan.
   */
  async changePlan(
    admin: JwtPayload,
    id: string,
    planId: string,
    reason: string,
  ) {
    const plan = await this.prisma.subscriptionPlan.findFirst({
      where: { id: planId, archivedAt: null },
    });
    if (!plan)
      throw AppException.notFound(
        ErrorCode.PLAN_NOT_FOUND,
        'That plan doesn’t exist.',
      );
    await this.state.apply({
      restaurantId: id,
      actor: { type: BillingActorType.SUPER_ADMIN, userId: admin.sub },
      action: 'SUPPORT_CHANGE_PLAN',
      reason,
      patch: { subscriptionPlanId: plan.id },
      details: { planId: plan.id, plan: plan.code },
      onlyIf: (r) => {
        if (r.subscriptionPlanId === plan.id) {
          throw AppException.conflict(
            ErrorCode.RESOURCE_CONFLICT,
            `This restaurant is already on ${plan.name}.`,
          );
        }
        return true;
      },
    });
    return this.detail(id);
  }

  // --- Helpers -----------------------------------------------------------------------

  private assertNot(current: string, statuses: BillingStatus[], what: string) {
    if (statuses.includes(current as BillingStatus)) {
      throw AppException.conflict(
        ErrorCode.BILLING_TRANSITION_INVALID,
        `This restaurant ${what}.`,
      );
    }
    return true;
  }

  private effective(r: {
    billingStatus: string;
    graceEndsAt: Date | null;
    trialEndsAt: Date | null;
    billingSubscriptionId: string | null;
  }) {
    return effectiveBillingStatus(
      { ...r, billingStatus: r.billingStatus as BillingStatus },
      this.access.graceDays,
    );
  }

  private toRow(
    r: RowSource,
    usage: Map<string, { tables: number; staff: number }>,
  ): SuperAdminRestaurantRow {
    const status = this.effective(r);
    const interval = (r.billingInterval as BillingInterval | null) ?? null;
    const paying =
      status === BillingStatus.ACTIVE || status === BillingStatus.PAST_DUE;
    const mrr = !paying
      ? new Prisma.Decimal(0)
      : interval === BillingInterval.YEARLY
        ? r.subscriptionPlan.priceYearly.div(12)
        : r.subscriptionPlan.priceMonthly;
    const nextBillingDate =
      status === BillingStatus.TRIALING
        ? r.trialEndsAt
        : status === BillingStatus.PAST_DUE
          ? r.graceEndsAt
          : status === BillingStatus.ACTIVE && !r.cancelAtPeriodEnd
            ? r.currentPeriodEnd
            : null;
    const u = usage.get(r.id) ?? { tables: 0, staff: 0 };
    return {
      id: r.id,
      name: r.name,
      slug: r.slug,
      city: r.city,
      ownerEmail: r.users[0]?.email ?? null,
      plan: {
        id: r.subscriptionPlan.id,
        code: r.subscriptionPlan.code as PlanCode,
        name: r.subscriptionPlan.name,
      },
      status,
      interval,
      trialEndsAt: iso(r.trialEndsAt),
      graceEndsAt: iso(r.graceEndsAt),
      currentPeriodEnd: iso(r.currentPeriodEnd),
      nextBillingDate: iso(nextBillingDate),
      mrr: mrr.toFixed(2),
      usage: {
        tables: { used: u.tables, max: r.subscriptionPlan.maxTables },
        staff: { used: u.staff, max: r.subscriptionPlan.maxStaff },
      },
      createdAt: r.createdAt.toISOString(),
    };
  }

  private async usageFor(ids: string[]) {
    const map = new Map<string, { tables: number; staff: number }>();
    if (!ids.length) return map;
    const [tables, staff, invites] = await Promise.all([
      this.prisma.restaurantTable.groupBy({
        by: ['restaurantId'],
        where: { restaurantId: { in: ids } },
        _count: { _all: true },
      }),
      this.prisma.user.groupBy({
        by: ['restaurantId'],
        where: {
          restaurantId: { in: ids },
          isActive: true,
          isOwner: false,
          role: { not: UserRole.SUPER_ADMIN },
        },
        _count: { _all: true },
      }),
      this.prisma.staffInvite.groupBy({
        by: ['restaurantId'],
        where: {
          restaurantId: { in: ids },
          acceptedAt: null,
          revokedAt: null,
          expiresAt: { gt: new Date() },
        },
        _count: { _all: true },
      }),
    ]);
    const get = (id: string) => map.get(id) ?? { tables: 0, staff: 0 };
    for (const t of tables)
      map.set(t.restaurantId, {
        ...get(t.restaurantId),
        tables: t._count._all,
      });
    for (const s of [...staff, ...invites]) {
      if (!s.restaurantId) continue;
      const cur = get(s.restaurantId);
      map.set(s.restaurantId, { ...cur, staff: cur.staff + s._count._all });
    }
    return map;
  }

  private sort(
    rows: SuperAdminRestaurantRow[],
    sort: SuperAdminSort,
    dir: 'asc' | 'desc',
  ) {
    const STATUS_ORDER: Record<BillingStatus, number> = {
      [BillingStatus.PAST_DUE]: 0,
      [BillingStatus.SUSPENDED]: 1,
      [BillingStatus.TRIALING]: 2,
      [BillingStatus.ACTIVE]: 3,
      [BillingStatus.CANCELLED]: 4,
    };
    const key = (r: SuperAdminRestaurantRow): string | number => {
      switch (sort) {
        case 'status':
          return STATUS_ORDER[r.status];
        case 'plan':
          return r.plan.name;
        case 'mrr':
          return Number(r.mrr);
        case 'nextBillingDate':
          // Rows without a date always sink to the bottom.
          return r.nextBillingDate
            ? Date.parse(r.nextBillingDate)
            : dir === 'asc'
              ? Infinity
              : -Infinity;
        case 'createdAt':
          return Date.parse(r.createdAt);
        default:
          return r.name.toLowerCase();
      }
    };
    const sign = dir === 'asc' ? 1 : -1;
    return [...rows].sort((a, b) => {
      const ka = key(a);
      const kb = key(b);
      const cmp =
        ka === kb
          ? 0
          : typeof ka === 'number' && typeof kb === 'number'
            ? ka - kb
            : String(ka).localeCompare(String(kb));
      return cmp * sign || a.name.localeCompare(b.name);
    });
  }
}
