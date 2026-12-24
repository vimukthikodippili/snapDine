import * as request from 'supertest';
import type { Socket } from 'socket.io-client';
import {
  ErrorCode,
  FloorTable,
  KitchenQueue,
  KitchenTicket,
  OrderCookTimeSetEvent,
  OrderStatusChangedEvent,
  TableStatusChangedEvent,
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

const SLUG_PREFIX = 'e2e-kds-';
const PASSWORD = 'Passw0rd!';
const email = (name: string) => `e2e-kds-${name}@test.local`;

describe('Kitchen Display System (e2e)', () => {
  let t: TestApp;
  let owner: string;
  let restaurantId: string;
  let kitchen: string;
  let waiter: string;
  let pizzaId: string;
  let soupId: string;
  const sockets: Socket[] = [];

  const api = (method: 'get' | 'post' | 'patch', path: string, token: string) =>
    request(t.baseUrl)
      [method](t.api(path))
      .set('Authorization', `Bearer ${token}`);

  // A table with a seated guest; returns the guest token.
  const seat = async (label: string) => {
    const table = (
      await api('post', '/admin/tables', owner)
        .send({ label, capacity: 2 })
        .expect(201)
    ).body as FloorTable;
    const qr = (
      await api('post', `/admin/tables/${table.id}/qr`, owner).expect(201)
    ).body;
    const guest = (
      await request(t.baseUrl)
        .post(t.api(`/auth/tables/${qr.qrToken}/session`))
        .expect(201)
    ).body.accessToken as string;
    return { table, guest };
  };

  const order = async (
    guest: string,
    items = [{ menuItemId: pizzaId, quantity: 2, notes: 'No olives' }],
  ) =>
    (
      await request(t.baseUrl)
        .post(t.api('/customer/orders'))
        .set('Authorization', `Bearer ${guest}`)
        .send({ items })
        .expect(201)
    ).body.id as string;

  const accept = (orderId: string, cookMinutes = 12, token = kitchen) =>
    api('post', `/kitchen/orders/${orderId}/accept`, token).send({
      cookMinutes,
    });
  const setStatus = (
    orderId: string,
    status: string,
    expectedStatus: string,
    token = kitchen,
  ) =>
    api('patch', `/kitchen/orders/${orderId}/status`, token).send({
      status,
      expectedStatus,
    });
  const tableStatus = async (tableId: string) =>
    (
      await t.prisma.restaurantTable.findUniqueOrThrow({
        where: { id: tableId },
      })
    ).status;

  beforeAll(async () => {
    t = await createTestApp();
    await cleanupRestaurants(t.prisma, SLUG_PREFIX);
    const reg = (
      await request(t.baseUrl)
        .post(t.api('/auth/register'))
        .send({
          restaurant: {
            name: 'E2E KDS Grill',
            addressLine1: '1 Pass St',
            city: 'Testville',
          },
          owner: {
            email: email('owner'),
            password: PASSWORD,
            firstName: 'Kai',
            lastName: 'Owner',
          },
        })
        .expect(201)
    ).body;
    owner = reg.accessToken;
    restaurantId = reg.user.restaurantId;
    kitchen = (
      await addStaff(t, owner, { email: email('cook'), role: 'KITCHEN' })
    ).token;
    waiter = (
      await addStaff(t, owner, { email: email('waiter'), role: 'WAITER' })
    ).token;
    pizzaId = (
      await t.prisma.menuItem.create({
        data: { restaurantId, name: 'Pizza', price: 250 },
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

  it('shows new orders as tickets with items and notes', async () => {
    const { table, guest } = await seat('K0');
    const orderId = await order(guest);
    const queue = (await api('get', '/kitchen/orders', kitchen).expect(200))
      .body as KitchenQueue;
    const ticket = queue.tickets.find((tk) => tk.id === orderId)!;
    expect(ticket).toMatchObject({
      status: 'PLACED',
      table: { id: table.id, label: 'K0' },
      items: [
        { name: 'Pizza', quantity: 2, notes: 'No olives', isAvailable: true },
      ],
      code: orderId.slice(-4).toUpperCase(),
    });
    expect(Date.parse(queue.serverTime)).not.toBeNaN();
  });

  it('a 12-minute cook time gives the guest exactly a 12-minute countdown (spec Step 4)', async () => {
    const { guest } = await seat('K1');
    const orderId = await order(guest);
    const guestSocket = await connectSocket(t.baseUrl, guest);
    sockets.push(guestSocket);
    const cookTime = waitForEvent<OrderCookTimeSetEvent>(
      guestSocket,
      'order.cook_time_set',
    );
    const status = waitForEvent<OrderStatusChangedEvent>(
      guestSocket,
      'order.status_changed',
    );

    const ticket = (await accept(orderId, 12).expect(200))
      .body as KitchenTicket;
    expect(ticket).toMatchObject({ status: 'PREPARING', cookMinutes: 12 });

    const event = await cookTime;
    expect(event).toMatchObject({ orderId, cookMinutes: 12 });
    // Countdown = estimate − server time at emission, independent of any
    // device clock: exactly 12 minutes.
    expect(
      Date.parse(event.estimatedReadyAt) - Date.parse(event.serverTime),
    ).toBe(12 * 60_000);
    expect(await status).toMatchObject({
      orderId,
      status: 'PREPARING',
      previousStatus: 'PLACED',
    });

    const log = await t.prisma.orderStatusLog.findMany({
      where: { orderId },
      orderBy: { createdAt: 'asc' },
    });
    expect(log.map((l) => `${l.fromStatus}→${l.toStatus}`)).toEqual([
      'PLACED→ACCEPTED',
      'ACCEPTED→PREPARING',
    ]);
  });

  it('marking Ready flips the table to READY_TO_SERVE on waiter and admin screens within 2 seconds (spec Step 4)', async () => {
    const { table, guest } = await seat('K2');
    const orderId = await order(guest);
    await accept(orderId).expect(200);
    const adminScreen = await connectSocket(t.baseUrl, owner);
    const waiterScreen = await connectSocket(t.baseUrl, waiter);
    sockets.push(adminScreen, waiterScreen);

    const arrival = (socket: Socket) =>
      new Promise<number>((resolve) => {
        const handler = (e: TableStatusChangedEvent) => {
          if (e.tableId !== table.id || e.status !== 'READY_TO_SERVE') return;
          socket.off('table.status_changed', handler);
          resolve(Date.now());
        };
        socket.on('table.status_changed', handler);
      });
    const onAdmin = arrival(adminScreen);
    const onWaiter = arrival(waiterScreen);

    const sentAt = Date.now();
    await setStatus(orderId, 'READY', 'PREPARING').expect(200);
    const [adminAt, waiterAt] = await Promise.race([
      Promise.all([onAdmin, onWaiter]),
      new Promise<never>((_, reject) =>
        setTimeout(() => reject(new Error('No update within 2s')), 2000),
      ),
    ]);
    expect(adminAt - sentAt).toBeLessThan(2000);
    expect(waiterAt - sentAt).toBeLessThan(2000);
    expect(await tableStatus(table.id)).toBe('READY_TO_SERVE');
  });

  it('serving returns the table to ORDERED while another order is still cooking', async () => {
    const { table, guest } = await seat('K3');
    const first = await order(guest);
    await accept(first).expect(200);
    await setStatus(first, 'READY', 'PREPARING').expect(200);
    const second = await order(guest, [
      { menuItemId: soupId, quantity: 1, notes: '' },
    ]);
    // A new order must not hide food that is already waiting.
    expect(await tableStatus(table.id)).toBe('READY_TO_SERVE');

    await api('post', `/staff/tables/${table.id}/transitions`, waiter)
      .send({ to: 'OCCUPIED', expectedStatus: 'READY_TO_SERVE' })
      .expect(200);

    const orders = await t.prisma.order.findMany({
      where: { id: { in: [first, second] } },
    });
    expect(orders.find((o) => o.id === first)).toMatchObject({
      status: 'SERVED',
      servedAt: expect.any(Date),
    });
    expect(orders.find((o) => o.id === second)?.status).toBe('PLACED');
    expect(await tableStatus(table.id)).toBe('ORDERED');

    const queue = (await api('get', '/kitchen/orders', kitchen).expect(200))
      .body as KitchenQueue;
    expect(queue.tickets.map((tk) => tk.id)).not.toContain(first);
  });

  it('recalls a mistaken Ready, and refuses a second recall', async () => {
    const { table, guest } = await seat('K4');
    const orderId = await order(guest);
    await accept(orderId).expect(200);
    await setStatus(orderId, 'READY', 'PREPARING').expect(200);

    await setStatus(orderId, 'PREPARING', 'READY').expect(200);
    expect(await tableStatus(table.id)).toBe('ORDERED');

    const again = await setStatus(orderId, 'PREPARING', 'READY').expect(409);
    expect(again.body.code).toBe(ErrorCode.ORDER_STATUS_CONFLICT);
  });

  it('rejects with a reason, 86s the item in the same step, and frees the table', async () => {
    const { table, guest } = await seat('K5');
    const orderId = await order(guest, [
      { menuItemId: soupId, quantity: 1, notes: '' },
    ]);
    const guestSocket = await connectSocket(t.baseUrl, guest);
    sockets.push(guestSocket);
    const guestSees = waitForEvent<OrderStatusChangedEvent>(
      guestSocket,
      'order.status_changed',
    );

    await api('post', `/kitchen/orders/${orderId}/reject`, kitchen)
      .send({
        reason: 'OUT_OF_STOCK',
        note: 'Last pot burnt',
        soldOutItemIds: [soupId],
      })
      .expect(200);

    const event = await guestSees;
    expect(event).toMatchObject({
      status: 'CANCELLED',
      rejectionReason: 'OUT_OF_STOCK',
    });
    expect(event).not.toHaveProperty('rejectionNote');
    expect(await tableStatus(table.id)).toBe('OCCUPIED');

    const menu = (
      await request(t.baseUrl)
        .get(t.api(`/public/restaurants/${restaurantId}/menu`))
        .expect(200)
    ).body;
    const visible = menu.categories.flatMap((c: { items: { id: string }[] }) =>
      c.items.map((i) => i.id),
    );
    expect(visible).not.toContain(soupId);
    await t.prisma.menuItem.update({
      where: { id: soupId },
      data: { isAvailable: true },
    });
  });

  it('refuses to mark items sold out that are not on the order', async () => {
    const { guest } = await seat('K6');
    const orderId = await order(guest);
    const response = await api(
      'post',
      `/kitchen/orders/${orderId}/reject`,
      kitchen,
    )
      .send({ reason: 'OUT_OF_STOCK', soldOutItemIds: [soupId] })
      .expect(422);
    expect(response.body.code).toBe(ErrorCode.ORDER_ITEM_MISMATCH);
    // Nothing happened: still a new order.
    const ticket = (
      await api('get', `/kitchen/orders/${orderId}`, kitchen).expect(200)
    ).body;
    expect(ticket.status).toBe('PLACED');
  });

  it('lets only one of two screens accept the same order', async () => {
    const { guest } = await seat('K7');
    const orderId = await order(guest);
    const [a, b] = await Promise.all([
      accept(orderId),
      accept(orderId, 15, owner),
    ]);
    expect([a.status, b.status].sort()).toEqual([200, 409]);
    expect([a, b].find((r) => r.status === 409)!.body.code).toBe(
      ErrorCode.ORDER_STATUS_CONFLICT,
    );
  });

  it('re-times a cooking order', async () => {
    const { guest } = await seat('K8');
    const orderId = await order(guest);
    await accept(orderId, 10).expect(200);
    const updated = (
      await api('patch', `/kitchen/orders/${orderId}/cook-time`, kitchen)
        .send({ minutes: 15 })
        .expect(200)
    ).body as KitchenTicket;
    expect(updated.cookMinutes).toBe(15);
  });

  describe('validation & access', () => {
    let orderId: string;
    beforeAll(async () => {
      const { guest } = await seat('K9');
      orderId = await order(guest);
    });

    it('validates cook minutes and reject reasons', async () => {
      for (const cookMinutes of [0, 500, 2.5]) {
        const response = await accept(orderId, cookMinutes).expect(400);
        expect(response.body.code).toBe(ErrorCode.VALIDATION_FAILED);
      }
      await api('post', `/kitchen/orders/${orderId}/reject`, kitchen)
        .send({ reason: 'BORED' })
        .expect(400);
    });

    it('keeps waiters off the kitchen endpoints', async () => {
      const response = await accept(orderId, 10, waiter).expect(403);
      expect(response.body.code).toBe(ErrorCode.AUTH_FORBIDDEN_ROLE);
    });

    it('lets the kitchen 86 items, but not edit the menu', async () => {
      await api('patch', `/admin/menu/items/${pizzaId}/availability`, kitchen)
        .send({ isAvailable: false })
        .expect(200);
      await api('patch', `/admin/menu/items/${pizzaId}/availability`, kitchen)
        .send({ isAvailable: true })
        .expect(200);
      await api('patch', `/admin/menu/items/${pizzaId}`, kitchen)
        .send({ price: '1' })
        .expect(403);
      await api('patch', `/admin/menu/items/${pizzaId}/availability`, waiter)
        .send({ isAvailable: false })
        .expect(403);
    });

    it("hides other restaurants' orders", async () => {
      const rival = (
        await request(t.baseUrl)
          .post(t.api('/auth/register'))
          .send({
            restaurant: {
              name: 'E2E KDS Rival',
              addressLine1: '2 Pass St',
              city: 'Testville',
            },
            owner: {
              email: email('rival'),
              password: PASSWORD,
              firstName: 'R',
              lastName: 'O',
            },
          })
          .expect(201)
      ).body.accessToken;
      const response = await accept(orderId, 10, rival).expect(404);
      expect(response.body.code).toBe(ErrorCode.ORDER_NOT_FOUND);
    });
  });
});
