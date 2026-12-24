import { Injectable } from '@nestjs/common';
import {
  OrderStatus as DbOrderStatus,
  PaymentShareKind as DbShareKind,
  PaymentStatus as DbPaymentStatus,
  Prisma,
} from '@prisma/client';
import {
  BillOrder,
  ErrorCode,
  OrderSource,
  OrderStatus,
  TableBill,
  TableStatus,
} from '@snapdine/types';
import { AppException } from '../../common/errors';
import { PrismaService } from '../../prisma/prisma.service';
import { SALE_STATUS } from '../orders/order-scopes';

type Db = PrismaService | Prisma.TransactionClient;
const { Decimal } = Prisma;
type Decimal = Prisma.Decimal;

/** Currency rounding: half-up to 2 decimals (₹12.475 → ₹12.48). */
export function money(value: Decimal): Decimal {
  return value.toDecimalPlaces(2, Decimal.ROUND_HALF_UP);
}

/** `percent`% of `amount`, rounded like money. */
export function percentOf(amount: Decimal, percent: Decimal): Decimal {
  return money(amount.mul(percent).div(100));
}

export interface BillTotals {
  subtotal: Decimal;
  taxAmount: Decimal;
  serviceCharge: Decimal;
  total: Decimal;
}

/**
 * Tax and service charge are each a percentage of the food subtotal,
 * rounded separately so every line on the printed bill adds up exactly.
 */
export function billTotals(
  subtotal: Decimal,
  taxRatePercent: Decimal,
  serviceChargePercent: Decimal,
): BillTotals {
  const taxAmount = percentOf(subtotal, taxRatePercent);
  const serviceCharge = percentOf(subtotal, serviceChargePercent);
  return {
    subtotal: money(subtotal),
    taxAmount,
    serviceCharge,
    total: money(subtotal).add(taxAmount).add(serviceCharge),
  };
}

/** Equal split: every share but the last is rounded; the last takes the rest. */
export function splitShares(
  amount: Decimal,
  parts: number,
): { share: Decimal; last: Decimal } {
  const share = money(amount.div(parts));
  return { share, last: amount.sub(share.mul(parts - 1)) };
}

const billOrderSelect = {
  id: true,
  status: true,
  source: true,
  createdAt: true,
  subtotal: true,
  paidAt: true,
  guestSessionId: true,
  items: {
    orderBy: { id: 'asc' },
    select: {
      quantity: true,
      unitPrice: true,
      menuItem: { select: { name: true } },
    },
  },
} satisfies Prisma.OrderSelect;
export type BillOrderRow = Prisma.OrderGetPayload<{
  select: typeof billOrderSelect;
}>;

export interface PaidShare {
  id: string;
  amount: Decimal;
  shareKind: DbShareKind;
  guestSessionId: string | null;
  coveredOrderIds: string[];
}

/** Everything about the seated party's bill, for staff and guest views alike. */
export interface Visit {
  table: {
    id: string;
    label: string;
    status: TableStatus;
    seatingId: string | null;
    assignedWaiterId: string | null;
    waiterFirstName: string | null;
  };
  settings: {
    currency: string;
    taxRatePercent: Decimal;
    serviceChargePercent: Decimal;
    tippingEnabled: boolean;
  };
  orders: BillOrderRow[];
  totals: BillTotals;
  payments: PaidShare[];
  paidAmount: Decimal;
  /** What's left to pay (never negative). */
  balance: Decimal;
  unpaidOrderIds: string[];
  split: { parts: number; amount: Decimal } | null;
}

// A table's bill is the *visit*: every non-cancelled order of the party
// seated now, minus what's already been paid (waiter settlements and guest
// shares). Shared core of Module 5's manual payments, Module 6's guest
// checkout and Module 8's gateways.
@Injectable()
export class BillingService {
  constructor(private readonly prisma: PrismaService) {}

