import { Injectable } from '@nestjs/common';
import {
  OrderStatus as DbOrderStatus,
  Prisma,
  RejectionReason as DbRejectionReason,
  TableCallStatus as DbCallStatus,
  RestaurantTable,
  TableActorType,
} from '@prisma/client';
import { randomUUID } from 'crypto';
import {
  ErrorCode,
  findTransition,
  GuestJwtPayload,
  IN_KITCHEN_STATUSES,
  KITCHEN_ACTIVE_STATUSES,
  OrderStatus,
  OrderStatusChangedEvent,
  RejectionReason,
  OVERRIDE_REASON_MAX,
  OVERRIDE_REASON_MIN,
  SEATED_STATUSES,
  TABLE_OVERRIDE_ROLES,
  TABLE_TRANSITIONS,
  TableStatus,
  TableStatusChangedEvent,
  TransitionActor,
  UserRole,
  WaiterAssignedEvent,
  AuditCategory,
  AuditSeverity,
} from '@snapdine/types';
import { AppException } from '../../common/errors';
import { InventoryService } from '../inventory/inventory.service';
import { StockOutbox } from '../inventory/stock-outbox';
import { PrismaService } from '../../prisma/prisma.service';
import { AuditService } from '../audit/audit.service';
import { moveOrder } from '../orders/order-transitions';
import { billIfPaid } from '../payments/settlement';
import { EventsService } from '../realtime/events.service';
import { AssignmentService } from './assignment.service';
import { displayName } from './display-name';
import { SALE_STATUS } from '../orders/order-scopes';

export { displayName };

type Db = PrismaService | Prisma.TransactionClient;

export type TableActor =
  | { type: 'STAFF'; userId: string; role: UserRole }
  | { type: 'GUEST' }
  | { type: 'SYSTEM' };

export interface TransitionInput {
  restaurantId: string;
  tableId: string;
  to: TableStatus;
  actor: TableActor;
  /** Required for overrides; optional context otherwise. */
  reason?: string;
  /**
   * The status the caller believes the table is in. Manual actions always
   * send it, so a stale screen can't act on a table someone else just moved.
   */
  expectedFrom?: TableStatus;
  /** Bypass the workflow rules (any → any). Staff-only, reason required. */
  override?: boolean;
}

export interface TransitionResult {
  table: RestaurantTable;
  /** False when the table was already in the target status (no-op). */
  changed: boolean;
  /** Present when changed. Emit it only after the transaction commits. */
  event?: TableStatusChangedEvent;
  /** Chained table changes (e.g. served → straight back to ORDERED). */
  followUps?: TableStatusChangedEvent[];
  /** Orders this change moved (served / closed with the table). */
  orderEvents?: OrderStatusChangedEvent[];
  /** Module 5: the newly seated table was given an on-shift waiter. */
  assignments?: WaiterAssignedEvent[];
  /** Module 10: stock put back for cancelled orders (announced on emit). */
  stockOutbox?: StockOutbox;
}

const isSeated = (status: TableStatus) => SEATED_STATUSES.includes(status);

function actorKey(actor: TableActor): TransitionActor {
  return actor.type === 'STAFF' ? actor.role : actor.type;
}

// The ONLY code path allowed to change RestaurantTable.status. Every change
// is validated against the shared state machine (@snapdine/types
// TABLE_TRANSITIONS), applied with compare-and-set so concurrent writers
// can't both win, and recorded in TableStatusLog in the same transaction.
/** "READY_TO_SERVE" → "ready to serve" for audit sentences. */
const statusWord = (s: TableStatus) => s.toLowerCase().replace(/_/g, ' ');

