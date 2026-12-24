import * as request from 'supertest';
import type { Socket } from 'socket.io-client';
import {
  ErrorCode,
  FloorTable,
  InventoryItemDetail,
  InventoryLowStockEvent,
  InventoryRestockedEvent,
  MenuItemTracking,
  NotificationList,
  ShoppingList,
  SOCKET_EVENTS,
} from '@snapdine/types';
import { InventoryFeatureGuard } from '../src/modules/inventory/inventory-feature.guard';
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

const SLUG_PREFIX = 'e2e-inventory-';
const PASSWORD = 'Passw0rd!';
const email = (name: string) => `e2e-inventory-${name}@test.local`;
const GUESTS = 10;

describe('Inventory & low-stock alerts (e2e, Module 10)', () => {
  let t: TestApp;
  let owner: string;
  let restaurantId: string;
  let kitchen: string;
  let waiter: string;
  let otherOwner: string;
  const guests: Array<{ table: FloorTable; token: string }> = [];
  const sockets: Socket[] = [];

  const api = (
    method: 'get' | 'post' | 'patch' | 'put' | 'delete',
    path: string,
    token: string,
  ) =>
    request(t.baseUrl)
      [method](t.api(path))
      .set('Authorization', `Bearer ${token}`);

  const register = async (name: string, who: string) =>
    (
      await request(t.baseUrl)
        .post(t.api('/auth/register'))
        .send({
          restaurant: {
            name,
            addressLine1: '1 Larder Lane',
            city: 'Testville',
          },
          owner: {
            email: email(who),
            password: PASSWORD,
            firstName: 'Ina',
            lastName: 'Owner',
          },
        })
        .expect(201)
    ).body;

  const makeItem = async (
    name: string,
    openingQty: string,
    reorderLevel = '0',
    criticalLevel = '0',
    unit = 'KG',
  ) =>
    (
      await api('post', '/admin/inventory/items', owner)
        .send({
          name,
          type: 'INGREDIENT',
          unit,
          reorderLevel,
          criticalLevel,
          reorderToQty: '20',
          costPerUnit: '100',
          openingQty,
        })
        .expect(201)
    ).body as InventoryItemDetail;

  const makeDish = async (name: string, price = '200') =>
    (
      await api('post', '/admin/menu/items', owner)
        .send({ name, price })
        .expect(201)
    ).body.id as string;

  const track = (dishId: string, body: object, token = owner) =>
    api('put', `/admin/menu/items/${dishId}/tracking`, token).send(body);

  const order = (guestIdx: number, menuItemId: string, quantity = 1) =>
    request(t.baseUrl)
      .post(t.api('/customer/orders'))
      .set('Authorization', `Bearer ${guests[guestIdx]!.token}`)
      .send({ items: [{ menuItemId, quantity }] });

  const accept = (orderId: string) =>
    api('post', `/kitchen/orders/${orderId}/accept`, kitchen).send({
      cookMinutes: 10,
    });

  const item = (id: string) =>
    t.prisma.inventoryItem.findUniqueOrThrow({ where: { id } });
  const dish = (id: string) =>
    t.prisma.menuItem.findUniqueOrThrow({ where: { id } });
  const publicDish = async (id: string) => {
    const menu = (
      await request(t.baseUrl)
        .get(t.api(`/public/restaurants/${restaurantId}/menu`))
        .expect(200)
    ).body as {
      categories: Array<{
        items: Array<{
          id: string;
          soldOut: boolean;
          portionsLeft: number | null;
        }>;
      }>;
    };
    return menu.categories.flatMap((c) => c.items).find((i) => i.id === id);
  };

  beforeAll(async () => {
    t = await createTestApp();
    await cleanupRestaurants(t.prisma, SLUG_PREFIX);
    const reg = await register('E2E Inventory Kitchen', 'owner');
    owner = reg.accessToken;
    restaurantId = reg.user.restaurantId;
    otherOwner = (await register('E2E Inventory Rival', 'rival')).accessToken;
    kitchen = (
      await addStaff(t, owner, { email: email('cook'), role: 'KITCHEN' })
    ).token;
    waiter = (
      await addStaff(t, owner, { email: email('waiter'), role: 'WAITER' })
    ).token;

    // Ten seated tables (one guest phone each) for the concurrency checks.
    for (let i = 0; i < GUESTS; i++) {
      const table = (
        await api('post', '/admin/tables', owner)
          .send({ label: `I${i}`, capacity: 2 })
          .expect(201)
      ).body as FloorTable;
      const qr = (
        await api('post', `/admin/tables/${table.id}/qr`, owner).expect(201)
      ).body;
      const token = (
        await request(t.baseUrl)
          .post(t.api(`/auth/tables/${qr.qrToken}/session`))
          .expect(201)
      ).body.accessToken as string;
      guests.push({ table, token });
    }
  });

  afterAll(async () => {
    await Promise.all(sockets.map(closeSocket));
    await t.prisma.subscriptionPlan.update({
      where: { id: 'plan_trial' },
      data: { inventoryEnabled: true },
    });
    await cleanupRestaurants(t.prisma, SLUG_PREFIX);
    await t.app.close();
  });

  it('10 simultaneous orders for the last 3 portions: exactly 3 succeed, 7 get 409, never below zero (PORTIONS)', async () => {
    const brownie = await makeDish('Brownie');
    await track(brownie, {
      trackingMode: 'PORTIONS',
      portionsRemaining: 3,
    }).expect(200);

    const results = await Promise.all(guests.map((_, i) => order(i, brownie)));
    const ok = results.filter((r) => r.status === 201);
    const refused = results.filter((r) => r.status === 409);
    expect(ok).toHaveLength(3);
    expect(refused).toHaveLength(7);
    for (const r of refused) {
      expect(r.body.code).toBe(ErrorCode.INSUFFICIENT_STOCK);
      expect(r.body.details[0]).toMatchObject({
        menuItemId: brownie,
        available: 0,
      });
      expect(r.body.message).toMatch(/sold out/i);
    }
    // Reserved, not yet deducted: the kitchen hasn't accepted anything.
    expect((await dish(brownie)).portionsRemaining).toBe(3);

    for (const r of ok) await accept(r.body.id).expect(200);
    expect((await dish(brownie)).portionsRemaining).toBe(0);
    // Out → auto-86'd and shown greyed out ("Sold out") to guests.
    expect(await dish(brownie)).toMatchObject({
      isAvailable: false,
      unavailableReason: 'AUTO_OUT_OF_STOCK',
    });
    expect(await publicDish(brownie)).toMatchObject({ soldOut: true });

    // Re-sending an accept never deducts twice.
    await accept(ok[0]!.body.id).expect(409);
    expect(
      await t.prisma.stockMovement.count({
        where: { menuItemId: brownie, type: 'SALE' },
      }),
    ).toBe(3);
  });

  it('same guarantee for recipe dishes sharing an ingredient, and accept deducts exactly', async () => {
    const chicken = await makeItem('Chicken', '1.5');
    const curry = await makeDish('Chicken curry');
    const friedRice = await makeDish('Chicken fried rice');
    await track(curry, {
      trackingMode: 'RECIPE',
      lines: [{ inventoryItemId: chicken.id, qtyPerPortion: '0.5' }],
    }).expect(200);
    const tracking = (
      await track(friedRice, {
        trackingMode: 'RECIPE',
        lines: [{ inventoryItemId: chicken.id, qtyPerPortion: '0.4' }],
      }).expect(200)
    ).body as MenuItemTracking;
    expect(tracking).toMatchObject({
      portionsAvailable: 3,
      recipeCost: '40.00',
    });

    const results = await Promise.all(guests.map((_, i) => order(i, curry)));
    const ok = results.filter((r) => r.status === 201);
    expect(ok).toHaveLength(3);
    expect(results.filter((r) => r.status === 409)).toHaveLength(7);
    // The 3 curries hold all the chicken: fried rice can't be sold either.
    const blocked = await order(0, friedRice).expect(409);
    expect(blocked.body.code).toBe(ErrorCode.INSUFFICIENT_STOCK);

    for (const r of ok) await accept(r.body.id).expect(200);
    expect((await item(chicken.id)).currentQty.toFixed(3)).toBe('0.000');
    expect((await item(chicken.id)).level).toBe('OUT');
    const sales = await t.prisma.stockMovement.findMany({
      where: { inventoryItemId: chicken.id, type: 'SALE' },
    });
    expect(sales.map((s) => s.qtyDelta.toFixed(3))).toEqual([
      '-0.500',
      '-0.500',
      '-0.500',
    ]);
    // Both dishes using chicken are auto-86'd.
    expect((await dish(curry)).isAvailable).toBe(false);
    expect((await dish(friedRice)).isAvailable).toBe(false);
  });

  it('cancelling an accepted order puts back exactly what it took (REVERSAL rows)', async () => {
    const rice = await makeItem('Rice', '10');
    const pilaf = await makeDish('Pilaf');
    await track(pilaf, {
      trackingMode: 'RECIPE',
      lines: [{ inventoryItemId: rice.id, qtyPerPortion: '0.25' }],
    }).expect(200);
    const placed = await order(5, pilaf, 2).expect(201);
    await accept(placed.body.id).expect(200);
    expect((await item(rice.id)).currentQty.toFixed(3)).toBe('9.500');

    // The party leaves mid-cook: clearing the table cancels the order.
    const seated = await t.prisma.restaurantTable.findUniqueOrThrow({
      where: { id: guests[5]!.table.id },
    });
    await api('post', `/staff/tables/${seated.id}/override`, owner)
      .send({
        to: 'CLEANING',
        expectedStatus: seated.status,
        reason: 'Party left before eating',
      })
      .expect(200);
    expect((await item(rice.id)).currentQty.toFixed(3)).toBe('10.000');
    const reversal = await t.prisma.stockMovement.findMany({
      where: { orderId: placed.body.id, type: 'REVERSAL' },
    });
    expect(reversal.map((r) => r.qtyDelta.toFixed(3))).toEqual(['0.500']);

    // Food was cooked anyway: the kitchen logs it as waste against the order.
    await api('post', `/kitchen/stock/items/${rice.id}/waste`, kitchen)
      .send({ qty: '0.5', reason: 'OVERCOOKED', orderId: placed.body.id })
      .expect(200);
    expect((await item(rice.id)).currentQty.toFixed(3)).toBe('9.500');
  });

  it('crossing the reorder level alerts exactly once (ADMIN + KITCHEN, not waiters); restocking resolves it', async () => {
    const flour = await makeItem('Flour', '10', '6', '2');
    const bread = await makeDish('Bread');
    await track(bread, {
      trackingMode: 'RECIPE',
      lines: [{ inventoryItemId: flour.id, qtyPerPortion: '1' }],
    }).expect(200);
    const kitchenSocket = await connectSocket(t.baseUrl, kitchen);
    const ownerSocket = await connectSocket(t.baseUrl, owner);
    const waiterSocket = await connectSocket(t.baseUrl, waiter);
    sockets.push(kitchenSocket, ownerSocket, waiterSocket);

    const placed = await order(1, bread, 4).expect(201);
    const kitchenAlert = waitForEvent<InventoryLowStockEvent>(
      kitchenSocket,
      SOCKET_EVENTS.INVENTORY_LOW_STOCK,
    );
    const bell = waitForEvent<{
      notification: { payload: { itemId: string } };
    }>(ownerSocket, SOCKET_EVENTS.NOTIFICATION_CREATED);
    const waiterHears = receivesWithin(
      waiterSocket,
      SOCKET_EVENTS.INVENTORY_LOW_STOCK,
      800,
    );
    await accept(placed.body.id).expect(200);
    expect(await kitchenAlert).toMatchObject({
      itemId: flour.id,
      level: 'LOW',
      currentQty: '6.000',
      unit: 'KG',
      previousLevel: 'IN_STOCK',
    });
    expect((await bell).notification.payload.itemId).toBe(flour.id);
    expect(await waiterHears).toBe(false);

    // Another order at the same level: no second alert.
    const again = await order(1, bread, 1).expect(201);
    const second = receivesWithin(
      kitchenSocket,
      SOCKET_EVENTS.INVENTORY_LOW_STOCK,
      800,
    );
    await accept(again.body.id).expect(200);
    expect(await second).toBe(false);
    expect(
      await t.prisma.stockAlert.count({
        where: { inventoryItemId: flour.id, status: 'OPEN' },
      }),
    ).toBe(1);

    const bellList = (await api('get', '/notifications', owner).expect(200))
      .body as NotificationList;
    expect(bellList.unread).toBeGreaterThanOrEqual(1);
    expect(bellList.items[0]!.payload).toMatchObject({
      itemId: flour.id,
      level: 'LOW',
    });
    await api(
      'post',
      `/notifications/${bellList.items[0]!.id}/read`,
      owner,
    ).expect(200);

    const restocked = waitForEvent<InventoryRestockedEvent>(
      kitchenSocket,
      SOCKET_EVENTS.INVENTORY_RESTOCKED,
    );
    await api('post', `/kitchen/stock/items/${flour.id}/receive`, kitchen)
      .send({ qty: '10' })
      .expect(200);
    expect(await restocked).toMatchObject({
      itemId: flour.id,
      level: 'IN_STOCK',
    });
    expect(
      await t.prisma.stockAlert.count({
        where: { inventoryItemId: flour.id, status: 'OPEN' },
      }),
    ).toBe(0);
  });

  it('an ingredient at zero 86s every dish using it; restock brings them back, but never a manual switch-off', async () => {
    const basil = await makeItem('Basil', '1');
    const pesto = await makeDish('Pesto pasta');
    const caprese = await makeDish('Caprese');
    for (const d of [pesto, caprese]) {
      await track(d, {
        trackingMode: 'RECIPE',
        lines: [{ inventoryItemId: basil.id, qtyPerPortion: '0.1' }],
      }).expect(200);
    }
    // A manager takes Caprese off by hand.
    await api('patch', `/admin/menu/items/${caprese}/availability`, owner)
      .send({ isAvailable: false })
      .expect(200);

    await api('post', `/admin/inventory/items/${basil.id}/waste`, owner)
      .send({ qty: '1', reason: 'SPOILED' })
      .expect(200);
    expect(await publicDish(pesto)).toMatchObject({ soldOut: true });
    expect(await publicDish(caprese)).toBeUndefined(); // manual = hidden
    const refused = await order(2, pesto).expect(409);
    expect(refused.body.code).toBe(ErrorCode.MENU_ITEM_UNAVAILABLE);

    await api('post', `/admin/inventory/items/${basil.id}/receive`, owner)
      .send({ qty: '0.3', costPerUnit: '300' })
      .expect(200);
    expect(await publicDish(pesto)).toMatchObject({
      soldOut: false,
      portionsLeft: 3,
    });
    expect(await dish(caprese)).toMatchObject({
      isAvailable: false,
      unavailableReason: 'MANUAL',
    });
    // Weighted average cost: nothing was on hand, so the new price.
    expect((await item(basil.id)).costPerUnit.toFixed(2)).toBe('300.00');
  });

  it('kitchen can log waste and receive, but never edit costs, thresholds, recipes or suppliers', async () => {
    const oil = await makeItem('Oil', '5', '2', '1', 'L');
    await api('patch', `/admin/inventory/items/${oil.id}`, kitchen)
      .send({ costPerUnit: '1' })
      .expect(403);
    await api('get', '/admin/inventory/suppliers', kitchen).expect(403);
    const dishId = await makeDish('Chips');
    await track(dishId, { trackingMode: 'NONE' }, kitchen).expect(403);
    await api('get', '/kitchen/stock', waiter).expect(403);

    const view = (
      await api('post', `/kitchen/stock/items/${oil.id}/waste`, kitchen)
        .send({ qty: '0.5', reason: 'DROPPED' })
        .expect(200)
    ).body;
    expect(
      view.items.find((i: { id: string }) => i.id === oil.id).currentQty,
    ).toBe('4.500');

    // Can't waste more than exists; adjustments need a reason; thresholds must make sense.
    const tooMuch = await api(
      'post',
      `/kitchen/stock/items/${oil.id}/waste`,
      kitchen,
    )
      .send({ qty: '99', reason: 'SPOILED' })
      .expect(422);
    expect(tooMuch.body.code).toBe(ErrorCode.STOCK_WOULD_GO_NEGATIVE);
    await api('post', `/admin/inventory/items/${oil.id}/adjust`, owner)
      .send({ countedQty: '4' })
      .expect(400);
    await api('patch', `/admin/inventory/items/${oil.id}`, owner)
      .send({ criticalLevel: '3' })
      .expect(422);
    const counted = (
      await api('post', `/admin/inventory/items/${oil.id}/adjust`, owner)
        .send({ countedQty: '4', reason: 'Weekly count' })
        .expect(200)
    ).body as InventoryItemDetail;
    expect(counted.movements[0]).toMatchObject({
      type: 'ADJUSTMENT',
      qtyDelta: '-0.500',
      qtyAfter: '4.000',
      reason: 'Weekly count',
    });
  });

  it('a restaurant whose plan lacks inventory gets PLAN_UPGRADE_REQUIRED', async () => {
    const guard = t.app.get(InventoryFeatureGuard);
    await t.prisma.subscriptionPlan.update({
      where: { id: 'plan_trial' },
      data: { inventoryEnabled: false },
    });
    guard.invalidate();
    try {
      const res = await api('get', '/admin/inventory', owner).expect(403);
      expect(res.body.code).toBe(ErrorCode.PLAN_UPGRADE_REQUIRED);
      expect(
        (await api('get', '/kitchen/stock', kitchen).expect(403)).body.code,
      ).toBe(ErrorCode.PLAN_UPGRADE_REQUIRED);
    } finally {
      await t.prisma.subscriptionPlan.update({
        where: { id: 'plan_trial' },
        data: { inventoryEnabled: true },
      });
      guard.invalidate();
    }
    await api('get', '/admin/inventory', owner).expect(200);
  });

  it("one restaurant can never read or change another's inventory", async () => {
    const saffron = await makeItem('Saffron', '1', '0', '0', 'G');
    await api('get', `/admin/inventory/items/${saffron.id}`, otherOwner).expect(
      404,
    );
    await api(
      'post',
      `/admin/inventory/items/${saffron.id}/receive`,
      otherOwner,
    )
      .send({ qty: '5' })
      .expect(404);
    const theirDish = (
      await api('post', '/admin/menu/items', otherOwner)
        .send({ name: 'Copycat', price: '100' })
        .expect(201)
    ).body.id;
    const res = await track(
      theirDish,
      {
        trackingMode: 'RECIPE',
        lines: [{ inventoryItemId: saffron.id, qtyPerPortion: '0.1' }],
      },
      otherOwner,
    ).expect(422);
    expect(res.body.code).toBe(ErrorCode.RECIPE_INVALID);
    const theirs = (
      await api('get', '/admin/inventory', otherOwner).expect(200)
    ).body;
    expect(theirs.items).toHaveLength(0);
  });

  it('shopping list suggests top-up quantities and exports a PDF; reports cost usage and waste', async () => {
    const list = (
      await api('get', '/admin/inventory/shopping-list', owner).expect(200)
    ).body as ShoppingList;
    const lines = list.groups.flatMap((g) => g.lines);
    const chicken = lines.find((l) => l.item.name === 'Chicken');
    expect(chicken).toMatchObject({ suggestedQty: '20.000' }); // reorderToQty 20 − 0
    expect(lines.every((l) => l.item.level !== 'IN_STOCK')).toBe(true);

    const pdf = await api(
      'get',
      '/admin/inventory/shopping-list/pdf',
      owner,
    ).expect(200);
    expect(pdf.headers['content-type']).toContain('application/pdf');

    const report = (
      await api('get', '/admin/inventory/reports?range=7d', owner).expect(200)
    ).body;
    expect(
      report.usage.find((u: { name: string }) => u.name === 'Chicken'),
    ).toMatchObject({
      qty: '1.500',
      cost: '150.00',
    });
    expect(
      report.waste.byReason.map((r: { reason: string }) => r.reason),
    ).toEqual(expect.arrayContaining(['SPOILED', 'OVERCOOKED', 'DROPPED']));
    expect(
      report.foodCost.find((f: { name: string }) => f.name === 'Chicken curry'),
    ).toMatchObject({ recipeCost: '50.00', percent: 25 });
    await api('get', '/admin/inventory/reports?range=1y', owner).expect(400);
    expect(
      (await api('get', '/admin/inventory/forecast', owner).expect(200)).body,
    ).toEqual({ status: 'COMING_SOON', items: [] });
  });
});
