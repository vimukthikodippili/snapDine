import { Injectable } from '@nestjs/common';
import {
  OrderStatus,
  Prisma,
  RestaurantTable,
  TableCallStatus,
  UserRole,
} from '@prisma/client';
import {
  ErrorCode,
  FloorTable,
  TableCallReason,
  TableCallStatus as SharedCallStatus,
  TableStatus,
  TableStatusLogEntry,
  AuditCategory,
} from '@snapdine/types';
import { AppException } from '../../common/errors';
import { PrismaService } from '../../prisma/prisma.service';
import { AuditService } from '../audit/audit.service';
import { EventsService } from '../realtime/events.service';
import { PlanLimitsService } from '../billing/access/plan-limits.service';
import { CreateTableDto } from './dto/create-table.dto';
import { UpdateTableDto } from './dto/update-table.dto';
import { GeneratedTableQr, QrImageFormat, QrService } from './qr.service';
import { displayName } from './table-status.service';
import { SALE_STATUS } from '../orders/order-scopes';

// Orders the kitchen/floor still has work for. BILLED and CANCELLED are done;
// SERVED is delivered but not yet paid, so it still counts for "view order".
const OPEN_ORDER_STATUSES: OrderStatus[] = [
  OrderStatus.PLACED,
  OrderStatus.ACCEPTED,
  OrderStatus.PREPARING,
  OrderStatus.READY,
];

const floorInclude = Prisma.validator<Prisma.RestaurantTableInclude>()({
  assignedWaiter: {
    select: { id: true, firstName: true, lastName: true, email: true },
  },
  _count: {
    select: { orders: { where: { status: { in: OPEN_ORDER_STATUSES } } } },
  },
  // Module 6: an unresolved "Call waiter" shows as a bell on the tile.
  calls: {
    where: {
      status: { in: [TableCallStatus.OPEN, TableCallStatus.ACKNOWLEDGED] },
    },
    orderBy: { createdAt: 'desc' },
    take: 1,
    select: { id: true, reason: true, status: true, createdAt: true },
  },
});
type FloorRow = Prisma.RestaurantTableGetPayload<{
  include: typeof floorInclude;
}>;

// Public shape of a table for every staff screen. Never exposes qrToken
// (a bearer credential) or seatingId (guest-session correlation).
function toFloorTable(row: FloorRow, settled = false): FloorTable {
  return {
    id: row.id,
    label: row.label,
    capacity: row.capacity,
    section: row.section,
    sortOrder: row.sortOrder,
    status: row.status as TableStatus,
    statusChangedAt: row.statusChangedAt.toISOString(),
    qrIssuedAt: row.qrIssuedAt?.toISOString() ?? null,
    assignedWaiter: row.assignedWaiter
      ? { id: row.assignedWaiter.id, name: displayName(row.assignedWaiter) }
      : null,
    activeOrderCount: row._count.orders,
    billSettled: settled,
    openCall: row.calls[0]
      ? {
          id: row.calls[0].id,
          reason: row.calls[0].reason as unknown as TableCallReason,
          status: row.calls[0].status as unknown as SharedCallStatus,
          createdAt: row.calls[0].createdAt.toISOString(),
        }
      : null,
  };
}

