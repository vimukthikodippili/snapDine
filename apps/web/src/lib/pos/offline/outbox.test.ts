import { OrderType, PaymentMethod, TaxClass, type PosConfig, type PosProduct, type ReceiptBlockView, type ShiftView, type SyncResult } from "@snapdine/types";
import { beforeEach, describe, expect, it } from "vitest";
import { addProduct, emptyCart } from "../cart";
import { buildLocalSale } from "./local-sale";
import { addBlock, allQueued, applyResults, backoffMs, deferAll, discard, due, enqueue, refsLeft, retry, takeOfflineRef } from "./outbox";
import { memoryKV, type KV } from "./store";

const product: PosProduct = {
  id: "p1",
  name: "Oat milk",
  price: "100.00",
  categoryId: null,
  photoUrl: null,
  barcode: null,
  sku: null,
  taxClass: TaxClass.STANDARD,
  isRetailProduct: true,
  quickKey: false,
  openPrice: false,
  isVegetarian: true,
  variantOf: null,
  variantName: null,
  isAvailable: true,
  stockLeft: null,
};

const cfg = {
  restaurantId: "r1",
  restaurantName: "Corner Mart",
  currency: "INR",
  taxRatePercent: "5",
  serviceChargePercent: "0",
  taxInclusive: false,
  maxCashierDiscountPct: "10",
  canApprove: false,
  receiptHeader: null,
  receiptFooter: "Thank you",
} as unknown as PosConfig;

const shift = {
  id: "s1",
  register: { id: "reg1", name: "Front till", code: "R1" },
  cashier: { id: "u1", name: "Asha" },
} as unknown as ShiftView;

const block = (fromNo: number, toNo: number): ReceiptBlockView =>
  ({ registerId: "reg1", registerCode: "R1", fromNo, toNo }) as ReceiptBlockView;

const cash = (amount: number, tendered = amount) => ({ id: "t", method: PaymentMethod.CASH, amount, tendered, reference: null });

function sale(n: number, soldAt = `2026-12-24T10:0${n}:00.000Z`) {
  const cart = addProduct(emptyCart(OrderType.COUNTER), product);
  const local = buildLocalSale({ cart, rows: [cash(10500)], cfg, shift, offlineRef: `R1-00000${n}`, clientId: `c${n}`, soldAt: new Date(soldAt) });
  return local;
}

const result = (clientId: string, outcome: SyncResult["outcome"], status?: number): SyncResult =>
  ({
    clientId,
    outcome,
    order: null,
    error: status ? { code: status < 500 ? "INVALID_TENDER" : "INTERNAL_ERROR", message: "No", status } : null,
  }) as SyncResult;

let kv: KV;
beforeEach(() => {
  kv = memoryKV();
});

describe("offline outbox", () => {
  it("queues sales oldest first, keyed by client id (no duplicates)", async () => {
    const b = sale(2);
    const a = sale(1);
    await enqueue(kv, b.sale, b.receipt);
    await enqueue(kv, a.sale, a.receipt);
    await enqueue(kv, a.sale, a.receipt);
    expect((await allQueued(kv)).map((q) => q.sale.clientId)).toEqual(["c1", "c2"]);
  });

  it("drops synced and duplicate sales, parks 4xx, backs off 5xx", async () => {
    for (const n of [1, 2, 3, 4]) {
      const s = sale(n);
      await enqueue(kv, s.sale, s.receipt);
    }
    const tally = await applyResults(kv, [result("c1", "SYNCED"), result("c2", "DUPLICATE"), result("c3", "REJECTED", 422), result("c4", "REJECTED", 500)], 1_000);
    expect(tally).toEqual({ synced: 2, rejected: 1, retrying: 1 });

    const left = await allQueued(kv);
    expect(left.map((q) => [q.sale.clientId, q.state])).toEqual([
      ["c3", "rejected"],
      ["c4", "queued"],
    ]);
    expect(left[1]!.nextTryAt).toBe(1_000 + backoffMs(1));
    // Parked sales and sales still backing off aren't sent.
    expect(await due(kv, 1_000)).toEqual([]);
    expect((await due(kv, 1_000 + backoffMs(1))).map((q) => q.sale.clientId)).toEqual(["c4"]);
  });

  it("a failed send backs off the whole batch, growing each time but capped", async () => {
    const s = sale(1);
    await enqueue(kv, s.sale, s.receipt);
    await deferAll(kv, await due(kv, 0), 0);
    await deferAll(kv, await allQueued(kv), 0);
    const [q] = await allQueued(kv);
    expect(q!.attempts).toBe(2);
    expect(q!.nextTryAt).toBe(backoffMs(2));
    expect(backoffMs(2)).toBeGreaterThan(backoffMs(1));
    expect(backoffMs(50)).toBe(5 * 60_000);
  });

  it("a parked sale can be retried or discarded", async () => {
    for (const n of [1, 2]) {
      const s = sale(n);
      await enqueue(kv, s.sale, s.receipt);
    }
    await applyResults(kv, [result("c1", "REJECTED", 409), result("c2", "REJECTED", 409)], 0);
    await retry(kv, "c1");
    await discard(kv, "c2");
    const left = await allQueued(kv);
    expect(left).toHaveLength(1);
    expect(left[0]).toMatchObject({ state: "queued", attempts: 0, error: null });
  });

  it("hands out provisional numbers in order across blocks, never twice", async () => {
    expect(await takeOfflineRef(kv, "reg1")).toBeNull();
    await addBlock(kv, block(1, 2));
    await addBlock(kv, block(1, 2)); // same block again is ignored
    await addBlock(kv, block(101, 200));
    expect(await refsLeft(kv, "reg1")).toBe(102);
    expect(await takeOfflineRef(kv, "reg1")).toBe("R1-000001");
    expect(await takeOfflineRef(kv, "reg1")).toBe("R1-000002");
    expect(await takeOfflineRef(kv, "reg1")).toBe("R1-000101");
    expect(await refsLeft(kv, "reg1")).toBe(99);
    expect(await refsLeft(kv, "other")).toBe(0);
  });
});

describe("local sale", () => {
  it("builds the queued sale, the printed receipt and the payment result", () => {
    const cart = { ...addProduct(emptyCart(OrderType.COUNTER), product), orderId: "draft1" };
    const { sale: s, receipt, result: r } = buildLocalSale({
      cart,
      rows: [cash(10500, 20000)],
      cfg,
      shift,
      offlineRef: "R1-000101",
      clientId: "c1",
      soldAt: new Date("2026-12-24T10:00:00.000Z"),
    });
    expect(s).toMatchObject({ clientId: "c1", idempotencyKey: "c1", offlineRef: "R1-000101", draftId: "draft1", orderType: OrderType.COUNTER });
    expect(s.payments).toEqual([expect.objectContaining({ method: PaymentMethod.CASH, amount: "105.00", tendered: "200.00" })]);
    expect(receipt).toMatchObject({ receiptNo: null, offlineRef: "R1-000101", cashier: "Asha", register: "Front till" });
    expect(receipt.totals).toMatchObject({ subtotal: "100.00", taxAmount: "5.00", total: "105.00" });
    expect(r.change).toBe("95.00");
    expect(r.order.receiptNo).toBeNull();
  });

  it("refuses card or UPI", () => {
    const cart = addProduct(emptyCart(OrderType.COUNTER), product);
    expect(() =>
      buildLocalSale({ cart, rows: [{ ...cash(10500), method: PaymentMethod.CARD, tendered: null }], cfg, shift, offlineRef: "R1-000101", clientId: "c1" }),
    ).toThrow(/cash/i);
  });
});
