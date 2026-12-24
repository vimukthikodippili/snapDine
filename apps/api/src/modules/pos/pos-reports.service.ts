import { Injectable } from '@nestjs/common';
import {
  OrderStatus as DbOrderStatus,
  OrderType as DbOrderType,
  PaymentStatus as DbPaymentStatus,
  Prisma,
} from '@prisma/client';
import {
  ErrorCode,
  OrderType,
  PaymentMethod,
  PosReport,
  PosReportRange,
  PosTotals,
} from '@snapdine/types';
import { AppException } from '../../common/errors';
import { PrismaService } from '../../prisma/prisma.service';
import { SALE_STATUS } from '../orders/order-scopes';
import { addDays, localDate, zonedDayStart } from '../reports/local-date';
import { PosReportQueryDto } from './dto/pos.dto';
import { PERSON, personName } from './pos-support';
import { mergeTax } from './pos-shifts.service';

const { Decimal } = Prisma;
type Decimal = Prisma.Decimal;
const ZERO = new Decimal(0);
const DAYS: Record<PosReportRange, number> = { today: 1, '7d': 7, '30d': 30 };
const TOP_PRODUCTS = 20;
const LIST_LIMIT = 50;

/** Adds to a keyed bucket, creating it on first sight. */
function bump<K, V>(
  map: Map<K, V>,
  key: K,
  init: () => V,
  add: (v: V) => void,
) {
  const row = map.get(key) ?? init();
  add(row);
  map.set(key, row);
}

/**
 * Counter sales analytics — everything rung up at a register (`registerId`
 * set), in the restaurant's own calendar days.
 */
@Injectable()
export class PosReportsService {
  constructor(private readonly prisma: PrismaService) {}

