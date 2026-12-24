import {
  ErrorCode,
  findTransition,
  TableStatus,
  TableStatusChangedEvent,
  UserRole,
} from '@snapdine/types';
import { AppException } from '../../common/errors';
import { TableActor, TableStatusService } from './table-status.service';

const ALL = Object.values(TableStatus);

// Minimal in-memory stand-in for the Prisma calls TableStatusService makes.
type FakeOrder = {
  id: string;
  restaurantId: string;
  tableId: string;
  status: string;
};

function fakeDb(
  status: TableStatus,
  seatingId: string | null = null,
  orders: FakeOrder[] = [],
) {
  const table = {
    id: 't1',
    restaurantId: 'r1',
    label: 'T1',
    status,
    seatingId,
    statusChangedAt: new Date(0),
  };
  const logs: unknown[] = [];
  const orderLogs: unknown[] = [];
  let concurrentWriter: TableStatus | null = null;
  const db = {
    table,
    logs,
    orders,
    orderLogs,
    /** Simulate another writer changing the status between read and write. */
    raceTo(next: TableStatus) {
      concurrentWriter = next;
    },
    restaurantTable: {
      findFirst: jest.fn(async () => ({ ...table })),
      findUnique: jest.fn(async () => ({ status: table.status })),
      updateMany: jest.fn(async ({ where, data }) => {
        if (concurrentWriter) {
          table.status = concurrentWriter;
          concurrentWriter = null;
        }
        if (where.status !== table.status) return { count: 0 };
        Object.assign(table, data);
        return { count: 1 };
      }),
    },
    tableStatusLog: {
      create: jest.fn(async ({ data }) => logs.push(data)),
    },
    // Orders on the table, for the served/cleared sync (Module 4).
    order: {
      findMany: jest.fn(async ({ where }) =>
        orders.filter((o) => where.status.in.includes(o.status)),
      ),
      updateMany: jest.fn(async ({ where, data }) => {
        const o = orders.find(
          (x) => x.id === where.id && x.status === where.status,
        );
        if (!o) return { count: 0 };
        o.status = data.status;
        return { count: 1 };
      }),
      findUnique: jest.fn(async () => null),
      // Unpaid orders (Module 6 "Guests left" guard).
      count: jest.fn(
        async () =>
          orders.filter(
            (o) => o.status !== 'CANCELLED' && !(o as { paidAt?: Date }).paidAt,
          ).length,
      ),
    },
    // Open waiter calls are resolved when a table is cleared (Module 6).
    tableCall: {
      updateMany: jest.fn(async () => ({ count: 0 })),
    },
    orderStatusLog: {
      create: jest.fn(async ({ data }) => orderLogs.push(data)),
    },
    user: {
      findUnique: jest.fn(async () => ({
        firstName: 'Wendy',
        lastName: 'Waiter',
        email: 'w@test',
      })),
    },
    $transaction: jest.fn(async (fn: (db: unknown) => unknown) => fn(db)),
  };
  return db;
}

function setup(
  status: TableStatus,
  seatingId: string | null = null,
  orders: FakeOrder[] = [],
) {
  const db = fakeDb(status, seatingId, orders);
  const events = {
    emitTableStatusChanged: jest.fn(),
    emitOrderStatusChanged: jest.fn(),
  };
  // Assignment has its own spec; here nobody is on shift.
  const assignment = { ensureOwner: jest.fn(async () => null) };
  // Inventory has its own spec; these orders hold no stock.
  const inventory = {
    reverseForOrder: jest.fn(async () => false),
    flush: jest.fn(async () => undefined),
  };
  const service = new TableStatusService(
    db as never,
    events as never,
    assignment as never,
    inventory as never,
    // Audit has its own specs; here it only needs to accept entries.
    { record: jest.fn(async () => 'a1') } as never,
  );
  return { db, events, service };
}

const staff = (role: UserRole): TableActor => ({
  type: 'STAFF',
  userId: 'u1',
  role,
});
const admin = staff(UserRole.RESTAURANT_ADMIN);

async function codeOf(promise: Promise<unknown>) {
  try {
    await promise;
  } catch (error) {
    return (error as AppException).code;
  }
  return undefined;
}

