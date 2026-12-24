import { Injectable } from '@nestjs/common';
import {
  OrderSource as DbOrderSource,
  Prisma,
  RestaurantTable,
} from '@prisma/client';
import {
  ErrorCode,
  GuestJwtPayload,
  OrderSource,
  OrderStatus,
  TableStatus,
  WaiterAssignedEvent,
  AuditCategory,
} from '@snapdine/types';
import { AppException } from '../../common/errors';
import { AuditService } from '../audit/audit.service';
import { orderRef } from '../audit/lib/refs';
import { PrismaService } from '../../prisma/prisma.service';
import { InventoryMenuSyncService } from '../inventory/inventory-menu-sync.service';
import { InventoryService } from '../inventory/inventory.service';
import { EventsService } from '../realtime/events.service';
import { AssignmentService } from '../tables/assignment.service';
import {
  TableActor,
  TableStatusService,
  TransitionResult,
} from '../tables/table-status.service';
import { CreateOrderDto, CreateOrderItemDto } from './dto/create-order.dto';

const orderWithItems = Prisma.validator<Prisma.OrderDefaultArgs>()({
  include: { items: true },
});
export type OrderWithItems = Prisma.OrderGetPayload<typeof orderWithItems>;

export type StaffActor = Extract<TableActor, { type: 'STAFF' }>;

// Two lines for the same dish become one line with the summed quantity, so
// the kitchen sees "2x Margherita" rather than two separate tickets.
function mergeLines(items: CreateOrderItemDto[]): CreateOrderItemDto[] {
  const merged = new Map<string, CreateOrderItemDto>();
  for (const item of items) {
    const existing = merged.get(item.menuItemId);
    if (!existing) {
      merged.set(item.menuItemId, { ...item });
      continue;
    }
    existing.quantity += item.quantity;
    existing.notes =
      [existing.notes, item.notes].filter(Boolean).join('; ') || undefined;
  }
  return [...merged.values()];
}

interface PlacementContext {
  restaurantId: string;
  source: OrderSource;
  guestSessionId?: string;
  createdByUserId?: string;
}

// Statuses from which a new order moves the table to ORDERED. Already
// ORDERED is a no-op; READY_TO_SERVE stays as it is, so a new order never
// hides food that is already waiting (serving returns it to ORDERED).
const ORDERABLE_FROM: readonly TableStatus[] = [
  TableStatus.OCCUPIED,
  TableStatus.NEEDS_BILL,
  TableStatus.ORDERED,
];

