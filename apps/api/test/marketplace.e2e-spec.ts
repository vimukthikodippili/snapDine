import * as request from 'supertest';
import {
  ErrorCode,
  FloorTable,
  MarketplaceList,
  MarketplaceProfile,
} from '@snapdine/types';
import { cleanupRestaurants, createTestApp, TestApp } from './utils/test-app';

const SLUG_PREFIX = 'e2e-market-';
const PASSWORD = 'Passw0rd!';
// A word that only this suite's restaurants contain, to isolate searches.
const TAG = 'Zorblax';

describe('Marketplace (e2e)', () => {
  let t: TestApp;
  let seq = 0;

  const api = (
    method: 'get' | 'post' | 'patch',
    path: string,
    token?: string,
  ) => {
    const req = request(t.baseUrl)[method](t.api(path));
    return token ? req.set('Authorization', `Bearer ${token}`) : req;
  };

  // Module 3 onboarding — the only setup a restaurant ever does.
  const register = async (
    name: string,
    extra: Record<string, unknown> = {},
  ) => {
    const n = ++seq;
    const reg = (
      await api('post', '/auth/register')
        .send({
          restaurant: {
            name: `E2E Market ${name}`,
            addressLine1: `${n} Market St`,
            city: 'Testville',
            cuisineTags: [TAG, ...((extra.cuisineTags as string[]) ?? [])],
          },
          owner: {
            email: `e2e-market-${n}@test.local`,
            password: PASSWORD,
            firstName: 'Mo',
            lastName: 'Owner',
          },
        })
        .expect(201)
    ).body;
    return {
      token: reg.accessToken as string,
      id: reg.user.restaurantId as string,
    };
  };
  const addDish = (token: string, name: string, price: string) =>
    api('post', '/admin/menu/items', token).send({ name, price }).expect(201);
  const slugOf = async (id: string) =>
    (await t.prisma.restaurant.findUniqueOrThrow({ where: { id } })).slug;
  const search = async (params: Record<string, string> = {}) =>
    (
      await api(
        'get',
        `/public/restaurants?${new URLSearchParams({ query: TAG, ...params })}`,
      ).expect(200)
    ).body as MarketplaceList;
  const names = (list: MarketplaceList) => list.items.map((i) => i.name);

  beforeAll(async () => {
    t = await createTestApp();
    await cleanupRestaurants(t.prisma, SLUG_PREFIX);
  });
  afterAll(async () => {
    await cleanupRestaurants(t.prisma, SLUG_PREFIX);
    await t.app.close();
  });

  it('lists a newly registered restaurant as soon as it has a dish — zero marketplace setup', async () => {
    const r = await register('Fresh');
    expect(names(await search())).not.toContain('E2E Market Fresh'); // nothing to show yet
    const slug = await slugOf(r.id);
    await api('get', `/public/restaurants/${slug}`).expect(404);

    await addDish(r.token, 'Masala Dosa', '180');
    const list = await search();
    const card = list.items.find((i) => i.name === 'E2E Market Fresh')!;
    expect(card).toMatchObject({
      slug,
      city: 'Testville',
      rating: null, // "New"
      priceLevel: 1,
      distanceKm: null,
      availability: { state: 'NO_TABLES', totalTables: 0 },
    });

    const res = await api('get', `/public/restaurants/${slug}`).expect(200);
    expect(res.headers['cache-control']).toContain('max-age=30');
    const profile = res.body as MarketplaceProfile;
    expect(profile.menu).toMatchObject({
      dishCount: 1,
      popular: [{ name: 'Masala Dosa', price: '180.00' }],
    });
    // No hours saved yet: shown as unpublished, never wrongly as "closed".
    expect(profile.hours).toEqual([]);
    expect(profile.availability.openNow).toBe(true);
  });

  it('hides inactive and opted-out restaurants everywhere, without saying why', async () => {
    const off = await register('Optout');
    await addDish(off.token, 'Idli', '90');
    const gone = await register('Suspended');
    await addDish(gone.token, 'Vada', '90');
    const [offSlug, goneSlug] = [await slugOf(off.id), await slugOf(gone.id)];
    expect(names(await search())).toEqual(
      expect.arrayContaining(['E2E Market Optout', 'E2E Market Suspended']),
    );

    await api('patch', '/admin/restaurant', off.token)
      .send({ marketplaceListed: false })
      .expect(200);
    await t.prisma.restaurant.update({
      where: { id: gone.id },
      data: { isActive: false },
    });

    const list = await search();
    expect(names(list)).not.toContain('E2E Market Optout');
    expect(names(list)).not.toContain('E2E Market Suspended');
    for (const slug of [offSlug, goneSlug]) {
      const res = await api('get', `/public/restaurants/${slug}`).expect(404);
      expect(res.body.code).toBe(ErrorCode.RESTAURANT_NOT_FOUND);
    }
    const live = (
      await api(
        'get',
        `/public/availability?slugs=${offSlug},${goneSlug}`,
      ).expect(200)
    ).body;
    expect(live).toEqual({});
  });

  it('filters by cuisine, dish search, rating, price and opening hours', async () => {
    const cheap = await register('Cheap', { cuisineTags: ['South Indian'] });
    await addDish(cheap.token, 'Plain Dosa', '120');
    const fancy = await register('Fancy', { cuisineTags: ['Italian'] });
    await addDish(fancy.token, 'Truffle Risotto', '950');
    // Fancy is well reviewed; Cheap is closed every day.
    for (const rating of [5, 5, 4])
      await t.prisma.review.create({
        data: { restaurantId: fancy.id, rating },
      });
    await api('patch', '/admin/restaurant', cheap.token)
      .send({
        openingHours: [0, 1, 2, 3, 4, 5, 6].map((d) => ({
          dayOfWeek: d,
          opensAt: '11:00',
          closesAt: '22:00',
          isClosed: true,
        })),
      })
      .expect(200);

    expect(names(await search({ cuisine: 'italian' }))).toEqual([
      'E2E Market Fancy',
    ]);
    expect(names(await search({ query: 'risotto' }))).toEqual([
      'E2E Market Fancy',
    ]); // dish match
    expect(names(await search({ minRating: '4.5' }))).toEqual([
      'E2E Market Fancy',
    ]);
    expect(names(await search({ price: '3' }))).toEqual(['E2E Market Fancy']);
    expect(names(await search({ price: '1' }))).toContain('E2E Market Cheap');
    expect(names(await search({ openNow: 'true' }))).not.toContain(
      'E2E Market Cheap',
    );

    const fancyCard = (await search({ cuisine: 'Italian' })).items[0]!;
    expect(fancyCard.rating).toEqual({ average: 4.7, count: 3 });
    const facets = (await search()).facets.cuisines.map((f) =>
      f.tag.toLowerCase(),
    );
    expect(facets).toEqual(expect.arrayContaining(['italian', 'south indian']));
  });

  it('sorts by distance from the visitor, unpinned restaurants last', async () => {
    const near = await register('Near');
    await addDish(near.token, 'Chai', '40');
    const far = await register('Far');
    await addDish(far.token, 'Coffee', '60');
    const nowhere = await register('Nowhere');
    await addDish(nowhere.token, 'Water', '20');
    await api('patch', '/admin/restaurant', near.token)
      .send({ latitude: 19.076, longitude: 72.8777 })
      .expect(200); // Mumbai
    await api('patch', '/admin/restaurant', far.token)
      .send({ latitude: 18.5204, longitude: 73.8567 })
      .expect(200); // Pune

    const list = await search({ lat: '19.07', lng: '72.88', sort: 'distance' });
    const order = names(list).filter((n) =>
      ['E2E Market Near', 'E2E Market Far', 'E2E Market Nowhere'].includes(n),
    );
    expect(order).toEqual([
      'E2E Market Near',
      'E2E Market Far',
      'E2E Market Nowhere',
    ]);
    const nearCard = list.items.find((i) => i.name === 'E2E Market Near')!;
    expect(nearCard.distanceKm).toBeLessThan(2);
    expect(
      list.items.find((i) => i.name === 'E2E Market Far')!.distanceKm,
    ).toBeGreaterThan(100);
  });

  it('shows live table availability as counts only', async () => {
    const r = await register('Busy');
    await addDish(r.token, 'Thali', '250');
    const tables: FloorTable[] = [];
    for (const label of ['A1', 'A2']) {
      tables.push(
        (
          await api('post', '/admin/tables', r.token)
            .send({ label, capacity: 2 })
            .expect(201)
        ).body,
      );
    }
    const slug = await slugOf(r.id);
    const live = async () =>
      (await api('get', `/public/availability?slugs=${slug}`).expect(200)).body[
        slug
      ];
    expect(await live()).toMatchObject({
      availableTables: 2,
      totalTables: 2,
      state: 'AVAILABLE',
    });

    for (const table of tables) {
      const qr = (
        await api('post', `/admin/tables/${table.id}/qr`, r.token).expect(201)
      ).body.qrToken;
      await api('post', `/auth/tables/${qr}/session`).expect(201); // guests sit down
    }
    expect(await live()).toMatchObject({ availableTables: 0, state: 'FULL' });

    const profile = (
      await api('get', `/public/restaurants/${slug}`).expect(200)
    ).body;
    expect(JSON.stringify(profile)).not.toContain('A1'); // never which tables
  });

  it('aggregates reviews anonymously with a distribution and paging', async () => {
    const r = await register('Loved');
    await addDish(r.token, 'Biryani', '320');
    const dish = await t.prisma.menuItem.findFirstOrThrow({
      where: { restaurantId: r.id },
    });
    for (let i = 0; i < 12; i++) {
      await t.prisma.review.create({
        data: {
          restaurantId: r.id,
          rating: i < 9 ? 5 : 3,
          comment: `Visit ${i}`,
          guestSessionId: `secret-session-${i}`,
          dishes: { create: [{ menuItemId: dish.id, rating: 5 }] },
          createdAt: new Date(Date.now() - i * 60_000),
        },
      });
    }
    const slug = await slugOf(r.id);
    const profile = (
      await api('get', `/public/restaurants/${slug}`).expect(200)
    ).body as MarketplaceProfile;
    expect(profile.rating).toEqual({
      average: 4.5,
      count: 12,
      distribution: [0, 0, 3, 0, 9],
    });
    expect(profile.recentReviews).toHaveLength(5);
    expect(profile.recentReviews[0]).toMatchObject({
      comment: 'Visit 0',
      dishes: [{ name: 'Biryani', rating: 5 }],
    });
    expect(JSON.stringify(profile)).not.toContain('secret-session');
    expect(profile.menu.popular[0]!.rating).toEqual({ average: 5, count: 12 });

    const first = (
      await api('get', `/public/restaurants/${slug}/reviews`).expect(200)
    ).body;
    expect(first.items).toHaveLength(10);
    const second = (
      await api(
        'get',
        `/public/restaurants/${slug}/reviews?cursor=${first.nextCursor}`,
      ).expect(200)
    ).body;
    expect(second.items.map((i: { comment: string }) => i.comment)).toEqual([
      'Visit 10',
      'Visit 11',
    ]);
    expect(second.nextCursor).toBeNull();
  });

  it('validates queries and settings with field-level errors', async () => {
    const bad = async (path: string, field: string) => {
      const res = await api('get', path).expect(400);
      expect(res.body.code).toBe(ErrorCode.VALIDATION_FAILED);
      expect(res.body.details.map((d: { field: string }) => d.field)).toContain(
        field,
      );
    };
    await bad('/public/restaurants?lat=19', 'lng');
    await bad('/public/restaurants?sort=distance', 'sort');
    await bad('/public/restaurants?sort=cheapest', 'sort');
    await bad('/public/restaurants?price=7', 'price');
    await bad(
      `/public/availability?slugs=${Array.from({ length: 51 }, (_, i) => `s${i}`).join(',')}`,
      'slugs',
    );
    await bad('/public/restaurants?cursor=garbage', 'cursor');

    const r = await register('Settings');
    const half = await api('patch', '/admin/restaurant', r.token)
      .send({ latitude: 10 })
      .expect(400);
    expect(half.body.code).toBe(ErrorCode.VALIDATION_FAILED);
    await api('patch', '/admin/restaurant', r.token)
      .send({ latitude: 95, longitude: 10 })
      .expect(400);
    const cover = await api('patch', '/admin/restaurant', r.token)
      .send({ coverKey: `restaurants/${r.id}/cover/not-uploaded.jpg` })
      .expect(422);
    expect(cover.body.code).toBe(ErrorCode.UPLOAD_NOT_FOUND);
    const settings = (
      await api('get', '/admin/restaurant', r.token).expect(200)
    ).body;
    expect(settings).toMatchObject({
      marketplaceListed: true,
      marketplaceReadiness: {
        hasMenu: false,
        hasLocation: false,
        hasCover: false,
      },
    });
  });

  it('lists every listed restaurant in the sitemap', async () => {
    const sitemap = (
      await api('get', '/public/restaurants/sitemap').expect(200)
    ).body as Array<{ slug: string }>;
    expect(sitemap.some((s) => s.slug.startsWith(SLUG_PREFIX))).toBe(true);
  });
});
