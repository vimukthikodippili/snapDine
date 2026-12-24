import { Injectable } from '@nestjs/common';
import {
  Prisma,
  RestaurantTable,
  TableStatus as DbTableStatus,
} from '@prisma/client';
import {
  AssignmentReason,
  SEATED_STATUSES,
  UserRole,
  WaiterAssignedEvent,
} from '@snapdine/types';
import { PrismaService } from '../../prisma/prisma.service';
import { displayName } from './display-name';

type Db = PrismaService | Prisma.TransactionClient;

/** Staff who can hold tables when clocked in. */
const FLOOR_ROLES = [UserRole.WAITER, UserRole.RESTAURANT_ADMIN];

interface Candidate {
  userId: string;
  name: string;
  load: number;
  startedAt: Date;
}

// Module 5 load balancing ("fill the gaps"):
//  * a table's manager-assigned waiter keeps it while they're on shift;
//  * otherwise it goes to the on-shift waiter with the fewest seated tables
//    (ties: whoever clocked in first, then id — deterministic);
//  * with nobody on shift, assignments are left as they are.
//
// Lives in the tables module (Prisma-only) so TableStatusService can call it
// on seating without an Orders/Waiter <-> Tables module cycle. Callers emit
// the returned events after their transaction commits.
@Injectable()
export class AssignmentService {
  // Serialises picks per restaurant for the rest of the transaction, so two
  // tables seated at the same instant can't both go to the same "least
  // busy" waiter. Must be called inside a transaction.
  private async lock(db: Db, restaurantId: string) {
    await db.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${'assign:' + restaurantId}))`;
  }

  /** On-shift floor staff with their current seated-table load. */
  async onShift(db: Db, restaurantId: string): Promise<Candidate[]> {
    const shifts = await db.waiterShift.findMany({
      where: {
        restaurantId,
        endedAt: null,
        user: { isActive: true, role: { in: FLOOR_ROLES } },
      },
      select: {
        startedAt: true,
        user: {
          select: { id: true, firstName: true, lastName: true, email: true },
        },
      },
    });
    if (!shifts.length) return [];
    const loads = await db.restaurantTable.groupBy({
      by: ['assignedWaiterId'],
      where: {
        restaurantId,
        assignedWaiterId: { in: shifts.map((s) => s.user.id) },
        status: { in: SEATED_STATUSES as unknown as DbTableStatus[] },
      },
      _count: { _all: true },
    });
    const loadOf = new Map(
      loads.map((l) => [l.assignedWaiterId, l._count._all]),
    );
    return shifts.map((s) => ({
      userId: s.user.id,
      name: displayName(s.user),
      load: loadOf.get(s.user.id) ?? 0,
      startedAt: s.startedAt,
    }));
  }

  /** Least-loaded candidate, deterministic on ties. */
  static pick(candidates: Candidate[], exclude?: string): Candidate | null {
    const eligible = candidates.filter((c) => c.userId !== exclude);
    eligible.sort(
      (a, b) =>
        a.load - b.load ||
        a.startedAt.getTime() - b.startedAt.getTime() ||
        a.userId.localeCompare(b.userId),
    );
    return eligible[0] ?? null;
  }

  /**
   * Makes sure a seated table has an on-shift owner. Returns the event to
   * emit after commit, or null when nothing changed.
   */
  async ensureOwner(
    db: Db,
    table: Pick<
      RestaurantTable,
      'id' | 'restaurantId' | 'label' | 'assignedWaiterId'
    >,
    reason: AssignmentReason,
  ): Promise<WaiterAssignedEvent | null> {
    await this.lock(db, table.restaurantId);
    const candidates = await this.onShift(db, table.restaurantId);
    if (!candidates.length) return null;
    // Re-read inside the lock: another transaction may have just assigned it.
    const current = await db.restaurantTable.findUnique({
      where: { id: table.id },
      select: { assignedWaiterId: true },
    });
    const owner = current?.assignedWaiterId ?? null;
    if (owner && candidates.some((c) => c.userId === owner)) return null;

    const chosen = AssignmentService.pick(candidates);
    if (!chosen) return null;
    return this.assign(db, table, chosen, owner, reason);
  }

  /**
   * Hands a leaving waiter's seated tables to colleagues still on shift,
   * re-balancing after each one. Tables stay put if nobody else is on shift.
   */
  async handOver(
    db: Db,
    restaurantId: string,
    leavingUserId: string,
  ): Promise<WaiterAssignedEvent[]> {
    await this.lock(db, restaurantId);
    const tables = await db.restaurantTable.findMany({
      where: {
        restaurantId,
        assignedWaiterId: leavingUserId,
        status: { in: SEATED_STATUSES as unknown as DbTableStatus[] },
      },
      orderBy: { statusChangedAt: 'asc' },
      select: {
        id: true,
        restaurantId: true,
        label: true,
        assignedWaiterId: true,
      },
    });
    if (!tables.length) return [];
    const candidates = (await this.onShift(db, restaurantId)).filter(
      (c) => c.userId !== leavingUserId,
    );
    const events: WaiterAssignedEvent[] = [];
    for (const table of tables) {
      const chosen = AssignmentService.pick(candidates);
      if (!chosen) break;
      events.push(
        await this.assign(db, table, chosen, leavingUserId, 'SHIFT_ENDED'),
      );
      chosen.load += 1;
    }
    return events;
  }

  /**
   * After someone clocks in: seated tables with no on-shift owner (seated
   * while nobody was working, or owned by someone who left) get one.
   */
  async fillGaps(db: Db, restaurantId: string): Promise<WaiterAssignedEvent[]> {
    await this.lock(db, restaurantId);
    const candidates = await this.onShift(db, restaurantId);
    if (!candidates.length) return [];
    const onShift = candidates.map((c) => c.userId);
    const orphans = await db.restaurantTable.findMany({
      where: {
        restaurantId,
        status: { in: SEATED_STATUSES as unknown as DbTableStatus[] },
        OR: [
          { assignedWaiterId: null },
          { assignedWaiterId: { notIn: onShift } },
        ],
      },
      orderBy: { statusChangedAt: 'asc' },
      select: {
        id: true,
        restaurantId: true,
        label: true,
        assignedWaiterId: true,
      },
    });
    const events: WaiterAssignedEvent[] = [];
    for (const table of orphans) {
      const chosen = AssignmentService.pick(candidates)!;
      events.push(
        await this.assign(db, table, chosen, table.assignedWaiterId, 'SEATED'),
      );
      chosen.load += 1;
    }
    return events;
  }

  private async assign(
    db: Db,
    table: Pick<RestaurantTable, 'id' | 'restaurantId' | 'label'>,
    chosen: Candidate,
    previous: string | null,
    reason: AssignmentReason,
  ): Promise<WaiterAssignedEvent> {
    await db.restaurantTable.update({
      where: { id: table.id },
      data: { assignedWaiterId: chosen.userId },
    });
    return {
      restaurantId: table.restaurantId,
      tableId: table.id,
      tableLabel: table.label,
      waiterId: chosen.userId,
      waiterName: chosen.name,
      previousWaiterId: previous,
      reason,
    };
  }
}
