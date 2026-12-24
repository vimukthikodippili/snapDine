import * as request from 'supertest';
import {
  ErrorCode,
  PosOrderView,
  PosPayResult,
  PosProduct,
  PosReport,
  BoardSnapshot,
  BoardTokenEvent,
  BusinessSettings,
  CounterInfo,
  CounterOrderStatus,
  CounterQr,
  ReceiptBlockView,
  SyncResult,
  offlineRefFor,
  ZReport,
} from '@snapdine/types';
import { BillingAccessService } from '../src/modules/billing/access/billing-access.service';
import { PosCounterService } from '../src/modules/pos/pos-counter.service';
import { RECEIPT_NUMBER_PATTERN } from '../src/modules/payments/receipts/receipt-number';
import { io } from 'socket.io-client';
import {
  addStaff,
  cleanupRestaurants,
  closeSocket,
  createTestApp,
  receivesWithin,
  TestApp,
  waitForEvent,
} from './utils/test-app';

const SLUG_PREFIX = 'e2e-pos-';
const PASSWORD = 'Passw0rd!';
const PIN = '2468';
const email = (name: string) => `e2e-pos-${name}@test.local`;
const seq = (receiptNo: string) => Number(receiptNo.split('/')[2]);
let keyCounter = 0;
const key = () => `e2e-pos-key-${Date.now()}-${++keyCounter}`;

