import * as request from 'supertest';
import {
  AuditCategory,
  AuditEntryDetail,
  AuditOutcome,
  AuditPage,
  AuditSeverity,
  ErrorCode,
} from '@snapdine/types';
import { AuditService } from '../src/modules/audit/audit.service';
import {
  addStaff,
  cleanupRestaurants,
  createTestApp,
  TestApp,
} from './utils/test-app';

const SLUG_PREFIX = 'e2e-audit-';
const PASSWORD = 'Passw0rd!';
const email = (name: string) => `e2e-audit-${name}@test.local`;

// Request-level entries are written after the response, through the
// batched sink: poll briefly instead of sleeping a fixed time.
async function eventually<T>(
  read: () => Promise<T>,
  ok: (value: T) => boolean,
  timeoutMs = 4000,
): Promise<T> {
  const until = Date.now() + timeoutMs;
  let value = await read();
  while (!ok(value) && Date.now() < until) {
    await new Promise((r) => setTimeout(r, 100));
    value = await read();
  }
  return value;
}

describe('Audit trail (e2e)', () => {
  let t: TestApp;
  let owner: string;
  let restaurantId: string;
  let manager: string;
  let waiter: string;
  let waiterId: string;
  let rivalOwner: string;
  let rivalRestaurantId: string;
  let itemId: string;

  const api = (
    method: 'get' | 'post' | 'patch' | 'put' | 'delete',
    path: string,
    token = owner,
  ) =>
    request(t.baseUrl)
      [method](t.api(path))
      .set('Authorization', `Bearer ${token}`);

  const register = async (name: string, ownerEmail: string) =>
    (
      await request(t.baseUrl)
        .post(t.api('/auth/register'))
        .send({
          restaurant: { name, addressLine1: '1 Log St', city: 'Testville' },
          owner: {
            email: ownerEmail,
            password: PASSWORD,
            firstName: 'Ada',
            lastName: 'Owner',
          },
        })
        .expect(201)
    ).body;

  const rows = (where: Record<string, unknown>) =>
    t.prisma.auditLog.findMany({
      where: { restaurantId, ...where },
      orderBy: [{ occurredAt: 'asc' }, { id: 'asc' }],
    });

  beforeAll(async () => {
    t = await createTestApp();
    await cleanupRestaurants(t.prisma, SLUG_PREFIX);
    const reg = await register('E2E Audit Bistro', email('owner'));
    owner = reg.accessToken;
    restaurantId = reg.user.restaurantId;
    const rival = await register('E2E Audit Rival', email('rival'));
    rivalOwner = rival.accessToken;
    rivalRestaurantId = rival.user.restaurantId;

    manager = (
      await addStaff(t, owner, {
        email: email('manager'),
        role: 'RESTAURANT_ADMIN',
        firstName: 'Max',
      })
    ).token;
    const w = await addStaff(t, owner, {
      email: email('waiter'),
      role: 'WAITER',
      firstName: 'Wes',
    });
    waiter = w.token;
    waiterId = w.id;

    const category = (
      await api('post', '/admin/menu/categories')
        .send({ name: 'Mains' })
        .expect(201)
    ).body;
    itemId = (
      await api('post', '/admin/menu/items')
        .send({ name: 'Fried Rice', price: '850', categoryId: category.id })
        .expect(201)
    ).body.id;
  });

  afterAll(async () => {
    await cleanupRestaurants(t.prisma, SLUG_PREFIX);
    await t.app.close();
  });

  describe('capture', () => {
    it('records a price change with its diff, summary and request id', async () => {
      await api('patch', `/admin/menu/items/${itemId}`)
        .send({ price: '950' })
        .expect(200);

      const [change] = await rows({
        action: 'menu.item.price_changed',
        entityId: itemId,
      });
      expect(change).toMatchObject({
        category: AuditCategory.MENU,
        severity: AuditSeverity.NOTICE,
        outcome: AuditOutcome.SUCCESS,
        actorRole: 'OWNER',
        entityLabel: 'Fried Rice',
        summary: 'Ada Owner changed the price of Fried Rice from 850 to 950',
      });
      expect(change!.changes).toEqual({ price: { from: '850', to: '950' } });

      // The request-level entry shares the request id.
      const requestRows = await eventually(
        () => rows({ requestId: change!.requestId, statusCode: 200 }),
        (r) => r.length > 0,
      );
      expect(requestRows[0]).toMatchObject({
        method: 'PATCH',
        route: '/admin/menu/items/:id',
      });

      // …and the detail view links them.
      const detail = (
        await api('get', `/admin/audit-log/${change!.id}`).expect(200)
      ).body as AuditEntryDetail;
      expect(detail.entry.changes).toEqual({
        price: { from: '850', to: '950' },
      });
      expect(detail.related.map((r) => r.id)).toContain(requestRows[0]!.id);
    });

    it('logs a role-denied attempt as DENIED and a validation error as FAILED', async () => {
      const denied = await api(
        'post',
        '/admin/staff/admins/invites',
        manager,
      ).send({ email: email('nope') });
      expect(denied.status).toBe(403);

      await api('post', '/admin/menu/items')
        .send({ name: 'Bad', price: '12.345' })
        .expect(400);

      const deniedRow = await eventually(
        () => rows({ outcome: AuditOutcome.DENIED, statusCode: 403 }),
        (r) => r.length > 0,
      );
      expect(deniedRow[0]).toMatchObject({
        actorRole: 'MANAGER',
        severity: AuditSeverity.WARNING,
        route: '/admin/staff/admins/invites',
      });
      const failed = await eventually(
        () => rows({ outcome: AuditOutcome.FAILED, statusCode: 400 }),
        (r) => r.length > 0,
      );
      expect(failed[0]!.metadata).toMatchObject({
        errorCode: ErrorCode.VALIDATION_FAILED,
      });
    });

    it('writes nothing when the business transaction rolls back', async () => {
      const audit = t.app.get(AuditService);
      await expect(
        t.prisma.$transaction(async (tx) => {
          await audit.record(
            {
              category: AuditCategory.MENU,
              action: 'menu.item.updated',
              restaurantId,
              entity: { type: 'MenuItem', id: 'rollback-probe', label: 'X' },
            },
            { db: tx },
          );
          throw new Error('business rule failed');
        }),
      ).rejects.toThrow('business rule failed');
      expect(await rows({ entityId: 'rollback-probe' })).toHaveLength(0);
    });

    it('never stores passwords, PINs or tokens', async () => {
      await request(t.baseUrl)
        .post(t.api('/auth/login'))
        .send({ email: email('owner'), password: 'wrong-Secret-99' })
        .expect(401);
      // Sets a PIN (body holds the password and the PIN) and a failing one.
      await api('put', '/me/pin', manager)
        .send({ password: PASSWORD, pin: '8642' })
        .expect(204);
      await api('put', '/me/pin', manager)
        .send({ password: 'n3w-Secret-77', pin: '8642' })
        .expect((res) => expect(res.status).toBeGreaterThanOrEqual(400));

      await new Promise((r) => setTimeout(r, 600)); // let the sink flush
      const leaks = await t.prisma.$queryRaw<Array<{ n: number }>>`
        SELECT count(*)::int AS n FROM audit_log
        WHERE "restaurantId" IN (${restaurantId}, ${rivalRestaurantId})
          AND (coalesce(metadata::text, '') || coalesce(changes::text, '') || summary)
              ~ ${'wrong-Secret-99|8642|n3w-Secret-77|Passw0rd!|Bearer '}`;
      expect(leaks[0]!.n).toBe(0);

      const failedLogin = await rows({ action: 'auth.login_failed' });
      expect(failedLogin.length).toBeGreaterThan(0);
    });
  });

  describe('immutability', () => {
    it('refuses UPDATE, DELETE and TRUNCATE at the database', async () => {
      const [row] = await rows({ action: 'menu.item.price_changed' });
      await expect(
        t.prisma
          .$executeRaw`UPDATE audit_log SET summary = 'tampered' WHERE id = ${row!.id}`,
      ).rejects.toThrow(/append-only/);
      await expect(
        t.prisma.$executeRaw`DELETE FROM audit_log WHERE id = ${row!.id}`,
      ).rejects.toThrow(/append-only/);
      await expect(
        t.prisma.$executeRawUnsafe('TRUNCATE audit_log_default'),
      ).rejects.toThrow(/append-only/);
      const [still] = await rows({ id: row!.id });
      expect(still!.summary).toBe(row!.summary);
    });

    it('offers no HTTP route that changes an entry', async () => {
      const [row] = await rows({ action: 'menu.item.price_changed' });
      for (const method of ['put', 'patch', 'delete'] as const) {
        const res = await api(method, `/admin/audit-log/${row!.id}`).send({
          summary: 'tampered',
        });
        expect(res.status).toBe(404);
      }
    });
  });

  describe('access', () => {
    it('lets the owner read every category, newest first', async () => {
      const page = (await api('get', '/admin/audit-log').expect(200))
        .body as AuditPage;
      expect(page.items.length).toBeGreaterThan(0);
      const times = page.items.map((i) => i.occurredAt);
      expect([...times].sort().reverse()).toEqual(times);
      expect(page.retentionDays).toBeGreaterThan(0);
    });

    it('keeps managers to their categories until the owner grants more', async () => {
      const managerPage = (
        await api(
          'get',
          '/admin/audit-log?category=SECURITY&category=MENU',
          manager,
        ).expect(200)
      ).body as AuditPage;
      expect(
        managerPage.items.every((i) => i.category === AuditCategory.MENU),
      ).toBe(true);

      await api('patch', '/admin/settings/audit')
        .send({
          managerCategories: [AuditCategory.MENU, AuditCategory.SECURITY],
        })
        .expect(200);
      const granted = (
        await api('get', '/admin/audit-log?category=SECURITY', manager).expect(
          200,
        )
      ).body as AuditPage;
      expect(granted.items.length).toBeGreaterThan(0);

      // Managers can't change the settings themselves.
      await api('patch', '/admin/settings/audit', manager)
        .send({ managerCategories: [] })
        .expect(403);
    });

    it('shows waiters only their own activity', async () => {
      const denied = await api('get', '/admin/audit-log', waiter).expect(403);
      // The global role guard turns them away before the audit guard runs.
      expect(denied.body.code).toBe(ErrorCode.AUTH_FORBIDDEN_ROLE);
      const mine = (await api('get', '/me/activity', waiter).expect(200))
        .body as AuditPage;
      expect(mine.items.every((i) => i.actor.id === waiterId)).toBe(true);
    });

    it('never shows one restaurant the trail of another', async () => {
      const [row] = await rows({ action: 'menu.item.price_changed' });
      await api('get', `/admin/audit-log/${row!.id}`, rivalOwner).expect(404);
      const rivalPage = (
        await api('get', '/admin/audit-log', rivalOwner).expect(200)
      ).body as AuditPage;
      expect(rivalPage.items.some((i) => i.entity?.id === itemId)).toBe(false);
    });

    it('logs that the activity log itself was opened', async () => {
      const viewed = await eventually(
        () => rows({ action: 'security.audit_viewed' }),
        (r) => r.length > 0,
      );
      expect(viewed[0]!.category).toBe(AuditCategory.SECURITY);
    });

    it('rejects a tampered cursor', async () => {
      const bad = await api(
        'get',
        '/admin/audit-log?cursor=not-a-cursor',
      ).expect(400);
      expect(bad.body.code).toBe(ErrorCode.VALIDATION_FAILED);
    });
  });
});
