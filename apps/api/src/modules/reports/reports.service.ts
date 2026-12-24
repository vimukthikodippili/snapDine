import { HttpStatus, Injectable } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import {
  ErrorCode,
  MetricWithChange,
  SalesPoint,
  StaffPerformance,
  TableStatus,
  TodayReport,
  TopItem,
  UserRole,
} from '@snapdine/types';
import { AppException } from '../../common/errors';
import { PrismaService } from '../../prisma/prisma.service';
import { displayName } from '../tables/table-status.service';
import {
  addDays,
  changePercent,
  daysBetween,
  isValidDate,
  localDate,
} from './local-date';
import { saleStatusSql } from '../orders/order-scopes';

export const MAX_RANGE_DAYS = 366;
const MAX_HOURLY_DAYS = 2;

export interface DateRange {
  from: string; // YYYY-MM-DD, restaurant-local, inclusive
  to: string;
}

const SEATED = [
  TableStatus.OCCUPIED,
  TableStatus.ORDERED,
  TableStatus.READY_TO_SERVE,
  TableStatus.NEEDS_BILL,
];

// The order's creation time on the restaurant's wall clock.
const localTs = (column: Prisma.Sql, tz: string) =>
  Prisma.sql`((${column} AT TIME ZONE 'UTC') AT TIME ZONE ${tz})`;

// Exact local-day filter, plus a slightly wider plain-UTC window on the raw
// column so Postgres can still use the (restaurantId, createdAt) index —
// the time-zone expression alone would force a scan of every row.
function inLocalRange(column: Prisma.Sql, tz: string, range: DateRange) {
  return Prisma.sql`
    ${localTs(column, tz)}::date BETWEEN ${range.from}::date AND ${range.to}::date
    AND ${column} >= (${range.from}::date - 1)::timestamp
    AND ${column} < (${range.to}::date + 2)::timestamp`;
}

// Revenue/volume reporting. "Order value" = non-cancelled order totals (not
// captured payments, which also carry tax/service/tips/refunds). Cook time and staff performance are
// derived from the table status log (Module 2) until per-order kitchen
// timestamps exist (Module 5).
@Injectable()
export class ReportsService {
  constructor(private readonly prisma: PrismaService) {}

  async today(restaurantId: string): Promise<TodayReport> {
    const { timezone, currency } = await this.restaurant(restaurantId);
    const date = localDate(timezone);
    const lastWeek = addDays(date, -7);

    const [now, before, cookNow, cookBefore, statusCounts] = await Promise.all([
      this.orderTotals(restaurantId, timezone, { from: date, to: date }),
      this.orderTotals(restaurantId, timezone, {
        from: lastWeek,
        to: lastWeek,
      }),
      this.averageCookMinutes(restaurantId, timezone, { from: date, to: date }),
      this.averageCookMinutes(restaurantId, timezone, {
        from: lastWeek,
        to: lastWeek,
      }),
      this.prisma.restaurantTable.groupBy({
        by: ['status'],
        where: { restaurantId },
        _count: { _all: true },
      }),
    ]);

    const metric = (
      value: number,
      previous: number | null,
    ): MetricWithChange => ({
      value,
      previous,
      changePercent: changePercent(value, previous),
    });
    const aov = (t: { value: number; count: number }) =>
      t.count ? t.value / t.count : 0;
    const tablesByStatus = Object.fromEntries(
      statusCounts.map((s) => [s.status, s._count._all]),
    ) as Partial<Record<TableStatus, number>>;

    return {
      date,
      currency,
      orderValue: metric(now.value, before.value),
      orderCount: metric(now.count, before.count),
      averageOrderValue: metric(aov(now), before.count ? aov(before) : null),
      averageCookMinutes: {
        value: cookNow ?? 0,
        previous: cookBefore,
        changePercent:
          cookNow === null ? null : changePercent(cookNow, cookBefore),
      },
      openTables: SEATED.reduce((sum, s) => sum + (tablesByStatus[s] ?? 0), 0),
      tablesByStatus,
    };
  }