  async report(restaurantId: string, q: PosReportQueryDto): Promise<PosReport> {
    const restaurant = await this.prisma.restaurant.findUnique({
      where: { id: restaurantId },
      select: { timezone: true, currency: true },
    });
    if (!restaurant) {
      throw AppException.notFound(
        ErrorCode.RESTAURANT_NOT_FOUND,
        'Restaurant not found',
      );
    }
    const tz = restaurant.timezone;
    const range = q.range ?? 'today';
    const from = zonedDayStart(addDays(localDate(tz), 1 - DAYS[range]), tz);
    const to = new Date();

    if (q.cashierId) {
      const staff = await this.prisma.user.findFirst({
        where: { id: q.cashierId, restaurantId },
        select: { id: true },
      });
      if (!staff) {
        throw AppException.notFound(
          ErrorCode.NOT_FOUND,
          'That staff member isn’t in your team',
        );
      }
    }

    const scope: Prisma.OrderWhereInput = {
      restaurantId,
      registerId: { not: null },
      ...(q.cashierId ? { cashierId: q.cashierId } : {}),
      ...(q.orderType ? { orderType: q.orderType as DbOrderType } : {}),
    };

    const [sales, voids, refunds, shifts] = await Promise.all([
      this.prisma.order.findMany({
        where: {
          ...scope,
          status: SALE_STATUS,
          paidAt: { gte: from, lte: to },
        },
        select: {
          id: true,
          orderType: true,
          receiptNo: true,
          paidAt: true,
          subtotal: true,
          discountTotal: true,
          discountReason: true,
          taxAmount: true,
          totalAmount: true,
          totalsSnapshot: true,
          cashierId: true,
          cashier: PERSON,
          discountApprovedBy: PERSON,
          items: {
            select: {
              menuItemId: true,
              quantity: true,
              unitPrice: true,
              lineDiscount: true,
              nameOverride: true,
              menuItem: {
                select: { name: true, category: { select: { name: true } } },
              },
            },
          },
          payments: {
            where: {
              status: {
                in: [
                  DbPaymentStatus.PAID,
                  DbPaymentStatus.PARTIALLY_REFUNDED,
                  DbPaymentStatus.REFUNDED,
                ],
              },
            },
            select: { method: true, amount: true },
          },
        },
        orderBy: { paidAt: 'asc' },
      }),
      this.prisma.order.findMany({
        where: {
          ...scope,
          status: DbOrderStatus.CANCELLED,
          paidAt: null,
          cancelledAt: { gte: from, lte: to },
        },
        select: {
          id: true,
          totalAmount: true,
          voidReason: true,
          cancelledAt: true,
          cashier: PERSON,
        },
        orderBy: { cancelledAt: 'desc' },
        take: LIST_LIMIT,
      }),
      this.prisma.refund.findMany({
        where: { order: scope, createdAt: { gte: from, lte: to } },
        select: {
          orderId: true,
          amount: true,
          reason: true,
          createdAt: true,
          order: { select: { receiptNo: true } },
          approvedBy: PERSON,
        },
        orderBy: { createdAt: 'desc' },
      }),
      this.prisma.posShift.findMany({
        where: {
          restaurantId,
          openedAt: { gte: from, lte: to },
          ...(q.cashierId ? { cashierId: q.cashierId } : {}),
        },
        select: {
          id: true,
          openedAt: true,
          closedAt: true,
          variance: true,
          cashier: PERSON,
          register: { select: { name: true } },
        },
        orderBy: { openedAt: 'desc' },
        take: LIST_LIMIT,
      }),
    ]);

    // Shift totals for just the shifts listed (one grouped query).
    const shiftTotals = shifts.length
      ? await this.prisma.order.groupBy({
          by: ['shiftId'],
          where: {
            shiftId: { in: shifts.map((s) => s.id) },
            status: SALE_STATUS,
            paidAt: { not: null },
          },
          _sum: { totalAmount: true },
          orderBy: { shiftId: 'asc' },
        })
      : [];
    const shiftTotal = new Map(
      shiftTotals.map((s) => [s.shiftId, s._sum.totalAmount ?? ZERO]),
    );

    const hourFmt = new Intl.DateTimeFormat('en-GB', {
      timeZone: tz,
      hour: '2-digit',
      hourCycle: 'h23',
    });
    const byHour = new Map<number, { count: number; amount: Decimal }>();
    const byProduct = new Map<
      string,
      { name: string; quantity: number; amount: Decimal }
    >();
    const byCategory = new Map<string, { quantity: number; amount: Decimal }>();
    const byCashier = new Map<
      string | null,
      { name: string; count: number; amount: Decimal }
    >();
    const byMethod = new Map<
      PaymentMethod,
      { count: number; amount: Decimal }
    >();
    const byType = new Map<OrderType, { count: number; amount: Decimal }>();
    let gross = ZERO;
    let discounts = ZERO;
    let tax = ZERO;
    let total = ZERO;

    for (const s of sales) {
      gross = gross.add(s.subtotal);
      discounts = discounts.add(s.discountTotal);
      tax = tax.add(s.taxAmount);
      total = total.add(s.totalAmount);
      const hour = Number(hourFmt.format(s.paidAt!));
      bump(
        byHour,
        hour,
        () => ({ count: 0, amount: ZERO }),
        (r) => {
          r.count += 1;
          r.amount = r.amount.add(s.totalAmount);
        },
      );
      bump(
        byCashier,
        s.cashierId,
        () => ({
          name: s.cashier ? personName(s.cashier) : 'Unknown',
          count: 0,
          amount: ZERO,
        }),
        (r) => {
          r.count += 1;
          r.amount = r.amount.add(s.totalAmount);
        },
      );
      bump(
        byType,
        s.orderType as OrderType,
        () => ({ count: 0, amount: ZERO }),
        (r) => {
          r.count += 1;
          r.amount = r.amount.add(s.totalAmount);
        },
      );
      for (const p of s.payments) {
        bump(
          byMethod,
          p.method as PaymentMethod,
          () => ({ count: 0, amount: ZERO }),
          (r) => {
            r.count += 1;
            r.amount = r.amount.add(p.amount);
          },
        );
      }
      for (const i of s.items) {
        // Line value after its own discount (bill discounts are shown separately).
        const amount = i.unitPrice.mul(i.quantity).sub(i.lineDiscount);
        const name = i.nameOverride ?? i.menuItem.name;
        const key = i.nameOverride ? `${i.menuItemId}:${name}` : i.menuItemId;
        bump(
          byProduct,
          key,
          () => ({ name, quantity: 0, amount: ZERO }),
          (r) => {
            r.quantity += i.quantity;
            r.amount = r.amount.add(amount);
          },
        );
        bump(
          byCategory,
          i.menuItem.category?.name ?? 'Uncategorised',
          () => ({ quantity: 0, amount: ZERO }),
          (r) => {
            r.quantity += i.quantity;
            r.amount = r.amount.add(amount);
          },
        );
      }
    }
    const refunded = refunds.reduce((acc, r) => acc.add(r.amount), ZERO);
    const byAmount = <T extends { amount: Decimal }>(a: T, b: T) =>
      b.amount.comparedTo(a.amount);

    return {
      range,
      currency: restaurant.currency,
      totals: {
        count: sales.length,
        gross: gross.toFixed(2),
        discounts: discounts.toFixed(2),
        tax: tax.toFixed(2),
        total: total.toFixed(2),
        refunds: refunded.toFixed(2),
        average: (sales.length ? total.div(sales.length) : ZERO).toFixed(2),
      },
      byHour: [...byHour.entries()]
        .sort(([a], [b]) => a - b)
        .map(([hour, r]) => ({
          hour,
          count: r.count,
          amount: r.amount.toFixed(2),
        })),
      byProduct: [...byProduct.entries()]
        .map(([menuItemId, r]) => ({
          menuItemId: menuItemId.split(':')[0]!,
          ...r,
        }))
        .sort(byAmount)
        .slice(0, TOP_PRODUCTS)
        .map((r) => ({ ...r, amount: r.amount.toFixed(2) })),
      byCategory: [...byCategory.entries()]
        .map(([name, r]) => ({ name, ...r }))
        .sort(byAmount)
        .map((r) => ({ ...r, amount: r.amount.toFixed(2) })),
      byCashier: [...byCashier.entries()]
        .map(([userId, r]) => ({ userId, ...r }))
        .sort(byAmount)
        .map((r) => ({ ...r, amount: r.amount.toFixed(2) })),
      byMethod: [...byMethod.entries()]
        .map(([method, r]) => ({ method, ...r }))
        .sort(byAmount)
        .map((r) => ({ ...r, amount: r.amount.toFixed(2) })),
      byOrderType: [...byType.entries()]
        .map(([orderType, r]) => ({ orderType, ...r }))
        .sort(byAmount)
        .map((r) => ({ ...r, amount: r.amount.toFixed(2) })),
      discounts: sales
        .filter((s) => s.discountTotal.gt(0))
        .slice(-LIST_LIMIT)
        .reverse()
        .map((s) => ({
          orderId: s.id,
          receiptNo: s.receiptNo,
          amount: s.discountTotal.toFixed(2),
          reason: s.discountReason ?? '',
          approvedBy: s.discountApprovedBy
            ? personName(s.discountApprovedBy)
            : null,
          at: s.paidAt!.toISOString(),
        })),
      voids: voids.map((v) => ({
        orderId: v.id,
        amount: v.totalAmount.toFixed(2),
        reason: v.voidReason,
        by: v.cashier ? personName(v.cashier) : null,
        at: v.cancelledAt!.toISOString(),
      })),
      refunds: refunds.slice(0, LIST_LIMIT).map((r) => ({
        orderId: r.orderId!,
        receiptNo: r.order?.receiptNo ?? null,
        amount: r.amount.toFixed(2),
        reason: r.reason,
        approvedBy: r.approvedBy ? personName(r.approvedBy) : null,
        at: r.createdAt.toISOString(),
      })),
      shifts: shifts.map((s) => ({
        id: s.id,
        cashier: personName(s.cashier),
        register: s.register.name,
        openedAt: s.openedAt.toISOString(),
        closedAt: s.closedAt?.toISOString() ?? null,
        total: (shiftTotal.get(s.id) ?? ZERO).toFixed(2),
        variance: s.variance?.toFixed(2) ?? null,
      })),
      tax: mergeTax(
        sales.map((s) => s.totalsSnapshot as unknown as PosTotals | null),
      ),
    };
  }
}
