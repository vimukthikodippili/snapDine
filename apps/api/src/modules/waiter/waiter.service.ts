import { Injectable } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import {
  EarningsRange,
  ErrorCode,
  MyTablesResponse,
  needsAttention,
  OrderStatus,
  PaymentMethod,
  PaymentSource,
  TableStatus,
  WaiterEarnings,
} from '@snapdine/types';
import { AppException } from '../../common/errors';
import { PrismaService } from '../../prisma/prisma.service';
import { moveOrder } from '../orders/order-transitions';
import { billIfPaid } from '../payments/settlement';
import { StaffActor } from '../orders/orders.service';
import { EventsService } from '../realtime/events.service';
import { addDays, localDate } from '../reports/local-date';
import { TableStatusService } from '../tables/table-status.service';
import { TablesService } from '../tables/tables.service';
import { ShiftService } from './shift.service';

const RANGE_DAYS: Record<EarningsRange, number> = {
  today: 1,
  week: 7,
  month: 30,
};

@Injectable()
export class WaiterService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly tables: TablesService,
    private readonly tableStatus: TableStatusService,
    private readonly shifts: ShiftService,
    private readonly events: EventsService,
  ) {}

  async myTables(
    restaurantId: string,
    userId: string,
  ): Promise<MyTablesResponse> {
    const [floor, shift] = await Promise.all([
      this.tables.getFloor(restaurantId),
      this.shifts.state(restaurantId, userId),
    ]);
    const tables = floor.filter((t) => t.assignedWaiter?.id === userId);
    return {
      shift,
      tables,
      attentionCount: tables.filter(needsAttention).length,
    };
  }

  /**
   * Serve one ready order. If it was the last food waiting at the table, the
   * table itself is marked served (READY_TO_SERVE → OCCUPIED, or straight
   * back to ORDERED when more is still cooking) — the same path as the
   * floor's "Mark served".
   */
  async serve(staff: StaffActor, restaurantId: string, orderId: string) {
    const order = await this.prisma.order.findFirst({
      where: { id: orderId, restaurantId },
      select: { id: true, restaurantId: true, tableId: true, status: true },
    });
    if (!order) {
      throw AppException.notFound(
        ErrorCode.ORDER_NOT_FOUND,
        'Order not found.',
      );
    }

    const { table, orderEvent } = await this.prisma.$transaction(async (tx) => {
      const otherReady = order.tableId
        ? await tx.order.count({
            where: {
              tableId: order.tableId,
              status: OrderStatus.READY,
              id: { not: order.id },
            },
          })
        : 0;
      const tableRow = order.tableId
        ? await tx.restaurantTable.findUnique({
            where: { id: order.tableId },
            select: { status: true },
          })
        : null;

      if (
        order.status === OrderStatus.READY &&
        otherReady === 0 &&
        tableRow?.status === TableStatus.READY_TO_SERVE
      ) {
        // The table transition serves the order (and chains to ORDERED if
        // more food is cooking), all logged.
        const result = await this.tableStatus.transition(
          {
            restaurantId,
            tableId: order.tableId!,
            to: TableStatus.OCCUPIED,
            actor: staff,
            expectedFrom: TableStatus.READY_TO_SERVE,
          },
          tx,
        );
        return { table: result, orderEvent: null };
      }
      const event = await moveOrder(
        tx,
        order as {
          id: string;
          restaurantId: string;
          tableId: string | null;
          status: OrderStatus;
        },
        OrderStatus.SERVED,
        staff,
        { data: { servedAt: new Date() } },
      );
      // Paid for from a guest's phone before it arrived: now it's billed.
      const billed = await billIfPaid(tx, order, new Date());
      return { table: null, orderEvent: [event, ...(billed ? [billed] : [])] };
    });

    if (table) this.tableStatus.emit(table);
    orderEvent?.forEach((e) => this.events.emitOrderStatusChanged(e));
    return { id: order.id, status: OrderStatus.SERVED };
  }

  async earnings(
    restaurantId: string,
    userId: string,
    range: EarningsRange,
  ): Promise<WaiterEarnings> {
    const restaurant = await this.prisma.restaurant.findUniqueOrThrow({
      where: { id: restaurantId },
      select: { timezone: true, currency: true },
    });
    const tz = restaurant.timezone;
    const to = localDate(tz);
    const from = addDays(to, -(RANGE_DAYS[range] - 1));
    // Tip rows store UTC; group them by the restaurant's own calendar day.
    const localDay = Prisma.sql`to_char(("createdAt" AT TIME ZONE 'UTC') AT TIME ZONE ${tz}, 'YYYY-MM-DD')`;
    const inRange = Prisma.sql`"restaurantId" = ${restaurantId} AND "recipientUserId" = ${userId}
      AND ${localDay} BETWEEN ${from} AND ${to}`;

    const [byMethod, byDay, recent] = await Promise.all([
      this.prisma.$queryRaw<
        Array<{
          source: string;
          method: string | null;
          total: Prisma.Decimal;
          n: bigint;
        }>
      >`
        SELECT "source"::text AS source, "method"::text AS method, SUM("amount") AS total, COUNT(*) AS n
        FROM "Tip" WHERE ${inRange} GROUP BY 1, 2`,
      this.prisma.$queryRaw<
        Array<{ day: string; total: Prisma.Decimal; n: bigint }>
      >`
        SELECT ${localDay} AS day, SUM("amount") AS total, COUNT(*) AS n
        FROM "Tip" WHERE ${inRange} GROUP BY 1 ORDER BY 1`,
      this.prisma.tip.findMany({
        where: {
          restaurantId,
          recipientUserId: userId,
          createdAt: {
            gte: new Date(
              Date.now() - RANGE_DAYS[range] * 86_400_000 - 86_400_000,
            ),
          },
        },
        orderBy: { createdAt: 'desc' },
        take: 10,
        select: {
          id: true,
          amount: true,
          method: true,
          source: true,
          createdAt: true,
          order: { select: { table: { select: { label: true } } } },
        },
      }),
    ]);

    const zero = new Prisma.Decimal(0);
    const sum = (pred: (r: (typeof byMethod)[number]) => boolean) =>
      byMethod.filter(pred).reduce((s, r) => s.add(r.total), zero);
    const total = sum(() => true);
    const manual = (m: PaymentMethod) => (r: (typeof byMethod)[number]) =>
      r.source === 'WAITER_MANUAL' && r.method === m;

    // Every day in the range, including the ones without tips (no gaps in the chart).
    const dayMap = new Map(byDay.map((d) => [d.day, d]));
    const days = Array.from({ length: RANGE_DAYS[range] }, (_, i) => {
      const date = addDays(from, i);
      const row = dayMap.get(date);
      return {
        date,
        total: (row?.total ?? zero).toFixed(2),
        count: Number(row?.n ?? 0),
      };
    });

    return {
      range,
      currency: restaurant.currency,
      from,
      to,
      total: total.toFixed(2),
      cash: sum(manual(PaymentMethod.CASH)).toFixed(2),
      card: sum(manual(PaymentMethod.CARD)).toFixed(2),
      online: sum((r) => r.source === 'ONLINE').toFixed(2),
      tipCount: byMethod.reduce((n, r) => n + Number(r.n), 0),
      days,
      recent: recent
        .filter((t) => localDate(tz, t.createdAt) >= from)
        .map((t) => ({
          id: t.id,
          amount: t.amount.toFixed(2),
          method: (t.method as unknown as PaymentMethod) ?? null,
          source: t.source as unknown as PaymentSource,
          tableLabel: t.order.table?.label ?? null,
          createdAt: t.createdAt.toISOString(),
        })),
    };
  }
}
