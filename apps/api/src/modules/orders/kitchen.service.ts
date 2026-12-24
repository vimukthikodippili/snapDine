import { Injectable } from '@nestjs/common';
import {
  OrderStatus as DbOrderStatus,
  Prisma,
  RejectionReason as DbRejectionReason,
} from '@prisma/client';
import {
  OrderSource,
  ErrorCode,
  IN_KITCHEN_STATUSES,
  KITCHEN_ACTIVE_STATUSES,
  KitchenQueue,
  KitchenTicket,
  MenuItemUpdatedEvent,
  OrderCookTimeSetEvent,
  OrderStatus,
  OrderStatusChangedEvent,
  OrderType,
  TableStatus,
  AuditCategory,
} from '@snapdine/types';
import { AppException } from '../../common/errors';
import { AuditService } from '../audit/audit.service';
import { orderRef } from '../audit/lib/refs';
import { PrismaService } from '../../prisma/prisma.service';
import { InventoryService } from '../inventory/inventory.service';
import { StockOutbox } from '../inventory/stock-outbox';
import { EventsService } from '../realtime/events.service';
import {
  TableActor,
  TableStatusService,
  TransitionResult,
} from '../tables/table-status.service';
import { RejectOrderDto } from './dto/kitchen.dto';
import { moveOrder, orderConflict, OrderRef } from './order-transitions';

const ticketSelect = {
  id: true,
  restaurantId: true,
  tableId: true,
  status: true,
  createdAt: true,
  statusChangedAt: true,
  acceptedAt: true,
  readyAt: true,
  cookMinutes: true,
  estimatedReadyAt: true,
  source: true,
  orderType: true,
  pickupToken: true,
  paidAt: true,
  table: { select: { id: true, label: true } },
  items: {
    orderBy: { id: 'asc' },
    select: {
      id: true,
      menuItemId: true,
      quantity: true,
      notes: true,
      modifiers: true,
      nameOverride: true,
      menuItem: {
        select: {
          name: true,
          isAvailable: true,
          archivedAt: true,
          isRetailProduct: true,
          isSystem: true,
        },
      },
    },
  },
} satisfies Prisma.OrderSelect;
type TicketRow = Prisma.OrderGetPayload<{ select: typeof ticketSelect }>;

function toTicket(row: TicketRow): KitchenTicket {
  return {
    id: row.id,
    code: row.id.slice(-4).toUpperCase(),
    status: row.status as OrderStatus,
    table: row.table,
    // Module 11: shelf products and quick-sale lines rung up with a meal
    // are handed over at the counter — the kitchen never sees them.
    items: row.items
      .filter((i) => !i.menuItem.isRetailProduct && !i.menuItem.isSystem)
      .map((i) => ({
        id: i.id,
        menuItemId: i.menuItemId,
        name: i.nameOverride ?? i.menuItem.name,
        quantity: i.quantity,
        notes: i.notes,
        modifiers: i.modifiers,
        isAvailable: i.menuItem.isAvailable && !i.menuItem.archivedAt,
      })),
    createdAt: row.createdAt.toISOString(),
    statusChangedAt: row.statusChangedAt.toISOString(),
    acceptedAt: row.acceptedAt?.toISOString() ?? null,
    readyAt: row.readyAt?.toISOString() ?? null,
    cookMinutes: row.cookMinutes,
    estimatedReadyAt: row.estimatedReadyAt?.toISOString() ?? null,
    source: row.source as OrderSource,
    orderType: row.orderType as OrderType,
    pickupToken: row.pickupToken,
    paid: !!row.paidAt,
  };
}

// Everything to announce once a kitchen transaction has committed.
interface Outbox {
  orders: OrderStatusChangedEvent[];
  cookTime?: OrderCookTimeSetEvent;
  tables: TransitionResult[];
  menu: MenuItemUpdatedEvent[];
  /** Module 10: stock taken / put back, announced after commit. */
  stock: StockOutbox;
}

const actorId = (actor: TableActor) =>
  actor.type === 'STAFF' ? actor.userId : null;

const minutesFrom = (start: Date, minutes: number) =>
  new Date(start.getTime() + minutes * 60_000);