@Injectable()
export class TablesService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly qrService: QrService,
    private readonly events: EventsService,
    private readonly planLimits: PlanLimitsService,
    private readonly audit: AuditService,
  ) {}

  // Every new table is printable immediately: its QR code is issued in the
  // same transaction, so there's never a table without a scannable code.
  async create(restaurantId: string, dto: CreateTableDto): Promise<FloorTable> {
    const row = await this.prisma.$transaction(async (tx) => {
      // Serialise concurrent creates so two admins can't both take the last
      // slot of the plan.
      const [r] = await tx.$queryRaw<Array<{ tablesEnabled: boolean }>>`
        SELECT "tablesEnabled" FROM "Restaurant" WHERE id = ${restaurantId} FOR UPDATE`;
      if (r && !r.tablesEnabled) {
        throw AppException.conflict(
          ErrorCode.FEATURE_DISABLED,
          'Tables are switched off for this business. Turn them on in Settings → Business first.',
        );
      }
      await this.planLimits.assertCanAdd(restaurantId, 'tables', tx);
      const created = await tx.restaurantTable.create({
        data: {
          restaurantId,
          label: dto.label,
          capacity: dto.capacity,
          section: dto.section || null,
        },
      });
      await this.qrService.issueToken(created, tx);
      await this.audit.change(tx, {
        model: 'RestaurantTable',
        before: null,
        after: created,
      });
      return tx.restaurantTable.findUniqueOrThrow({
        where: { id: created.id },
        include: floorInclude,
      });
    });
    const [table] = await this.toFloor([row]);
    this.events.emitTableUpdated({ restaurantId, table });
    return table;
  }

  async getFloor(restaurantId: string): Promise<FloorTable[]> {
    const rows = await this.prisma.restaurantTable.findMany({
      where: { restaurantId },
      include: floorInclude,
      orderBy: [{ section: 'asc' }, { sortOrder: 'asc' }, { label: 'asc' }],
    });
    return this.toFloor(rows);
  }

  async getFloorTable(
    restaurantId: string,
    tableId: string,
  ): Promise<FloorTable> {
    const row = await this.prisma.restaurantTable.findFirst({
      where: { id: tableId, restaurantId },
      include: floorInclude,
    });
    if (!row) throw this.notFound();
    return (await this.toFloor([row]))[0]!;
  }

  // Tenant-scoped lookup: restaurantId always comes from the authenticated
  // user (@CurrentTenant()). Another restaurant's table is reported as
  // "not found" rather than "forbidden", so ids can't be probed across
  // tenants.
  async findOneScoped(
    restaurantId: string,
    tableId: string,
  ): Promise<RestaurantTable> {
    const table = await this.prisma.restaurantTable.findFirst({
      where: { id: tableId, restaurantId },
    });
    if (!table) throw this.notFound();
    return table;
  }

  // Edits non-status attributes. Status is deliberately absent from the DTO:
  // it only changes through TableStatusService.
  async update(
    restaurantId: string,
    tableId: string,
    dto: UpdateTableDto,
  ): Promise<FloorTable> {
    const before = await this.findOneScoped(restaurantId, tableId);
    if (dto.assignedWaiterId) {
      await this.assertAssignable(restaurantId, dto.assignedWaiterId);
    }

    const row = await this.prisma.$transaction(async (tx) => {
      const updated = await tx.restaurantTable.update({
        where: { id: tableId },
        data: {
          label: dto.label,
          capacity: dto.capacity,
          sortOrder: dto.sortOrder,
          // `null` clears; `undefined` leaves unchanged.
          ...(dto.section !== undefined
            ? { section: dto.section || null }
            : {}),
          ...(dto.assignedWaiterId !== undefined
            ? { assignedWaiterId: dto.assignedWaiterId }
            : {}),
        },
        include: floorInclude,
      });
      await this.audit.change(tx, {
        model: 'RestaurantTable',
        before,
        after: updated,
      });
      return updated;
    });
    const [table] = await this.toFloor([row]);
    this.events.emitTableUpdated({ restaurantId, table });
    return table;
  }

  // Only a free table with no unsettled orders can be removed — deleting a
  // seated table would strand its guests and their open bill.
  async remove(restaurantId: string, tableId: string): Promise<void> {
    const table = await this.findOneScoped(restaurantId, tableId);
    const openOrders = await this.prisma.order.count({
      where: {
        tableId,
        status: { in: [...OPEN_ORDER_STATUSES, OrderStatus.SERVED] },
      },
    });
    if (table.status !== TableStatus.AVAILABLE || openOrders > 0) {
      throw AppException.conflict(
        ErrorCode.TABLE_IN_USE,
        `Table ${table.label} is in use. Clear it (status Available, no open orders) before deleting.`,
        [
          {
            field: 'status',
            message: 'Table in use',
            status: table.status,
            openOrders,
          },
        ],
      );
    }
    // Past orders keep their history (tableId becomes null via SetNull).
    await this.prisma.$transaction(async (tx) => {
      await tx.restaurantTable.delete({ where: { id: tableId } });
      await this.audit.change(tx, {
        model: 'RestaurantTable',
        before: table,
        after: null,
      });
    });
    this.events.emitTableRemoved({ restaurantId, tableId });
  }

  // Assigns every table in a section (null = unsectioned) to one waiter —
  // how most floors are actually run. A null waiterId unassigns them.
  async assignSection(
    restaurantId: string,
    section: string | null,
    waiterId: string | null,
  ): Promise<FloorTable[]> {
    if (waiterId) await this.assertAssignable(restaurantId, waiterId);
    const where = { restaurantId, section: section || null };
    await this.prisma.restaurantTable.updateMany({
      where,
      data: { assignedWaiterId: waiterId },
    });
    return this.announceAll(
      restaurantId,
      await this.prisma.restaurantTable.findMany({
        where,
        include: floorInclude,
      }),
    );
  }

  // Replaces the set of tables assigned to one staff member.
  async assignTablesTo(
    restaurantId: string,
    waiterId: string,
    tableIds: string[],
  ): Promise<FloorTable[]> {
    await this.assertAssignable(restaurantId, waiterId);
    const owned = await this.prisma.restaurantTable.count({
      where: { restaurantId, id: { in: tableIds } },
    });
    if (owned !== tableIds.length) throw this.notFound();

    const touched = await this.prisma.restaurantTable.findMany({
      where: {
        restaurantId,
        OR: [{ assignedWaiterId: waiterId }, { id: { in: tableIds } }],
      },
      select: { id: true },
    });
    await this.prisma.$transaction([
      this.prisma.restaurantTable.updateMany({
        where: {
          restaurantId,
          assignedWaiterId: waiterId,
          id: { notIn: tableIds },
        },
        data: { assignedWaiterId: null },
      }),
      this.prisma.restaurantTable.updateMany({
        where: { restaurantId, id: { in: tableIds } },
        data: { assignedWaiterId: waiterId },
      }),
    ]);
    return this.announceAll(
      restaurantId,
      await this.prisma.restaurantTable.findMany({
        where: { id: { in: touched.map((t) => t.id) } },
        include: floorInclude,
      }),
    );
  }

  async getHistory(
    restaurantId: string,
    tableId: string,
    limit: number,
  ): Promise<TableStatusLogEntry[]> {
    await this.findOneScoped(restaurantId, tableId);
    const rows = await this.prisma.tableStatusLog.findMany({
      where: { tableId, restaurantId },
      orderBy: { createdAt: 'desc' },
      take: limit,
      include: {
        actorUser: {
          select: { id: true, firstName: true, lastName: true, email: true },
        },
      },
    });
    return rows.map((row) => ({
      id: row.id,
      fromStatus: row.fromStatus as TableStatus,
      toStatus: row.toStatus as TableStatus,
      actorType: row.actorType,
      actor: row.actorUser
        ? { id: row.actorUser.id, name: displayName(row.actorUser) }
        : null,
      reason: row.reason,
      isOverride: row.isOverride,
      createdAt: row.createdAt.toISOString(),
    }));
  }

  // Unsettled orders of the party seated now, oldest first — what the
  // waiter needs for "View order" (a previous party's leftovers never show).
  async getOpenOrders(restaurantId: string, tableId: string) {
    const table = await this.findOneScoped(restaurantId, tableId);
    if (!table.seatingId) return [];
    return this.prisma.order.findMany({
      where: {
        tableId,
        restaurantId,
        seatingId: table.seatingId,
        status: { in: [...OPEN_ORDER_STATUSES, OrderStatus.SERVED] },
      },
      orderBy: { createdAt: 'asc' },
      select: {
        id: true,
        status: true,
        source: true,
        totalAmount: true,
        createdAt: true,
        items: {
          select: {
            id: true,
            quantity: true,
            unitPrice: true,
            notes: true,
            menuItem: { select: { name: true } },
          },
        },
      },
    });
  }

  async generateQr(
    restaurantId: string,
    tableId: string,
  ): Promise<GeneratedTableQr> {
    const table = await this.findOneScoped(restaurantId, tableId);
    const qr = await this.qrService.generateTableQr(table);
    // Every printed code for this table just stopped working.
    await this.audit.record({
      category: AuditCategory.TABLES,
      action: 'tables.qr_regenerated',
      restaurantId,
      entity: {
        type: 'RestaurantTable',
        id: table.id,
        label: `Table ${table.label}`,
      },
    });
    return qr;
  }

  async qrImage(restaurantId: string, tableId: string, format: QrImageFormat) {
    const table = await this.findOneScoped(restaurantId, tableId);
    return { table, image: await this.qrService.currentImage(table, format) };
  }

  // Tables to print, in floor order. Tables without a code (created before
  // codes were issued at creation) get one now — printing implies needing it.
  async tablesForPrinting(restaurantId: string, ids?: string[]) {
    const where = {
      restaurantId,
      ...(ids?.length ? { id: { in: ids } } : {}),
    };
    const missing = await this.prisma.restaurantTable.findMany({
      where: { ...where, qrToken: null },
    });
    for (const table of missing) await this.qrService.issueToken(table);
    const tables = await this.prisma.restaurantTable.findMany({
      where,
      orderBy: [{ section: 'asc' }, { sortOrder: 'asc' }, { label: 'asc' }],
    });
    if (ids?.length && tables.length !== ids.length) throw this.notFound();
    return tables;
  }

  // Floor tiles plus Module 6's "Paid" chip: a seated party whose every
  // order is paid (two small queries for the whole floor, not one per tile).
  private async toFloor(rows: FloorRow[]): Promise<FloorTable[]> {
    const seatings = rows
      .map((r) => r.seatingId)
      .filter((id): id is string => !!id);
    if (!seatings.length) return rows.map((r) => toFloorTable(r));
    const billable = {
      seatingId: { in: seatings },
      status: SALE_STATUS,
    };
    const [withOrders, withUnpaid] = await Promise.all([
      this.prisma.order.findMany({
        where: billable,
        select: { seatingId: true },
        distinct: ['seatingId'],
      }),
      this.prisma.order.findMany({
        where: { ...billable, paidAt: null },
        select: { seatingId: true },
        distinct: ['seatingId'],
      }),
    ]);
    const unpaid = new Set(withUnpaid.map((o) => o.seatingId));
    const settled = new Set(
      withOrders.map((o) => o.seatingId).filter((id) => id && !unpaid.has(id)),
    );
    return rows.map((r) =>
      toFloorTable(r, !!r.seatingId && settled.has(r.seatingId)),
    );
  }

  private async announceAll(
    restaurantId: string,
    rows: FloorRow[],
  ): Promise<FloorTable[]> {
    const tables = await this.toFloor(rows);
    tables.forEach((table) =>
      this.events.emitTableUpdated({ restaurantId, table }),
    );
    return tables;
  }

  private async assertAssignable(restaurantId: string, userId: string) {
    const assignee = await this.prisma.user.findFirst({
      where: {
        id: userId,
        restaurantId,
        isActive: true,
        role: { in: [UserRole.WAITER, UserRole.RESTAURANT_ADMIN] },
      },
      select: { id: true },
    });
    if (!assignee) {
      throw AppException.unprocessable(
        ErrorCode.INVALID_ASSIGNEE,
        'Tables can only be assigned to an active waiter or admin of this restaurant.',
        [
          {
            field: 'assignedWaiterId',
            message: 'Not a waiter of this restaurant',
          },
        ],
      );
    }
  }

  private notFound() {
    return AppException.notFound(ErrorCode.TABLE_NOT_FOUND, 'Table not found.');
  }
}
