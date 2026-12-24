import * as request from 'supertest';
import { ErrorCode } from '@snapdine/types';
import {
  addStaff,
  cleanupRestaurants,
  createTestApp,
  TestApp,
} from './utils/test-app';

const SLUG_PREFIX = 'e2e-auth-';
const PASSWORD = 'Passw0rd!';
const email = (name: string) => `e2e-auth-${name}@test.local`;

describe('Auth, roles & tenant isolation (e2e)', () => {
  let t: TestApp;

  // Restaurant A: owner + manager + waiter. Restaurant B: owner + a table.
  let ownerA: { accessToken: string; refreshToken: string };
  let managerToken: string;
  let waiterToken: string;
  let ownerAUserId: string;
  let managerId: string;
  let ownerBToken: string;
  let tableB: string;

  const register = (name: string, ownerEmail: string) =>
    request(t.baseUrl)
      .post(t.api('/auth/register'))
      .send({
        restaurant: { name, addressLine1: '1 Test St', city: 'Testville' },
        owner: {
          email: ownerEmail,
          password: PASSWORD,
          firstName: 'Test',
          lastName: 'Owner',
        },
      });

  const login = (userEmail: string, password = PASSWORD) =>
    request(t.baseUrl)
      .post(t.api('/auth/login'))
      .send({ email: userEmail, password });

  const authed = (
    method: 'get' | 'post' | 'delete',
    path: string,
    token: string,
  ) =>
    request(t.baseUrl)
      [method](t.api(path))
      .set('Authorization', `Bearer ${token}`);

  beforeAll(async () => {
    t = await createTestApp();
    await cleanupRestaurants(t.prisma, SLUG_PREFIX);

    const a = await register('E2E Auth Alpha', email('owner-a')).expect(201);
    ownerA = a.body;
    ownerAUserId = a.body.user.id;

    const b = await register('E2E Auth Beta', email('owner-b')).expect(201);
    ownerBToken = b.body.accessToken;
    tableB = (
      await authed('post', '/admin/tables', ownerBToken)
        .send({ label: 'B1', capacity: 2 })
        .expect(201)
    ).body.id;

    ({ id: managerId, token: managerToken } = await addStaff(
      t,
      ownerA.accessToken,
      { email: email('manager'), role: 'RESTAURANT_ADMIN' },
    ));
    ({ token: waiterToken } = await addStaff(t, ownerA.accessToken, {
      email: email('waiter'),
      role: 'WAITER',
    }));
  });

  afterAll(async () => {
    await cleanupRestaurants(t.prisma, SLUG_PREFIX);
    await t.app.close();
  });

  describe('error envelope', () => {
    it('returns the standard shape with a request id that matches the header', async () => {
      const response = await request(t.baseUrl)
        .post(t.api('/auth/login'))
        .send({ email: 'not-an-email' })
        .expect(400);

      expect(response.body).toEqual({
        statusCode: 400,
        code: ErrorCode.VALIDATION_FAILED,
        message: expect.any(String),
        details: expect.arrayContaining([
          expect.objectContaining({ field: 'email' }),
          expect.objectContaining({ field: 'password' }),
        ]),
        path: '/api/v1/auth/login',
        timestamp: expect.any(String),
        requestId: response.headers['x-request-id'],
      });
    });

    it('rejects unknown body fields', async () => {
      const response = await login(email('owner-a'))
        .send({ email: email('owner-a'), password: PASSWORD, isOwner: true })
        .expect(400);
      expect(response.body.code).toBe(ErrorCode.VALIDATION_FAILED);
    });

    it('uses NOT_FOUND for unknown routes', async () => {
      const response = await request(t.baseUrl).get(t.api('/nope')).expect(404);
      expect(response.body.code).toBe(ErrorCode.NOT_FOUND);
    });

    it('serves an unauthenticated health check outside the API prefix', async () => {
      await request(t.baseUrl).get('/health').expect(200);
    });
  });

  describe('registration & login', () => {
    it('makes the registering account the owner', async () => {
      const me = await authed('get', '/auth/me', ownerA.accessToken).expect(
        200,
      );
      expect(me.body).toMatchObject({
        email: email('owner-a'),
        role: 'RESTAURANT_ADMIN',
        isOwner: true,
      });
    });

    it('refuses a duplicate email with EMAIL_ALREADY_IN_USE', async () => {
      const response = await register('E2E Auth Dup', email('owner-a')).expect(
        409,
      );
      expect(response.body.code).toBe(ErrorCode.EMAIL_ALREADY_IN_USE);
      // ...and the transaction rolled back: no orphan restaurant was created.
      const orphan = await t.prisma.restaurant.findFirst({
        where: { name: 'E2E Auth Dup' },
      });
      expect(orphan).toBeNull();
    });

    it('gives the same error for a wrong password and an unknown email', async () => {
      const wrongPassword = await login(
        email('owner-a'),
        'Wrong-pass-1',
      ).expect(401);
      const unknownEmail = await login(email('nobody')).expect(401);
      expect(wrongPassword.body.code).toBe(ErrorCode.AUTH_INVALID_CREDENTIALS);
      expect(unknownEmail.body.code).toBe(ErrorCode.AUTH_INVALID_CREDENTIALS);
      expect(unknownEmail.body.message).toBe(wrongPassword.body.message);
    });

    it('rate-limits repeated login attempts for one account', async () => {
      const target = email('ratelimited');
      for (let i = 0; i < 5; i++) {
        await login(target, 'Wrong-pass-1').expect(401);
      }
      const response = await login(target, 'Wrong-pass-1').expect(429);
      expect(response.body.code).toBe(ErrorCode.RATE_LIMITED);
    });
  });

  describe('refresh tokens', () => {
    it('rotates, detects reuse, and revokes every session on reuse', async () => {
      const session = (await login(email('owner-a')).expect(200)).body;

      const rotated = (
        await request(t.baseUrl)
          .post(t.api('/auth/refresh'))
          .send({ refreshToken: session.refreshToken })
          .expect(200)
      ).body;
      expect(rotated.refreshToken).not.toBe(session.refreshToken);

      // Replaying the old token is treated as theft...
      const replay = await request(t.baseUrl)
        .post(t.api('/auth/refresh'))
        .send({ refreshToken: session.refreshToken })
        .expect(401);
      expect(replay.body.code).toBe(ErrorCode.AUTH_SESSION_REVOKED);

      // ...which also kills the legitimately rotated token.
      await request(t.baseUrl)
        .post(t.api('/auth/refresh'))
        .send({ refreshToken: rotated.refreshToken })
        .expect(401);
    });

    it('stops a refresh token working after logout', async () => {
      const session = (await login(email('owner-a')).expect(200)).body;
      await authed('post', '/auth/logout', session.accessToken).expect(204);

      const response = await request(t.baseUrl)
        .post(t.api('/auth/refresh'))
        .send({ refreshToken: session.refreshToken })
        .expect(401);
      expect(response.body.code).toBe(ErrorCode.AUTH_SESSION_REVOKED);
    });
  });

  describe('authentication & roles', () => {
    it('requires a token by default', async () => {
      const response = await request(t.baseUrl)
        .get(t.api('/admin/tables'))
        .expect(401);
      expect(response.body.code).toBe(ErrorCode.AUTH_UNAUTHENTICATED);
    });

    it('rejects a garbage token as AUTH_TOKEN_INVALID', async () => {
      const response = await authed('get', '/admin/tables', 'a.b.c').expect(
        401,
      );
      expect(response.body.code).toBe(ErrorCode.AUTH_TOKEN_INVALID);
    });

    it('blocks roles without access with AUTH_FORBIDDEN_ROLE', async () => {
      const response = await authed('get', '/admin/tables', waiterToken).expect(
        403,
      );
      expect(response.body.code).toBe(ErrorCode.AUTH_FORBIDDEN_ROLE);
    });

    it('lets every staff role read its own restaurant', async () => {
      const response = await authed(
        'get',
        '/admin/restaurant',
        waiterToken,
      ).expect(200);
      expect(response.body.slug).toMatch(/^e2e-auth-alpha/);
    });

    it('keeps platform routes for SUPER_ADMIN only', async () => {
      await authed(
        'get',
        '/platform/restaurants/anything',
        ownerA.accessToken,
      ).expect(403);
    });
  });

  describe('tenant isolation', () => {
    it("hides another restaurant's tables as not found", async () => {
      const response = await authed(
        'post',
        `/admin/tables/${tableB}/qr`,
        ownerA.accessToken,
      ).expect(404);
      expect(response.body.code).toBe(ErrorCode.TABLE_NOT_FOUND);
    });

    it("lists only the caller's own tables", async () => {
      const response = await authed(
        'get',
        '/admin/tables',
        ownerA.accessToken,
      ).expect(200);
      expect(
        response.body.map((table: { id: string }) => table.id),
      ).not.toContain(tableB);
    });

    it("cannot remove another restaurant's staff", async () => {
      const ownerBId = (await authed('get', '/auth/me', ownerBToken)).body.id;
      const response = await authed(
        'delete',
        `/admin/staff/${ownerBId}`,
        ownerA.accessToken,
      ).expect(404);
      expect(response.body.code).toBe(ErrorCode.USER_NOT_FOUND);
    });
  });

  describe('owner vs manager', () => {
    it('lets a manager invite waiters but not admins', async () => {
      await addStaff(t, managerToken, {
        email: email('waiter2'),
        role: 'WAITER',
      });
      const response = await authed(
        'post',
        '/admin/staff/admins/invites',
        managerToken,
      )
        .send({ email: email('admin2') })
        .expect(403);
      expect(response.body.code).toBe(ErrorCode.AUTH_OWNER_ONLY);
    });

    it('never lets staff be invited as SUPER_ADMIN or as an admin via the team route', async () => {
      for (const role of ['SUPER_ADMIN', 'RESTAURANT_ADMIN']) {
        const response = await authed(
          'post',
          '/admin/staff/invites',
          ownerA.accessToken,
        )
          .send({ email: email(`sneaky-${role}`.toLowerCase()), role })
          .expect(400);
        expect(response.body.code).toBe(ErrorCode.VALIDATION_FAILED);
      }
    });

    it('lets a manager remove a waiter but not an admin or the owner', async () => {
      const waiter2 = (await t.prisma.user.findUnique({
        where: { email: email('waiter2') },
      }))!;
      await authed('delete', `/admin/staff/${waiter2.id}`, managerToken).expect(
        204,
      );

      const removeOwner = await authed(
        'delete',
        `/admin/staff/${ownerAUserId}`,
        managerToken,
      ).expect(403);
      expect(removeOwner.body.code).toBe(ErrorCode.CANNOT_REMOVE_OWNER);

      const removeAdmin = await authed(
        'delete',
        `/admin/staff/${managerId}`,
        managerToken,
      ).expect(403);
      expect(removeAdmin.body.code).toBe(ErrorCode.AUTH_OWNER_ONLY);
      await authed(
        'delete',
        `/admin/staff/admins/${managerId}`,
        managerToken,
      ).expect(403);
    });

    it('lets only the owner remove an admin, and nobody remove the owner', async () => {
      const selfRemove = await authed(
        'delete',
        `/admin/staff/admins/${ownerAUserId}`,
        ownerA.accessToken,
      ).expect(403);
      expect(selfRemove.body.code).toBe(ErrorCode.CANNOT_REMOVE_OWNER);

      await authed(
        'delete',
        `/admin/staff/admins/${managerId}`,
        ownerA.accessToken,
      ).expect(204);
      // The removed manager's refresh sessions are gone with the account.
      expect(
        await t.prisma.session.count({ where: { userId: managerId } }),
      ).toBe(0);
    });
  });
});
