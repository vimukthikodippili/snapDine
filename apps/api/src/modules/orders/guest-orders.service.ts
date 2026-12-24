import { Injectable } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import {
  ErrorCode,
  GuestJwtPayload,
  GuestOrder,
  GuestOrdersResponse,
  OrderSource,
  OrderStatus,
  RejectionReason,
} from '@snapdine/types';
import { AppException } from '../../common/errors';
import { PrismaService } from '../../prisma/prisma.service';
import { TableStatusService } from '../tables/table-status.service';

const guestOrderSelect = {
  id: true,
  status: true,
  source: true,
  guestSessionId: true,
  paidAt: true,
  subtotal: true,
  createdAt: true,
  statusChangedAt: true,
  acceptedAt: true,
  readyAt: true,
  servedAt: true,
  cookMinutes: true,
  estimatedReadyAt: true,
  rejectionReason: true,
  items: {
    orderBy: { id: 'asc' },
    select: {
      id: true,
      menuItemId: true,
      quantity: true,
      notes: true,
      unitPrice: true,
      menuItem: { select: { name: true } },
    },
  },
} satisfies Prisma.OrderSelect;
type GuestOrderRow = Prisma.OrderGetPayload<{
  select: typeof guestOrderSelect;
}>;

// Everything the guest's live status screen needs about their table's
// orders. Internal fields (rejection notes, staff names) never leave here.
@Injectable()
export class GuestOrdersService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly tableStatus: TableStatusService,
  ) {}

  async list(guest: GuestJwtPayload): Promise<GuestOrdersResponse> {
    await this.assertSeated(guest);
    const rows = await this.prisma.order.findMany({
      where: this.scope(guest),
      orderBy: { createdAt: 'asc' },
      select: guestOrderSelect,
    });
    return {
      orders: rows.map((r) => this.toGuestOrder(r, guest)),
      serverTime: new Date().toISOString(),
    };
  }

  async one(
    guest: GuestJwtPayload,
    orderId: string,
  ): Promise<GuestOrder & { serverTime: string }> {
    await this.assertSeated(guest);
    const row = await this.prisma.order.findFirst({
      where: { ...this.scope(guest), id: orderId },
      select: guestOrderSelect,
    });
    // Another party's (or another restaurant's) order simply doesn't exist here.
    if (!row)
      throw AppException.notFound(
        ErrorCode.ORDER_NOT_FOUND,
        'Order not found.',
      );
    return {
      ...this.toGuestOrder(row, guest),
      serverTime: new Date().toISOString(),
    };
  }

  /** The party seated now — orders of previous parties at this table never show. */
  private scope(guest: GuestJwtPayload): Prisma.OrderWhereInput {
    return {
      restaurantId: guest.restaurantId,
      tableId: guest.tableId,
      seatingId: guest.seatingId,
    };
  }

  private async assertSeated(guest: GuestJwtPayload) {
    const table = await this.prisma.restaurantTable.findFirst({
      where: { id: guest.tableId, restaurantId: guest.restaurantId },
      select: { status: true, seatingId: true },
    });
    if (!table) {
      throw AppException.notFound(
        ErrorCode.TABLE_NOT_FOUND,
        'This table no longer exists.',
      );
    }
    this.tableStatus.assertGuestSeating(table, guest);
  }

  private toGuestOrder(row: GuestOrderRow, guest: GuestJwtPayload): GuestOrder {
    return {
      id: row.id,
      code: row.id.slice(-4).toUpperCase(),
      status: row.status as OrderStatus,
      source: row.source as OrderSource,
      mine: row.guestSessionId === guest.sessionId,
      paid: !!row.paidAt,
      items: row.items.map((i) => ({
        id: i.id,
        menuItemId: i.menuItemId,
        name: i.menuItem.name,
        quantity: i.quantity,
        notes: i.notes,
        unitPrice: i.unitPrice.toFixed(2),
      })),
      subtotal: row.subtotal.toFixed(2),
      createdAt: row.createdAt.toISOString(),
      statusChangedAt: row.statusChangedAt.toISOString(),
      acceptedAt: row.acceptedAt?.toISOString() ?? null,
      readyAt: row.readyAt?.toISOString() ?? null,
      servedAt: row.servedAt?.toISOString() ?? null,
      cookMinutes: row.cookMinutes,
      estimatedReadyAt: row.estimatedReadyAt?.toISOString() ?? null,
      rejectionReason: (row.rejectionReason as RejectionReason | null) ?? null,
    };
  }
}