describe('POS & counter sales (e2e, Module 11)', () => {
  let t: TestApp;
  let owner: string;
  let restaurantId: string;
  let cashier: string;
  let cashier2: string;
  let rival: string;
  let till1: string;
  let till2: string;
  const products: Record<string, PosProduct> = {};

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
          restaurant: { name, addressLine1: '1 Till Road', city: 'Testville' },
          owner: {
            email: email(who),
            password: PASSWORD,
            firstName: 'Pia',
            lastName: 'Owner',
          },
        })
        .expect(201)
    ).body;

  const makeProduct = async (
    token: string,
    body: Record<string, unknown>,
  ): Promise<string> =>
    (
      await api('post', '/admin/menu/items', token)
        .send({ isRetailProduct: true, ...body })
        .expect(201)
    ).body.id;

  const sale = (token: string, lines: object[], extra: object = {}) =>
    api('post', '/pos/orders', token).send({
      orderType: 'COUNTER',
      lines,
      ...extra,
    });

  const pay = (
    token: string,
    orderId: string,
    payments: object[],
    idem = key(),
  ) =>
    api('post', `/pos/orders/${orderId}/pay`, token).send({
      idempotencyKey: idem,
      payments,
    });

  const cashSale = async (token: string, menuItemId: string, quantity = 1) => {
    const order = (await sale(token, [{ menuItemId, quantity }]).expect(201))
      .body as PosOrderView;
    const paid = (
      await pay(token, order.id, [
        { method: 'CASH', amount: order.totals.total },
      ]).expect(200)
    ).body as PosPayResult;
    return paid.order;
  };

  beforeAll(async () => {
    t = await createTestApp();
    await cleanupRestaurants(t.prisma, SLUG_PREFIX);
    const reg = await register('E2E POS Mart', 'owner');
    owner = reg.accessToken;
    restaurantId = reg.user.restaurantId;
    rival = (await register('E2E POS Rival', 'rival')).accessToken;

    // A retail shop: no tables, no kitchen, 5% tax on top.
    await api('patch', '/admin/restaurant', owner)
      .send({ taxRatePercent: '5' })
      .expect(200);
    await api('patch', '/admin/pos/business', owner)
      .send({
        businessType: 'RETAIL',
        tablesEnabled: false,
        kitchenEnabled: false,
        qrOrderingEnabled: false,
        maxCashierDiscountPct: '10',
      })
      .expect(200);
    await api('put', '/me/pin', owner)
      .send({ password: PASSWORD, pin: PIN })
      .expect(204);

    till1 = (
      await api('post', '/admin/pos/registers', owner)
        .send({ name: 'Till 1', code: 'r1' })
        .expect(201)
    ).body.find((r: { code: string }) => r.code === 'R1').id;
    till2 = (
      await api('post', '/admin/pos/registers', owner)
        .send({ name: 'Till 2', code: 'R2' })
        .expect(201)
    ).body.find((r: { code: string }) => r.code === 'R2').id;

    cashier = (
      await addStaff(t, owner, { email: email('cashier'), role: 'CASHIER' })
    ).token;
    cashier2 = (
      await addStaff(t, owner, { email: email('cashier2'), role: 'CASHIER' })
    ).token;

    const specs = [
      { name: 'Water 1 L', price: '20', barcode: '8901000000014' },
      { name: 'Chips', price: '50', barcode: '8901000000021' },
      { name: 'Juice', price: '110', barcode: '8901000000038' },
      { name: 'Headphones', price: '1000', barcode: '8901000000045' },
    ];
    for (const s of specs) await makeProduct(owner, s);
    for (const s of specs) {
      products[s.name] = (
        await api('get', `/pos/products/by-barcode/${s.barcode}`, owner).expect(
          200,
        )
      ).body;
    }
    // Chocolate: 5 on the shelf (Module 10 portions).
    const choc = await makeProduct(owner, { name: 'Chocolate', price: '40' });
    await api('put', `/admin/menu/items/${choc}/tracking`, owner)
      .send({ trackingMode: 'PORTIONS', portionsRemaining: 5 })
      .expect(200);
    products.Chocolate = { id: choc } as PosProduct;
  });

  afterAll(async () => {
    await cleanupRestaurants(t.prisma, SLUG_PREFIX);
    await t.app.close();
  });

  it('refuses to sell without an open shift, and one shift per cashier / register', async () => {
    const res = await sale(cashier, [
      { menuItemId: products.Chips!.id, quantity: 1 },
    ]).expect(403);
    expect(res.body.code).toBe(ErrorCode.SHIFT_REQUIRED);

    await api('post', '/pos/shifts/open', cashier)
      .send({ registerId: till1, openingFloat: '1000' })
      .expect(201);
    const busy = await api('post', '/pos/shifts/open', cashier2)
      .send({ registerId: till1, openingFloat: '0' })
      .expect(409);
    expect(busy.body.code).toBe(ErrorCode.SHIFT_ALREADY_OPEN);
    expect(busy.body.message).toMatch(/selling on this register/);
    const twice = await api('post', '/pos/shifts/open', cashier)
      .send({ registerId: till2, openingFloat: '0' })
      .expect(409);
    expect(twice.body.code).toBe(ErrorCode.SHIFT_ALREADY_OPEN);

    await api('post', '/pos/shifts/open', cashier2)
      .send({ registerId: till2, openingFloat: '500' })
      .expect(201);
  });

  it('retail flow: scan 3 barcodes, 5% off, cash with change, paid with a fiscal-year receipt', async () => {
    const lines = ['Water 1 L', 'Chips', 'Juice'].map((n) => ({
      menuItemId: products[n]!.id,
      quantity: 1,
    }));
    const noReason = await sale(cashier, lines, {
      discount: { type: 'PERCENT', value: '5' },
    }).expect(400);
    expect(noReason.body.details[0].field).toBe('discountReason');

    const draft = (
      await sale(cashier, lines, {
        discount: { type: 'PERCENT', value: '5' },
        discountReason: 'Regular customer',
      }).expect(201)
    ).body as PosOrderView;
    expect(draft.status).toBe('DRAFT');
    // 180 − 9 = 171, + 5% tax 8.55 = 179.55
    expect(draft.totals).toMatchObject({
      subtotal: '180.00',
      discountTotal: '9.00',
      taxAmount: '8.55',
      total: '179.55',
    });
    expect(draft.discount?.approvedBy).toBeNull(); // within the 10% limit

    const paid = (
      await pay(cashier, draft.id, [
        { method: 'CASH', amount: '179.55', tendered: '200' },
      ]).expect(200)
    ).body as PosPayResult;
    expect(paid.change).toBe('20.45');
    expect(paid.order.status).toBe('BILLED');
    expect(paid.order.pickupToken).toBeNull();
    expect(paid.order.receiptNo).toMatch(RECEIPT_NUMBER_PATTERN);

    const next = await cashSale(cashier, products.Chips!.id);
    expect(seq(next.receiptNo!)).toBe(seq(paid.order.receiptNo!) + 1);

    const receipt = (
      await api(
        'get',
        `/pos/orders/${draft.id}/receipt?copy=true`,
        cashier,
      ).expect(200)
    ).body;
    expect(receipt).toMatchObject({
      copy: true,
      receiptNo: paid.order.receiptNo,
    });
    expect(receipt.payments[0]).toMatchObject({
      tendered: '200.00',
      change: '20.45',
    });

    // Nothing went to a kitchen, and tables can't be created in a shop.
    const kitchenOrders = await t.prisma.order.count({
      where: {
        restaurantId,
        status: { in: ['PLACED', 'ACCEPTED', 'PREPARING'] },
      },
    });
    expect(kitchenOrders).toBe(0);
    const table = await api('post', '/admin/tables', owner)
      .send({ label: 'T1', capacity: 2 })
      .expect(409);
    expect(table.body.code).toBe(ErrorCode.FEATURE_DISABLED);
  });

  it('a big discount needs a manager PIN; three wrong PINs lock the cashier out', async () => {
    const lines = [{ menuItemId: products.Juice!.id, quantity: 2 }];
    const body = {
      discount: { type: 'PERCENT', value: '30' },
      discountReason: 'Damaged box',
    };
    const refused = await sale(cashier, lines, body).expect(403);
    expect(refused.body.code).toBe(ErrorCode.DISCOUNT_APPROVAL_REQUIRED);

    const approved = (
      await sale(cashier, lines, { ...body, managerPin: PIN }).expect(201)
    ).body as PosOrderView;
    expect(approved.discount?.approvedBy).toBe('Pia Owner');
    const log = await t.prisma.auditLog.findFirst({
      where: { entityId: approved.id, action: 'pos.discount' },
    });
    expect(
      (log?.metadata as { approvedById?: string } | null)?.approvedById,
    ).toBeTruthy();
    expect(log).toMatchObject({
      severity: 'WARNING',
      reason: expect.any(String),
    });

    // Same sale, same discount: the approval still stands without a PIN.
    await api('put', `/pos/orders/${approved.id}`, cashier)
      .send({ orderType: 'COUNTER', lines, ...body })
      .expect(200);

    const tryPin = (pin: string) =>
      sale(cashier2, lines, { ...body, managerPin: pin });
    expect((await tryPin('1111').expect(403)).body.code).toBe(
      ErrorCode.PIN_INVALID,
    );
    expect((await tryPin('2222').expect(403)).body.message).toMatch(
      /1 try left/,
    );
    expect((await tryPin('3333').expect(423)).body.code).toBe(
      ErrorCode.PIN_LOCKED,
    );
    // Even the right PIN is refused while locked.
    expect((await tryPin(PIN).expect(423)).body.code).toBe(
      ErrorCode.PIN_LOCKED,
    );
  });

  it('split tender: cash + card become two payments; underpaying is refused', async () => {
    const order = (
      await sale(cashier, [
        { menuItemId: products.Headphones!.id, quantity: 1 },
      ]).expect(201)
    ).body as PosOrderView;
    expect(order.totals.total).toBe('1050.00');

    const short = await pay(cashier, order.id, [
      { method: 'CASH', amount: '400' },
      { method: 'CARD', amount: '600' },
    ]).expect(422);
    expect(short.body.code).toBe(ErrorCode.PAYMENT_INSUFFICIENT);

    const paid = (
      await pay(cashier, order.id, [
        { method: 'CASH', amount: '400', tendered: '500' },
        { method: 'CARD', amount: '650', reference: 'AUTH-4242' },
      ]).expect(200)
    ).body as PosPayResult;
    expect(paid.change).toBe('100.00');
    expect(paid.order.payments.map((p) => [p.method, p.amount])).toEqual([
      ['CASH', '400.00'],
      ['CARD', '650.00'],
    ]);
    expect(paid.order.payments[1]!.reference).toBe('AUTH-4242');
  });

  it('a retried payment is applied once; 20 parallel sales get gap-free receipt numbers', async () => {
    const order = (
      await sale(cashier, [
        { menuItemId: products.Chips!.id, quantity: 2 },
      ]).expect(201)
    ).body as PosOrderView;
    const idem = key();
    const tender = [{ method: 'UPI', amount: order.totals.total }];
    const [a, b] = await Promise.all([
      pay(cashier, order.id, tender, idem),
      pay(cashier, order.id, tender, idem),
    ]);
    expect([a.status, b.status]).toEqual([200, 200]);
    expect(a.body.order.receiptNo).toBe(b.body.order.receiptNo);
    expect([a.body.replayed, b.body.replayed].sort()).toEqual([false, true]);
    expect(await t.prisma.payment.count({ where: { orderId: order.id } })).toBe(
      1,
    );

    const drafts: PosOrderView[] = [];
    for (let i = 0; i < 20; i++) {
      drafts.push(
        (
          await sale(cashier, [
            { menuItemId: products['Water 1 L']!.id, quantity: 1 },
          ]).expect(201)
        ).body,
      );
    }
    const results = await Promise.all(
      drafts.map((d) =>
        pay(cashier, d.id, [{ method: 'CASH', amount: d.totals.total }]),
      ),
    );
    expect(results.every((r) => r.status === 200)).toBe(true);
    const numbers = results
      .map((r) => seq(r.body.order.receiptNo))
      .sort((x, y) => x - y);
    expect(new Set(numbers).size).toBe(20);
    expect(numbers[19]! - numbers[0]!).toBe(19);
  });

  it('hold, recall and void an open sale', async () => {
    const order = (
      await sale(cashier, [
        { menuItemId: products.Chips!.id, quantity: 1 },
      ]).expect(201)
    ).body as PosOrderView;
    const held = (
      await api('post', `/pos/orders/${order.id}/hold`, cashier)
        .send({ label: 'Blue shirt' })
        .expect(200)
    ).body as PosOrderView;
    expect(held).toMatchObject({ status: 'HELD', heldLabel: 'Blue shirt' });
    const blocked = await pay(cashier, order.id, [
      { method: 'CASH', amount: order.totals.total },
    ]).expect(409);
    expect(blocked.body.code).toBe(ErrorCode.ORDER_NOT_EDITABLE);

    const list = (
      await api('get', '/pos/orders?view=held', cashier).expect(200)
    ).body;
    expect(list.map((o: PosOrderView) => o.id)).toContain(order.id);

    await api('post', `/pos/orders/${order.id}/recall`, cashier).expect(200);
    const voided = (
      await api('post', `/pos/orders/${order.id}/void`, cashier)
        .send({ reason: 'Customer left' })
        .expect(200)
    ).body as PosOrderView;
    expect(voided.status).toBe('CANCELLED');
    // Open sales never reach the admin order list or reports.
    const adminList = (await api('get', '/admin/orders', owner).expect(200))
      .body.items;
    expect(
      adminList.some((o: { status: string }) => o.status === 'DRAFT'),
    ).toBe(false);
  });

  it('refunds need a manager PIN and a reason; restock puts the item back', async () => {
    const before = (
      await t.prisma.menuItem.findUniqueOrThrow({
        where: { id: products.Chocolate!.id },
      })
    ).portionsRemaining;
    const order = await cashSale(cashier, products.Chocolate!.id, 2);
    const after = (
      await t.prisma.menuItem.findUniqueOrThrow({
        where: { id: products.Chocolate!.id },
      })
    ).portionsRemaining;
    expect(after).toBe(before! - 2);

    const line = order.lines[0]!;
    const noPin = await api('post', `/pos/orders/${order.id}/refund`, cashier)
      .send({
        lines: [{ lineId: line.id, quantity: 1 }],
        reason: 'Melted',
        restock: true,
      })
      .expect(403);
    expect(noPin.body.code).toBe(ErrorCode.MANAGER_PIN_REQUIRED);

    const refunded = (
      await api('post', `/pos/orders/${order.id}/refund`, cashier)
        .send({
          lines: [{ lineId: line.id, quantity: 1 }],
          reason: 'Wrong flavour',
          restock: true,
          managerPin: PIN,
        })
        .expect(200)
    ).body as PosOrderView;
    expect(refunded.refunds[0]).toMatchObject({
      amount: '42.00',
      method: 'CASH',
      restock: true,
    });
    expect(refunded.lines[0]!.refundedQty).toBe(1);
    expect(
      (
        await t.prisma.menuItem.findUniqueOrThrow({
          where: { id: products.Chocolate!.id },
        })
      ).portionsRemaining,
    ).toBe(after! + 1);

    const tooMuch = await api('post', `/pos/orders/${order.id}/refund`, owner)
      .send({
        lines: [{ lineId: line.id, quantity: 2 }],
        reason: 'Again',
        restock: false,
      })
      .expect(422);
    expect(tooMuch.body.code).toBe(ErrorCode.REFUND_EXCEEDS_PAID);
  });

  it('closes the shift with exact expected cash and variance on the Z-report', async () => {
    await api('post', '/pos/cash-movements', cashier)
      .send({ type: 'PAID_IN', amount: '200', reason: 'Change from bank' })
      .expect(201);
    await api('post', '/pos/cash-movements', cashier)
      .send({ type: 'PAID_OUT', amount: '50', reason: 'Milk for staff' })
      .expect(201);

    const shift = (await api('get', '/pos/shifts/current', cashier).expect(200))
      .body;
    const payments = await t.prisma.payment.aggregate({
      where: { shiftId: shift.id, method: 'CASH' },
      _sum: { amount: true },
    });
    const refunds = await t.prisma.refund.aggregate({
      where: { shiftId: shift.id, method: 'CASH' },
      _sum: { amount: true },
    });
    const expected =
      1000 +
      Number(payments._sum.amount) -
      Number(refunds._sum.amount) +
      200 -
      50;

    const report = (
      await api('post', `/pos/shifts/${shift.id}/close`, cashier)
        .send({ countedCash: (expected - 5).toFixed(2), note: 'Short 5' })
        .expect(200)
    ).body as ZReport;
    expect(report.cash.expected).toBe(expected.toFixed(2));
    expect(report.cash.variance).toBe('-5.00');
    expect(report.refunds.count).toBe(1);
    expect(report.voids.count).toBe(1);
    expect(report.discounts.count).toBeGreaterThanOrEqual(1);
    expect(report.byMethod.map((m) => m.method).sort()).toEqual([
      'CARD',
      'CASH',
      'UPI',
    ]);
    expect(report.shift.status).toBe('CLOSED');
    // The approved 30% draft was left open: now on hold.
    expect(
      await t.prisma.order.count({
        where: { shiftId: shift.id, status: 'DRAFT' },
      }),
    ).toBe(0);
  });

  it('POS report adds up the day’s counter sales and is owner-only', async () => {
    const report = (
      await api('get', '/admin/reports/pos?range=today', owner).expect(200)
    ).body as PosReport;
    const db = await t.prisma.order.aggregate({
      where: {
        restaurantId,
        registerId: { not: null },
        paidAt: { not: null },
        status: {
          notIn: ['CANCELLED', 'DRAFT', 'HELD', 'PENDING_PAYMENT', 'EXPIRED'],
        },
      },
      _sum: { totalAmount: true },
      _count: true,
    });
    expect(report.totals.count).toBe(db._count);
    expect(report.totals.total).toBe(Number(db._sum.totalAmount).toFixed(2));
    const byMethod = report.byMethod.reduce((a, m) => a + Number(m.amount), 0);
    expect(byMethod).toBeCloseTo(Number(report.totals.total), 2);
    expect(report.refunds.length).toBe(1);
    expect(report.refunds[0]!.approvedBy).toBeTruthy();
    expect(report.voids.length).toBeGreaterThanOrEqual(1);
    expect(report.byProduct.length).toBeGreaterThan(0);
    expect(report.shifts.length).toBeGreaterThan(0);

    const counterOnly = (
      await api(
        'get',
        '/admin/reports/pos?range=7d&orderType=TAKEAWAY',
        owner,
      ).expect(200)
    ).body as PosReport;
    expect(counterOnly.totals.count).toBe(0);

    await api('get', '/admin/reports/pos', cashier).expect(403);
    await api('get', '/admin/reports/pos?range=year', owner).expect(400);
  });

  it('keeps every restaurant’s register to itself', async () => {
    const mine = (await api('get', '/pos/orders?view=today', owner).expect(200))
      .body[0];
    expect(
      (await api('get', `/pos/orders/${mine.id}`, rival).expect(404)).body.code,
    ).toBe(ErrorCode.ORDER_NOT_FOUND);
    expect(
      (
        await api(
          'get',
          '/pos/products/by-barcode/8901000000014',
          rival,
        ).expect(404)
      ).body.code,
    ).toBe(ErrorCode.PRODUCT_NOT_FOUND);
    await api('post', `/pos/orders/${mine.id}/refund`, rival)
      .send({ amount: '1', reason: 'x', restock: false })
      .expect(404);
  });

  it('takeaway with a kitchen: paid sale gets a token, shows on the KDS, collected at the counter', async () => {
    const cafe = await register('E2E POS Cafe', 'cafe');
    await api('patch', '/admin/pos/business', cafe.accessToken)
      .send({
        businessType: 'TAKEAWAY',
        tablesEnabled: false,
        kitchenEnabled: true,
      })
      .expect(200);
    const reg = (
      await api('post', '/admin/pos/registers', cafe.accessToken)
        .send({ name: 'Counter', code: 'C1' })
        .expect(201)
    ).body[0].id;
    const coffee = await makeProduct(cafe.accessToken, {
      name: 'Latte',
      price: '180',
      isRetailProduct: false,
    });
    const cookie = await makeProduct(cafe.accessToken, {
      name: 'Cookie',
      price: '60',
    });
    const barista = (
      await addStaff(t, cafe.accessToken, {
        email: email('barista'),
        role: 'KITCHEN',
      })
    ).token;
    await api('post', '/pos/shifts/open', cafe.accessToken)
      .send({ registerId: reg, openingFloat: '0' })
      .expect(201);

    const order = (
      await api('post', '/pos/orders', cafe.accessToken)
        .send({
          orderType: 'TAKEAWAY',
          lines: [
            { menuItemId: coffee, quantity: 1, modifiers: ['Oat milk'] },
            { menuItemId: cookie, quantity: 1 },
          ],
        })
        .expect(201)
    ).body as PosOrderView;
    const paid = (
      await pay(cafe.accessToken, order.id, [
        { method: 'UPI', amount: order.totals.total },
      ]).expect(200)
    ).body as PosPayResult;
    expect(paid.order).toMatchObject({ status: 'PLACED', pickupToken: 1 });

    const queue = (await api('get', '/kitchen/orders', barista).expect(200))
      .body;
    const ticket = queue.tickets.find((x: { id: string }) => x.id === order.id);
    expect(ticket).toMatchObject({
      orderType: 'TAKEAWAY',
      pickupToken: 1,
      paid: true,
      table: null,
    });
    // The packed cookie is handed over at the counter, not cooked.
    expect(ticket.items.map((i: { name: string }) => i.name)).toEqual([
      'Latte',
    ]);
    expect(ticket.items[0].modifiers).toEqual(['Oat milk']);

    await api('post', `/kitchen/orders/${order.id}/accept`, barista)
      .send({ cookMinutes: 5 })
      .expect(200);
    await api('patch', `/kitchen/orders/${order.id}/status`, barista)
      .send({ status: 'READY', expectedStatus: 'PREPARING' })
      .expect(200);
    const collected = (
      await api(
        'post',
        `/pos/orders/${order.id}/collect`,
        cafe.accessToken,
      ).expect(200)
    ).body as PosOrderView;
    expect(collected.status).toBe('BILLED');
  });

  it('pickup screen: public snapshot, live token updates, and a rotated link stops working', async () => {
    const cafe = await register('E2E POS Board', 'board');
    await api('patch', '/admin/pos/business', cafe.accessToken)
      .send({
        businessType: 'TAKEAWAY',
        tablesEnabled: false,
        kitchenEnabled: true,
      })
      .expect(200);
    const settings = (
      await api('post', '/admin/pos/business/board', cafe.accessToken).expect(
        200,
      )
    ).body as BusinessSettings;
    const displayToken = settings.boardPath!.split('/').pop()!;
    const reg = (
      await api('post', '/admin/pos/registers', cafe.accessToken)
        .send({ name: 'Counter', code: 'C1' })
        .expect(201)
    ).body[0].id;
    const tea = await makeProduct(cafe.accessToken, {
      name: 'Masala chai',
      price: '40',
      isRetailProduct: false,
    });
    const cook = (
      await addStaff(t, cafe.accessToken, {
        email: email('board-cook'),
        role: 'KITCHEN',
      })
    ).token;
    await api('post', '/pos/shifts/open', cafe.accessToken)
      .send({ registerId: reg, openingFloat: '0' })
      .expect(201);

    // A display socket: no user session, only the link's token.
    const screen = io(t.baseUrl, {
      transports: ['websocket'],
      auth: { display: displayToken },
      reconnection: false,
    });
    await new Promise<void>((resolve, reject) => {
      screen.once('connect', () => resolve());
      screen.once('connect_error', reject);
    });
    try {
      const preparing = waitForEvent<BoardTokenEvent>(
        screen,
        'board.token',
        2000,
      );
      const order = (
        await api('post', '/pos/orders', cafe.accessToken)
          .send({
            orderType: 'TAKEAWAY',
            lines: [{ menuItemId: tea, quantity: 2 }],
          })
          .expect(201)
      ).body as PosOrderView;
      await pay(cafe.accessToken, order.id, [
        { method: 'CASH', amount: order.totals.total },
      ]).expect(200);
      expect(await preparing).toEqual({ token: 1, state: 'PREPARING' });

      const snap = (
        await request(t.baseUrl)
          .get(t.api(`/public/board/${displayToken}`))
          .expect(200)
      ).body as BoardSnapshot;
      expect(snap).toMatchObject({
        restaurantName: 'E2E POS Board',
        preparing: [1],
        ready: [],
      });
      // Nothing but numbers on a public screen.
      expect(Object.keys(snap).sort()).toEqual([
        'preparing',
        'ready',
        'restaurantName',
        'serverTime',
      ]);

      // Staff-only events never reach the screen.
      const leaks = receivesWithin(screen, 'order.status_changed', 1500);
      await api('post', `/kitchen/orders/${order.id}/accept`, cook)
        .send({ cookMinutes: 3 })
        .expect(200);
      // Skip the PREPARING echo from accept; wait for READY.
      const readyState = new Promise<BoardTokenEvent>((resolve) => {
        const on = (e: BoardTokenEvent) => {
          if (e.state === 'READY') {
            screen.off('board.token', on);
            resolve(e);
          }
        };
        screen.on('board.token', on);
      });
      await api('patch', `/kitchen/orders/${order.id}/status`, cook)
        .send({ status: 'READY', expectedStatus: 'PREPARING' })
        .expect(200);
      expect(await readyState).toEqual({ token: 1, state: 'READY' });
      expect(await leaks).toBe(false);

      const gone = new Promise<BoardTokenEvent>((resolve) => {
        screen.on(
          'board.token',
          (e: BoardTokenEvent) => e.state === 'GONE' && resolve(e),
        );
      });
      await api(
        'post',
        `/pos/orders/${order.id}/collect`,
        cafe.accessToken,
      ).expect(200);
      expect(await gone).toEqual({ token: 1, state: 'GONE' });

      // Rotating the link hangs up old screens and kills the old URL.
      const hungUp = new Promise<void>((resolve) =>
        screen.once('disconnect', () => resolve()),
      );
      await api('post', '/admin/pos/business/board', cafe.accessToken).expect(
        200,
      );
      await hungUp;
      await request(t.baseUrl)
        .get(t.api(`/public/board/${displayToken}`))
        .expect(404);
      await request(t.baseUrl)
        .get(t.api('/public/board/not-a-token'))
        .expect(404);
      const stale = io(t.baseUrl, {
        transports: ['websocket'],
        auth: { display: displayToken },
        reconnection: false,
      });
      const refused = await new Promise<Error & { data?: { code?: string } }>(
        (resolve) => stale.once('connect_error', (err) => resolve(err)),
      );
      expect(refused.data?.code).toBe(ErrorCode.AUTH_TOKEN_INVALID);
      stale.close();
    } finally {
      await closeSocket(screen);
    }
  });

  it('pay at the counter: phone order waits in Pending, is paid at the till, or lapses', async () => {
    const cafe = await register('E2E POS Counter', 'counter');
    const owner2 = cafe.accessToken;
    await api('patch', '/admin/pos/business', owner2)
      .send({
        businessType: 'TAKEAWAY',
        tablesEnabled: false,
        kitchenEnabled: true,
        pendingOrderTtlMinutes: 15,
      })
      .expect(200);
    const qr = (
      await api('get', '/admin/pos/business/counter-qr', owner2).expect(200)
    ).body as CounterQr;
    expect(qr.url).toContain('/order/counter/');
    const pub = (path: string) => t.api(`/public/counter${path}`);

    // Off until the owner switches it on — and says so in plain words.
    const closed = (
      await request(t.baseUrl)
        .get(pub(`/${qr.token}`))
        .expect(200)
    ).body as CounterInfo;
    expect(closed).toMatchObject({
      open: false,
      restaurantName: 'E2E POS Counter',
    });
    await api('patch', '/admin/pos/business', owner2)
      .send({ payAtCounterEnabled: true })
      .expect(200);
    expect(
      (
        await request(t.baseUrl)
          .get(pub(`/${qr.token}`))
          .expect(200)
      ).body.open,
    ).toBe(true);
    await request(t.baseUrl).get(pub('/not-a-real-token')).expect(404);

    const wrap = await makeProduct(owner2, {
      name: 'Paneer wrap',
      price: '150',
      isRetailProduct: false,
    });
    const custom = await makeProduct(owner2, {
      name: 'Gift card',
      price: '1',
      openPrice: true,
    });
    const reg = (
      await api('post', '/admin/pos/registers', owner2)
        .send({ name: 'Till', code: 'T1' })
        .expect(201)
    ).body[0].id;
    await api('post', '/pos/shifts/open', owner2)
      .send({ registerId: reg, openingFloat: '0' })
      .expect(201);

    // Customers can't price things themselves.
    await request(t.baseUrl)
      .post(pub(`/${qr.token}/orders`))
      .send({
        items: [{ menuItemId: custom, quantity: 1 }],
        idempotencyKey: 'phone-key-0001',
      })
      .expect(422);

    const body = {
      items: [{ menuItemId: wrap, quantity: 2, notes: 'extra chutney' }],
      idempotencyKey: 'phone-key-0002',
      customerName: 'Asha',
    };
    const [first, again] = await Promise.all([
      request(t.baseUrl)
        .post(pub(`/${qr.token}/orders`))
        .send(body),
      request(t.baseUrl)
        .post(pub(`/${qr.token}/orders`))
        .send(body),
    ]);
    expect(first.status).toBe(201);
    expect(again.status).toBe(201);
    const placed = first.body as CounterOrderStatus;
    // A double tap is one order.
    expect((again.body as CounterOrderStatus).orderId).toBe(placed.orderId);
    expect(placed).toMatchObject({
      status: 'PENDING_PAYMENT',
      paid: false,
      total: '300.00',
      pickupToken: 1,
      customerName: 'Asha',
    });
    expect(placed.counterCode).toMatch(/^[A-HJ-KM-NP-Z2-9]{4}$/);
    // Server prices, not the phone's.
    expect(placed.lines).toEqual([
      { name: 'Paneer wrap', quantity: 2, lineTotal: '300.00' },
    ]);

    // The cashier finds it by its code and takes payment.
    const pending = (
      await api(
        'get',
        `/pos/orders?view=pending&q=${placed.counterCode.toLowerCase()}`,
        owner2,
      ).expect(200)
    ).body as PosOrderView[];
    expect(pending.map((o) => o.id)).toEqual([placed.orderId]);
    const paid = (
      await pay(owner2, placed.orderId, [
        { method: 'CASH', amount: '300.00' },
      ]).expect(200)
    ).body as PosPayResult;
    // It keeps the token the customer was shown, and goes to the kitchen now.
    expect(paid.order).toMatchObject({ status: 'PLACED', pickupToken: 1 });
    expect(paid.order.receiptNo).toMatch(RECEIPT_NUMBER_PATTERN);
    const after = (
      await request(t.baseUrl)
        .get(pub(`/orders/${placed.statusToken}`))
        .expect(200)
    ).body as CounterOrderStatus;
    expect(after).toMatchObject({ paid: true, status: 'PLACED' });

    // An unpaid order lapses after the wait; paying it then is refused kindly.
    const lapsing = (
      await request(t.baseUrl)
        .post(pub(`/${qr.token}/orders`))
        .send({
          items: [{ menuItemId: wrap, quantity: 1 }],
          idempotencyKey: 'phone-key-0003',
        })
        .expect(201)
    ).body as CounterOrderStatus;
    const expired = await t.app
      .get(PosCounterService)
      .expire(new Date(Date.now() + 16 * 60_000));
    expect(expired).toContain(lapsing.orderId);
    expect(
      (
        await request(t.baseUrl)
          .get(pub(`/orders/${lapsing.statusToken}`))
          .expect(200)
      ).body.status,
    ).toBe('EXPIRED');
    const late = await pay(owner2, lapsing.orderId, [
      { method: 'CASH', amount: '150.00' },
    ]).expect(409);
    expect(late.body.message).toMatch(/lapsed/);

    // "Send to the kitchen first": cooking starts unpaid, paid at pickup in place.
    await api('patch', '/admin/pos/business', owner2)
      .send({ sendToKitchenBeforePayment: true })
      .expect(200);
    const early = (
      await request(t.baseUrl)
        .post(pub(`/${qr.token}/orders`))
        .send({
          items: [{ menuItemId: wrap, quantity: 1 }],
          idempotencyKey: 'phone-key-0004',
        })
        .expect(201)
    ).body as CounterOrderStatus;
    expect(early).toMatchObject({
      status: 'PLACED',
      paid: false,
      expiresAt: null,
    });
    const kds = (await api('get', '/kitchen/orders', owner2).expect(200)).body;
    expect(
      kds.tickets.find((x: { id: string }) => x.id === early.orderId),
    ).toMatchObject({
      paid: false,
      pickupToken: early.pickupToken,
    });
    await api('post', `/kitchen/orders/${early.orderId}/accept`, owner2)
      .send({ cookMinutes: 4 })
      .expect(200);
    expect(
      (
        await api('get', '/pos/orders?view=pending', owner2).expect(200)
      ).body.map((o: PosOrderView) => o.id),
    ).toContain(early.orderId);
    const settled = (
      await pay(owner2, early.orderId, [
        { method: 'UPI', amount: '150.00', reference: 'UTR42' },
      ]).expect(200)
    ).body as PosPayResult;
    // Paid where it stands — still cooking, not sent again.
    expect(settled.order).toMatchObject({
      status: 'PREPARING',
      pickupToken: early.pickupToken,
    });
    expect(settled.order.paidAt).not.toBeNull();

    // Switched off → the QR politely refuses new orders.
    await api('patch', '/admin/pos/business', owner2)
      .send({ payAtCounterEnabled: false })
      .expect(200);
    const refused = await request(t.baseUrl)
      .post(pub(`/${qr.token}/orders`))
      .send({
        items: [{ menuItemId: wrap, quantity: 1 }],
        idempotencyKey: 'phone-key-0005',
      })
      .expect(409);
    expect(refused.body.code).toBe(ErrorCode.RESTAURANT_UNAVAILABLE);
  });

  it('offline sales sync once each, get official receipts, and only cash is allowed', async () => {
    const shop = await register('E2E POS Offline', 'offline');
    const o = shop.accessToken;
    await api('patch', '/admin/pos/business', o)
      .send({
        businessType: 'RETAIL',
        tablesEnabled: false,
        kitchenEnabled: false,
      })
      .expect(200);
    const regId = (
      await api('post', '/admin/pos/registers', o)
        .send({ name: 'Till', code: 'R9' })
        .expect(201)
    ).body[0].id;
    const soap = await makeProduct(o, { name: 'Soap', price: '40' });
    // Tracked with only 1 left: an offline sale of 2 still syncs (it already happened).
    await t.prisma.menuItem.update({
      where: { id: soap },
      data: { trackingMode: 'PORTIONS', portionsRemaining: 1 },
    });

    // No shift → no block.
    await api('post', `/pos/registers/${regId}/receipt-block`, o).expect(403);
    await api('post', '/pos/shifts/open', o)
      .send({ registerId: regId, openingFloat: '100' })
      .expect(201);
    const block = (
      await api('post', `/pos/registers/${regId}/receipt-block`, o).expect(201)
    ).body as ReceiptBlockView;
    expect(block).toMatchObject({ registerCode: 'R9', fromNo: 1, toNo: 100 });
    const next = (
      await api('post', `/pos/registers/${regId}/receipt-block`, o).expect(201)
    ).body as ReceiptBlockView;
    expect(next.fromNo).toBe(101);

    const soldAt = new Date(Date.now() - 30 * 60_000).toISOString();
    const offline = (n: number, extra: object = {}) => ({
      clientId: `c${n}`,
      idempotencyKey: `offline-sale-key-${n}`,
      offlineRef: offlineRefFor('R9', n),
      soldAt,
      orderType: 'COUNTER',
      lines: [{ menuItemId: soap, quantity: n === 1 ? 2 : 1 }],
      payments: [
        {
          method: 'CASH',
          amount: n === 1 ? '80.00' : '40.00',
          tendered: '100.00',
        },
      ],
      ...extra,
    });
    const batch = [offline(1), offline(2), offline(3)];
    const first = (
      await api('post', '/pos/sync', o).send({ sales: batch }).expect(200)
    ).body as SyncResult[];
    expect(first.map((r) => r.outcome)).toEqual(['SYNCED', 'SYNCED', 'SYNCED']);
    const receipts = first.map((r) => r.order!.receiptNo);
    expect(new Set(receipts).size).toBe(3);
    receipts.forEach((no) => expect(no).toMatch(RECEIPT_NUMBER_PATTERN));
    expect(first.map((r) => r.order!.offlineRef)).toEqual([
      'R9-000001',
      'R9-000002',
      'R9-000003',
    ]);
    // Dated when it was rung up, not when it synced.
    expect(first[0]!.order!.paidAt).toBe(soldAt);
    expect(
      (await t.prisma.order.findUnique({ where: { id: first[0]!.order!.id } }))!
        .needsStockReview,
    ).toBe(true);

    // A resend (the till never got the answer) sells nothing new.
    const again = (
      await api('post', '/pos/sync', o).send({ sales: batch }).expect(200)
    ).body as SyncResult[];
    expect(again.map((r) => r.outcome)).toEqual([
      'DUPLICATE',
      'DUPLICATE',
      'DUPLICATE',
    ]);
    expect(again.map((r) => r.order!.receiptNo)).toEqual(receipts);
    expect(
      await t.prisma.order.count({
        where: { restaurantId: shop.user.restaurantId, paidAt: { not: null } },
      }),
    ).toBe(3);

    // Card offline is refused for that sale only; a foreign number too.
    const mixed = (
      await api('post', '/pos/sync', o)
        .send({
          sales: [
            offline(4, { payments: [{ method: 'CARD', amount: '40.00' }] }),
            offline(5, { offlineRef: 'ZZ-000005' }),
            offline(6),
          ],
        })
        .expect(200)
    ).body as SyncResult[];
    expect(mixed.map((r) => r.outcome)).toEqual([
      'REJECTED',
      'REJECTED',
      'SYNCED',
    ]);
    expect(mixed[0]!.error).toMatchObject({
      code: ErrorCode.INVALID_TENDER,
      status: 422,
    });
    expect(mixed[1]!.error!.status).toBe(422);
    // Rejected drafts don't linger.
    expect(
      await t.prisma.order.count({
        where: { restaurantId: shop.user.restaurantId, status: 'DRAFT' },
      }),
    ).toBe(0);

    // Module 13 guard: DELIVERY is reserved, not sellable — online or offline.
    const ordersBefore = await t.prisma.order.count({
      where: { restaurantId: shop.user.restaurantId },
    });
    const delivery = await api('post', '/pos/orders', o)
      .send({
        orderType: 'DELIVERY',
        lines: [{ menuItemId: soap, quantity: 1 }],
      })
      .expect(400);
    expect(delivery.body.code).toBe(ErrorCode.VALIDATION_FAILED);
    expect(delivery.body.details).toEqual(
      expect.arrayContaining([expect.objectContaining({ field: 'orderType' })]),
    );
    const offlineDelivery = (
      await api('post', '/pos/sync', o)
        .send({ sales: [offline(7, { orderType: 'DELIVERY' })] })
        .expect(200)
    ).body as SyncResult[];
    expect(offlineDelivery[0]).toMatchObject({ outcome: 'REJECTED' });
    expect(offlineDelivery[0]!.error).toMatchObject({
      code: ErrorCode.VALIDATION_FAILED,
    });
    expect(
      await t.prisma.order.count({
        where: { restaurantId: shop.user.restaurantId },
      }),
    ).toBe(ordersBefore);
    expect(
      await t.prisma.order.count({
        where: { restaurantId: shop.user.restaurantId, orderType: 'DELIVERY' },
      }),
    ).toBe(0);

    // The draft saved before the network dropped is voided once the sale syncs.
    const towel = await makeProduct(o, { name: 'Towel', price: '40' });
    const draft = (
      await api('post', '/pos/orders', o)
        .send({
          orderType: 'COUNTER',
          lines: [{ menuItemId: towel, quantity: 1 }],
        })
        .expect(201)
    ).body as { id: string };
    const replaced = (
      await api('post', '/pos/sync', o)
        .send({ sales: [offline(8, { draftId: draft.id })] })
        .expect(200)
    ).body as SyncResult[];
    expect(replaced[0]!.outcome).toBe('SYNCED');
    expect(
      (await t.prisma.order.findUnique({ where: { id: draft.id } }))!.status,
    ).toBe('CANCELLED');

    // Another restaurant can't use this shop's numbers.
    const rivalSync = await api('post', '/pos/sync', rival).send({
      sales: [offline(7)],
    });
    expect([403, 200]).toContain(rivalSync.status);
    if (rivalSync.status === 200)
      expect(rivalSync.body[0].outcome).toBe('REJECTED');
  });

  it('a suspended restaurant can’t sell but can still close a shift', async () => {
    await api('post', '/pos/shifts/open', cashier)
      .send({ registerId: till1, openingFloat: '100' })
      .expect(201);
    await t.prisma.restaurant.update({
      where: { id: restaurantId },
      data: { billingStatus: 'SUSPENDED' },
    });
    t.app.get(BillingAccessService).invalidate(restaurantId);

    const blocked = await sale(cashier, [
      { menuItemId: products.Chips!.id, quantity: 1 },
    ]).expect(403);
    expect(blocked.body.code).toBe(ErrorCode.SUBSCRIPTION_INACTIVE);
    const shift = (await api('get', '/pos/shifts/current', cashier).expect(200))
      .body;
    await api('post', `/pos/shifts/${shift.id}/close`, cashier)
      .send({ countedCash: '100' })
      .expect(200);
  });
});
