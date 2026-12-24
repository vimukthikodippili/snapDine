import * as request from 'supertest';
import {
  AdminMenuCategory,
  AdminMenuItem,
  ErrorCode,
  MenuItemUpdatedEvent,
  RestaurantSettings,
  UploadTicket,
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

const SLUG_PREFIX = 'e2e-menu-';
const PASSWORD = 'Passw0rd!';
const email = (name: string) => `e2e-menu-${name}@test.local`;

// Smallest valid PNG (1×1 transparent pixel).
const PNG_1X1 = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==',
  'base64',
);

describe('Admin: uploads, settings & menu (e2e)', () => {
  let t: TestApp;
  let owner: string;
  let restaurantId: string;
  let slug: string;
  let rivalOwner: string;
  let waiter: string;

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
          restaurant: { name, addressLine1: '1 Menu St', city: 'Testville' },
          owner: {
            email: ownerEmail,
            password: PASSWORD,
            firstName: 'Mo',
            lastName: 'Owner',
          },
        })
        .expect(201)
    ).body;

  // Full browser flow: ticket, then multipart upload to the ticket URL.
  const upload = async (
    purpose: 'menu-item' | 'logo',
    file = PNG_1X1,
    token = owner,
  ) => {
    const ticket = (
      await api('post', '/admin/uploads', token)
        .send({ purpose, contentType: 'image/png', size: file.length })
        .expect(201)
    ).body as UploadTicket;
    const post = request(t.baseUrl).post(new URL(ticket.url).pathname);
    for (const [k, v] of Object.entries(ticket.fields)) post.field(k, v);
    const response = await post.attach('file', file, {
      filename: 'x.png',
      contentType: 'image/png',
    });
    return { ticket, response };
  };

  beforeAll(async () => {
    t = await createTestApp();
    await cleanupRestaurants(t.prisma, SLUG_PREFIX);
    const reg = await register('E2E Menu Kitchen', email('owner'));
    owner = reg.accessToken;
    restaurantId = reg.user.restaurantId;
    slug = (await api('get', '/admin/restaurant').expect(200)).body.slug;
    rivalOwner = (await register('E2E Menu Rival', email('rival'))).accessToken;

    waiter = (
      await addStaff(t, owner, { email: email('waiter'), role: 'WAITER' })
    ).token;
  });

  afterAll(async () => {
    await cleanupRestaurants(t.prisma, SLUG_PREFIX);
    await t.app.close();
  });

  describe('uploads', () => {
    it('rejects unsupported types and oversized files before issuing a ticket', async () => {
      const gif = await api('post', '/admin/uploads')
        .send({ purpose: 'logo', contentType: 'image/gif', size: 100 })
        .expect(415);
      expect(gif.body.code).toBe(ErrorCode.UPLOAD_INVALID_TYPE);

      const huge = await api('post', '/admin/uploads')
        .send({
          purpose: 'logo',
          contentType: 'image/png',
          size: 50 * 1024 * 1024,
        })
        .expect(413);
      expect(huge.body.code).toBe(ErrorCode.UPLOAD_TOO_LARGE);
    });

    it('stores a real image and serves it cross-origin', async () => {
      const { ticket, response } = await upload('logo');
      expect(response.status).toBe(204);
      expect(ticket.key).toMatch(
        new RegExp(`^restaurants/${restaurantId}/logo/`),
      );

      const media = await request(t.baseUrl)
        .get(new URL(ticket.publicUrl).pathname)
        .expect(200);
      expect(media.headers['content-type']).toBe('image/png');
      expect(media.headers['cross-origin-resource-policy']).toBe(
        'cross-origin',
      );
    });

    it('refuses a file whose bytes are not the declared image type', async () => {
      const { response } = await upload(
        'logo',
        Buffer.from('not really a png at all'),
      );
      expect(response.status).toBe(415);
      expect(response.body.code).toBe(ErrorCode.UPLOAD_INVALID_TYPE);
    });

    it('refuses a forged upload ticket', async () => {
      const response = await request(t.baseUrl)
        .post('/api/v1/uploads/local')
        .field('token', 'forged')
        .attach('file', PNG_1X1, 'x.png')
        .expect(401);
      expect(response.body.code).toBe(ErrorCode.UPLOAD_TOKEN_INVALID);
    });
  });

  describe('restaurant settings', () => {
    it('returns sensible defaults before anything is saved', async () => {
      const settings = (await api('get', '/admin/restaurant').expect(200))
        .body as RestaurantSettings;
      expect(settings).toMatchObject({
        timezone: 'Asia/Kolkata',
        currency: 'INR',
        taxRatePercent: '0.00',
      });
      expect(settings.openingHours).toHaveLength(7);
    });

    it('saves profile, charges, hours and logo', async () => {
      const { ticket } = await upload('logo');
      const week = Array.from({ length: 7 }, (_, day) => ({
        dayOfWeek: day,
        opensAt: '11:00',
        closesAt: day === 5 ? '24:00' : '22:30',
        isClosed: day === 1,
      }));
      const saved = (
        await api('patch', '/admin/restaurant')
          .send({
            description: 'Wood-fired everything',
            cuisineTags: ['Pizza', 'pizza', ' Italian '],
            timezone: 'Europe/London',
            currency: 'GBP',
            taxRatePercent: '12.5',
            serviceChargePercent: '10',
            tippingEnabled: false,
            logoKey: ticket.key,
            openingHours: week,
          })
          .expect(200)
      ).body as RestaurantSettings;

      expect(saved).toMatchObject({
        cuisineTags: ['pizza', 'italian'],
        timezone: 'Europe/London',
        taxRatePercent: '12.50',
        tippingEnabled: false,
        logoUrl: expect.stringContaining(ticket.key),
      });
      expect(saved.openingHours[1]).toMatchObject({ isClosed: true });
    });

    it('validates with field-level details', async () => {
      const bad = await api('patch', '/admin/restaurant')
        .send({ timezone: 'Mars/Olympus', taxRatePercent: '31' })
        .expect(400);
      expect(bad.body.details.map((d: { field: string }) => d.field)).toEqual(
        expect.arrayContaining(['timezone', 'taxRatePercent']),
      );

      const week = Array.from({ length: 7 }, (_, day) => ({
        dayOfWeek: day,
        opensAt: '22:00',
        closesAt: day === 3 ? '09:00' : '23:00',
        isClosed: false,
      }));
      const hours = await api('patch', '/admin/restaurant')
        .send({ openingHours: week })
        .expect(400);
      expect(hours.body.details).toEqual([
        expect.objectContaining({ field: 'openingHours.3.closesAt' }),
      ]);
    });

    it("rejects another restaurant's upload key", async () => {
      const { ticket } = await upload('logo', PNG_1X1, rivalOwner);
      const response = await api('patch', '/admin/restaurant')
        .send({ logoKey: ticket.key })
        .expect(422);
      expect(response.body.code).toBe(ErrorCode.UPLOAD_NOT_FOUND);
    });

    it('is read-only for waiters', async () => {
      await api('get', '/admin/restaurant', waiter).expect(200);
      await api('patch', '/admin/restaurant', waiter)
        .send({ name: 'Hijacked' })
        .expect(403);
    });
  });

  describe('menu', () => {
    let mains: AdminMenuCategory;
    let drinks: AdminMenuCategory;
    let pizza: AdminMenuItem;

    beforeAll(async () => {
      mains = (
        await api('post', '/admin/menu/categories')
          .send({ name: 'Mains' })
          .expect(201)
      ).body;
      drinks = (
        await api('post', '/admin/menu/categories')
          .send({ name: 'Drinks' })
          .expect(201)
      ).body;
      const { ticket } = await upload('menu-item');
      pizza = (
        await api('post', '/admin/menu/items')
          .send({
            name: 'Margherita',
            price: '249.5',
            categoryId: mains.id,
            isVegetarian: true,
            allergens: ['gluten', 'dairy'],
            photoKey: ticket.key,
          })
          .expect(201)
      ).body;
    });

    it('keeps prices exact and returns photo URLs', () => {
      expect(pizza.price).toBe('249.50');
      expect(pizza.photoUrl).toContain('/media/restaurants/');
    });

    it('validates price precision, allergens and duplicate category names', async () => {
      const bad = await api('post', '/admin/menu/items')
        .send({ name: 'Bad', price: '12.345', allergens: ['nuts'] })
        .expect(400);
      expect(bad.body.details.map((d: { field: string }) => d.field)).toEqual(
        expect.arrayContaining(['price', 'allergens']),
      );
      const dup = await api('post', '/admin/menu/categories')
        .send({ name: 'mains' })
        .expect(409);
      expect(dup.body.code).toBe(ErrorCode.RESOURCE_CONFLICT);
    });

    it('reorders categories, rejecting a stale or partial list', async () => {
      await api('put', '/admin/menu/categories/order')
        .send({ ids: [drinks.id, mains.id] })
        .expect(204);
      const menu = (await api('get', '/admin/menu').expect(200)).body;
      expect(menu.categories.map((c: AdminMenuCategory) => c.name)).toEqual([
        'Drinks',
        'Mains',
      ]);

      const partial = await api('put', '/admin/menu/categories/order')
        .send({ ids: [mains.id] })
        .expect(422);
      expect(partial.body.code).toBe(ErrorCode.MENU_REORDER_MISMATCH);
    });

    it('toggling out-of-stock hides the item on the very next public request and live (spec Step 6)', async () => {
      const visible = async () =>
        (
          await request(t.baseUrl)
            .get(t.api(`/public/restaurants/${slug}/menu`))
            .expect(200)
        ).body.categories.flatMap((c: { items: { id: string }[] }) =>
          c.items.map((i) => i.id),
        );

      expect(await visible()).toContain(pizza.id);

      // A guest at a table is watching the menu.
      const table = (
        await api('post', '/admin/tables')
          .send({ label: 'M1', capacity: 2 })
          .expect(201)
      ).body;
      const qr = (await api('post', `/admin/tables/${table.id}/qr`).expect(201))
        .body;
      const guest = (
        await request(t.baseUrl)
          .post(t.api(`/auth/tables/${qr.qrToken}/session`))
          .expect(201)
      ).body;
      const guestSocket = await connectSocket(t.baseUrl, guest.accessToken);
      const update = waitForEvent<MenuItemUpdatedEvent>(
        guestSocket,
        'menu.item_updated',
      );

      await api('patch', `/admin/menu/items/${pizza.id}/availability`)
        .send({ isAvailable: false })
        .expect(200);

      expect(await visible()).not.toContain(pizza.id);
      expect(await update).toMatchObject({
        menuItemId: pizza.id,
        visible: false,
      });

      // Ordering it now is refused, too.
      const order = await request(t.baseUrl)
        .post(t.api('/customer/orders'))
        .set('Authorization', `Bearer ${guest.accessToken}`)
        .send({ items: [{ menuItemId: pizza.id, quantity: 1 }] })
        .expect(409);
      expect(order.body.code).toBe(ErrorCode.MENU_ITEM_UNAVAILABLE);

      await api('patch', `/admin/menu/items/${pizza.id}/availability`)
        .send({ isAvailable: true })
        .expect(200);
      expect(await visible()).toContain(pizza.id);
      await closeSocket(guestSocket);
    });

    it('keeps order history when an ordered item is archived', async () => {
      const soup = (
        await api('post', '/admin/menu/items')
          .send({ name: 'Soup', price: '99', categoryId: mains.id })
          .expect(201)
      ).body;
      await t.prisma.order.create({
        data: {
          restaurantId,
          totalAmount: 99,
          items: {
            create: [{ menuItemId: soup.id, quantity: 1, unitPrice: 99 }],
          },
        },
      });

      await api('delete', `/admin/menu/items/${soup.id}`).expect(204);

      const menu = (await api('get', '/admin/menu').expect(200)).body;
      const ids = menu.categories.flatMap((c: AdminMenuCategory) =>
        c.items.map((i) => i.id),
      );
      expect(ids).not.toContain(soup.id);
      expect(
        await t.prisma.orderItem.count({ where: { menuItemId: soup.id } }),
      ).toBe(1);

      await api('post', `/admin/menu/items/${soup.id}/restore`).expect(201);
    });

    it('refuses to delete a category that still has items', async () => {
      const response = await api(
        'delete',
        `/admin/menu/categories/${mains.id}`,
      ).expect(409);
      expect(response.body.code).toBe(ErrorCode.MENU_CATEGORY_NOT_EMPTY);
      await api('delete', `/admin/menu/categories/${drinks.id}`).expect(204);
    });

    it("hides other restaurants' menus and keeps the menu admin-only", async () => {
      const response = await api(
        'patch',
        `/admin/menu/items/${pizza.id}`,
        rivalOwner,
      )
        .send({ price: '1' })
        .expect(404);
      expect(response.body.code).toBe(ErrorCode.MENU_ITEM_NOT_FOUND);
      await api('get', '/admin/menu', waiter).expect(403);
    });
  });
});