describe('TableStatusService', () => {
  describe('state machine', () => {
    // Every (from, to) pair: legal workflow steps succeed for an actor the
    // rule allows; everything else is TABLE_TRANSITION_INVALID.
    for (const from of ALL) {
      for (const to of ALL.filter((s) => s !== from)) {
        const rule = findTransition(from, to);
        it(`${from} → ${to} is ${rule ? 'allowed' : 'rejected'}`, async () => {
          const { service } = setup(from);
          const by = rule?.by[0];
          const actor: TableActor =
            by === 'SYSTEM' || by === 'GUEST'
              ? { type: by }
              : staff((by as UserRole) ?? UserRole.RESTAURANT_ADMIN);
          const attempt = service.transition({
            restaurantId: 'r1',
            tableId: 't1',
            to,
            actor,
          });
          if (rule) {
            await expect(attempt).resolves.toMatchObject({ changed: true });
          } else {
            expect(await codeOf(attempt)).toBe(
              ErrorCode.TABLE_TRANSITION_INVALID,
            );
          }
        });
      }
    }
  });

  it('writes a log row and returns an event for a change', async () => {
    const { service, db } = setup(TableStatus.CLEANING);
    const result = await service.transition({
      restaurantId: 'r1',
      tableId: 't1',
      to: TableStatus.AVAILABLE,
      actor: staff(UserRole.WAITER),
    });
    expect(db.logs).toEqual([
      expect.objectContaining({
        fromStatus: 'CLEANING',
        toStatus: 'AVAILABLE',
        actorType: 'STAFF',
        actorUserId: 'u1',
        isOverride: false,
      }),
    ]);
    expect(result.event).toMatchObject<Partial<TableStatusChangedEvent>>({
      status: TableStatus.AVAILABLE,
      previousStatus: TableStatus.CLEANING,
      actor: { type: 'STAFF', userId: 'u1', name: 'Wendy Waiter' },
    });
  });

  it('treats a same-status transition as a silent no-op', async () => {
    const { service, db } = setup(TableStatus.ORDERED);
    const result = await service.transition({
      restaurantId: 'r1',
      tableId: 't1',
      to: TableStatus.ORDERED,
      actor: { type: 'SYSTEM' },
    });
    expect(result).toMatchObject({ changed: false });
    expect(result.event).toBeUndefined();
    expect(db.logs).toHaveLength(0);
  });

  it('enforces who may perform a transition', async () => {
    const waiterMarksReady = setup(TableStatus.ORDERED).service.transition({
      restaurantId: 'r1',
      tableId: 't1',
      to: TableStatus.READY_TO_SERVE,
      actor: staff(UserRole.WAITER),
    });
    expect(await codeOf(waiterMarksReady)).toBe(ErrorCode.AUTH_FORBIDDEN_ROLE);

    const staffFakesOrder = setup(TableStatus.OCCUPIED).service.transition({
      restaurantId: 'r1',
      tableId: 't1',
      to: TableStatus.ORDERED,
      actor: admin,
    });
    expect(await codeOf(staffFakesOrder)).toBe(ErrorCode.AUTH_FORBIDDEN_ROLE);
  });

  it('rejects a stale expectedFrom with TABLE_STATUS_CONFLICT', async () => {
    const { service } = setup(TableStatus.OCCUPIED);
    const attempt = service.transition({
      restaurantId: 'r1',
      tableId: 't1',
      to: TableStatus.NEEDS_BILL,
      expectedFrom: TableStatus.READY_TO_SERVE,
      actor: admin,
    });
    expect(await codeOf(attempt)).toBe(ErrorCode.TABLE_STATUS_CONFLICT);
  });

  it('detects a concurrent write between read and update (compare-and-set)', async () => {
    const { service, db } = setup(TableStatus.CLEANING);
    db.raceTo(TableStatus.AVAILABLE);
    const attempt = service.transition({
      restaurantId: 'r1',
      tableId: 't1',
      to: TableStatus.AVAILABLE,
      actor: admin,
    });
    expect(await codeOf(attempt)).toBe(ErrorCode.TABLE_STATUS_CONFLICT);
    expect(db.logs).toHaveLength(0);
  });

  describe('overrides', () => {
    const override = (actor: TableActor, reason?: string) =>
      setup(TableStatus.NEEDS_BILL).service.transition({
        restaurantId: 'r1',
        tableId: 't1',
        to: TableStatus.AVAILABLE,
        override: true,
        reason,
        actor,
      });

    it('allows any jump with a reason, flagged in the log', async () => {
      const { service, db } = setup(TableStatus.NEEDS_BILL);
      const result = await service.transition({
        restaurantId: 'r1',
        tableId: 't1',
        to: TableStatus.AVAILABLE,
        override: true,
        reason: '  Walk-out  ',
        actor: staff(UserRole.WAITER),
      });
      expect(result.event).toMatchObject({
        isOverride: true,
        reason: 'Walk-out',
      });
      expect(db.logs[0]).toMatchObject({
        isOverride: true,
        reason: 'Walk-out',
      });
    });

    it('requires a meaningful reason', async () => {
      expect(await codeOf(override(admin))).toBe(
        ErrorCode.TABLE_OVERRIDE_REASON_REQUIRED,
      );
      expect(await codeOf(override(admin, ' ok '))).toBe(
        ErrorCode.TABLE_OVERRIDE_REASON_REQUIRED,
      );
    });

    it('is not available to kitchen staff or guests', async () => {
      expect(await codeOf(override(staff(UserRole.KITCHEN), 'Because'))).toBe(
        ErrorCode.AUTH_FORBIDDEN_ROLE,
      );
      expect(await codeOf(override({ type: 'GUEST' }, 'Because'))).toBe(
        ErrorCode.AUTH_FORBIDDEN_ROLE,
      );
    });
  });

  describe('seatings', () => {
    it('starts a seating when a party sits down and ends it when the table is cleared', async () => {
      const seat = setup(TableStatus.AVAILABLE);
      const seated = await seat.service.transition({
        restaurantId: 'r1',
        tableId: 't1',
        to: TableStatus.OCCUPIED,
        actor: { type: 'GUEST' },
      });
      expect(seated.table.seatingId).toEqual(expect.any(String));

      const clear = setup(TableStatus.NEEDS_BILL, 'party-1');
      const cleared = await clear.service.transition({
        restaurantId: 'r1',
        tableId: 't1',
        to: TableStatus.CLEANING,
        actor: admin,
      });
      expect(cleared.table.seatingId).toBeNull();
    });

    it('keeps the same seating while the party stays', async () => {
      const { service } = setup(TableStatus.READY_TO_SERVE, 'party-1');
      const result = await service.transition({
        restaurantId: 'r1',
        tableId: 't1',
        to: TableStatus.OCCUPIED,
        actor: staff(UserRole.WAITER),
      });
      expect(result.table.seatingId).toBe('party-1');
    });

    it("refuses a previous party's guest token", () => {
      const { service } = setup(TableStatus.OCCUPIED, 'party-2');
      const guest = {
        typ: 'guest' as const,
        restaurantId: 'r1',
        tableId: 't1',
        sessionId: 's',
        seatingId: 'party-1',
      };
      expect(() =>
        service.assertGuestSeating(
          { status: 'OCCUPIED', seatingId: 'party-2' },
          guest,
        ),
      ).toThrow(AppException);
      expect(() =>
        service.assertGuestSeating(
          { status: 'OCCUPIED', seatingId: 'party-1' },
          guest,
        ),
      ).not.toThrow();
    });
  });

  it('emits only through emit(), never from transition() itself', async () => {
    const { service, events } = setup(TableStatus.CLEANING);
    const result = await service.transition({
      restaurantId: 'r1',
      tableId: 't1',
      to: TableStatus.AVAILABLE,
      actor: admin,
    });
    expect(events.emitTableStatusChanged).not.toHaveBeenCalled();
    service.emit(result);
    expect(events.emitTableStatusChanged).toHaveBeenCalledWith(result.event);
  });
});

