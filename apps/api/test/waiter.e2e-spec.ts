import * as request from 'supertest';
import type { Socket } from 'socket.io-client';
import {
  ErrorCode,
  FloorTable,
  KitchenQueue,
  KitchenTicket,
  ManualPaymentResult,
  MyTablesResponse,
  OrderCreatedEvent,
  TableBill,
  WaiterAssignedEvent,
  WaiterEarnings,
} from '@snapdine/types';
import {
  addStaff,
  cleanupRestaurants,
  closeSocket,
  connectSocket,
  createTestApp,
  TestApp,
  waitForEvent,
} from './utils/test-app';

const SLUG_PREFIX = 'e2e-waiter-';
const PASSWORD = 'Passw0rd!';
const email = (name: string) => `e2e-waiter-${name}@test.local`;

describe('Waiter app (e2e)', () => {
  let t: TestApp;
  let owner: string;
  let restaurantId: string;
  let kitchen: string;
  let waiterA: { id: string; token: string };
  let waiterB: { id: string; token: string };
  let pizzaId: string;
  let soupId: string;
  let otherOwner: string;
  const sockets: Socket[] = [];
  let labelSeq = 0;

  const api = (method: 'get' | 'post' | 'patch', path: string, token: string) =>
    request(t.baseUrl)
      [method](t.api(path))
      .set('Authorization', `Bearer ${token}`);

  const newTable = async (token = owner) =>
    (
      await api('post', '/admin/tables', token)
        .send({ label: `W${++labelSeq}`, capacity: 4 })
        .expect(201)
    ).body as FloorTable;

  // Seated through the guest QR flow; returns the guest token.
  const seatByQr = async (table: FloorTable) => {
    const qr = (
      await api('post', `/admin/tables/${table.id}/qr`, owner).expect(201)
    ).body;
    return (
      await request(t.baseUrl)
        .post(t.api(`/auth/tables/${qr.qrToken}/session`))
        .expect(201)
    ).body.accessToken as string;
  };

  const manualOrder = (
    tableId: string,
    token = waiterA.token,
    items?: unknown[],
  ) =>
    api('post', '/waiter/orders/manual', token).send({
      tableId,
      items: items ?? [
        { menuItemId: pizzaId, quantity: 2, notes: 'No olives' },
      ],
    });

  const cookToReady = async (orderId: string) => {
    await api('post', `/kitchen/orders/${orderId}/accept`, kitchen)
      .send({ cookMinutes: 10 })
      .expect(200);
    await api('patch', `/kitchen/orders/${orderId}/status`, kitchen)
      .send({ status: 'READY', expectedStatus: 'PREPARING' })
      .expect(200);
  };

  const tableRow = (tableId: string) =>
    t.prisma.restaurantTable.findUniqueOrThrow({ where: { id: tableId } });

  const endAllShifts = () =>
    t.prisma.waiterShift.updateMany({
      where: { restaurantId, endedAt: null },
      data: { endedAt: new Date() },
    });

  let keySeq = 0;
  const key = () => `e2e-key-${Date.now()}-${++keySeq}`;

  beforeAll(async () => {
    t = await createTestApp();
    await cleanupRestaurants(t.prisma, SLUG_PREFIX);
    const register = async (name: string, who: string) =>
      (
        await request(t.baseUrl)
          .post(t.api('/auth/register'))
          .send({
            restaurant: { name, addressLine1: '1 Floor St', city: 'Testville' },
            owner: {
              email: email(who),
              password: PASSWORD,
              firstName: 'Wren',
              lastName: 'Owner',
            },
          })
          .expect(201)
      ).body;
    const reg = await register('E2E Waiter Cafe', 'owner');
    owner = reg.accessToken;
    restaurantId = reg.user.restaurantId;
    otherOwner = (await register('E2E Waiter Rival', 'rival')).accessToken;

    // 5% tax, 10% service charge: bills must add these up exactly.
    await t.prisma.restaurant.update({
      where: { id: restaurantId },
      data: { taxRatePercent: 5, serviceChargePercent: 10 },
    });
    kitchen = (
      await addStaff(t, owner, { email: email('cook'), role: 'KITCHEN' })
    ).token;
    waiterA = await addStaff(t, owner, {
      email: email('ana'),
      role: 'WAITER',
      firstName: 'Ana',
    });
    waiterB = await addStaff(t, owner, {
      email: email('ben'),
      role: 'WAITER',
      firstName: 'Ben',
    });
    pizzaId = (
      await t.prisma.menuItem.create({
        data: { restaurantId, name: 'Pizza', price: '249.50' },
      })
    ).id;
    soupId = (
      await t.prisma.menuItem.create({
        data: { restaurantId, name: 'Soup', price: 90 },
      })
    ).id;
  });

  afterAll(async () => {
    await Promise.all(sockets.map(closeSocket));
    await cleanupRestaurants(t.prisma, SLUG_PREFIX);
    await t.app.close();
  });

  describe('shifts & load balancing', () => {
    afterEach(endAllShifts);

    it('clocks in and out, refusing a second open shift', async () => {
      const started = await api(
        'post',
        '/waiter/shift/start',
        waiterA.token,
      ).expect(200);
      expect(started.body).toMatchObject({ onShift: true });
      const again = await api(
        'post',
        '/waiter/shift/start',
        waiterA.token,
      ).expect(409);
      expect(again.body.code).toBe(ErrorCode.SHIFT_ALREADY_OPEN);
      await api('post', '/waiter/shift/end', waiterA.token).expect(200);
      const notOpen = await api(
        'post',
        '/waiter/shift/end',
        waiterA.token,
      ).expect(409);
      expect(notOpen.body.code).toBe(ErrorCode.SHIFT_NOT_OPEN);
    });

    it('spreads newly seated tables across on-shift waiters, fewest tables first', async () => {
      await api('post', '/waiter/shift/start', waiterA.token).expect(200);
      await api('post', '/waiter/shift/start', waiterB.token).expect(200);
      const socket = await connectSocket(t.baseUrl, waiterA.token);
      sockets.push(socket);
      const assigned = waitForEvent<WaiterAssignedEvent>(
        socket,
        'waiter.assigned',
      );

      const tables = [await newTable(), await newTable(), await newTable()];
      for (const table of tables) await seatByQr(table);

      const event = await assigned;
      expect(event).toMatchObject({ reason: 'SEATED', tableId: tables[0]!.id });
      const owners = await Promise.all(
        tables.map(async (tb) => (await tableRow(tb.id)).assignedWaiterId),
      );
      const counts = [waiterA.id, waiterB.id].map(
        (id) => owners.filter((o) => o === id).length,
      );
      expect(counts.sort()).toEqual([1, 2]);

      // My tables shows exactly mine, with nothing needing attention yet.
      const mine = (
        await api('get', '/waiter/my-tables', waiterA.token).expect(200)
      ).body as MyTablesResponse;
      expect(mine.shift.onShift).toBe(true);
      expect(mine.tables.map((tb) => tb.id).sort()).toEqual(
        tables
          .filter((_, i) => owners[i] === waiterA.id)
          .map((tb) => tb.id)
          .sort(),
      );
      expect(mine.attentionCount).toBe(0);

      // Ben leaves: his guests are handed to Ana.
      await api('post', '/waiter/shift/end', waiterB.token).expect(200);
      for (const tb of tables) {
        expect((await tableRow(tb.id)).assignedWaiterId).toBe(waiterA.id);
      }
    });

    it("keeps a manager's assignment while that waiter is on shift", async () => {
      await api('post', '/waiter/shift/start', waiterA.token).expect(200);
      await api('post', '/waiter/shift/start', waiterB.token).expect(200);
      const table = await newTable();
      await api('patch', `/admin/tables/${table.id}`, owner)
        .send({ assignedWaiterId: waiterB.id })
        .expect(200);
      await seatByQr(table);
      expect((await tableRow(table.id)).assignedWaiterId).toBe(waiterB.id);
    });

    it('never gives two simultaneous seatings to the same "least busy" waiter', async () => {
      // Clear the slate: everyone's existing seated tables are done.
      await t.prisma.restaurantTable.updateMany({
        where: { restaurantId },
        data: { status: 'AVAILABLE', seatingId: null, assignedWaiterId: null },
      });
      await api('post', '/waiter/shift/start', waiterA.token).expect(200);
      await api('post', '/waiter/shift/start', waiterB.token).expect(200);
      const tables = await Promise.all([
        newTable(),
        newTable(),
        newTable(),
        newTable(),
      ]);
      await Promise.all(tables.map(seatByQr));
      const owners = await Promise.all(
        tables.map(async (tb) => (await tableRow(tb.id)).assignedWaiterId),
      );
      expect(owners.filter((o) => o === waiterA.id)).toHaveLength(2);
      expect(owners.filter((o) => o === waiterB.id)).toHaveLength(2);
    });
  });

  describe('manual orders', () => {
    it('seats a free table and reaches the KDS exactly like a guest order', async () => {
      const kitchenSocket = await connectSocket(t.baseUrl, kitchen);
      sockets.push(kitchenSocket);

      // A guest order at one table...
      const guestTable = await newTable();
      const guest = await seatByQr(guestTable);
      const guestCreated = waitForEvent<OrderCreatedEvent>(
        kitchenSocket,
        'order.created',
      );
      const guestOrder = (
        await request(t.baseUrl)
          .post(t.api('/customer/orders'))
          .set('Authorization', `Bearer ${guest}`)
          .send({
            items: [{ menuItemId: pizzaId, quantity: 2, notes: 'No olives' }],
          })
          .expect(201)
      ).body;
      const guestEvent = await guestCreated;

      // ...and a waiter-keyed one at a free table.
      const freeTable = await newTable();
      const manualCreated = waitForEvent<OrderCreatedEvent>(
        kitchenSocket,
        'order.created',
      );
      const manual = (await manualOrder(freeTable.id).expect(201)).body;
      const manualEvent = await manualCreated;

      expect(manual).toMatchObject({
        source: 'WAITER_MANUAL',
        subtotal: '499',
      });
      expect(guestOrder.source).toBe('QR_GUEST');
      const seated = await tableRow(freeTable.id);
      expect(seated.status).toBe('ORDERED');
      expect(manual.seatingId).toBe(seated.seatingId);

      // Same event shape, same ticket shape: only identity and source differ.
      expect(Object.keys(manualEvent).sort()).toEqual(
        Object.keys(guestEvent).sort(),
      );
      expect(manualEvent).toMatchObject({
        status: 'PLACED',
        source: 'WAITER_MANUAL',
      });

      const queue = (await api('get', '/kitchen/orders', kitchen).expect(200))
        .body as KitchenQueue;
      const strip = (tk: KitchenTicket) => ({
        ...tk,
        id: undefined,
        code: undefined,
        table: undefined,
        createdAt: undefined,
        statusChangedAt: undefined,
        source: undefined,
        items: tk.items.map((i) => ({ ...i, id: undefined })),
      });
      const guestTicket = queue.tickets.find((tk) => tk.id === guestOrder.id)!;
      const manualTicket = queue.tickets.find((tk) => tk.id === manual.id)!;
      expect(manualTicket.source).toBe('WAITER_MANUAL');
      expect(strip(manualTicket)).toEqual(strip(guestTicket));
    });

    it('refuses a table that is being cleaned, unknown dishes and other tenants', async () => {
      const table = await newTable();
      await seatByQr(table);
      await t.prisma.restaurantTable.update({
        where: { id: table.id },
        data: { status: 'CLEANING', seatingId: null },
      });
      const cleaning = await manualOrder(table.id).expect(409);
      expect(cleaning.body.code).toBe(ErrorCode.TABLE_NOT_SEATABLE);

      const free = await newTable();
      const unknown = await manualOrder(free.id, waiterA.token, [
        { menuItemId: 'nope', quantity: 1 },
      ]).expect(422);
      expect(unknown.body.code).toBe(ErrorCode.MENU_ITEM_NOT_FOUND);
      // Rolled back: the failed order did not seat the table.
      expect((await tableRow(free.id)).status).toBe('AVAILABLE');

      const rivalTable = await newTable(otherOwner);
      const foreign = await manualOrder(rivalTable.id).expect(404);
      expect(foreign.body.code).toBe(ErrorCode.TABLE_NOT_FOUND);

      const invalid = await manualOrder(free.id, waiterA.token, []).expect(400);
      expect(invalid.body.code).toBe(ErrorCode.VALIDATION_FAILED);
    });

    it('is closed to the kitchen', async () => {
      const table = await newTable();
      await manualOrder(table.id, kitchen).expect(403);
      await api('get', '/waiter/my-tables', kitchen).expect(403);
    });
  });

  describe('serve, bill and pay', () => {
    it('serves the last ready order and frees the table for more', async () => {
      const table = await newTable();
      const orderId = (await manualOrder(table.id).expect(201)).body.id;
      await cookToReady(orderId);
      expect((await tableRow(table.id)).status).toBe('READY_TO_SERVE');

      await api(
        'post',
        `/waiter/orders/${orderId}/serve`,
        waiterA.token,
      ).expect(200);
      expect(
        (await t.prisma.order.findUniqueOrThrow({ where: { id: orderId } }))
          .status,
      ).toBe('SERVED');
      expect((await tableRow(table.id)).status).toBe('OCCUPIED');

      const twice = await api(
        'post',
        `/waiter/orders/${orderId}/serve`,
        waiterA.token,
      ).expect(409);
      expect(twice.body.code).toBe(ErrorCode.ORDER_TRANSITION_INVALID);
    });

    it('settles the whole table: tax, service, cash change, tip, idempotent retry', async () => {
      const table = await newTable();
      const first = (await manualOrder(table.id).expect(201)).body.id; // 2 × 249.50
      const second = (
        await manualOrder(table.id, waiterA.token, [
          { menuItemId: soupId, quantity: 1 },
        ]).expect(201)
      ).body.id; // 90

      // Food still cooking: can't pay yet.
      let bill = (
        await api(
          'get',
          `/waiter/tables/${table.id}/bill`,
          waiterA.token,
        ).expect(200)
      ).body as TableBill;
      expect(bill.blockingOrderIds.sort()).toEqual([first, second].sort());
      const early = await api('post', '/waiter/payments/manual', waiterA.token)
        .send({
          tableId: table.id,
          method: 'CASH',
          amount: bill.total,
          idempotencyKey: key(),
        })
        .expect(409);
      expect(early.body.code).toBe(ErrorCode.BILL_FOOD_NOT_SERVED);

      for (const id of [first, second]) {
        await cookToReady(id);
        await api('post', `/waiter/orders/${id}/serve`, waiterA.token).expect(
          200,
        );
      }
      bill = (
        await api(
          'get',
          `/waiter/tables/${table.id}/bill`,
          waiterA.token,
        ).expect(200)
      ).body;
      // 589.00 food, 5% tax 29.45, 10% service 58.90.
      expect(bill).toMatchObject({
        subtotal: '589.00',
        taxAmount: '29.45',
        serviceCharge: '58.90',
        total: '677.35',
        blockingOrderIds: [],
      });

      const stale = await api('post', '/waiter/payments/manual', waiterA.token)
        .send({
          tableId: table.id,
          method: 'CARD',
          amount: '600.00',
          idempotencyKey: key(),
        })
        .expect(422);
      expect(stale.body.code).toBe(ErrorCode.PAYMENT_AMOUNT_MISMATCH);
      expect(stale.body.details[0].expected).toBe('677.35');

      const short = await api('post', '/waiter/payments/manual', waiterA.token)
        .send({
          tableId: table.id,
          method: 'CASH',
          amount: '677.35',
          tipAmount: '50',
          tenderedAmount: '700',
          idempotencyKey: key(),
        })
        .expect(422);
      expect(short.body.code).toBe(ErrorCode.PAYMENT_TENDER_TOO_LOW);

      const attempt = {
        tableId: table.id,
        method: 'CASH',
        amount: '677.35',
        tipAmount: '50',
        tenderedAmount: '1000',
        idempotencyKey: key(),
      };
      const paid = (
        await api('post', '/waiter/payments/manual', waiterA.token)
          .send(attempt)
          .expect(200)
      ).body as ManualPaymentResult;
      expect(paid).toMatchObject({
        amount: '677.35',
        tipAmount: '50.00',
        changeGiven: '272.65',
        replayed: false,
      });
      expect(paid.paidOrderIds.sort()).toEqual([first, second].sort());

      const orders = await t.prisma.order.findMany({
        where: { id: { in: [first, second] } },
      });
      expect(orders.every((o) => o.status === 'BILLED' && o.paidAt)).toBe(true);
      expect((await tableRow(table.id)).status).toBe('CLEANING');

      // A phone retry with the same key: the first result, no second charge.
      const retry = (
        await api('post', '/waiter/payments/manual', waiterA.token)
          .send(attempt)
          .expect(200)
      ).body as ManualPaymentResult;
      expect(retry).toMatchObject({
        paymentId: paid.paymentId,
        replayed: true,
      });
      expect(
        await t.prisma.payment.count({ where: { tableId: table.id } }),
      ).toBe(1);

      const nothing = await api(
        'post',
        '/waiter/payments/manual',
        waiterA.token,
      )
        .send({ ...attempt, idempotencyKey: key() })
        .expect(409);
      expect(nothing.body.code).toBe(ErrorCode.BILL_NOTHING_TO_PAY);

      // Spec QA: the cash tip lands in Ana's earnings, not Ben's.
      const earnings = (
        await api('get', '/waiter/earnings?range=today', waiterA.token).expect(
          200,
        )
      ).body as WaiterEarnings;
      expect(earnings).toMatchObject({
        total: '50.00',
        cash: '50.00',
        card: '0.00',
        tipCount: 1,
      });
      expect(earnings.days).toHaveLength(1);
      expect(earnings.recent[0]).toMatchObject({
        amount: '50.00',
        tableLabel: table.label,
      });
      const ben = (
        await api('get', '/waiter/earnings', waiterB.token).expect(200)
      ).body as WaiterEarnings;
      expect(ben.total).toBe('0.00');

      // A tip left on the table after paying.
      await api('post', '/waiter/tips/manual', waiterA.token)
        .send({ orderId: first, amount: '20', method: 'CASH' })
        .expect(201);
      const week = (
        await api('get', '/waiter/earnings?range=week', waiterA.token).expect(
          200,
        )
      ).body as WaiterEarnings;
      expect(week).toMatchObject({
        total: '70.00',
        cash: '70.00',
        tipCount: 2,
      });
      expect(week.days).toHaveLength(7);

      // Table is then cleaned and free for the next party.
      await api('post', `/staff/tables/${table.id}/transitions`, waiterA.token)
        .send({ to: 'AVAILABLE', expectedStatus: 'CLEANING' })
        .expect(200);
    });

    it('validates money and keeps bills inside the tenant', async () => {
      const table = await newTable();
      const bad = await api('post', '/waiter/payments/manual', waiterA.token)
        .send({
          tableId: table.id,
          method: 'UPI',
          amount: '-5',
          idempotencyKey: 'x',
        })
        .expect(400);
      expect(bad.body.code).toBe(ErrorCode.VALIDATION_FAILED);
      const fields = (bad.body.details as Array<{ field: string }>).map(
        (d) => d.field,
      );
      expect(fields).toEqual(
        expect.arrayContaining(['method', 'amount', 'idempotencyKey']),
      );

      const rivalTable = await newTable(otherOwner);
      await api(
        'get',
        `/waiter/tables/${rivalTable.id}/bill`,
        waiterA.token,
      ).expect(404);

      const range = await api(
        'get',
        '/waiter/earnings?range=year',
        waiterA.token,
      ).expect(400);
      expect(range.body.code).toBe(ErrorCode.VALIDATION_FAILED);
    });
  });
});