  async sales(
    restaurantId: string,
    range: DateRange,
    granularity: 'day' | 'hour',
  ): Promise<SalesPoint[]> {
    this.assertRange(range);
    if (
      granularity === 'hour' &&
      daysBetween(range.from, range.to) > MAX_HOURLY_DAYS
    ) {
      throw this.rangeError(
        `Hourly data is available for up to ${MAX_HOURLY_DAYS} days.`,
        'granularity',
      );
    }
    const { timezone } = await this.restaurant(restaurantId);
    const step = granularity === 'hour' ? '1 hour' : '1 day';
    const end =
      granularity === 'hour'
        ? Prisma.sql`(${range.to}::date + 1)::timestamp - interval '1 hour'`
        : Prisma.sql`${range.to}::date::timestamp`;

    // Every bucket in the range appears, zero-filled, so charts don't jump
    // over quiet days.
    const rows = await this.prisma.$queryRaw<
      Array<{ bucket: string; value: number; count: number }>
    >`
      WITH buckets AS (
        SELECT generate_series(${range.from}::date::timestamp, ${end}, ${step}::interval) AS bucket
      ),
      agg AS (
        SELECT date_trunc(${granularity}, ${localTs(Prisma.sql`o."createdAt"`, timezone)}) AS bucket,
               SUM(o."totalAmount")::float8 AS value,
               COUNT(*)::int AS count
        FROM "Order" o
        WHERE o."restaurantId" = ${restaurantId}
          AND ${saleStatusSql('o')}
          AND ${inLocalRange(Prisma.sql`o."createdAt"`, timezone, range)}
        GROUP BY 1
      )
      SELECT to_char(b.bucket, ${granularity === 'hour' ? 'YYYY-MM-DD"T"HH24:00' : 'YYYY-MM-DD'}) AS bucket,
             COALESCE(a.value, 0)::float8 AS value,
             COALESCE(a.count, 0)::int AS count
      FROM buckets b
      LEFT JOIN agg a ON a.bucket = b.bucket
      ORDER BY b.bucket`;

    return rows.map((r) => ({
      bucket: r.bucket,
      orderValue: round2(r.value),
      orderCount: r.count,
    }));
  }

  async topItems(
    restaurantId: string,
    range: DateRange,
    limit: number,
  ): Promise<TopItem[]> {
    this.assertRange(range);
    const { timezone } = await this.restaurant(restaurantId);
    const rows = await this.prisma.$queryRaw<
      Array<{
        menuItemId: string;
        name: string;
        quantity: number;
        value: number;
      }>
    >`
      SELECT oi."menuItemId" AS "menuItemId",
             mi."name" AS name,
             SUM(oi."quantity")::int AS quantity,
             SUM(oi."quantity" * oi."unitPrice")::float8 AS value
      FROM "OrderItem" oi
      JOIN "Order" o ON o."id" = oi."orderId"
      JOIN "MenuItem" mi ON mi."id" = oi."menuItemId"
      WHERE o."restaurantId" = ${restaurantId}
        AND ${saleStatusSql('o')}
        AND ${inLocalRange(Prisma.sql`o."createdAt"`, timezone, range)}
      GROUP BY oi."menuItemId", mi."name"
      ORDER BY quantity DESC, value DESC
      LIMIT ${limit}`;
    return rows.map((r) => ({
      menuItemId: r.menuItemId,
      name: r.name,
      quantity: r.quantity,
      orderValue: round2(r.value),
    }));
  }

  // Per waiter/admin, from the table status log:
  //   served  = READY_TO_SERVE → OCCUPIED ("mark served")
  //   cleared = NEEDS_BILL → CLEANING ("settle & clear")
  //   turn    = seating → cleared, for tables they cleared
  // Overrides are counted separately and excluded from the other metrics.
  async staff(
    restaurantId: string,
    range: DateRange,
  ): Promise<StaffPerformance[]> {
    this.assertRange(range);
    const { timezone } = await this.restaurant(restaurantId);
    const rows = await this.prisma.$queryRaw<
      Array<{
        id: string;
        firstName: string | null;
        lastName: string | null;
        email: string;
        role: UserRole;
        served: number;
        cleared: number;
        overrides: number;
        turn: number | null;
      }>
    >`
      SELECT u."id", u."firstName", u."lastName", u."email", u."role",
        COUNT(l."id") FILTER (WHERE l."fromStatus" = 'READY_TO_SERVE' AND l."toStatus" = 'OCCUPIED' AND NOT l."isOverride")::int AS served,
        COUNT(l."id") FILTER (WHERE l."fromStatus" = 'NEEDS_BILL' AND l."toStatus" = 'CLEANING' AND NOT l."isOverride")::int AS cleared,
        COUNT(l."id") FILTER (WHERE l."isOverride")::int AS overrides,
        (AVG(EXTRACT(EPOCH FROM (l."createdAt" - s."createdAt")) / 60)
           FILTER (WHERE s."createdAt" IS NOT NULL))::float8 AS turn
      FROM "User" u
      LEFT JOIN "TableStatusLog" l
        ON l."actorUserId" = u."id"
       AND ${inLocalRange(Prisma.sql`l."createdAt"`, timezone, range)}
      LEFT JOIN LATERAL (
        SELECT x."createdAt"
        FROM "TableStatusLog" x
        WHERE l."toStatus" = 'CLEANING'
          AND NOT l."isOverride"
          AND x."tableId" = l."tableId"
          AND x."fromStatus" = 'AVAILABLE'
          AND x."toStatus" = 'OCCUPIED'
          AND x."createdAt" <= l."createdAt"
        ORDER BY x."createdAt" DESC
        LIMIT 1
      ) s ON true
      WHERE u."restaurantId" = ${restaurantId}
        AND u."isActive"
        AND u."role" IN ('WAITER', 'RESTAURANT_ADMIN')
      GROUP BY u."id"
      ORDER BY served DESC, cleared DESC, u."firstName" ASC`;

    return rows.map((r) => ({
      userId: r.id,
      name: displayName(r),
      role: r.role,
      tablesServed: r.served,
      tablesCleared: r.cleared,
      overrides: r.overrides,
      averageTurnMinutes: r.turn === null ? null : round1(r.turn),
    }));
  }