describe('order sync (Module 4)', () => {
  const order = (id: string, status: string): FakeOrder => ({
    id,
    restaurantId: 'r1',
    tableId: 't1',
    status,
  });

  it('serving marks ready orders SERVED and returns to ORDERED while food is still cooking', async () => {
    const { service, db, events } = setup(
      TableStatus.READY_TO_SERVE,
      'party-1',
      [order('o1', 'READY'), order('o2', 'PREPARING')],
    );
    const result = await service.transition({
      restaurantId: 'r1',
      tableId: 't1',
      to: TableStatus.OCCUPIED,
      actor: staff(UserRole.WAITER),
    });
    expect(db.orders.map((o) => o.status)).toEqual(['SERVED', 'PREPARING']);
    expect(result.table.status).toBe(TableStatus.ORDERED);
    expect(result.followUps).toEqual([
      expect.objectContaining({
        previousStatus: 'OCCUPIED',
        status: 'ORDERED',
      }),
    ]);

    service.emit(result);
    expect(events.emitTableStatusChanged).toHaveBeenCalledTimes(2);
    expect(events.emitOrderStatusChanged).toHaveBeenCalledWith(
      expect.objectContaining({ orderId: 'o1', status: 'SERVED' }),
    );
  });

  it('serving the last food leaves the table OCCUPIED', async () => {
    const { service } = setup(TableStatus.READY_TO_SERVE, 'party-1', [
      order('o1', 'READY'),
    ]);
    const result = await service.transition({
      restaurantId: 'r1',
      tableId: 't1',
      to: TableStatus.OCCUPIED,
      actor: staff(UserRole.WAITER),
    });
    expect(result.table.status).toBe(TableStatus.OCCUPIED);
    expect(result.followUps).toBeUndefined();
  });

  it('clearing a table leaves nothing on the KDS', async () => {
    const { service, db } = setup(TableStatus.READY_TO_SERVE, 'party-1', [
      order('o1', 'READY'),
      order('o2', 'PLACED'),
    ]);
    await service.transition({
      restaurantId: 'r1',
      tableId: 't1',
      to: TableStatus.CLEANING,
      override: true,
      reason: 'Walk-out',
      actor: staff(UserRole.WAITER),
    });
    expect(db.orders.map((o) => o.status)).toEqual(['SERVED', 'CANCELLED']);
  });
});