@Injectable()
export class TableStatusService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly events: EventsService,
    private readonly assignment: AssignmentService,
    private readonly inventory: InventoryService,
    private readonly audit: AuditService,
  ) {}

  // Pass `tx` to join a caller's transaction (e.g. order placement); the
  // caller must then emit `result.event` after its own commit.
  async transition(
    input: TransitionInput,
    tx?: Prisma.TransactionClient,
  ): Promise<TransitionResult> {
    return tx
      ? this.apply(tx, input)
      : this.prisma.$transaction((db) => this.apply(db, input));
  }

  // Standalone transition (own transaction) that announces the change once
  // committed. The usual entry point for controllers.
  async transitionAndEmit(input: TransitionInput): Promise<TransitionResult> {
    const result = await this.transition(input);
    this.emit(result);
    return result;
  }

  emit(result: TransitionResult): void {
    if (result.event) this.events.emitTableStatusChanged(result.event);
    result.followUps?.forEach((e) => this.events.emitTableStatusChanged(e));
    result.orderEvents?.forEach((e) => this.events.emitOrderStatusChanged(e));
    result.assignments?.forEach((e) => this.events.emitWaiterAssigned(e));
    if (result.stockOutbox) void this.inventory.flush(result.stockOutbox);
  }

  // Guards guest actions: the token must belong to the party currently
  // seated. A previous party's token (table since cleared/reseated) is
  // refused even though the JWT itself is still within its lifetime.
  assertGuestSeating(
    table: Pick<RestaurantTable, 'status' | 'seatingId'>,
    guest: GuestJwtPayload,
  ): void {
    if (
      !isSeated(table.status as TableStatus) ||
      !table.seatingId ||
      table.seatingId !== guest.seatingId
    ) {
      throw AppException.conflict(
        ErrorCode.TABLE_SESSION_ENDED,
        'Your table session has ended. Please scan the QR code on your table again.',
      );
    }
  }

  private async apply(
    db: Db,
    input: TransitionInput,
  ): Promise<TransitionResult> {
    const { restaurantId, tableId, to, actor } = input;

    const table = await db.restaurantTable.findFirst({
      where: { id: tableId, restaurantId },
    });
    if (!table) {
      throw AppException.notFound(
        ErrorCode.TABLE_NOT_FOUND,
        'Table not found.',
      );
    }
    const from = table.status as TableStatus;

    if (input.expectedFrom && input.expectedFrom !== from) {
      throw this.conflict(table.label, from);
    }
    if (from === to) {
      return { table, changed: false };
    }

    const reason = input.reason?.trim() || undefined;
    if (input.override) {
      this.assertCanOverride(actor, reason);
    } else {
      this.assertLegal(from, to, actor);
      if (from === TableStatus.OCCUPIED && to === TableStatus.CLEANING) {
        await this.assertNothingUnpaid(db, table);
      }
    }

    // A party is seated on entering the seated set and leaves on exiting it.
    // seatingId tracks that party (see assertGuestSeating).
    const seatingId = isSeated(to)
      ? isSeated(from) && table.seatingId
        ? table.seatingId
        : randomUUID()
      : null;
    const changedAt = new Date();

    // Compare-and-set on the status we validated against. If another writer
    // moved the table in between, zero rows match and we report a conflict
    // instead of silently overwriting their change.
    const { count } = await db.restaurantTable.updateMany({
      where: { id: tableId, restaurantId, status: from },
      data: { status: to, statusChangedAt: changedAt, seatingId },
    });
    if (count === 0) {
      const current = await db.restaurantTable.findUnique({
        where: { id: tableId },
        select: { status: true },
      });
      throw this.conflict(table.label, current?.status as TableStatus);
    }

    await db.tableStatusLog.create({
      data: {
        restaurantId,
        tableId,
        fromStatus: from,
        toStatus: to,
        actorType: actor.type as TableActorType,
        actorUserId: actor.type === 'STAFF' ? actor.userId : null,
        reason,
        isOverride: !!input.override,
        createdAt: changedAt,
      },
    });

    const actorName =
      actor.type === 'STAFF'
        ? await this.staffName(db, actor.userId)
        : undefined;

    // A person moved the table (overrides always need a reason). Changes made
    // by orders and guests are in TableStatusLog; they'd flood the trail.
    if (actor.type === 'STAFF') {
      await this.audit.record(
        {
          category: AuditCategory.TABLES,
          action: input.override
            ? 'tables.status_override'
            : 'tables.status_changed',
          restaurantId,
          severity: input.override ? AuditSeverity.WARNING : AuditSeverity.INFO,
          entity: {
            type: 'RestaurantTable',
            id: tableId,
            label: `Table ${table.label}`,
          },
          reason: reason ?? null,
          changes: { status: { from, to } },
          vars: { from: statusWord(from), to: statusWord(to) },
        },
        { db },
      );
    }

    const result: TransitionResult = {
      table: { ...table, status: to, statusChangedAt: changedAt, seatingId },
      changed: true,
      event: {
        restaurantId,
        tableId,
        status: to,
        previousStatus: from,
        changedAt: changedAt.toISOString(),
        isOverride: !!input.override,
        ...(reason ? { reason } : {}),
        actor: {
          type: actor.type,
          ...(actor.type === 'STAFF'
            ? { userId: actor.userId, name: actorName }
            : {}),
        },
      },
    };
    await this.syncOrders(db, result, from, to, actor, changedAt);
    if (to === TableStatus.CLEANING || to === TableStatus.AVAILABLE) {
      // Nobody is waiting at a cleared table any more.
      await db.tableCall.updateMany({
        where: {
          tableId,
          status: { in: [DbCallStatus.OPEN, DbCallStatus.ACKNOWLEDGED] },
        },
        data: { status: DbCallStatus.RESOLVED, resolvedAt: changedAt },
      });
    }
    // Guests just sat down: make sure someone on shift owns the table.
    if (!isSeated(from) && isSeated(to)) {
      const assigned = await this.assignment.ensureOwner(db, table, 'SEATED');
      if (assigned) {
        result.table = { ...result.table, assignedWaiterId: assigned.waiterId };
        result.assignments = [assigned];
      }
    }
    return result;
  }

  // Keeps orders consistent with what just happened at the table (Module 4):
  //  * served (READY_TO_SERVE → OCCUPIED): ready orders become SERVED, and if
  //    more food is still cooking the table goes straight back to ORDERED;
  //  * cleared (→ CLEANING/AVAILABLE): nothing may linger on the KDS — ready
  //    food is treated as served, unstarted/cooking orders are cancelled.
  private async syncOrders(
    db: Db,
    result: TransitionResult,
    from: TableStatus,
    to: TableStatus,
    actor: TableActor,
    changedAt: Date,
  ) {
    const table = result.table;
    const orderEvents: OrderStatusChangedEvent[] = [];
    const served =
      from === TableStatus.READY_TO_SERVE && to === TableStatus.OCCUPIED;
    const cleared = to === TableStatus.CLEANING || to === TableStatus.AVAILABLE;
    if (!served && !cleared) return;

    const open = await db.order.findMany({
      where: {
        tableId: table.id,
        status: { in: KITCHEN_ACTIVE_STATUSES as unknown as DbOrderStatus[] },
      },
      select: { id: true, restaurantId: true, tableId: true, status: true },
    });
    // Decided before anything moves: is food still being cooked here?
    const stillCooking = open.some((o) =>
      IN_KITCHEN_STATUSES.includes(o.status as OrderStatus),
    );
    for (const order of open) {
      if (order.status === OrderStatus.READY) {
        orderEvents.push(
          await moveOrder(db, order, OrderStatus.SERVED, actor, {
            changedAt,
            data: { servedAt: changedAt },
            trusted: true,
          }),
        );
        // Guests may have paid for it before it reached the table.
        const billed = await billIfPaid(
          db as Prisma.TransactionClient,
          order,
          changedAt,
        );
        if (billed) orderEvents.push(billed);
      } else if (cleared) {
        orderEvents.push(
          await moveOrder(db, order, OrderStatus.CANCELLED, actor, {
            changedAt,
            data: {
              cancelledAt: changedAt,
              rejectionReason: DbRejectionReason.OTHER,
              rejectionNote: 'Table was cleared before the order was finished',
            },
            event: { rejectionReason: RejectionReason.OTHER },
            trusted: true,
          }),
        );
        // Module 10: the kitchen had taken stock for it — put it back.
        result.stockOutbox ??= new StockOutbox();
        await this.inventory.reverseForOrder(
          db as Prisma.TransactionClient,
          order.restaurantId,
          order.id,
          actor.type === 'STAFF' ? actor.userId : null,
          result.stockOutbox,
        );
      }
    }
    if (orderEvents.length) result.orderEvents = orderEvents;

    if (served && stillCooking) {
      const chained = await this.apply(db, {
        restaurantId: table.restaurantId,
        tableId: table.id,
        to: TableStatus.ORDERED,
        actor: { type: 'SYSTEM' },
      });
      result.table = chained.table;
      result.followUps = [chained.event!, ...(chained.followUps ?? [])];
    }
  }

  // Module 6: a seated party can only be cleared once nothing is owed.
  private async assertNothingUnpaid(db: Db, table: RestaurantTable) {
    if (!table.seatingId) return;
    const unpaid = await db.order.count({
      where: {
        tableId: table.id,
        seatingId: table.seatingId,
        paidAt: null,
        status: SALE_STATUS,
      },
    });
    if (unpaid > 0) {
      throw AppException.conflict(
        ErrorCode.BILL_UNPAID,
        `Table ${table.label} still has ${unpaid} unpaid order${
          unpaid === 1 ? '' : 's'
        }. Take payment before clearing it.`,
        [{ field: 'to', message: 'Bill not settled', unpaidOrders: unpaid }],
      );
    }
  }

  private assertLegal(from: TableStatus, to: TableStatus, actor: TableActor) {
    const rule = findTransition(from, to);
    if (!rule) {
      const allowed = TABLE_TRANSITIONS[from].map((r) => r.to);
      throw AppException.conflict(
        ErrorCode.TABLE_TRANSITION_INVALID,
        `A table can't go from ${label(from)} straight to ${label(to)}.`,
        [
          {
            field: 'to',
            message: `Allowed next statuses: ${allowed.map(label).join(', ')}`,
            from,
            allowed,
          },
        ],
      );
    }
    if (!rule.by.includes(actorKey(actor))) {
      throw AppException.forbidden(
        ErrorCode.AUTH_FORBIDDEN_ROLE,
        rule.by.length === 1 && rule.by[0] === 'SYSTEM'
          ? `${label(to)} is set automatically and can't be chosen by hand.`
          : `Your role can't move a table to ${label(to)}.`,
      );
    }
  }

  private assertCanOverride(actor: TableActor, reason: string | undefined) {
    if (actor.type !== 'STAFF' || !TABLE_OVERRIDE_ROLES.includes(actor.role)) {
      throw AppException.forbidden(
        ErrorCode.AUTH_FORBIDDEN_ROLE,
        'Only admins and waiters can override a table status.',
      );
    }
    if (
      !reason ||
      reason.length < OVERRIDE_REASON_MIN ||
      reason.length > OVERRIDE_REASON_MAX
    ) {
      throw AppException.badRequest(
        ErrorCode.TABLE_OVERRIDE_REASON_REQUIRED,
        `Please give a reason for the override (${OVERRIDE_REASON_MIN}–${OVERRIDE_REASON_MAX} characters).`,
        [{ field: 'reason', message: 'A reason is required for overrides' }],
      );
    }
  }

  private conflict(tableLabel: string, current: TableStatus | undefined) {
    return AppException.conflict(
      ErrorCode.TABLE_STATUS_CONFLICT,
      `Table ${tableLabel} was just updated by someone else${
        current ? ` and is now ${label(current)}` : ''
      }.`,
      current
        ? [{ field: 'status', message: 'Current status', current }]
        : undefined,
    );
  }

  private async staffName(db: Db, userId: string): Promise<string | undefined> {
    const user = await db.user.findUnique({
      where: { id: userId },
      select: { firstName: true, lastName: true, email: true },
    });
    return user ? displayName(user) : undefined;
  }
}

const STATUS_LABELS: Record<TableStatus, string> = {
  AVAILABLE: 'Available',
  OCCUPIED: 'Occupied',
  ORDERED: 'Ordered',
  READY_TO_SERVE: 'Ready to serve',
  NEEDS_BILL: 'Needs bill',
  CLEANING: 'Cleaning',
};

function label(status: TableStatus): string {
  return STATUS_LABELS[status];
}
