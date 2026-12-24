import * as request from 'supertest';
import {
  AdminOrderSummary,
  ErrorCode,
  Paginated,
  SalesPoint,
  StaffPerformance,
  TodayReport,
  TopItem,
} from '@snapdine/types';
import {
  addStaff,
  cleanupRestaurants,
  createTestApp,
  TestApp,
} from './utils/test-app';

const SLUG_PREFIX = 'e2e-report-';
const PASSWORD = 'Passw0rd!';
const email = (name: string) => `e2e-report-${name}@test.local`;
const minutesAgo = (m: number) => new Date(Date.now() - m * 60_000);

describe('Admin: reports & live orders (e2e)', () => {
  let t: TestApp;
  let owner: string;
  let restaurantId: string;
  let tableId: string;
  let waiterId: string;
  let soupId: string;
  let pizzaId: string;
  const orderIds: Record<string, string> = {};

  const api = (path: string, token = owner) =>
    request(t.baseUrl).get(t.api(path)).set('Authorization', `Bearer ${token}`);

  const order = async (
    key: string,
    createdAt: Date,
    lines: Array<[string, number, number]>, // [menuItemId, qty, unitPrice]
    status: 'PLACED' | 'CANCELLED' = 'PLACED',
  ) => {
    const total = lines.reduce((sum, [, qty, price]) => sum + qty * price, 0);
    const created = await t.prisma.order.create({
      data: {
        restaurantId,
        tableId,
        status,
        subtotal: total,
        totalAmount: total,
        createdAt,
        items: {
          create: lines.map(([menuItemId, quantity, unitPrice]) => ({
            menuItemId,
            quantity,
            unitPrice,
          })),
        },
      },
    });
    orderIds[key] = created.id;
  };

  // "Today" tests write data up to 90 minutes in the past. In a zone where
  // it's just after midnight that lands on yesterday, so switch the
  // restaurant to a zone where it's currently mid-day — the suite then
  // passes at any wall-clock time.
  const useMiddayZone = async () => {
    const zone =
      ['Asia/Kolkata', 'Europe/London', 'America/New_York', 'Asia/Tokyo'].find(
        (timeZone) => {
          const hour = Number(
            new Intl.DateTimeFormat('en-GB', {
              timeZone,
              hour: '2-digit',
              hourCycle: 'h23',
            }).format(new Date()),
          );
          return hour >= 3 && hour <= 21;
        },
      ) ?? 'Asia/Kolkata';
    await t.prisma.restaurant.update({
      where: { id: restaurantId },
      data: { timezone: zone },
    });
    return zone;
  };

  const log = (
    fromStatus: string,
    toStatus: string,
    createdAt: Date,
    extra: { actorUserId?: string; isOverride?: boolean } = {},
  ) =>
    t.prisma.tableStatusLog.create({
      data: {
        restaurantId,
        tableId,
        fromStatus: fromStatus as never,
        toStatus: toStatus as never,
        actorType: extra.actorUserId ? 'STAFF' : 'SYSTEM',
        actorUserId: extra.actorUserId,
        isOverride: extra.isOverride ?? false,
        createdAt,
      },
    });

  beforeAll(async () => {
    t = await createTestApp();
    await cleanupRestaurants(t.prisma, SLUG_PREFIX);
    const reg = (
      await request(t.baseUrl)
        .post(t.api('/auth/register'))
        .send({
          restaurant: {
            name: 'E2E Report Cafe',
            addressLine1: '1 Data St',
            city: 'Mumbai',
          },
          owner: {
            email: email('owner'),
            password: PASSWORD,
            firstName: 'Rhea',
            lastName: 'Owner',
          },
        })
        .expect(201)
    ).body;
    owner = reg.accessToken;
    restaurantId = reg.user.restaurantId;
    // IST = UTC+05:30: 18:30Z is local midnight.
    await t.prisma.restaurant.update({
      where: { id: restaurantId },
      data: { timezone: 'Asia/Kolkata' },
    });

    tableId = (
      await request(t.baseUrl)
        .post(t.api('/admin/tables'))
        .set('Authorization', `Bearer ${owner}`)
        .send({ label: 'R1', capacity: 4 })
        .expect(201)
    ).body.id;
    waiterId = (
      await addStaff(t, owner, {
        email: email('waiter'),
        role: 'WAITER',
        firstName: 'Wade',
      })
    ).id;

    soupId = (
      await t.prisma.menuItem.create({
        data: { restaurantId, name: 'Tomato Soup', price: 50 },
      })
    ).id;
    pizzaId = (
      await t.prisma.menuItem.create({
        data: { restaurantId, name: 'Pizza', price: 250 },
      })
    ).id;

    // Around local midnight on 1→2 Oct 2026 (IST):
    await order('lateNight', new Date('2026-10-01T18:00:00Z'), [
      [soupId, 2, 50],
    ]); // 23:30 on 1 Oct → 100
    await order('afterMidnight', new Date('2026-10-01T19:00:00Z'), [
      [pizzaId, 1, 250],
    ]); // 00:30 on 2 Oct → 250
    await order(
      'cancelled',
      new Date('2026-10-02T05:00:00Z'),
      [[pizzaId, 4, 250]],
      'CANCELLED',
    );
    await order('lunch', new Date('2026-10-02T06:00:00Z'), [[soupId, 1, 50]]); // 11:30 on 2 Oct → 50
  });

  afterAll(async () => {
    await cleanupRestaurants(t.prisma, SLUG_PREFIX);
    await t.app.close();
  });

  describe('sales', () => {
    it("buckets by the restaurant's local day, zero-fills gaps and skips cancelled orders", async () => {
      const series = (
        await api('/admin/reports/sales?from=2026-09-30&to=2026-10-03').expect(
          200,
        )
      ).body as SalesPoint[];
      expect(series).toEqual([
        { bucket: '2026-09-30', orderValue: 0, orderCount: 0 },
        { bucket: '2026-10-01', orderValue: 100, orderCount: 1 },
        { bucket: '2026-10-02', orderValue: 300, orderCount: 2 },
        { bucket: '2026-10-03', orderValue: 0, orderCount: 0 },
      ]);
    });

    it('offers hourly buckets for short ranges', async () => {
      const series = (
        await api(
          '/admin/reports/sales?from=2026-10-02&to=2026-10-02&granularity=hour',
        ).expect(200)
      ).body as SalesPoint[];
      expect(series).toHaveLength(24);
      expect(series[0]).toEqual({
        bucket: '2026-10-02T00:00',
        orderValue: 250,
        orderCount: 1,
      });
      expect(series[11]).toMatchObject({
        bucket: '2026-10-02T11:00',
        orderValue: 50,
      });
    });

    it('rejects invalid ranges with REPORT_RANGE_INVALID', async () => {
      for (const query of [
        'from=2026-10-05&to=2026-10-01',
        'from=2025-01-01&to=2026-12-31',
        'from=2026-02-30&to=2026-03-01',
        'from=2026-10-01&to=2026-10-05&granularity=hour',
      ]) {
        const response = await api(`/admin/reports/sales?${query}`).expect(400);
        expect(response.body.code).toBe(ErrorCode.REPORT_RANGE_INVALID);
      }
    });
  });

  it('ranks top items by quantity', async () => {
    const items = (
      await api(
        '/admin/reports/top-items?from=2026-10-01&to=2026-10-02',
      ).expect(200)
    ).body as TopItem[];
    expect(items).toEqual([
      { menuItemId: soupId, name: 'Tomato Soup', quantity: 3, orderValue: 150 },
      { menuItemId: pizzaId, name: 'Pizza', quantity: 1, orderValue: 250 },
    ]);
  });

  it("summarises today, including cook time from the table's history", async () => {
    await useMiddayZone();
    await order('today', minutesAgo(30), [[pizzaId, 2, 250]]);
    await log('OCCUPIED', 'ORDERED', minutesAgo(20));
    await log('ORDERED', 'READY_TO_SERVE', minutesAgo(8)); // 12 minutes to cook
    await t.prisma.restaurantTable.update({
      where: { id: tableId },
      data: { status: 'ORDERED' },
    });

    const today = (await api('/admin/reports/today').expect(200))
      .body as TodayReport;
    expect(today).toMatchObject({
      currency: 'INR',
      orderValue: { value: 500 },
      orderCount: { value: 1 },
      averageOrderValue: { value: 500 },
      averageCookMinutes: { value: 12 },
      openTables: 1,
      tablesByStatus: { ORDERED: 1 },
    });
  });

  it('credits staff for served and cleared tables, counting overrides separately', async () => {
    await log('AVAILABLE', 'OCCUPIED', minutesAgo(90));
    await log('READY_TO_SERVE', 'OCCUPIED', minutesAgo(70), {
      actorUserId: waiterId,
    });
    await log('NEEDS_BILL', 'CLEANING', minutesAgo(30), {
      actorUserId: waiterId,
    }); // turn = 60 min
    await log('CLEANING', 'AVAILABLE', minutesAgo(25), {
      actorUserId: waiterId,
      isOverride: true,
    });

    const zone = await useMiddayZone();
    const today = new Intl.DateTimeFormat('en-CA', { timeZone: zone }).format(
      new Date(),
    );
    const staff = (
      await api(`/admin/reports/staff?from=${today}&to=${today}`).expect(200)
    ).body as StaffPerformance[];
    expect(staff.find((s) => s.userId === waiterId)).toEqual({
      userId: waiterId,
      name: 'Wade Test',
      role: 'WAITER',
      tablesServed: 1,
      tablesCleared: 1,
      overrides: 1,
      averageTurnMinutes: 60,
    });
  });

  describe('live orders feed', () => {
    it('pages newest-first with a stable cursor', async () => {
      const first = (await api('/admin/orders?limit=2').expect(200))
        .body as Paginated<AdminOrderSummary>;
      expect(first.items).toHaveLength(2);
      expect(first.items[0]).toMatchObject({
        id: orderIds.today,
        table: { label: 'R1' },
        itemCount: 2,
        totalAmount: '500.00',
      });
      expect(first.nextCursor).toEqual(expect.any(String));

      const second = (
        await api(`/admin/orders?limit=10&cursor=${first.nextCursor}`).expect(
          200,
        )
      ).body as Paginated<AdminOrderSummary>;
      const ids = [...first.items, ...second.items].map((o) => o.id);
      expect(new Set(ids).size).toBe(ids.length);
      expect(ids).toHaveLength(5);
      expect(second.nextCursor).toBeNull();
    });

    it('filters by status', async () => {
      const cancelled = (
        await api('/admin/orders?status=CANCELLED').expect(200)
      ).body as Paginated<AdminOrderSummary>;
      expect(cancelled.items.map((o) => o.id)).toEqual([orderIds.cancelled]);
      await api('/admin/orders?status=EATING').expect(400);
    });
  });
});
