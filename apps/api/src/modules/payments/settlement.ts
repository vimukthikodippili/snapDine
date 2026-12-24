import { OrderStatus as DbOrderStatus, Prisma } from '@prisma/client';
import { OrderStatus, OrderStatusChangedEvent } from '@snapdine/types';
import { moveOrder } from '../orders/order-transitions';
import type { Visit } from './billing.service';

/**
 * Marks orders of a visit as paid. Served orders become BILLED (logged);
 * orders still in the kitchen just get paidAt — they become BILLED when
 * they're served (see `billIfPaid`). Returns the events to emit after commit.
 */
export async function markOrdersPaid(
  tx: Prisma.TransactionClient,
  visit: Visit,
  orderIds: string[],
  paidAt: Date,
): Promise<OrderStatusChangedEvent[]> {
  const events: OrderStatusChangedEvent[] = [];
  const restaurantId = await restaurantOf(tx, visit.table.id);
  for (const order of visit.orders.filter((o) => orderIds.includes(o.id))) {
    if (order.status === DbOrderStatus.SERVED) {
      events.push(
        await moveOrder(
          tx,
          {
            id: order.id,
            restaurantId,
            tableId: visit.table.id,
            status: OrderStatus.SERVED,
          },
          OrderStatus.BILLED,
          { type: 'SYSTEM' },
          { changedAt: paidAt, data: { paidAt: order.paidAt ?? paidAt } },
        ),
      );
    } else if (!order.paidAt) {
      await tx.order.update({ where: { id: order.id }, data: { paidAt } });
    }
  }
  return events;
}

/**
 * An order paid for before it reached the table moves straight on to
 * BILLED once it's served. Call right after moving an order to SERVED.
 */
export async function billIfPaid(
  db: Prisma.TransactionClient,
  order: { id: string; restaurantId: string; tableId: string | null },
  changedAt: Date,
): Promise<OrderStatusChangedEvent | null> {
  const row = await db.order.findUnique({
    where: { id: order.id },
    select: { paidAt: true, status: true },
  });
  if (!row?.paidAt || row.status !== DbOrderStatus.SERVED) return null;
  return moveOrder(
    db,
    { ...order, status: OrderStatus.SERVED },
    OrderStatus.BILLED,
    { type: 'SYSTEM' },
    { changedAt },
  );
}

async function restaurantOf(tx: Prisma.TransactionClient, tableId: string) {
  const table = await tx.restaurantTable.findUniqueOrThrow({
    where: { id: tableId },
    select: { restaurantId: true },
  });
  return table.restaurantId;
}
