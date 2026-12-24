import {
  ErrorCode,
  findOrderTransition,
  OrderStatus,
  UserRole,
} from '@snapdine/types';
import { AppException } from '../../common/errors';
import type { TableActor } from '../tables/table-status.service';
import { assertOrderTransition, moveOrder } from './order-transitions';

const ALL = Object.values(OrderStatus);
const kitchen: TableActor = {
  type: 'STAFF',
  userId: 'k1',
  role: UserRole.KITCHEN,
};
const waiter: TableActor = {
  type: 'STAFF',
  userId: 'w1',
  role: UserRole.WAITER,
};

const codeOf = (fn: () => unknown) => {
  try {
    fn();
  } catch (error) {
    return (error as AppException).code;
  }
  return undefined;
};

describe('order state machine', () => {
  // Every (from, to) pair against the shared table.
  for (const from of ALL) {
    for (const to of ALL.filter((s) => s !== from)) {
      const rule = findOrderTransition(from, to);
      it(`${from} → ${to} is ${rule ? 'allowed' : 'rejected'}`, () => {
        const by = rule?.by[0];
        const actor: TableActor =
          by === 'SYSTEM' || by === 'GUEST'
            ? { type: by }
            : {
                type: 'STAFF',
                userId: 'u',
                role: (by as UserRole) ?? UserRole.RESTAURANT_ADMIN,
              };
        const code = codeOf(() => assertOrderTransition(from, to, actor));
        expect(code).toBe(
          rule ? undefined : ErrorCode.ORDER_TRANSITION_INVALID,
        );
      });
    }
  }

  it('keeps cooking actions in the kitchen', () => {
    expect(
      codeOf(() =>
        assertOrderTransition(OrderStatus.PLACED, OrderStatus.ACCEPTED, waiter),
      ),
    ).toBe(ErrorCode.AUTH_FORBIDDEN_ROLE);
    expect(
      codeOf(() =>
        assertOrderTransition(OrderStatus.PREPARING, OrderStatus.READY, waiter),
      ),
    ).toBe(ErrorCode.AUTH_FORBIDDEN_ROLE);
    expect(
      codeOf(() =>
        assertOrderTransition(OrderStatus.READY, OrderStatus.SERVED, waiter),
      ),
    ).toBeUndefined();
  });

  it('never revives a cancelled or billed order', () => {
    for (const to of ALL) {
      expect(findOrderTransition(OrderStatus.CANCELLED, to)).toBeUndefined();
      expect(findOrderTransition(OrderStatus.BILLED, to)).toBeUndefined();
    }
  });
});

describe('moveOrder', () => {
  const fakeDb = (current: OrderStatus) => {
    const logs: unknown[] = [];
    return {
      logs,
      order: {
        updateMany: jest.fn(async ({ where }) => ({
          count: where.status === current ? 1 : 0,
        })),
        findUnique: jest.fn(async () => ({ status: current })),
      },
      orderStatusLog: { create: jest.fn(async ({ data }) => logs.push(data)) },
    };
  };
  const order = {
    id: 'o1',
    restaurantId: 'r1',
    tableId: 't1',
    status: OrderStatus.PREPARING,
  };

  it('writes the audit row and returns the event', async () => {
    const db = fakeDb(OrderStatus.PREPARING);
    const event = await moveOrder(
      db as never,
      order,
      OrderStatus.READY,
      kitchen,
    );
    expect(event).toMatchObject({
      orderId: 'o1',
      status: 'READY',
      previousStatus: 'PREPARING',
    });
    expect(db.logs).toEqual([
      expect.objectContaining({
        fromStatus: 'PREPARING',
        toStatus: 'READY',
        actorUserId: 'k1',
      }),
    ]);
  });

  it('reports a conflict when another screen moved the order first', async () => {
    const db = fakeDb(OrderStatus.READY); // someone already marked it ready
    await expect(
      moveOrder(db as never, order, OrderStatus.READY, kitchen),
    ).rejects.toMatchObject({
      code: ErrorCode.ORDER_STATUS_CONFLICT,
    });
    expect(db.logs).toHaveLength(0);
  });
});
