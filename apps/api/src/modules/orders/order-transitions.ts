import {
  OrderStatus as DbOrderStatus,
  Prisma,
  TableActorType,
} from '@prisma/client';
import {
  ErrorCode,
  findOrderTransition,
  ORDER_TRANSITIONS,
  OrderStatus,
  OrderStatusChangedEvent,
  TransitionActor,
} from '@snapdine/types';
import { AppException } from '../../common/errors';
import type { TableActor } from '../tables/table-status.service';

type Db = Pick<Prisma.TransactionClient, 'order' | 'orderStatusLog'>;

export interface OrderRef {
  id: string;
  restaurantId: string;
  tableId: string | null;
  status: OrderStatus | DbOrderStatus;
}

const STATUS_LABELS: Record<OrderStatus, string> = {
  PLACED: 'New',
  ACCEPTED: 'Accepted',
  PREPARING: 'Cooking',
  READY: 'Ready',
  SERVED: 'Served',
  BILLED: 'Paid',
  CANCELLED: 'Cancelled',
  DRAFT: 'Open sale',
  HELD: 'On hold',
  PENDING_PAYMENT: 'Waiting for payment',
  EXPIRED: 'Expired',
};
export const orderStatusLabel = (s: OrderStatus) => STATUS_LABELS[s];

const actorKey = (actor: TableActor): TransitionActor =>
  actor.type === 'STAFF' ? actor.role : actor.type;

export function orderConflict(
  current: OrderStatus | DbOrderStatus | undefined,
) {
  return AppException.conflict(
    ErrorCode.ORDER_STATUS_CONFLICT,
    current
      ? `This order was just updated on another screen and is now ${orderStatusLabel(current as OrderStatus)}.`
      : 'This order was just updated on another screen.',
    current
      ? [{ field: 'status', message: 'Current status', current }]
      : undefined,
  );
}

// Validates a move against the shared state machine (@snapdine/types
// ORDER_TRANSITIONS) and the actor's role.
export function assertOrderTransition(
  from: OrderStatus,
  to: OrderStatus,
  actor: TableActor,
): void {
  const rule = findOrderTransition(from, to);
  if (!rule) {
    const allowed = ORDER_TRANSITIONS[from].map((r) => r.to);
    throw AppException.conflict(
      ErrorCode.ORDER_TRANSITION_INVALID,
      `An order can't go from ${orderStatusLabel(from)} to ${orderStatusLabel(to)}.`,
      [
        {
          field: 'status',
          message: 'Not allowed from the current status',
          from,
          allowed,
        },
      ],
    );
  }
  if (!rule.by.includes(actorKey(actor))) {
    throw AppException.forbidden(
      ErrorCode.AUTH_FORBIDDEN_ROLE,
      `Your role can't move an order to ${orderStatusLabel(to)}.`,
    );
  }
}

// The single primitive that changes Order.status: compare-and-set on the
// status the caller read (so two kitchen tablets can't both win), plus an
// audit row, in the caller's transaction. Returns the event; the caller
// emits it after commit.
export async function moveOrder(
  db: Db,
  order: OrderRef,
  to: OrderStatus,
  actor: TableActor,
  options: {
    data?: Prisma.OrderUncheckedUpdateManyInput;
    changedAt?: Date;
    event?: Partial<OrderStatusChangedEvent>;
    /** Skip validation for moves the system makes on the actor's behalf. */
    trusted?: boolean;
  } = {},
): Promise<OrderStatusChangedEvent> {
  const from = order.status as OrderStatus;
  if (!options.trusted) assertOrderTransition(from, to, actor);
  const changedAt = options.changedAt ?? new Date();

  const { count } = await db.order.updateMany({
    where: { id: order.id, restaurantId: order.restaurantId, status: from },
    data: { status: to, statusChangedAt: changedAt, ...options.data },
  });
  if (count === 0) {
    const current = await db.order.findUnique({
      where: { id: order.id },
      select: { status: true },
    });
    throw orderConflict(current?.status);
  }

  await db.orderStatusLog.create({
    data: {
      restaurantId: order.restaurantId,
      orderId: order.id,
      fromStatus: from,
      toStatus: to,
      actorType: actor.type as TableActorType,
      actorUserId: actor.type === 'STAFF' ? actor.userId : null,
      createdAt: changedAt,
    },
  });

  return {
    restaurantId: order.restaurantId,
    orderId: order.id,
    tableId: order.tableId,
    status: to,
    previousStatus: from,
    changedAt: changedAt.toISOString(),
    ...options.event,
  };
}
