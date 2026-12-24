import { ConfigService } from '@nestjs/config';
import { JwtService } from '@nestjs/jwt';
import * as request from 'supertest';
import type { Socket } from 'socket.io-client';
import { io } from 'socket.io-client';
import { ErrorCode } from '@snapdine/types';
import { AuthConfig } from '../src/config/config.type';
import {
  cleanupRestaurants,
  closeSocket,
  connectSocket,
  createTestApp,
  receivesWithin,
  TestApp,
  waitForEvent,
} from './utils/test-app';

const SLUG_PREFIX = 'e2e-qr-';
const OWNER_EMAIL = 'e2e-qr-owner@test.local';
const PASSWORD = 'Passw0rd!';

// Module 1's required QA test (build doc Step 6): scan a QR, confirm a guest
// session is issued, confirm expired/tampered/revoked tokens are rejected,
// and assert table.status_changed fires over the socket when an order is
// placed — plus the isolation and money-handling guarantees around it.
describe('QR scan -> guest session -> realtime order flow (e2e)', () => {
  let t: TestApp;
  let jwtService: JwtService;
  let authConfig: AuthConfig;

  let ownerToken: string;
  let restaurantId: string;
  let tableId: string;
  let otherTableId: string;
  let dishId: string;
  let soldOutDishId: string;

  const generateQr = async (id: string) =>
    (
      await request(t.baseUrl)
        .post(t.api(`/admin/tables/${id}/qr`))
        .set('Authorization', `Bearer ${ownerToken}`)
        .expect(201)
    ).body as { qrToken: string; orderUrl: string; expiresAt: string | null };

  const scan = (qrToken: string) =>
    request(t.baseUrl).post(t.api(`/auth/tables/${qrToken}/session`));

  beforeAll(async () => {
    t = await createTestApp();
    jwtService = t.app.get(JwtService);
    authConfig = t.app.get(ConfigService).get<AuthConfig>('auth')!;
    await cleanupRestaurants(t.prisma, SLUG_PREFIX);

    const registered = await request(t.baseUrl)
      .post(t.api('/auth/register'))
      .send({
        restaurant: {
          name: 'E2E QR Bistro',
          addressLine1: '1 Test Street',
          city: 'Testville',
        },
        owner: {
          email: OWNER_EMAIL,
          password: PASSWORD,
          firstName: 'Quinn',
          lastName: 'Owner',
        },
      })
      .expect(201);
    ownerToken = registered.body.accessToken;
    restaurantId = registered.body.user.restaurantId;

    const createTable = async (label: string) =>
      (
        await request(t.baseUrl)
          .post(t.api('/admin/tables'))
          .set('Authorization', `Bearer ${ownerToken}`)
          .send({ label, capacity: 4 })
          .expect(201)
      ).body.id as string;
    tableId = await createTable('T1');
    otherTableId = await createTable('T2');

    // Menu CRUD arrives in Module 3; seed items directly for now.
    dishId = (
      await t.prisma.menuItem.create({
        data: { restaurantId, name: 'Dime Bar', price: '0.10' },
      })
    ).id;
    soldOutDishId = (
      await t.prisma.menuItem.create({
        data: {
          restaurantId,
          name: 'Truffle Pasta',
          price: 20,
          isAvailable: false,
        },
      })
    ).id;
  });

  afterAll(async () => {
    await cleanupRestaurants(t.prisma, SLUG_PREFIX);
    await t.app.close();
  });

  describe('QR generation', () => {
    it('encodes an order URL on the web app, not the API', async () => {
      const qr = await generateQr(tableId);
      expect(qr.orderUrl).toMatch(/\/order\/[\w-]+\.[\w-]+\.[\w-]+$/);
      // Printed codes don't expire (QR_JWT_EXPIRES_IN unset): they stay valid
      // until regenerated, which revokes them.
      expect(qr.expiresAt).toBeNull();
      const [, payload] = qr.qrToken.split('.');
      expect(
        JSON.parse(Buffer.from(payload, 'base64url').toString()),
      ).not.toHaveProperty('exp');
    });
  });

  describe('scan', () => {
    it('issues a guest session for a valid QR and seats the table', async () => {
      await t.prisma.restaurantTable.update({
        where: { id: tableId },
        data: { status: 'AVAILABLE' },
      });
      const { qrToken } = await generateQr(tableId);

      const response = await scan(qrToken).expect(201);

      expect(response.body).toMatchObject({
        accessToken: expect.any(String),
        expiresAt: expect.any(String),
        restaurant: { id: restaurantId, name: 'E2E QR Bistro' },
        table: { id: tableId, label: 'T1' },
      });
      const table = await t.prisma.restaurantTable.findUnique({
        where: { id: tableId },
      });
      expect(table!.status).toBe('OCCUPIED');
    });

    it('rejects an expired QR token with QR_INVALID and the rescan message', async () => {
      const expired = jwtService.sign(
        { typ: 'qr', restaurantId, tableId },
        { secret: authConfig.qrJwtSecret, expiresIn: '-1s' },
      );

      const response = await scan(expired).expect(401);

      expect(response.body).toMatchObject({
        statusCode: 401,
        code: ErrorCode.QR_INVALID,
        message: expect.stringMatching(/ask staff to rescan/i),
      });
    });

    it('rejects a tampered QR token', async () => {
      const { qrToken } = await generateQr(tableId);
      const tampered =
        qrToken.slice(0, -2) + (qrToken.endsWith('aa') ? 'bb' : 'aa');

      const response = await scan(tampered).expect(401);
      expect(response.body.code).toBe(ErrorCode.QR_INVALID);
    });

    it('rejects a QR signed for a different purpose (staff secret)', async () => {
      const forged = jwtService.sign(
        { typ: 'qr', restaurantId, tableId },
        { secret: authConfig.jwtSecret, expiresIn: '1h' },
      );
      const response = await scan(forged).expect(401);
      expect(response.body.code).toBe(ErrorCode.QR_INVALID);
    });

    it('revokes the previous QR when a new one is generated', async () => {
      const first = await generateQr(tableId);
      const second = await generateQr(tableId);
      expect(second.qrToken).not.toBe(first.qrToken);

      const response = await scan(first.qrToken).expect(401);
      expect(response.body.code).toBe(ErrorCode.QR_REVOKED);
      await scan(second.qrToken).expect(201);
    });

    it('refuses scans for a deactivated restaurant', async () => {
      const { qrToken } = await generateQr(tableId);
      await t.prisma.restaurant.update({
        where: { id: restaurantId },
        data: { isActive: false },
      });
      try {
        const response = await scan(qrToken).expect(403);
        expect(response.body.code).toBe(ErrorCode.RESTAURANT_INACTIVE);
      } finally {
        await t.prisma.restaurant.update({
          where: { id: restaurantId },
          data: { isActive: true },
        });
      }
    });
  });

  describe('ordering + realtime', () => {
    let guestToken: string;
    let otherGuestToken: string;
    const sockets: Socket[] = [];

    beforeAll(async () => {
      guestToken = (await scan((await generateQr(tableId)).qrToken)).body
        .accessToken;
      otherGuestToken = (await scan((await generateQr(otherTableId)).qrToken))
        .body.accessToken;
    });

    afterAll(async () => {
      await Promise.all(sockets.map(closeSocket));
    });

    const placeOrder = (token: string, items: object[]) =>
      request(t.baseUrl)
        .post(t.api('/customer/orders'))
        .set('Authorization', `Bearer ${token}`)
        .send({ items });

    it('fires table.status_changed and order.created to the table, staff — and not to other tables', async () => {
      await t.prisma.restaurantTable.update({
        where: { id: tableId },
        data: { status: 'OCCUPIED' },
      });
      const guestSocket = await connectSocket(t.baseUrl, guestToken);
      const staffSocket = await connectSocket(t.baseUrl, ownerToken);
      const otherTableSocket = await connectSocket(t.baseUrl, otherGuestToken);
      sockets.push(guestSocket, staffSocket, otherTableSocket);

      const guestStatus = waitForEvent(guestSocket, 'table.status_changed');
      const guestCreated = waitForEvent(guestSocket, 'order.created');
      const staffStatus = waitForEvent(staffSocket, 'table.status_changed');
      const otherTableHears = receivesWithin(otherTableSocket, 'order.created');

      await placeOrder(guestToken, [
        { menuItemId: dishId, quantity: 1 },
      ]).expect(201);

      expect(await guestStatus).toMatchObject({
        restaurantId,
        tableId,
        status: 'ORDERED',
        previousStatus: 'OCCUPIED',
      });
      expect(await guestCreated).toMatchObject({ restaurantId, tableId });
      expect(await staffStatus).toMatchObject({ tableId, status: 'ORDERED' });
      expect(await otherTableHears).toBe(false);
    });

    it('merges duplicate lines and totals with exact decimal math', async () => {
      const response = await placeOrder(guestToken, [
        { menuItemId: dishId, quantity: 1 },
        { menuItemId: dishId, quantity: 2, notes: 'no ice' },
      ]).expect(201);

      expect(response.body.items).toHaveLength(1);
      expect(response.body.items[0].quantity).toBe(3);
      // 3 x 0.10 — a float sum would give 0.30000000000000004.
      expect(response.body.subtotal).toBe('0.3');
    });

    it('rejects sold-out items with MENU_ITEM_UNAVAILABLE and creates nothing', async () => {
      const before = await t.prisma.order.count({ where: { restaurantId } });

      const response = await placeOrder(guestToken, [
        { menuItemId: dishId, quantity: 1 },
        { menuItemId: soldOutDishId, quantity: 1 },
      ]).expect(409);

      expect(response.body).toMatchObject({
        code: ErrorCode.MENU_ITEM_UNAVAILABLE,
        details: [expect.objectContaining({ menuItemId: soldOutDishId })],
      });
      expect(await t.prisma.order.count({ where: { restaurantId } })).toBe(
        before,
      );
    });

    it('rejects unknown menu items with MENU_ITEM_NOT_FOUND', async () => {
      const response = await placeOrder(guestToken, [
        { menuItemId: 'does-not-exist', quantity: 1 },
      ]).expect(422);
      expect(response.body.code).toBe(ErrorCode.MENU_ITEM_NOT_FOUND);
    });

    it('validates the order body with field-level details', async () => {
      const response = await placeOrder(guestToken, [
        { menuItemId: dishId, quantity: 0 },
      ]).expect(400);
      expect(response.body).toMatchObject({
        code: ErrorCode.VALIDATION_FAILED,
        details: [expect.objectContaining({ field: 'items.0.quantity' })],
      });
    });

    // Module 13 guard: delivery is reserved, not offered. A guest can't ask
    // for it, and QR orders are always stored as dine-in without an address.
    it('keeps guest QR orders dine-in, with no delivery fields', async () => {
      const asked = await request(t.baseUrl)
        .post(t.api('/customer/orders'))
        .set('Authorization', `Bearer ${guestToken}`)
        .send({
          items: [{ menuItemId: dishId, quantity: 1 }],
          orderType: 'DELIVERY',
          deliveryAddressLine1: '1 Elsewhere Road',
        })
        .expect(400);
      expect(asked.body.code).toBe(ErrorCode.VALIDATION_FAILED);

      const orders = await t.prisma.order.findMany({
        where: { restaurantId, guestSessionId: { not: null } },
      });
      expect(orders.length).toBeGreaterThan(0);
      for (const order of orders) {
        expect(order).toMatchObject({
          orderType: 'DINE_IN',
          deliveryAddressLine1: null,
          deliveryAddressLine2: null,
          deliveryCity: null,
          deliveryPostalCode: null,
          deliveryLat: null,
          deliveryLng: null,
          deliveryFee: null,
        });
      }
    });

    it('does not accept a staff token on guest routes', async () => {
      const response = await placeOrder(ownerToken, [
        { menuItemId: dishId, quantity: 1 },
      ]).expect(401);
      expect(response.body.code).toBe(ErrorCode.AUTH_TOKEN_INVALID);
    });

    it('rejects socket connections with an invalid token via connect_error', async () => {
      const socket = io(t.baseUrl, {
        transports: ['websocket'],
        auth: { token: 'not-a-jwt' },
        reconnection: false,
      });
      const error = await new Promise<Error & { data?: { code: string } }>(
        (resolve) => socket.once('connect_error', resolve),
      );
      socket.close();
      expect(error.data?.code).toBe(ErrorCode.AUTH_TOKEN_INVALID);
    });
  });
});