  async visit(
    restaurantId: string,
    tableId: string,
    db: Db = this.prisma,
  ): Promise<Visit> {
    const table = await db.restaurantTable.findFirst({
      where: { id: tableId, restaurantId },
      select: {
        id: true,
        label: true,
        status: true,
        seatingId: true,
        assignedWaiterId: true,
        assignedWaiter: { select: { firstName: true } },
        restaurant: {
          select: {
            currency: true,
            taxRatePercent: true,
            serviceChargePercent: true,
            tippingEnabled: true,
          },
        },
      },
    });
    if (!table) {
      throw AppException.notFound(
        ErrorCode.TABLE_NOT_FOUND,
        'Table not found.',
      );
    }

    // No seated party, no bill.
    const seatingId = table.seatingId;
    const [orders, payments, split] = seatingId
      ? await Promise.all([
          db.order.findMany({
            where: {
              tableId,
              restaurantId,
              seatingId,
              status: SALE_STATUS,
            },
            orderBy: { createdAt: 'asc' },
            select: billOrderSelect,
          }),
          db.payment.findMany({
            where: {
              tableId,
              restaurantId,
              seatingId,
              status: DbPaymentStatus.PAID,
            },
            orderBy: { createdAt: 'asc' },
            select: {
              id: true,
              amount: true,
              shareKind: true,
              guestSessionId: true,
              coveredOrderIds: true,
            },
          }),
          db.billSplit.findUnique({
            where: { seatingId },
            select: { parts: true, amount: true },
          }),
        ])
      : [[], [], null];

    const settings = table.restaurant;
    const subtotal = orders.reduce(
      (sum, o) => sum.add(o.subtotal),
      new Decimal(0),
    );
    const totals = billTotals(
      subtotal,
      settings.taxRatePercent,
      settings.serviceChargePercent,
    );
    const paidAmount = payments.reduce(
      (sum, p) => sum.add(p.amount),
      new Decimal(0),
    );
    const remaining = totals.total.sub(paidAmount);

    return {
      table: {
        id: table.id,
        label: table.label,
        status: table.status as TableStatus,
        seatingId,
        assignedWaiterId: table.assignedWaiterId,
        waiterFirstName: table.assignedWaiter?.firstName ?? null,
      },
      settings,
      orders,
      totals,
      payments,
      paidAmount,
      balance: remaining.gt(0) ? remaining : new Decimal(0),
      unpaidOrderIds: orders.filter((o) => !o.paidAt).map((o) => o.id),
      split,
    };
  }

  /** "Pay for my items": my unpaid orders plus their share of tax/service. */
  myItemsAmount(
    visit: Visit,
    guestSessionId: string,
  ): { amount: Decimal; orderIds: string[] } | null {
    const mine = visit.orders.filter(
      (o) => !o.paidAt && o.guestSessionId === guestSessionId,
    );
    if (!mine.length || visit.balance.lte(0)) return null;
    // Paying for everything that's left: charge the exact balance, so
    // per-order rounding can never leave a stray paisa behind.
    if (mine.length === visit.unpaidOrderIds.length) {
      return { amount: visit.balance, orderIds: mine.map((o) => o.id) };
    }
    const subtotal = mine.reduce(
      (sum, o) => sum.add(o.subtotal),
      new Decimal(0),
    );
    const { total } = billTotals(
      subtotal,
      visit.settings.taxRatePercent,
      visit.settings.serviceChargePercent,
    );
    return {
      amount: total.gt(visit.balance) ? visit.balance : total,
      orderIds: mine.map((o) => o.id),
    };
  }

  /** Staff view (waiter app). */
  async billFor(
    restaurantId: string,
    tableId: string,
    db: Db = this.prisma,
  ): Promise<{ bill: TableBill; visit: Visit }> {
    const visit = await this.visit(restaurantId, tableId, db);
    return { visit, bill: toTableBill(visit) };
  }
}

export function toBillOrders(
  visit: Visit,
  guestSessionId?: string,
): BillOrder[] {
  return visit.orders.map((o) => ({
    id: o.id,
    code: o.id.slice(-4).toUpperCase(),
    status: o.status as OrderStatus,
    source: o.source as OrderSource,
    createdAt: o.createdAt.toISOString(),
    subtotal: o.subtotal.toFixed(2),
    paid: !!o.paidAt,
    ...(guestSessionId !== undefined
      ? { mine: o.guestSessionId === guestSessionId }
      : {}),
    items: o.items.map((i) => ({
      name: i.menuItem.name,
      quantity: i.quantity,
      unitPrice: i.unitPrice.toFixed(2),
      lineTotal: i.unitPrice.mul(i.quantity).toFixed(2),
    })),
  }));
}

function toTableBill(visit: Visit): TableBill {
  const { totals, settings, table } = visit;
  return {
    table: { id: table.id, label: table.label, status: table.status },
    currency: settings.currency,
    tippingEnabled: settings.tippingEnabled,
    taxRatePercent: settings.taxRatePercent.toFixed(2),
    serviceChargePercent: settings.serviceChargePercent.toFixed(2),
    orders: toBillOrders(visit),
    // Unpaid food not yet at the table: serve it before settling.
    blockingOrderIds: visit.orders
      .filter((o) => !o.paidAt && o.status !== DbOrderStatus.SERVED)
      .map((o) => o.id),
    subtotal: totals.subtotal.toFixed(2),
    taxAmount: totals.taxAmount.toFixed(2),
    serviceCharge: totals.serviceCharge.toFixed(2),
    total: totals.total.toFixed(2),
    paidAmount: visit.paidAmount.toFixed(2),
    balance: visit.balance.toFixed(2),
  };
}
