import { HttpStatus, Injectable } from '@nestjs/common';
import {
  Prisma,
  TableCallReason as DbCallReason,
  TableCallStatus as DbCallStatus,
} from '@prisma/client';
import {
  ErrorCode,
  GuestJwtPayload,
  SOCKET_EVENTS,
  TABLE_CALL_COOLDOWN_SECONDS,
  TableCallReason,
  TableCallState,
  TableCallStatus,
} from '@snapdine/types';
import { AppException } from '../../common/errors';
import { isUniqueViolation } from '../../common/utils/prisma-errors';
import { PrismaService } from '../../prisma/prisma.service';
import { EventsService } from '../realtime/events.service';
import { TableStatusService } from './table-status.service';

const OPEN: DbCallStatus[] = [DbCallStatus.OPEN, DbCallStatus.ACKNOWLEDGED];

const callSelect = {
  id: true,
  restaurantId: true,
  tableId: true,
  reason: true,
  status: true,
  createdAt: true,
  acknowledgedAt: true,
  resolvedAt: true,
  acknowledgedBy: { select: { firstName: true, email: true } },
  table: { select: { label: true } },
} satisfies Prisma.TableCallSelect;
type CallRow = Prisma.TableCallGetPayload<{ select: typeof callSelect }>;

function toState(row: CallRow): TableCallState {
  return {
    id: row.id,
    reason: row.reason as unknown as TableCallReason,
    status: row.status as unknown as TableCallStatus,
    createdAt: row.createdAt.toISOString(),
    acknowledgedAt: row.acknowledgedAt?.toISOString() ?? null,
    // Guests see a first name only ("Wendy is on the way").
    acknowledgedBy: row.acknowledgedBy
      ? (row.acknowledgedBy.firstName ?? 'Your waiter')
      : null,
    resolvedAt: row.resolvedAt?.toISOString() ?? null,
  };
}

// "Call waiter" (Module 6): works without an order. One open call per table
// (partial unique index) — pressing again returns the same call — and a
// short cooldown after one is resolved stops accidental repeat alarms.
@Injectable()
export class TableCallsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly tableStatus: TableStatusService,
    private readonly events: EventsService,
  ) {}

  async create(
    guest: GuestJwtPayload,
    reason: TableCallReason,
  ): Promise<TableCallState> {
    const table = await this.seatedTable(guest);
    const existing = await this.openCall(guest.tableId);
    if (existing) return toState(existing);

    const last = await this.prisma.tableCall.findFirst({
      where: { tableId: guest.tableId, status: DbCallStatus.RESOLVED },
      orderBy: { resolvedAt: 'desc' },
      select: { resolvedAt: true },
    });
    const since = last?.resolvedAt
      ? (Date.now() - last.resolvedAt.getTime()) / 1000
      : Infinity;
    if (since < TABLE_CALL_COOLDOWN_SECONDS) {
      const wait = Math.ceil(TABLE_CALL_COOLDOWN_SECONDS - since);
      throw new AppException(
        ErrorCode.TABLE_CALL_COOLDOWN,
        `Your waiter was just here. You can call again in ${wait} seconds.`,
        HttpStatus.TOO_MANY_REQUESTS,
        [{ field: 'reason', message: 'Cooldown', retryAfterSeconds: wait }],
      );
    }

    let row: CallRow;
    try {
      row = await this.prisma.tableCall.create({
        data: {
          restaurantId: guest.restaurantId,
          tableId: guest.tableId,
          seatingId: table.seatingId,
          reason: reason as unknown as DbCallReason,
        },
        select: callSelect,
      });
    } catch (error) {
      // Two phones at the table pressed at once: both get the one call.
      if (isUniqueViolation(error)) {
        const winner = await this.openCall(guest.tableId);
        if (winner) return toState(winner);
      }
      throw error;
    }
    this.announce(SOCKET_EVENTS.TABLE_CALL_CREATED, row);
    return toState(row);
  }

  async current(guest: GuestJwtPayload): Promise<TableCallState | null> {
    await this.seatedTable(guest);
    const row =
      (await this.openCall(guest.tableId)) ??
      (await this.prisma.tableCall.findFirst({
        where: { tableId: guest.tableId, seatingId: guest.seatingId },
        orderBy: { createdAt: 'desc' },
        select: callSelect,
      }));
    return row ? toState(row) : null;
  }

  /** Staff: "On my way" (OPEN → ACKNOWLEDGED). */
  acknowledge(restaurantId: string, callId: string, userId: string) {
    return this.move(restaurantId, callId, [DbCallStatus.OPEN], {
      status: DbCallStatus.ACKNOWLEDGED,
      acknowledgedAt: new Date(),
      acknowledgedById: userId,
    });
  }

  /** Staff: done (OPEN / ACKNOWLEDGED → RESOLVED). */
  resolve(restaurantId: string, callId: string, userId: string) {
    return this.move(restaurantId, callId, OPEN, {
      status: DbCallStatus.RESOLVED,
      resolvedAt: new Date(),
      // Resolving straight from OPEN still records who handled it.
      acknowledgedById: userId,
    });
  }

  private async move(
    restaurantId: string,
    callId: string,
    from: DbCallStatus[],
    data: Prisma.TableCallUncheckedUpdateManyInput,
  ): Promise<TableCallState> {
    const { count } = await this.prisma.tableCall.updateMany({
      where: { id: callId, restaurantId, status: { in: from } },
      data,
    });
    const row = await this.prisma.tableCall.findFirst({
      where: { id: callId, restaurantId },
      select: callSelect,
    });
    if (!row)
      throw AppException.notFound(
        ErrorCode.TABLE_CALL_NOT_FOUND,
        'That call no longer exists.',
      );
    if (!count) {
      // Someone else already handled it — the current state is the answer.
      if (row.status === data.status) return toState(row);
      throw AppException.conflict(
        ErrorCode.TABLE_CALL_CONFLICT,
        'This call was already handled by someone else.',
        [{ field: 'status', message: 'Current status', current: row.status }],
      );
    }
    this.announce(SOCKET_EVENTS.TABLE_CALL_UPDATED, row);
    return toState(row);
  }

  private openCall(tableId: string) {
    return this.prisma.tableCall.findFirst({
      where: { tableId, status: { in: OPEN } },
      select: callSelect,
    });
  }

  private async seatedTable(guest: GuestJwtPayload) {
    const table = await this.prisma.restaurantTable.findFirst({
      where: { id: guest.tableId, restaurantId: guest.restaurantId },
      select: { status: true, seatingId: true },
    });
    if (!table)
      throw AppException.notFound(
        ErrorCode.TABLE_NOT_FOUND,
        'This table no longer exists.',
      );
    this.tableStatus.assertGuestSeating(table, guest);
    return table;
  }

  private announce(
    event:
      | typeof SOCKET_EVENTS.TABLE_CALL_CREATED
      | typeof SOCKET_EVENTS.TABLE_CALL_UPDATED,
    row: CallRow,
  ) {
    this.events.emitTableCall(event, {
      restaurantId: row.restaurantId,
      tableId: row.tableId,
      tableLabel: row.table.label,
      call: toState(row),
    });
  }
}
