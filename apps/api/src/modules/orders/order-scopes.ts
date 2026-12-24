import { OrderStatus as DbOrderStatus, Prisma } from '@prisma/client';
import { NON_SALE_STATUSES, PRE_SALE_STATUSES } from '@snapdine/types';

// Module 11 added register sales that exist before they are paid (DRAFT,
// HELD, PENDING_PAYMENT) or that lapsed (EXPIRED). They are not orders yet:
// no bill, report, review or table count may include them. Use these instead
// of `status: { not: 'CANCELLED' }`.

/** Real orders, cancelled ones excluded. */
export const SALE_STATUS: Prisma.EnumOrderStatusFilter = {
  notIn: NON_SALE_STATUSES as unknown as DbOrderStatus[],
};

/** Every order that exists for the kitchen / floor / history (incl. cancelled). */
export const NOT_PRE_SALE: Prisma.EnumOrderStatusFilter = {
  notIn: PRE_SALE_STATUSES as unknown as DbOrderStatus[],
};

/** SQL: `<alias>."status"` is a real, non-cancelled order. */
export function saleStatusSql(alias: string): Prisma.Sql {
  return Prisma.sql`${Prisma.raw(`${alias}."status"`)} NOT IN (${Prisma.join(
    NON_SALE_STATUSES.map((s) => Prisma.sql`${s}::"OrderStatus"`),
  )})`;
}
