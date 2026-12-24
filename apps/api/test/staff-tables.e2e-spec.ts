import jsQR from 'jsqr';
import { PNG } from 'pngjs';
import * as request from 'supertest';
import {
  ErrorCode,
  FloorTable,
  InviteCreatedResponse,
  StaffOverview,
  TableRemovedEvent,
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

const SLUG_PREFIX = 'e2e-team-';
const PASSWORD = 'Passw0rd!';
const email = (name: string) => `e2e-team-${name}@test.local`;

// supertest helper: collect a binary body into a Buffer.
const binary = (
  res: request.Response,
  done: (err: Error | null, body: Buffer) => void,
) => {
  const chunks: Buffer[] = [];
  res.on('data', (chunk: Buffer) => chunks.push(chunk));
  res.on('end', () => done(null, Buffer.concat(chunks)));
};

describe('Admin: staff invites, tables & QR printing (e2e)', () => {
  let t: TestApp;
  let owner: string;
  let manager: string;

  const api = (
    method: 'get' | 'post' | 'patch' | 'put' | 'delete',
    path: string,
    token = owner,
  ) =>
    request(t.baseUrl)
      [method](t.api(path))
      .set('Authorization', `Bearer ${token}`);

  const inviteToken = (body: InviteCreatedResponse) =>
    body.inviteUrl!.split('/invite/')[1];

  beforeAll(async () => {
    t = await createTestApp();
    await cleanupRestaurants(t.prisma, SLUG_PREFIX);
    owner = (
      await request(t.baseUrl)
        .post(t.api('/auth/register'))
        .send({
          restaurant: {
            name: 'E2E Team Diner',
            addressLine1: '1 Team St',
            city: 'Testville',
          },
          owner: {
            email: email('owner'),
            password: PASSWORD,
            firstName: 'Olga',
            lastName: 'Owner',
          },
        })
        .expect(201)
    ).body.accessToken;
    manager = (
      await addStaff(t, owner, {
        email: email('manager'),
        role: 'RESTAURANT_ADMIN',
      })
    ).token;
  });

  afterAll(async () => {
    await cleanupRestaurants(t.prisma, SLUG_PREFIX);
    await t.app.close();
  });

  describe('invites', () => {
    it('invite → preview → accept → signed in with the invited role', async () => {
      const invited = (
        await api('post', '/admin/staff/invites')
          .send({ email: email('wanda'), role: 'WAITER', firstName: 'Wanda' })
          .expect(201)
      ).body as InviteCreatedResponse;
      expect(invited.invite).toMatchObject({
        email: email('wanda'),
        role: 'WAITER',
      });
      const token = inviteToken(invited);

      const preview = await request(t.baseUrl)
        .get(t.api(`/auth/invites/${token}`))
        .expect(200);
      expect(preview.body).toMatchObject({
        email: email('wanda'),
        role: 'WAITER',
        restaurant: { name: 'E2E Team Diner' },
      });

      const accepted = await request(t.baseUrl)
        .post(t.api(`/auth/invites/${token}/accept`))
        .send({ firstName: 'Wanda', lastName: 'Waits', password: PASSWORD })
        .expect(201);
      expect(accepted.body.user).toMatchObject({
        role: 'WAITER',
        isOwner: false,
      });

      // Single use.
      const reuse = await request(t.baseUrl)
        .post(t.api(`/auth/invites/${token}/accept`))
        .send({ firstName: 'Mallory', lastName: 'X', password: PASSWORD })
        .expect(404);
      expect(reuse.body.code).toBe(ErrorCode.INVITE_INVALID);
    });

    it('stores only a hash of the invite token', async () => {
      const invited = (
        await api('post', '/admin/staff/invites')
          .send({ email: email('hashcheck'), role: 'KITCHEN' })
          .expect(201)
      ).body as InviteCreatedResponse;
      const row = await t.prisma.staffInvite.findUniqueOrThrow({
        where: { id: invited.invite.id },
      });
      expect(row.tokenHash).not.toBe(inviteToken(invited));
      expect(row.tokenHash).toMatch(/^[0-9a-f]{64}$/);
    });

    it('rejects duplicates and existing accounts with specific codes', async () => {
      await api('post', '/admin/staff/invites')
        .send({ email: email('dup'), role: 'KITCHEN' })
        .expect(201);
      const dup = await api('post', '/admin/staff/invites')
        .send({ email: email('DUP'), role: 'WAITER' })
        .expect(409);
      expect(dup.body.code).toBe(ErrorCode.INVITE_PENDING);

      const existing = await api('post', '/admin/staff/invites')
        .send({ email: email('owner'), role: 'WAITER' })
        .expect(409);
      expect(existing.body.code).toBe(ErrorCode.EMAIL_ALREADY_IN_USE);
    });

    it('expires links, and resending issues a fresh one', async () => {
      const invited = (
        await api('post', '/admin/staff/invites')
          .send({ email: email('late'), role: 'WAITER' })
          .expect(201)
      ).body as InviteCreatedResponse;
      await t.prisma.staffInvite.update({
        where: { id: invited.invite.id },
        data: { expiresAt: new Date(Date.now() - 1000) },
      });
      const expired = await request(t.baseUrl)
        .get(t.api(`/auth/invites/${inviteToken(invited)}`))
        .expect(410);
      expect(expired.body.code).toBe(ErrorCode.INVITE_EXPIRED);

      const resent = (
        await api(
          'post',
          `/admin/staff/invites/${invited.invite.id}/resend`,
        ).expect(200)
      ).body as InviteCreatedResponse;
      await request(t.baseUrl)
        .get(t.api(`/auth/invites/${inviteToken(resent)}`))
        .expect(200);
      await request(t.baseUrl)
        .get(t.api(`/auth/invites/${inviteToken(invited)}`))
        .expect(404);
    });

    it('revoked invites stop working', async () => {
      const invited = (
        await api('post', '/admin/staff/invites')
          .send({ email: email('nope'), role: 'WAITER' })
          .expect(201)
      ).body as InviteCreatedResponse;
      await api('delete', `/admin/staff/invites/${invited.invite.id}`).expect(
        204,
      );
      await request(t.baseUrl)
        .get(t.api(`/auth/invites/${inviteToken(invited)}`))
        .expect(404);
    });

    it('lists members and pending invites', async () => {
      const overview = (await api('get', '/admin/staff').expect(200))
        .body as StaffOverview;
      expect(overview.members.map((m) => m.email)).toEqual(
        expect.arrayContaining([
          email('owner'),
          email('manager'),
          email('wanda'),
        ]),
      );
      expect(overview.members[0]).toMatchObject({ isOwner: true });
      expect(overview.invites.map((i) => i.email)).toContain(email('dup'));
    });
  });

  describe('owner-only admin management', () => {
    it("keeps managers out of the owner's admin routes", async () => {
      const response = await api('post', '/admin/staff/admins/invites', manager)
        .send({ email: email('admin2') })
        .expect(403);
      expect(response.body.code).toBe(ErrorCode.AUTH_OWNER_ONLY);
    });

    it('lets the owner demote a manager, ending their sessions', async () => {
      const temp = await addStaff(t, owner, {
        email: email('temp-manager'),
        role: 'RESTAURANT_ADMIN',
      });
      const demoted = await api('patch', `/admin/staff/admins/${temp.id}`)
        .send({ role: 'WAITER' })
        .expect(200);
      expect(demoted.body.role).toBe('WAITER');
      await request(t.baseUrl)
        .post(t.api('/auth/refresh'))
        .send({ refreshToken: temp.refreshToken })
        .expect(401);
    });
  });

  describe('deactivating staff', () => {
    it('signs them out everywhere and blocks login until reactivated', async () => {
      const kim = await addStaff(t, manager, {
        email: email('kim'),
        role: 'KITCHEN',
      });
      await api('patch', `/admin/staff/${kim.id}`, manager)
        .send({ isActive: false })
        .expect(200);

      const refresh = await request(t.baseUrl)
        .post(t.api('/auth/refresh'))
        .send({ refreshToken: kim.refreshToken })
        .expect((res) => expect([401, 403]).toContain(res.status));
      expect([
        ErrorCode.AUTH_SESSION_REVOKED,
        ErrorCode.AUTH_ACCOUNT_DISABLED,
      ]).toContain(refresh.body.code);

      const login = await request(t.baseUrl)
        .post(t.api('/auth/login'))
        .send({ email: email('kim'), password: PASSWORD })
        .expect(403);
      expect(login.body.code).toBe(ErrorCode.AUTH_ACCOUNT_DISABLED);

      await api('patch', `/admin/staff/${kim.id}`, manager)
        .send({ isActive: true })
        .expect(200);
      await request(t.baseUrl)
        .post(t.api('/auth/login'))
        .send({ email: email('kim'), password: PASSWORD })
        .expect(200);
    });
  });

  describe('tables & QR', () => {
    it('a newly added table immediately produces a scannable QR image (spec Step 6)', async () => {
      const table = (
        await api('post', '/admin/tables')
          .send({ label: 'Q1', capacity: 2 })
          .expect(201)
      ).body as FloorTable;
      expect(table.qrIssuedAt).not.toBeNull();

      const png = await api(
        'get',
        `/admin/tables/${table.id}/qr?format=png&download=1`,
      )
        .buffer(true)
        .parse(binary)
        .expect(200);
      expect(png.headers['content-type']).toBe('image/png');
      expect(png.headers['content-disposition']).toMatch(
        /attachment; filename="table-Q1-qr\.png"/,
      );

      const image = PNG.sync.read(png.body as Buffer);
      const decoded = jsQR(
        new Uint8ClampedArray(image.data),
        image.width,
        image.height,
      );
      expect(decoded?.data).toMatch(/\/order\/[\w-]+\.[\w-]+\.[\w-]+$/);

      // ...and scanning what the image encodes really opens a guest session.
      const qrToken = decoded!.data.split('/order/')[1];
      await request(t.baseUrl)
        .post(t.api(`/auth/tables/${qrToken}/session`))
        .expect(201);

      // Downloading never rotates the code: the same token still works.
      await api('get', `/admin/tables/${table.id}/qr?format=svg`)
        .expect(200)
        .expect('Content-Type', /image\/svg\+xml/);
      await request(t.baseUrl)
        .post(t.api(`/auth/tables/${qrToken}/session`))
        .expect(201);
    });

    it('exports print-ready table tents as a PDF, four per page', async () => {
      for (const label of ['P1', 'P2', 'P3', 'P4', 'P5']) {
        await api('post', '/admin/tables')
          .send({ label, capacity: 4, section: 'Patio' })
          .expect(201);
      }
      const pdf = await api('get', '/admin/tables/qr.pdf')
        .buffer(true)
        .parse(binary)
        .expect(200);
      expect(pdf.headers['content-type']).toBe('application/pdf');
      const body = pdf.body as Buffer;
      expect(body.subarray(0, 5).toString()).toBe('%PDF-');
      const pages = (body.toString('latin1').match(/\/Type \/Page\b/g) ?? [])
        .length;
      const tables = (await api('get', '/admin/tables').expect(200)).body
        .length;
      expect(pages).toBe(Math.ceil(tables / 4));
    });

    it('assigns a whole section to a waiter', async () => {
      const waiter = await addStaff(t, owner, {
        email: email('patio-waiter'),
        role: 'WAITER',
      });
      const assigned = (
        await api('put', '/admin/tables/assignments')
          .send({ section: 'Patio', waiterId: waiter.id })
          .expect(200)
      ).body as FloorTable[];
      expect(assigned).toHaveLength(5);
      expect(
        assigned.every((tbl) => tbl.assignedWaiter?.id === waiter.id),
      ).toBe(true);
    });

    it('only deletes free tables, and tells staff screens', async () => {
      const table = (
        await api('post', '/admin/tables')
          .send({ label: 'D1', capacity: 2 })
          .expect(201)
      ).body as FloorTable;
      const qr = (await api('post', `/admin/tables/${table.id}/qr`).expect(201))
        .body;
      await request(t.baseUrl)
        .post(t.api(`/auth/tables/${qr.qrToken}/session`))
        .expect(201);

      const inUse = await api('delete', `/admin/tables/${table.id}`).expect(
        409,
      );
      expect(inUse.body.code).toBe(ErrorCode.TABLE_IN_USE);

      await api('post', `/staff/tables/${table.id}/override`)
        .send({
          to: 'AVAILABLE',
          expectedStatus: 'OCCUPIED',
          reason: 'Test reset',
        })
        .expect(200);
      const staffSocket = await connectSocket(t.baseUrl, owner);
      const removed = waitForEvent<TableRemovedEvent>(
        staffSocket,
        'table.removed',
      );
      await api('delete', `/admin/tables/${table.id}`).expect(204);
      expect(await removed).toMatchObject({ tableId: table.id });
      await closeSocket(staffSocket);
    });
  });
});