  // --- helpers -------------------------------------------------------------------

  // Minutes from a table becoming ORDERED to the kitchen marking it ready.
  private async averageCookMinutes(
    restaurantId: string,
    timezone: string,
    range: DateRange,
  ): Promise<number | null> {
    const [row] = await this.prisma.$queryRaw<
      Array<{ minutes: number | null }>
    >`
      SELECT AVG(EXTRACT(EPOCH FROM (r."createdAt" - o."createdAt")) / 60)::float8 AS minutes
      FROM "TableStatusLog" r
      CROSS JOIN LATERAL (
        SELECT l."createdAt"
        FROM "TableStatusLog" l
        WHERE l."tableId" = r."tableId"
          AND l."toStatus" = 'ORDERED'
          AND l."createdAt" <= r."createdAt"
        ORDER BY l."createdAt" DESC
        LIMIT 1
      ) o
      WHERE r."restaurantId" = ${restaurantId}
        AND r."fromStatus" = 'ORDERED'
        AND r."toStatus" = 'READY_TO_SERVE'
        AND NOT r."isOverride"
        AND ${inLocalRange(Prisma.sql`r."createdAt"`, timezone, range)}`;
    return row?.minutes === null || row?.minutes === undefined
      ? null
      : round1(row.minutes);
  }

  private async orderTotals(
    restaurantId: string,
    timezone: string,
    range: DateRange,
  ) {
    const [row] = await this.prisma.$queryRaw<
      Array<{ value: number; count: number }>
    >`
      SELECT COALESCE(SUM(o."totalAmount"), 0)::float8 AS value, COUNT(*)::int AS count
      FROM "Order" o
      WHERE o."restaurantId" = ${restaurantId}
        AND ${saleStatusSql('o')}
        AND ${inLocalRange(Prisma.sql`o."createdAt"`, timezone, range)}`;
    return { value: round2(row.value), count: row.count };
  }

  private async restaurant(restaurantId: string) {
    const restaurant = await this.prisma.restaurant.findUnique({
      where: { id: restaurantId },
      select: { timezone: true, currency: true },
    });
    if (!restaurant) {
      throw AppException.notFound(
        ErrorCode.RESTAURANT_NOT_FOUND,
        'Restaurant not found.',
      );
    }
    return restaurant;
  }

  private assertRange(range: DateRange) {
    if (!isValidDate(range.from) || !isValidDate(range.to)) {
      throw this.rangeError('Dates must look like 2026-10-20.', 'from');
    }
    if (range.from > range.to) {
      throw this.rangeError(
        'The start date must be on or before the end date.',
        'to',
      );
    }
    if (daysBetween(range.from, range.to) > MAX_RANGE_DAYS) {
      throw this.rangeError(
        `Reports cover at most ${MAX_RANGE_DAYS} days at a time.`,
        'to',
      );
    }
  }

  private rangeError(message: string, field: string) {
    return new AppException(
      ErrorCode.REPORT_RANGE_INVALID,
      message,
      HttpStatus.BAD_REQUEST,
      [{ field, message }],
    );
  }
}

const round2 = (n: number) => Math.round(n * 100) / 100;
const round1 = (n: number) => Math.round(n * 10) / 10;