// The kitchen side of the order lifecycle. Each action is one transaction:
// order move (compare-and-set + audit row), any menu change and the table
// change it implies commit together; events go out only after commit, so a
// rolled-back action is never announced to the floor or the guest.
@Injectable()
export class KitchenService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly events: EventsService,
    private readonly tableStatus: TableStatusService,
    private readonly inventory: InventoryService,
    private readonly audit: AuditService,
  ) {}

  async queue(restaurantId: string): Promise<KitchenQueue> {
    const rows = await this.prisma.order.findMany({
      where: {
        restaurantId,
        status: { in: KITCHEN_ACTIVE_STATUSES as unknown as DbOrderStatus[] },
      },
      orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
      select: ticketSelect,
    });
    return {
      tickets: rows.map(toTicket),
      serverTime: new Date().toISOString(),
    };
  }

  async ticket(restaurantId: string, orderId: string): Promise<KitchenTicket> {
    const row = await this.prisma.order.findFirst({
      where: { id: orderId, restaurantId },
      select: ticketSelect,
    });
    if (!row) throw this.notFound();
    return toTicket(row);
  }

  // Accept = start cooking: PLACED → ACCEPTED → PREPARING (both logged),
  // with the estimate that starts the guest's countdown.
  async accept(
    actor: TableActor,
    restaurantId: string,
    orderId: string,
    cookMinutes: number,
  ): Promise<KitchenTicket> {
    const outbox: Outbox = {
      orders: [],
      tables: [],
      menu: [],
      stock: new StockOutbox(),
    };
    await this.prisma.$transaction(async (tx) => {
      const order = await this.load(tx, restaurantId, orderId);
      if (order.status !== OrderStatus.PLACED)
        throw orderConflict(order.status);
      const now = new Date();
      const estimatedReadyAt = minutesFrom(now, cookMinutes);

      const accepted = await moveOrder(tx, order, OrderStatus.ACCEPTED, actor, {
        changedAt: now,
        data: { acceptedAt: now, cookMinutes, estimatedReadyAt },
      });
      const preparing = await moveOrder(
        tx,
        { ...order, status: OrderStatus.ACCEPTED },
        OrderStatus.PREPARING,
        actor,
        {
          changedAt: now,
          event: { estimatedReadyAt: estimatedReadyAt.toISOString() },
        },
      );
      // One announcement for the whole accept action.
      outbox.orders.push({
        ...preparing,
        previousStatus: accepted.previousStatus,
      });
      outbox.cookTime = this.cookTimeEvent(
        order,
        cookMinutes,
        estimatedReadyAt,
        now,
      );
      // Module 10: the reservation becomes a real deduction (once per order).
      await this.inventory.deductForOrder(
        tx,
        restaurantId,
        order.id,
        actorId(actor),
        outbox.stock,
      );
      await this.audit.record(
        {
          category: AuditCategory.ORDERS,
          action: 'orders.order.accepted',
          restaurantId,
          entity: { type: 'Order', id: order.id, label: orderRef(order.id) },
          changes: {
            status: { from: order.status, to: OrderStatus.PREPARING },
          },
          metadata: { cookMinutes },
        },
        { db: tx },
      );
    });
    this.flush(outbox);
    return this.ticket(restaurantId, orderId);
  }

  // Re-estimate while cooking ("running late +5"). Restarts the countdown
  // from now — the guest sees the new remaining time, not a jump.
  async setCookTime(
    restaurantId: string,
    orderId: string,
    minutes: number,
  ): Promise<KitchenTicket> {
    const order = await this.load(this.prisma, restaurantId, orderId);
    if (
      order.status !== OrderStatus.ACCEPTED &&
      order.status !== OrderStatus.PREPARING
    ) {
      throw AppException.conflict(
        ErrorCode.ORDER_TRANSITION_INVALID,
        'Cook time can only be changed while the order is cooking.',
        [{ field: 'status', message: 'Not cooking', current: order.status }],
      );
    }
    const now = new Date();
    const estimatedReadyAt = minutesFrom(now, minutes);
    const { count } = await this.prisma.order.updateMany({
      where: { id: order.id, restaurantId, status: order.status },
      data: { cookMinutes: minutes, estimatedReadyAt },
    });
    if (count === 0) throw orderConflict(undefined);
    this.events.emitOrderCookTimeSet(
      this.cookTimeEvent(order, minutes, estimatedReadyAt, now),
    );
    return this.ticket(restaurantId, orderId);
  }

  async reject(
    actor: TableActor,
    restaurantId: string,
    orderId: string,
    dto: RejectOrderDto,
  ): Promise<KitchenTicket> {
    const outbox: Outbox = {
      orders: [],
      tables: [],
      menu: [],
      stock: new StockOutbox(),
    };
    await this.prisma.$transaction(async (tx) => {
      const order = await this.load(tx, restaurantId, orderId);
      const soldOut = dto.soldOutItemIds ?? [];
      if (soldOut.length) {
        const onOrder = await tx.orderItem.findMany({
          where: { orderId: order.id, menuItemId: { in: soldOut } },
          select: { menuItemId: true },
        });
        const found = new Set(onOrder.map((i) => i.menuItemId));
        const stray = soldOut.filter((id) => !found.has(id));
        if (stray.length) {
          throw AppException.unprocessable(
            ErrorCode.ORDER_ITEM_MISMATCH,
            'Only items on this order can be marked sold out here.',
            stray.map((menuItemId) => ({
              field: 'soldOutItemIds',
              menuItemId,
              message: 'Not on this order',
            })),
          );
        }
      }

      const now = new Date();
      outbox.orders.push(
        await moveOrder(tx, order, OrderStatus.CANCELLED, actor, {
          changedAt: now,
          data: {
            cancelledAt: now,
            rejectionReason: dto.reason as DbRejectionReason,
            rejectionNote: dto.note || null,
          },
          event: {
            rejectionReason: dto.reason,
            ...(dto.note ? { rejectionNote: dto.note } : {}),
          },
        }),
      );

      // Module 10: put back anything the kitchen already took for it, and
      // let the menus recount (a rejected order no longer reserves stock).
      await this.inventory.reverseForOrder(
        tx,
        restaurantId,
        order.id,
        actorId(actor),
        outbox.stock,
      );
      const lines = await tx.orderItem.findMany({
        where: { orderId: order.id },
        select: { menuItemId: true },
      });
      lines.forEach((l) => outbox.stock.touchDish(restaurantId, l.menuItemId));
      await this.audit.record(
        {
          category: AuditCategory.ORDERS,
          action: 'orders.order.rejected',
          restaurantId,
          entity: { type: 'Order', id: order.id, label: orderRef(order.id) },
          // The kitchen picks a reason (and may add a note): always captured.
          reason: [dto.reason.toLowerCase().replace(/_/g, ' '), dto.note]
            .filter(Boolean)
            .join(' — '),
          changes: {
            status: { from: order.status, to: OrderStatus.CANCELLED },
          },
          metadata: soldOut.length ? { markedSoldOut: soldOut } : null,
        },
        { db: tx },
      );

      if (soldOut.length) {
        // A person marked these sold out: the system never switches them back on.
        await tx.menuItem.updateMany({
          where: { id: { in: soldOut }, restaurantId },
          data: { isAvailable: false, unavailableReason: 'MANUAL' },
        });
        outbox.menu = soldOut.map((menuItemId) => ({
          restaurantId,
          menuItemId,
          isAvailable: false,
          visible: false,
        }));
      }

      // Nothing left in the kitchen for this table → it's back to just
      // "guests seated".
      if (order.tableId && !(await this.hasInKitchen(tx, order.tableId))) {
        const table = await tx.restaurantTable.findUnique({
          where: { id: order.tableId },
          select: { status: true },
        });
        if (table?.status === TableStatus.ORDERED) {
          outbox.tables.push(
            await this.tableStatus.transition(
              {
                restaurantId,
                tableId: order.tableId,
                to: TableStatus.OCCUPIED,
                actor: { type: 'SYSTEM' },
                reason: 'Order rejected by the kitchen',
              },
              tx,
            ),
          );
        }
      }
    });
    this.flush(outbox);
    return this.ticket(restaurantId, orderId);
  }

  // Ready, or Recall (READY → PREPARING). `expected` is what the tablet
  // showed — if another screen moved the order first, this fails safely.
  async setStatus(
    actor: TableActor,
    restaurantId: string,
    orderId: string,
    to: OrderStatus.PREPARING | OrderStatus.READY,
    expected: OrderStatus,
  ): Promise<KitchenTicket> {
    const outbox: Outbox = {
      orders: [],
      tables: [],
      menu: [],
      stock: new StockOutbox(),
    };
    await this.prisma.$transaction(async (tx) => {
      const order = await this.load(tx, restaurantId, orderId);
      if (order.status !== expected) throw orderConflict(order.status);
      const now = new Date();

      if (to === OrderStatus.READY) {
        outbox.orders.push(
          await moveOrder(tx, order, OrderStatus.READY, actor, {
            changedAt: now,
            data: { readyAt: now },
          }),
        );
        // Food is waiting: light the table up on every floor view.
        if (order.tableId) {
          const table = await tx.restaurantTable.findUnique({
            where: { id: order.tableId },
            select: { status: true },
          });
          if (table?.status === TableStatus.ORDERED) {
            outbox.tables.push(
              await this.tableStatus.transition(
                {
                  restaurantId,
                  tableId: order.tableId,
                  to: TableStatus.READY_TO_SERVE,
                  actor: { type: 'SYSTEM' },
                },
                tx,
              ),
            );
          }
        }
        return;
      }

      // Recall: back to cooking. If no other food is waiting at the table,
      // the table goes back to ORDERED too.
      outbox.orders.push(
        await moveOrder(tx, order, OrderStatus.PREPARING, actor, {
          changedAt: now,
          data: { readyAt: null },
        }),
      );
      if (order.tableId) {
        const [table, otherReady] = await Promise.all([
          tx.restaurantTable.findUnique({
            where: { id: order.tableId },
            select: { status: true },
          }),
          tx.order.count({
            where: { tableId: order.tableId, status: DbOrderStatus.READY },
          }),
        ]);
        if (table?.status === TableStatus.READY_TO_SERVE && otherReady === 0) {
          outbox.tables.push(
            await this.tableStatus.transition(
              {
                restaurantId,
                tableId: order.tableId,
                to: TableStatus.ORDERED,
                actor: { type: 'SYSTEM' },
                reason: 'Order recalled by the kitchen',
              },
              tx,
            ),
          );
        }
      }
    });
    this.flush(outbox);
    return this.ticket(restaurantId, orderId);
  }

  // --- helpers --------------------------------------------------------------------

  private async load(
    db: Prisma.TransactionClient | PrismaService,
    restaurantId: string,
    orderId: string,
  ): Promise<OrderRef> {
    const order = await db.order.findFirst({
      where: { id: orderId, restaurantId },
      select: { id: true, restaurantId: true, tableId: true, status: true },
    });
    if (!order) throw this.notFound();
    return order;
  }

  private hasInKitchen(db: Prisma.TransactionClient, tableId: string) {
    return db.order
      .count({
        where: {
          tableId,
          status: { in: IN_KITCHEN_STATUSES as unknown as DbOrderStatus[] },
        },
      })
      .then((n) => n > 0);
  }

  private cookTimeEvent(
    order: OrderRef,
    cookMinutes: number,
    estimatedReadyAt: Date,
    now: Date,
  ): OrderCookTimeSetEvent {
    return {
      restaurantId: order.restaurantId,
      orderId: order.id,
      tableId: order.tableId,
      cookMinutes,
      estimatedReadyAt: estimatedReadyAt.toISOString(),
      serverTime: now.toISOString(),
    };
  }

  private flush(outbox: Outbox) {
    outbox.orders.forEach((e) => this.events.emitOrderStatusChanged(e));
    if (outbox.cookTime) this.events.emitOrderCookTimeSet(outbox.cookTime);
    outbox.menu.forEach((e) => this.events.emitMenuItemUpdated(e));
    outbox.tables.forEach((r) => this.tableStatus.emit(r));
    void this.inventory.flush(outbox.stock);
  }

  private notFound() {
    return AppException.notFound(ErrorCode.ORDER_NOT_FOUND, 'Order not found.');
  }
}
