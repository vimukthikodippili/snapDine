import * as request from 'supertest';
import type { Socket } from 'socket.io-client';
import {
  BillUpdatedEvent,
  ErrorCode,
  FloorTable,
  GuestBill,
  GuestOrdersResponse,
  OrderCookTimeSetEvent,
  OrderStatusChangedEvent,
  PaymentIntentResult,
  TableCallEvent,
  TableCallState,
  TablePaidEvent,
  TEST_CARDS,
  WaiterEarnings,
} from '@snapdine/types';
import {
  addStaff,
  cleanupRestaurants,
  closeSocket,
  connectSocket,
  createTestApp,
  receivesWithin,
  TestApp,
  waitForEvent,
} from './utils/test-app';

const SLUG_PREFIX = 'e2e-guest-';
const PASSWORD = 'Passw0rd!';
const email = (name: string) => `e2e-guest-${name}@test.local`;

describe('Customer ordering PWA (e2e)', () => {
  let t: TestApp;
  let owner: string;
  let restaurantId: string;
  let kitchen: string;
  let waiter: { id: string; token: string };
  let pizzaId: string;
  let soupId: string;
  const sockets: Socket[] = [];
  let labelSeq = 0;
  let keySeq = 0;
  const key = () => `e2e-guest-${Date.now()}-${++keySeq}`;

  const api = (method: 'get' | 'post' | 'patch', path: string, token: string) =>
    request(t.baseUrl)
      [method](t.api(path))
      .set('Authorization', `Bearer ${token}`);

  const newTable = async () =>
    (
      await api('post', '/admin/tables', owner)
        .send({ label: `G${++labelSeq}`, capacity: 4 })
        .expect(201)
    ).body as FloorTable;

  const qrOf = async (table: FloorTable) =>
    (await api('post', `/admin/tables/${table.id}/qr`, owner).expect(201)).body
      .qrToken as string;

  // One phone scanning the table's QR code.
  const scan = async (qrToken: string) =>
    (
      await request(t.baseUrl)
        .post(t.api(`/auth/tables/${qrToken}/session`))
        .expect(201)
    ).body.accessToken as string;

  const order = async (guest: string, items: unknown[]) =>
    (await api('post', '/customer/orders', guest).send({ items }).expect(201))
      .body.id as string;

  const cookAndServe = async (orderId: string) => {
    await api('post', `/kitchen/orders/${orderId}/accept`, kitchen)
      .send({ cookMinutes: 10 })
      .expect(200);
    await api('patch', `/kitchen/orders/${orderId}/status`, kitchen)
      .send({ status: 'READY', expectedStatus: 'PREPARING' })
      .expect(200);
    await api('post', `/waiter/orders/${orderId}/serve`, waiter.token).expect(
      200,
    );
  };

  const pay = async (
    guest: string,
    body: Record<string, unknown>,
    card: string = TEST_CARDS.success,
  ) => {
    const intent = (
      await api('post', '/customer/payments', guest)
        .send({ idempotencyKey: key(), ...body })
        .expect(201)
    ).body as PaymentIntentResult;
    const confirmed = await api(
      'post',
      `/customer/payments/${intent.paymentId}/confirm`,
      guest,
    ).send({
      cardNumber: card,
    });
    return { intent, confirmed };
  };

  const tableRow = (id: string) =>
    t.prisma.restaurantTable.findUniqueOrThrow({ where: { id } });

  beforeAll(async () => {
    t = await createTestApp();
    await cleanupRestaurants(t.prisma, SLUG_PREFIX);
    const reg = (
      await request(t.baseUrl)
        .post(t.api('/auth/register'))
        .send({
          restaurant: {
            name: 'E2E Guest Kitchen',
            addressLine1: '1 Menu St',
            city: 'Testville',
          },
          owner: {
            email: email('owner'),
            password: PASSWORD,
            firstName: 'Gina',
            lastName: 'Owner',
          },
        })
        .expect(201)
    ).body;
    owner = reg.accessToken;
    restaurantId = reg.user.restaurantId;
    await t.prisma.restaurant.update({
      where: { id: restaurantId },
      data: { taxRatePercent: 5, serviceChargePercent: 0 },
    });
    kitchen = (
      await addStaff(t, owner, { email: email('cook'), role: 'KITCHEN' })
    ).token;
    waiter = await addStaff(t, owner, {
      email: email('wendy'),
      role: 'WAITER',
      firstName: 'Wendy',
    });
    // On shift: newly seated tables are assigned to Wendy (tips go to her).
    await api('post', '/waiter/shift/start', waiter.token).expect(200);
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

  it('runs the full path: scan → order → live countdown → ready → split payment with tip', async () => {
    const table = await newTable();
    const qr = await qrOf(table);

    // Scan: the table flips to OCCUPIED and is Wendy's.
    const phoneA = await scan(qr);
    const row = await tableRow(table.id);
    expect(row.status).toBe('OCCUPIED');
    expect(row.assignedWaiterId).toBe(waiter.id);
    const phoneB = await scan(qr); // a friend joins the same party
    const guestSocket = await connectSocket(t.baseUrl, phoneA);
    sockets.push(guestSocket);

    // Order with a note: the table flips to ORDERED, the KDS has it.
    const orderId = await order(phoneA, [
      { menuItemId: pizzaId, quantity: 2, notes: 'Extra crispy' },
      { menuItemId: soupId, quantity: 1 },
    ]);
    expect((await tableRow(table.id)).status).toBe('ORDERED');
    const queue = (await api('get', '/kitchen/orders', kitchen).expect(200))
      .body;
    expect(
      queue.tickets.find((tk: { id: string }) => tk.id === orderId).items[0]
        .notes,
    ).toBe('Extra crispy');

    // Kitchen: 12 minutes → the guest's countdown is exactly 12:00.
    const cookTime = waitForEvent<OrderCookTimeSetEvent>(
      guestSocket,
      'order.cook_time_set',
    );
    const preparing = waitForEvent<OrderStatusChangedEvent>(
      guestSocket,
      'order.status_changed',
    );
    await api('post', `/kitchen/orders/${orderId}/accept`, kitchen)
      .send({ cookMinutes: 12 })
      .expect(200);
    const cook = await cookTime;
    expect(
      Date.parse(cook.estimatedReadyAt) - Date.parse(cook.serverTime),
    ).toBe(720_000);
    expect((await preparing).status).toBe('PREPARING');

    // Ready: pushed to the status screen without a refetch.
    const ready = waitForEvent<OrderStatusChangedEvent>(
      guestSocket,
      'order.status_changed',
    );
    await api('patch', `/kitchen/orders/${orderId}/status`, kitchen)
      .send({ status: 'READY', expectedStatus: 'PREPARING' })
      .expect(200);
    expect((await ready).status).toBe('READY');
    const mine = (await api('get', '/customer/orders', phoneA).expect(200))
      .body as GuestOrdersResponse;
    expect(mine.orders[0]).toMatchObject({
      id: orderId,
      status: 'READY',
      mine: true,
    });
    const friends = (await api('get', '/customer/orders', phoneB).expect(200))
      .body as GuestOrdersResponse;
    expect(friends.orders[0]!.mine).toBe(false);

    // Bill: 589.00 + 5% tax = 618.45, split 2 ways.
    let bill = (await api('get', '/customer/bill', phoneA).expect(200))
      .body as GuestBill;
    expect(bill).toMatchObject({
      total: '618.45',
      balance: '618.45',
      waiterName: 'Wendy',
      settled: false,
    });

    const updated = waitForEvent<BillUpdatedEvent>(guestSocket, 'bill.updated');
    const first = await pay(phoneA, {
      mode: 'EQUAL_SHARE',
      parts: 2,
      tipAmount: '30',
    });
    expect(first.intent).toMatchObject({
      amount: '309.23',
      tipAmount: '30.00',
      charge: '339.23',
    });
    expect(first.confirmed.status).toBe(200);
    expect(await updated).toMatchObject({ balance: '309.22', settled: false });

    bill = (await api('get', '/customer/bill', phoneB).expect(200)).body;
    expect(bill.split).toMatchObject({ parts: 2, paidShares: 1 });
    expect(bill.lockedMode).toBe('EQUAL_SHARE');

    // The second share takes the remainder and settles the table.
    const paidEvent = waitForEvent<TablePaidEvent>(guestSocket, 'table.paid');
    const second = await pay(phoneB, { mode: 'EQUAL_SHARE' });
    expect(second.intent.amount).toBe('309.22');
    expect(second.confirmed.body).toMatchObject({
      balance: '0.00',
      settled: true,
    });
    await paidEvent;

    // Paid before serving: the order becomes BILLED the moment it's served.
    await api('post', `/waiter/orders/${orderId}/serve`, waiter.token).expect(
      200,
    );
    expect(
      (await t.prisma.order.findUniqueOrThrow({ where: { id: orderId } }))
        .status,
    ).toBe('BILLED');

    // The tip reached Wendy; the floor shows the table as paid; guests can leave.
    const earnings = (
      await api('get', '/waiter/earnings', waiter.token).expect(200)
    ).body as WaiterEarnings;
    expect(earnings).toMatchObject({ total: '30.00', online: '30.00' });
    const floor = (await api('get', '/staff/tables', owner).expect(200))
      .body as FloorTable[];
    expect(floor.find((f) => f.id === table.id)).toMatchObject({
      billSettled: true,
      status: 'OCCUPIED',
    });
    await api('post', `/staff/tables/${table.id}/transitions`, waiter.token)
      .send({ to: 'CLEANING', expectedStatus: 'OCCUPIED' })
      .expect(200);
  });

  describe('payments', () => {
    it('declines the decline card, replays intents, and never confirms twice', async () => {
      const table = await newTable();
      const guest = await scan(await qrOf(table));
      await order(guest, [{ menuItemId: soupId, quantity: 1 }]);

      const idempotencyKey = key();
      const intent = (
        await api('post', '/customer/payments', guest)
          .send({ mode: 'FULL', idempotencyKey })
          .expect(201)
      ).body as PaymentIntentResult;
      expect(intent).toMatchObject({
        amount: '94.50',
        provider: 'TEST',
        replayed: false,
      });
      expect(intent.clientSecret).toBeTruthy();
      const replay = (
        await api('post', '/customer/payments', guest)
          .send({ mode: 'FULL', idempotencyKey })
          .expect(201)
      ).body as PaymentIntentResult;
      expect(replay).toMatchObject({
        paymentId: intent.paymentId,
        replayed: true,
      });

      const declined = await api(
        'post',
        `/customer/payments/${intent.paymentId}/confirm`,
        guest,
      )
        .send({ cardNumber: TEST_CARDS.decline })
        .expect(402);
      expect(declined.body.code).toBe(ErrorCode.PAYMENT_DECLINED);
      const again = await api(
        'post',
        `/customer/payments/${intent.paymentId}/confirm`,
        guest,
      )
        .send({ cardNumber: TEST_CARDS.success })
        .expect(402);
      // A declined attempt stays declined (never "already completed"); the
      // client opens a fresh attempt with a new idempotency key.
      expect(again.body.code).toBe(ErrorCode.PAYMENT_DECLINED);

      const typo = await api('post', '/customer/payments', guest)
        .send({ mode: 'FULL', idempotencyKey: key() })
        .expect(201);
      const bad = await api(
        'post',
        `/customer/payments/${typo.body.paymentId}/confirm`,
        guest,
      )
        .send({ cardNumber: '4242 4242 4242 4241' })
        .expect(400);
      expect(bad.body.code).toBe(ErrorCode.VALIDATION_FAILED);

      const ok = await pay(guest, { mode: 'FULL' });
      expect(ok.confirmed.body).toMatchObject({ settled: true });
      const nothing = await api('post', '/customer/payments', guest)
        .send({ mode: 'FULL', idempotencyKey: key() })
        .expect(409);
      expect(nothing.body.code).toBe(ErrorCode.BILL_NOTHING_TO_PAY);
    });

    it('pays just my items, locks the split mode, and the waiter takes the rest', async () => {
      const table = await newTable();
      const qr = await qrOf(table);
      const ana = await scan(qr);
      const ben = await scan(qr);
      const anaOrder = await order(ana, [{ menuItemId: pizzaId, quantity: 1 }]); // 249.50
      const benOrder = await order(ben, [{ menuItemId: soupId, quantity: 1 }]); // 90.00

      const anaBill = (await api('get', '/customer/bill', ana).expect(200))
        .body as GuestBill;
      expect(anaBill.myItems).toEqual({
        amount: '261.98',
        orderIds: [anaOrder],
      }); // 249.50 + 12.475→12.48
      const paid = await pay(ana, { mode: 'MY_ITEMS' });
      expect(paid.confirmed.body).toMatchObject({
        amount: '261.98',
        settled: false,
      });

      const benBill = (await api('get', '/customer/bill', ben).expect(200))
        .body as GuestBill;
      expect(benBill).toMatchObject({
        balance: '94.50',
        lockedMode: 'MY_ITEMS',
      });
      expect(benBill.orders.find((o) => o.id === anaOrder)).toMatchObject({
        paid: true,
        mine: false,
      });
      const conflict = await api('post', '/customer/payments', ben)
        .send({ mode: 'EQUAL_SHARE', parts: 2, idempotencyKey: key() })
        .expect(409);
      expect(conflict.body.code).toBe(ErrorCode.SPLIT_MODE_CONFLICT);
      const none = await api('post', '/customer/payments', ana)
        .send({ mode: 'MY_ITEMS', idempotencyKey: key() })
        .expect(409);
      expect(none.body.code).toBe(ErrorCode.NOTHING_OF_YOURS_TO_PAY);

      // Can't just clear an unpaid table…
      const unpaid = await api(
        'post',
        `/staff/tables/${table.id}/transitions`,
        waiter.token,
      )
        .send({ to: 'CLEANING', expectedStatus: 'ORDERED' })
        .expect(409);
      expect(unpaid.body.code).toBe(ErrorCode.TABLE_TRANSITION_INVALID);

      // …the waiter settles exactly the balance at the table.
      await cookAndServe(anaOrder);
      await cookAndServe(benOrder);
      const staffBill = (
        await api(
          'get',
          `/waiter/tables/${table.id}/bill`,
          waiter.token,
        ).expect(200)
      ).body;
      expect(staffBill).toMatchObject({
        total: '356.48',
        paidAmount: '261.98',
        balance: '94.50',
      });
      await api('post', '/waiter/payments/manual', waiter.token)
        .send({
          tableId: table.id,
          method: 'CASH',
          amount: '94.50',
          idempotencyKey: key(),
        })
        .expect(200);
      const orders = await t.prisma.order.findMany({
        where: { id: { in: [anaOrder, benOrder] } },
      });
      expect(orders.every((o) => o.status === 'BILLED')).toBe(true);
    });

    it('refuses "guests left" while anything is unpaid', async () => {
      const table = await newTable();
      const guest = await scan(await qrOf(table));
      const id = await order(guest, [{ menuItemId: soupId, quantity: 1 }]);
      await cookAndServe(id);
      expect((await tableRow(table.id)).status).toBe('OCCUPIED');
      const refused = await api(
        'post',
        `/staff/tables/${table.id}/transitions`,
        waiter.token,
      )
        .send({ to: 'CLEANING', expectedStatus: 'OCCUPIED' })
        .expect(409);
      expect(refused.body.code).toBe(ErrorCode.BILL_UNPAID);
    });
  });

  describe('call waiter', () => {
    it('works without an order, dedupes, notifies both sides, and cools down', async () => {
      const table = await newTable();
      const guest = await scan(await qrOf(table));
      const staffSocket = await connectSocket(t.baseUrl, waiter.token);
      const guestSocket = await connectSocket(t.baseUrl, guest);
      const otherTable = await newTable();
      const stranger = await connectSocket(
        t.baseUrl,
        await scan(await qrOf(otherTable)),
      );
      sockets.push(staffSocket, guestSocket, stranger);

      const alert = waitForEvent<TableCallEvent>(
        staffSocket,
        'table.call_created',
      );
      const strangerHears = receivesWithin(stranger, 'table.call_created');
      const call = (
        await api('post', '/customer/table-calls', guest)
          .send({ reason: 'WAITER' })
          .expect(200)
      ).body as TableCallState;
      expect(call.status).toBe('OPEN');
      expect((await alert).tableLabel).toBe(table.label);
      expect(await strangerHears).toBe(false);

      const again = (
        await api('post', '/customer/table-calls', guest)
          .send({ reason: 'BILL' })
          .expect(200)
      ).body;
      expect(again.id).toBe(call.id);
      const floor = (
        await api('get', '/staff/tables', waiter.token).expect(200)
      ).body as FloorTable[];
      expect(floor.find((f) => f.id === table.id)!.openCall).toMatchObject({
        id: call.id,
        status: 'OPEN',
      });

      const onTheWay = waitForEvent<TableCallEvent>(
        guestSocket,
        'table.call_updated',
      );
      await api(
        'post',
        `/waiter/table-calls/${call.id}/acknowledge`,
        waiter.token,
      ).expect(200);
      expect((await onTheWay).call).toMatchObject({
        status: 'ACKNOWLEDGED',
        acknowledgedBy: 'Wendy',
      });
      // Acknowledging twice is fine (already in that state).
      await api(
        'post',
        `/waiter/table-calls/${call.id}/acknowledge`,
        waiter.token,
      ).expect(200);

      await api(
        'post',
        `/waiter/table-calls/${call.id}/resolve`,
        waiter.token,
      ).expect(200);
      const cooldown = await api('post', '/customer/table-calls', guest)
        .send({ reason: 'WAITER' })
        .expect(429);
      expect(cooldown.body.code).toBe(ErrorCode.TABLE_CALL_COOLDOWN);
      const current = (
        await api('get', '/customer/table-calls/current', guest).expect(200)
      ).body;
      expect(current.status).toBe('RESOLVED');

      await api(
        'post',
        '/waiter/table-calls/nope/resolve',
        waiter.token,
      ).expect(404);
      await api(
        'post',
        `/waiter/table-calls/${call.id}/resolve`,
        kitchen,
      ).expect(403);
    });
  });

  describe('reviews & ratings', () => {
    it('reviews only served food, once, and only dishes I had', async () => {
      const table = await newTable();
      const guest = await scan(await qrOf(table));
      const id = await order(guest, [{ menuItemId: pizzaId, quantity: 1 }]);

      const early = await api('post', '/customer/reviews', guest)
        .send({ rating: 5 })
        .expect(409);
      expect(early.body.code).toBe(ErrorCode.REVIEW_NOT_ALLOWED);
      await cookAndServe(id);

      const state = (
        await api('get', '/customer/reviews/state', guest).expect(200)
      ).body;
      expect(state).toMatchObject({
        submitted: false,
        reviewable: true,
        dishes: [{ menuItemId: pizzaId, name: 'Pizza' }],
      });
      const stranger = await api('post', '/customer/reviews', guest)
        .send({ rating: 5, dishes: [{ menuItemId: soupId, rating: 1 }] })
        .expect(422);
      expect(stranger.body.code).toBe(ErrorCode.ORDER_ITEM_MISMATCH);
      const invalid = await api('post', '/customer/reviews', guest)
        .send({ rating: 9 })
        .expect(400);
      expect(invalid.body.code).toBe(ErrorCode.VALIDATION_FAILED);

      await api('post', '/customer/reviews', guest)
        .send({
          rating: 5,
          comment: '  Lovely!  ',
          dishes: [{ menuItemId: pizzaId, rating: 4 }],
        })
        .expect(201);
      const twice = await api('post', '/customer/reviews', guest)
        .send({ rating: 1 })
        .expect(409);
      expect(twice.body.code).toBe(ErrorCode.REVIEW_ALREADY_SUBMITTED);

      const recent = (await api('get', '/admin/reviews', owner).expect(200))
        .body;
      expect(recent[0]).toMatchObject({
        rating: 5,
        comment: 'Lovely!',
        tableLabel: table.label,
      });
    });

    it('shows a dish rating on the menu only from 3 ratings up', async () => {
      const menu = async () =>
        (
          await request(t.baseUrl)
            .get(t.api(`/public/restaurants/${restaurantId}/menu`))
            .expect(200)
        ).body;
      const pizza = (m: {
        categories: Array<{ items: Array<{ id: string; rating: unknown }> }>;
      }) => m.categories.flatMap((c) => c.items).find((i) => i.id === pizzaId)!;
      expect(pizza(await menu()).rating).toBeNull(); // 1 rating so far

      for (const rating of [5, 3]) {
        const review = await t.prisma.review.create({
          data: { restaurantId, rating },
        });
        await t.prisma.dishRating.create({
          data: { reviewId: review.id, menuItemId: pizzaId, rating },
        });
      }
      expect(pizza(await menu()).rating).toEqual({ average: 4, count: 3 });
    });
  });

  describe('access', () => {
    it('keeps each party to its own orders and guest routes to guests', async () => {
      const tableA = await newTable();
      const tableB = await newTable();
      const guestA = await scan(await qrOf(tableA));
      const guestB = await scan(await qrOf(tableB));
      const orderB = await order(guestB, [{ menuItemId: soupId, quantity: 1 }]);
      const leak = await api(
        'get',
        `/customer/orders/${orderB}`,
        guestA,
      ).expect(404);
      expect(leak.body.code).toBe(ErrorCode.ORDER_NOT_FOUND);
      // Staff tokens aren't guest sessions.
      await api('get', '/customer/orders', owner).expect(401);
      await api('get', '/customer/bill', waiter.token).expect(401);
    });
  });
});
