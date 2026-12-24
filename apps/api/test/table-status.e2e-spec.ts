import * as request from 'supertest';
import type { Socket } from 'socket.io-client';
import {
  ErrorCode,
  FloorTable,
  TableStatus,
  TableStatusChangedEvent,
  TableStatusLogEntry,
  TableUpdatedEvent,
} from '@snapdine/types';
import {
  addStaff as inviteStaff,
  cleanupRestaurants,
  closeSocket,
  connectSocket,
  createTestApp,
  TestApp,
  waitForEvent,
} from './utils/test-app';

const SLUG_PREFIX = 'e2e-floor-';
const PASSWORD = 'Passw0rd!';
const email = (name: string) => `e2e-floor-${name}@test.local`;

// Module 2: the live table-occupancy state machine, end to end.
describe('Live table occupancy (e2e)', () => {
  let t: TestApp;
  let ownerToken: string;
  let waiterToken: string;
  let waiterId: string;
  let kitchenToken: string;
  let otherOwnerToken: string;
  let otherWaiterId: string;
  let restaurantId: string;
  let dishId: string;
  const sockets: Socket[] = [];

  const api = (method: 'get' | 'post' | 'patch', path: string, token: string) =>
    request(t.baseUrl)
      [method](t.api(path))
      .set('Authorization', `Bearer ${token}`);

  const register = async (name: string, ownerEmail: string) =>
    (
      await request(t.baseUrl)
        .post(t.api('/auth/register'))
        .send({
          restaurant: { name, addressLine1: '1 Floor St', city: 'Testville' },
          owner: {
            email: ownerEmail,
            password: PASSWORD,
            firstName: 'Olive',
            lastName: 'Owner',
          },
        })
        .expect(201)
    ).body;

  const addStaff = (token: string, name: string, role: 'WAITER' | 'KITCHEN') =>
    inviteStaff(t, token, { email: email(name), role, firstName: name });

  const createTable = async (label: string) =>
    (
      await api('post', '/admin/tables', ownerToken)
        .send({ label, capacity: 4, section: 'Main' })
        .expect(201)
    ).body as FloorTable;

  // Generates a fresh QR for the table and scans it, asserting the status.
  const scan = async (tableId: string, expectedStatus: number) => {
    const qr = await api(
      'post',
      `/admin/tables/${tableId}/qr`,
      ownerToken,
    ).expect(201);
    return request(t.baseUrl)
      .post(t.api(`/auth/tables/${qr.body.qrToken}/session`))
      .expect(expectedStatus);
  };

  const guestFor = async (tableId: string) =>
    (await scan(tableId, 201)).body.accessToken as string;

  const order = (guestToken: string) =>
    request(t.baseUrl)
      .post(t.api('/customer/orders'))
      .set('Authorization', `Bearer ${guestToken}`)
      .send({ items: [{ menuItemId: dishId, quantity: 1 }] });

  const move = (
    token: string,
    tableId: string,
    to: TableStatus,
    expectedStatus: TableStatus,
  ) =>
    api('post', `/staff/tables/${tableId}/transitions`, token).send({
      to,
      expectedStatus,
    });

  beforeAll(async () => {
    t = await createTestApp();
    await cleanupRestaurants(t.prisma, SLUG_PREFIX);

    const owner = await register('E2E Floor Diner', email('owner'));
    ownerToken = owner.accessToken;
    restaurantId = owner.user.restaurantId;
    ({ id: waiterId, token: waiterToken } = await addStaff(
      ownerToken,
      'waiter',
      'WAITER',
    ));
    ({ token: kitchenToken } = await addStaff(
      ownerToken,
      'kitchen',
      'KITCHEN',
    ));

    const other = await register('E2E Floor Rival', email('rival-owner'));
    otherOwnerToken = other.accessToken;
    otherWaiterId = (
      await inviteStaff(t, otherOwnerToken, {
        email: email('rival-waiter'),
        role: 'WAITER',
      })
    ).id;

    dishId = (
      await t.prisma.menuItem.create({
        data: { restaurantId, name: 'Floor Fries', price: 120 },
      })
    ).id;
  });

  afterAll(async () => {
    await Promise.all(sockets.map(closeSocket));
    await cleanupRestaurants(t.prisma, SLUG_PREFIX);
    await t.app.close();
  });

  it('updates a second staff screen to ORDERED within 2 seconds (spec Step 4)', async () => {
    const table = await createTable('S4');
    const guest = await guestFor(table.id);

    const adminScreen = await connectSocket(t.baseUrl, ownerToken);
    const waiterScreen = await connectSocket(t.baseUrl, waiterToken);
    sockets.push(adminScreen, waiterScreen);

    const isOrdered = (e: TableStatusChangedEvent) =>
      e.tableId === table.id && e.status === TableStatus.ORDERED;
    const arrival = (socket: Socket) =>
      new Promise<{ event: TableStatusChangedEvent; at: number }>((resolve) => {
        const handler = (event: TableStatusChangedEvent) => {
          if (!isOrdered(event)) return;
          socket.off('table.status_changed', handler);
          resolve({ event, at: Date.now() });
        };
        socket.on('table.status_changed', handler);
      });
    const onAdmin = arrival(adminScreen);
    const onWaiter = arrival(waiterScreen);

    const placedAt = Date.now();
    await order(guest).expect(201);
    const [admin, waiter] = await Promise.race([
      Promise.all([onAdmin, onWaiter]),
      new Promise<never>((_, reject) =>
        setTimeout(() => reject(new Error('No update within 2s')), 2000),
      ),
    ]);

    expect(admin.at - placedAt).toBeLessThan(2000);
    expect(waiter.at - placedAt).toBeLessThan(2000);
    expect(waiter.event).toMatchObject({
      restaurantId,
      previousStatus: TableStatus.OCCUPIED,
      isOverride: false,
      actor: { type: 'SYSTEM' },
    });

    // ...and a fresh load of the floor agrees with what the sockets said.
    const floor = await api('get', '/staff/tables', waiterToken).expect(200);
    expect(floor.body.find((f: FloorTable) => f.id === table.id)).toMatchObject(
      {
        status: TableStatus.ORDERED,
        activeOrderCount: 1,
      },
    );
  });

  it('walks the full service cycle and records every step', async () => {
    const table = await createTable('C1');
    const guest = await guestFor(table.id); // AVAILABLE → OCCUPIED (guest)
    const placed = await order(guest).expect(201); // → ORDERED (system)
    // Module 4: the kitchen works per order on the KDS; marking the order
    // ready is what moves the table to READY_TO_SERVE.
    await api('post', `/kitchen/orders/${placed.body.id}/accept`, kitchenToken)
      .send({ cookMinutes: 10 })
      .expect(200);
    await api('patch', `/kitchen/orders/${placed.body.id}/status`, kitchenToken)
      .send({ status: 'READY', expectedStatus: 'PREPARING' })
      .expect(200);
    await move(
      waiterToken,
      table.id,
      TableStatus.OCCUPIED,
      TableStatus.READY_TO_SERVE,
    ).expect(200);
    await request(t.baseUrl)
      .post(t.api('/customer/table/request-bill'))
      .set('Authorization', `Bearer ${guest}`)
      .expect(200, { status: TableStatus.NEEDS_BILL });
    await move(
      waiterToken,
      table.id,
      TableStatus.CLEANING,
      TableStatus.NEEDS_BILL,
    ).expect(200);
    const final = await move(
      waiterToken,
      table.id,
      TableStatus.AVAILABLE,
      TableStatus.CLEANING,
    ).expect(200);
    expect(final.body.status).toBe(TableStatus.AVAILABLE);

    const history = (
      await api('get', `/staff/tables/${table.id}/history`, ownerToken).expect(
        200,
      )
    ).body as TableStatusLogEntry[];
    expect(history.map((h) => h.toStatus).reverse()).toEqual([
      'OCCUPIED',
      'ORDERED',
      'READY_TO_SERVE',
      'OCCUPIED',
      'NEEDS_BILL',
      'CLEANING',
      'AVAILABLE',
    ]);
    expect(history[0]).toMatchObject({
      actorType: 'STAFF',
      actor: { id: waiterId, name: expect.stringContaining('waiter') },
    });
    expect(history.at(-1)).toMatchObject({ actorType: 'GUEST', actor: null });
  });

  describe('rejections', () => {
    let table: FloorTable;
    beforeAll(async () => {
      table = await createTable('R1');
    });

    it('rejects an illegal jump and lists the allowed next statuses', async () => {
      const response = await move(
        ownerToken,
        table.id,
        TableStatus.READY_TO_SERVE,
        TableStatus.AVAILABLE,
      ).expect(409);
      expect(response.body).toMatchObject({
        code: ErrorCode.TABLE_TRANSITION_INVALID,
        details: [expect.objectContaining({ allowed: ['OCCUPIED'] })],
      });
    });

    it('rejects a stale screen with TABLE_STATUS_CONFLICT', async () => {
      const response = await move(
        waiterToken,
        table.id,
        TableStatus.AVAILABLE,
        TableStatus.CLEANING,
      ).expect(409);
      expect(response.body.code).toBe(ErrorCode.TABLE_STATUS_CONFLICT);
    });

    it('keeps kitchen-only steps away from waiters', async () => {
      const guest = await guestFor(table.id);
      await order(guest).expect(201);
      const response = await move(
        waiterToken,
        table.id,
        TableStatus.READY_TO_SERVE,
        TableStatus.ORDERED,
      ).expect(403);
      expect(response.body.code).toBe(ErrorCode.AUTH_FORBIDDEN_ROLE);
    });

    it('does not let staff fake an order', async () => {
      const other = await createTable('R2');
      await guestFor(other.id);
      await move(
        ownerToken,
        other.id,
        TableStatus.ORDERED,
        TableStatus.OCCUPIED,
      ).expect(403);
    });

    it("hides other restaurants' tables", async () => {
      const response = await move(
        otherOwnerToken,
        table.id,
        TableStatus.CLEANING,
        TableStatus.ORDERED,
      ).expect(404);
      expect(response.body.code).toBe(ErrorCode.TABLE_NOT_FOUND);
    });

    it('validates the request body', async () => {
      const response = await api(
        'post',
        `/staff/tables/${table.id}/transitions`,
        ownerToken,
      )
        .send({ to: 'PARTY_TIME' })
        .expect(400);
      expect(response.body.code).toBe(ErrorCode.VALIDATION_FAILED);
    });
  });

  describe('overrides', () => {
    it('require a reason, are logged, and reach guests without staff-only details', async () => {
      const table = await createTable('O1');
      const guest = await guestFor(table.id);
      const guestSocket = await connectSocket(t.baseUrl, guest);
      const staffSocket = await connectSocket(t.baseUrl, ownerToken);
      sockets.push(guestSocket, staffSocket);

      const noReason = await api(
        'post',
        `/staff/tables/${table.id}/override`,
        waiterToken,
      )
        .send({ to: 'AVAILABLE', expectedStatus: 'OCCUPIED' })
        .expect(400);
      expect(noReason.body.code).toBe(ErrorCode.TABLE_OVERRIDE_REASON_REQUIRED);

      const guestSees = waitForEvent<TableStatusChangedEvent>(
        guestSocket,
        'table.status_changed',
      );
      const staffSees = waitForEvent<TableStatusChangedEvent>(
        staffSocket,
        'table.status_changed',
      );
      await api('post', `/staff/tables/${table.id}/override`, waiterToken)
        .send({
          to: 'AVAILABLE',
          expectedStatus: 'OCCUPIED',
          reason: 'Walk-out',
        })
        .expect(200);

      expect(await staffSees).toMatchObject({
        isOverride: true,
        reason: 'Walk-out',
      });
      const guestEvent = await guestSees;
      expect(guestEvent.status).toBe('AVAILABLE');
      expect(guestEvent.reason).toBeUndefined();
      expect(guestEvent.actor).toEqual({ type: 'SYSTEM' });

      const [latest] = (
        await api(
          'get',
          `/staff/tables/${table.id}/history?limit=1`,
          ownerToken,
        ).expect(200)
      ).body as TableStatusLogEntry[];
      expect(latest).toMatchObject({ isOverride: true, reason: 'Walk-out' });
    });

    it('are not available to kitchen staff', async () => {
      const table = await createTable('O2');
      await api('post', `/staff/tables/${table.id}/override`, kitchenToken)
        .send({
          to: 'CLEANING',
          expectedStatus: 'AVAILABLE',
          reason: 'Because',
        })
        .expect(403);
    });
  });

  describe('guest seatings', () => {
    it("ends a party's session once the table is cleared", async () => {
      const table = await createTable('G1');
      const previousParty = await guestFor(table.id);
      await api('post', `/staff/tables/${table.id}/override`, ownerToken)
        .send({
          to: 'CLEANING',
          expectedStatus: 'OCCUPIED',
          reason: 'Party left',
        })
        .expect(200);

      const scanWhileCleaning = await scan(table.id, 409);
      expect(scanWhileCleaning.body.code).toBe(ErrorCode.TABLE_NOT_READY);

      await move(
        waiterToken,
        table.id,
        TableStatus.AVAILABLE,
        TableStatus.CLEANING,
      ).expect(200);
      const nextParty = await guestFor(table.id);

      const stale = await order(previousParty).expect(409);
      expect(stale.body.code).toBe(ErrorCode.TABLE_SESSION_ENDED);
      await request(t.baseUrl)
        .post(t.api('/customer/table/request-bill'))
        .set('Authorization', `Bearer ${previousParty}`)
        .expect(409);
      await order(nextParty).expect(201);
    });

    it('lets several guests at one table join the same party', async () => {
      const table = await createTable('G2');
      const first = await guestFor(table.id);
      const second = await guestFor(table.id);
      await order(first).expect(201);
      await order(second).expect(201);
    });
  });

  describe('assignment', () => {
    it('assigns a waiter, announces it to staff, and shows it on the floor', async () => {
      const table = await createTable('A1');
      const staffSocket = await connectSocket(t.baseUrl, waiterToken);
      sockets.push(staffSocket);
      const updated = waitForEvent<TableUpdatedEvent>(
        staffSocket,
        'table.updated',
      );

      await api('patch', `/admin/tables/${table.id}`, ownerToken)
        .send({ assignedWaiterId: waiterId, section: 'Patio' })
        .expect(200);

      expect((await updated).table).toMatchObject({
        id: table.id,
        section: 'Patio',
        assignedWaiter: { id: waiterId },
      });

      await api('patch', `/admin/tables/${table.id}`, ownerToken)
        .send({ assignedWaiterId: null })
        .expect(200)
        .expect((res) => expect(res.body.assignedWaiter).toBeNull());
    });

    it("refuses another restaurant's waiter", async () => {
      const table = await createTable('A2');
      const response = await api(
        'patch',
        `/admin/tables/${table.id}`,
        ownerToken,
      )
        .send({ assignedWaiterId: otherWaiterId })
        .expect(422);
      expect(response.body.code).toBe(ErrorCode.INVALID_ASSIGNEE);
    });

    it('never exposes QR tokens or seating ids on the floor', async () => {
      const floor = await api('get', '/staff/tables', kitchenToken).expect(200);
      for (const table of floor.body) {
        expect(table).not.toHaveProperty('qrToken');
        expect(table).not.toHaveProperty('seatingId');
      }
    });
  });
});