// One order pipeline, whoever keys the order in (Module 5): a guest via the
// QR menu or a waiter at the table produce identical rows, the identical
// `order.created` event and the identical KDS ticket — only `source` differs.
@Injectable()
export class OrdersService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly eventsService: EventsService,
    private readonly tableStatus: TableStatusService,
    private readonly assignment: AssignmentService,
    private readonly inventory: InventoryService,
    private readonly menuSync: InventoryMenuSyncService,
    private readonly audit: AuditService,
  ) {}

  async createFromGuestSession(
    guest: GuestJwtPayload,
    dto: CreateOrderDto,
  ): Promise<OrderWithItems> {
    return this.run(async (tx) => {
      // Re-checked at order time: the guest token lives for hours, and the
      // restaurant or table may have changed since the QR was scanned.
      const table = await this.loadTable(
        tx,
        guest.restaurantId,
        guest.tableId,
        'This table no longer exists. Please ask staff for help.',
      );
      // The token must belong to the party seated now — not a previous
      // party whose table has since been cleared.
      this.tableStatus.assertGuestSeating(table, guest);
      const placed = await this.place(tx, table, dto.items, {
        restaurantId: guest.restaurantId,
        source: OrderSource.QR_GUEST,
        guestSessionId: guest.sessionId,
      });
      await this.recordPlaced(tx, placed.order, table.label, false);
      return placed;
    });
  }

  /**
   * A waiter keys in an order for guests without a phone. A free table is
   * seated on the spot (same transaction), so "seat & order" is one tap.
   */
  async createManual(
    staff: StaffActor,
    restaurantId: string,
    dto: { tableId: string; items: CreateOrderItemDto[] },
  ): Promise<OrderWithItems> {
    return this.run(async (tx) => {
      let table = await this.loadTable(
        tx,
        restaurantId,
        dto.tableId,
        'Table not found.',
      );
      const pre: TransitionResult[] = [];
      const assignments: WaiterAssignedEvent[] = [];

      if (table.status === TableStatus.CLEANING) {
        throw AppException.conflict(
          ErrorCode.TABLE_NOT_SEATABLE,
          `Table ${table.label} is being cleaned. Mark it clean before taking an order.`,
          [
            {
              field: 'tableId',
              message: 'Table is being cleaned',
              status: table.status,
            },
          ],
        );
      }
      if (table.status === TableStatus.AVAILABLE) {
        // Seating runs the assignment hook itself.
        const seated = await this.tableStatus.transition(
          {
            restaurantId,
            tableId: table.id,
            to: TableStatus.OCCUPIED,
            actor: staff,
            expectedFrom: TableStatus.AVAILABLE,
          },
          tx,
        );
        pre.push(seated);
        table = { ...table, ...seated.table };
      } else {
        const assigned = await this.assignment.ensureOwner(
          tx,
          table,
          'MANUAL_ORDER',
        );
        if (assigned) assignments.push(assigned);
      }

      const placed = await this.place(tx, table, dto.items, {
        restaurantId,
        source: OrderSource.WAITER_MANUAL,
        createdByUserId: staff.userId,
      });
      await this.recordPlaced(tx, placed.order, table.label, true);
      return {
        ...placed,
        transitions: [...pre, ...placed.transitions],
        assignments,
      };
    });
  }

  /** Guest orders (CUSTOMER actor) and waiter-keyed ones, in the same tx. */
  private async recordPlaced(
    tx: Prisma.TransactionClient,
    order: OrderWithItems,
    tableLabel: string,
    manual: boolean,
  ): Promise<void> {
    await this.audit.record(
      {
        category: AuditCategory.ORDERS,
        action: manual ? 'orders.manual_order' : 'orders.order.created',
        restaurantId: order.restaurantId,
        entity: { type: 'Order', id: order.id, label: orderRef(order.id) },
        // Ids and amounts only: no guest personal details in the trail.
        metadata: {
          table: tableLabel,
          items: order.items.length,
          total: order.totalAmount.toString(),
        },
        vars: { entity: manual ? `Table ${tableLabel}` : orderRef(order.id) },
      },
      { db: tx },
    );
  }

  // --- Pipeline --------------------------------------------------------------------

  // Runs a placement in one transaction, then announces it — only after
  // commit, so a rolled-back order is never shown to kitchen or floor.
  private async run(
    work: (tx: Prisma.TransactionClient) => Promise<{
      order: OrderWithItems;
      transitions: TransitionResult[];
      assignments?: WaiterAssignedEvent[];
    }>,
  ): Promise<OrderWithItems> {
    const { order, transitions, assignments } =
      await this.prisma.$transaction(work);

    this.eventsService.emitOrderCreated({
      restaurantId: order.restaurantId,
      orderId: order.id,
      tableId: order.tableId,
      status: order.status as unknown as OrderStatus,
      source: order.source as unknown as OrderSource,
    });
    transitions.forEach((t) => this.tableStatus.emit(t));
    assignments?.forEach((e) => this.eventsService.emitWaiterAssigned(e));
    // Module 10: this order now reserves stock — open menus recount "Only N left".
    void this.menuSync
      .announceDishes(
        order.restaurantId,
        order.items.map((i) => i.menuItemId),
        { onlyTracked: true },
      )
      .catch(() => undefined);
    return order;
  }

  private async loadTable(
    tx: Prisma.TransactionClient,
    restaurantId: string,
    tableId: string,
    notFoundMessage: string,
  ): Promise<RestaurantTable> {
    const table = await tx.restaurantTable.findFirst({
      where: { id: tableId, restaurantId },
      include: { restaurant: { select: { isActive: true } } },
    });
    if (!table) {
      throw AppException.notFound(ErrorCode.TABLE_NOT_FOUND, notFoundMessage);
    }
    const { restaurant, ...row } = table;
    if (!restaurant.isActive) {
      throw AppException.forbidden(
        ErrorCode.RESTAURANT_INACTIVE,
        'This restaurant is not taking orders right now.',
      );
    }
    return row;
  }

  private async place(
    tx: Prisma.TransactionClient,
    table: RestaurantTable,
    items: CreateOrderItemDto[],
    context: PlacementContext,
  ): Promise<{ order: OrderWithItems; transitions: TransitionResult[] }> {
    const lines = mergeLines(items);
    const menuItems = await tx.menuItem.findMany({
      where: {
        id: { in: lines.map((line) => line.menuItemId) },
        restaurantId: context.restaurantId,
        archivedAt: null, // archived = no longer on the menu
      },
    });
    const menuById = new Map(menuItems.map((item) => [item.id, item]));

    const missing = lines.filter((line) => !menuById.has(line.menuItemId));
    if (missing.length) {
      throw AppException.unprocessable(
        ErrorCode.MENU_ITEM_NOT_FOUND,
        'Some items in this order are no longer on the menu.',
        missing.map((line) => ({
          field: 'items',
          menuItemId: line.menuItemId,
          message: 'Not on the menu',
        })),
      );
    }
    const unavailable = menuItems.filter((item) => !item.isAvailable);
    if (unavailable.length) {
      throw AppException.conflict(
        ErrorCode.MENU_ITEM_UNAVAILABLE,
        `Sorry, ${unavailable.map((i) => i.name).join(', ')} ${
          unavailable.length === 1 ? 'is' : 'are'
        } sold out right now.`,
        unavailable.map((item) => ({
          field: 'items',
          menuItemId: item.id,
          message: `${item.name} is unavailable`,
        })),
      );
    }

    // Module 10: enough stock for every tracked dish, after what orders still
    // waiting for the kitchen already hold? Locks those stock rows, so racing
    // orders for the last portions can't both succeed (409 INSUFFICIENT_STOCK).
    await this.inventory.assertCanFulfil(
      tx,
      context.restaurantId,
      lines.map((line) => ({
        menuItemId: line.menuItemId,
        quantity: line.quantity,
      })),
      menuItems,
    );

    // Prices are snapshotted from the DB (never trusted from the client)
    // and summed with Decimal — JS floats drift on currency (0.1 + 0.2).
    const orderItems = lines.map((line) => ({
      menuItemId: line.menuItemId,
      quantity: line.quantity,
      unitPrice: menuById.get(line.menuItemId)!.price,
      notes: line.notes,
    }));
    const subtotal = orderItems.reduce(
      (sum, item) => sum.add(item.unitPrice.mul(item.quantity)),
      new Prisma.Decimal(0),
    );

    const order = await tx.order.create({
      data: {
        restaurantId: context.restaurantId,
        tableId: table.id,
        guestSessionId: context.guestSessionId,
        seatingId: table.seatingId,
        source: context.source as unknown as DbOrderSource,
        createdByUserId: context.createdByUserId,
        subtotal,
        totalAmount: subtotal,
        items: { create: orderItems },
      },
      ...orderWithItems,
    });

    // Through the state machine, inside this transaction: if the order
    // insert rolls back, so does the status change and its log row.
    const transitions = ORDERABLE_FROM.includes(table.status as TableStatus)
      ? [
          await this.tableStatus.transition(
            {
              restaurantId: context.restaurantId,
              tableId: table.id,
              to: TableStatus.ORDERED,
              actor: { type: 'SYSTEM' },
            },
            tx,
          ),
        ]
      : [];
    return { order, transitions };
  }
}
