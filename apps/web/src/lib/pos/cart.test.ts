import { DiscountType, OrderStatus, OrderType, TaxClass, type PosOrderView, type PosProduct } from "@snapdine/types";
import { describe, expect, it } from "vitest";
import {
  addProduct,
  addQuickSale,
  cartFromOrder,
  discountPercent,
  emptyCart,
  itemCount,
  previewTotals,
  QTY_MAX,
  setQuantity,
  toRequest,
  updateLine,
} from "./cart";

const product = (over: Partial<PosProduct> = {}): PosProduct => ({
  id: "p1",
  name: "Oat milk",
  price: "100.00",
  categoryId: null,
  photoUrl: null,
  barcode: "8901234567890",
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
  ...over,
});

const EXCLUSIVE = { taxRatePercent: "5", serviceChargePercent: "0", taxInclusive: false };
const INCLUSIVE = { taxRatePercent: "5", serviceChargePercent: "0", taxInclusive: true };

describe("register cart", () => {
  it("stacks taps on the same plain product, but not on open-price ones", () => {
    let cart = addProduct(emptyCart(), product());
    cart = addProduct(cart, product());
    expect(cart.lines).toHaveLength(1);
    expect(cart.lines[0]!.quantity).toBe(2);

    cart = addProduct(cart, product({ id: "p2", openPrice: true }), "40");
    cart = addProduct(cart, product({ id: "p2", openPrice: true }), "60");
    expect(cart.lines).toHaveLength(3);
    expect(itemCount(cart)).toBe(4);
  });

  it("caps quantity by the stock hint and the register limit; 0 removes the line", () => {
    let cart = addProduct(emptyCart(), product({ stockLeft: 3 }));
    const key = cart.lines[0]!.key;
    cart = setQuantity(cart, key, 10);
    expect(cart.lines[0]!.quantity).toBe(3);

    let big = addProduct(emptyCart(), product());
    big = setQuantity(big, big.lines[0]!.key, 5000);
    expect(big.lines[0]!.quantity).toBe(QTY_MAX);

    expect(setQuantity(cart, key, 0).lines).toHaveLength(0);
  });

  it("prices tax on top, with a line and a bill discount (paise-exact)", () => {
    let cart = addProduct(emptyCart(), product());
    cart = setQuantity(cart, cart.lines[0]!.key, 3); // 300.00
    cart = addProduct(cart, product({ id: "p2", price: "49.99" }));
    cart = updateLine(cart, cart.lines[1]!.key, { discount: { type: DiscountType.AMOUNT, value: "9.99" } }); // 40.00
    cart = { ...cart, discount: { type: DiscountType.PERCENT, value: "10" } }; // −34.00

    const t = previewTotals(cart, EXCLUSIVE);
    expect(t.subtotal).toBe(34_999);
    expect(t.discountTotal).toBe(999 + 3_400);
    expect(t.taxAmount).toBe(1_530); // 5% of 306.00
    expect(t.total).toBe(30_600 + 1_530);
    expect(discountPercent(t)).toBeCloseTo((4_399 * 100) / 34_999, 6);
  });

  it("prices tax-inclusive shelf prices: the total is the price, tax is inside it", () => {
    const cart = addProduct(emptyCart(), product({ price: "105.00" }));
    const t = previewTotals(cart, INCLUSIVE);
    expect(t.total).toBe(10_500);
    expect(t.taxAmount).toBe(500);
  });

  it("charges no tax on exempt lines", () => {
    const cart = addProduct(emptyCart(), product({ taxClass: TaxClass.EXEMPT }));
    expect(previewTotals(cart, EXCLUSIVE)).toMatchObject({ taxAmount: 0, total: 10_000 });
  });

  it("sends open-price and quick-sale prices, and only server prices otherwise", () => {
    let cart = addProduct(emptyCart(OrderType.TAKEAWAY), product());
    cart = addQuickSale(cart, "  ", "25.00");
    const req = toRequest(cart, "2468");
    expect(req.orderType).toBe(OrderType.TAKEAWAY);
    expect(req.lines[0]).toMatchObject({ menuItemId: "p1", unitPrice: null, name: null });
    expect(req.lines[1]).toMatchObject({ menuItemId: null, unitPrice: "25.00", name: "Quick sale" });
    expect(req.discountReason).toBeNull();
    expect(req.managerPin).toBe("2468");
  });

  it("recalls a held sale back into the same cart", () => {
    const order = {
      id: "o1",
      orderType: OrderType.COUNTER,
      status: OrderStatus.HELD,
      discount: { type: DiscountType.PERCENT, value: "10", reason: "Regular" },
      totals: { billDiscount: "10.00" },
      lines: [
        {
          id: "i1",
          menuItemId: "p1",
          name: "Oat milk",
          quantity: 2,
          unitPrice: "100.00",
          notes: "cold",
          modifiers: ["no lid"],
          lineDiscount: "5.00",
          lineTotal: "195.00",
          taxClass: TaxClass.STANDARD,
          refundedQty: 0,
        },
        {
          id: "i2",
          menuItemId: "sys",
          name: "Misc 5",
          quantity: 1,
          unitPrice: "5.00",
          notes: null,
          modifiers: [],
          lineDiscount: "0.00",
          lineTotal: "5.00",
          taxClass: TaxClass.STANDARD,
          refundedQty: 0,
        },
      ],
    } as unknown as PosOrderView;

    const cart = cartFromOrder(order, [product({ stockLeft: 7 })]);
    expect(cart.orderId).toBe("o1");
    expect(cart.discount).toEqual({ type: DiscountType.PERCENT, value: "10" });
    expect(cart.discountReason).toBe("Regular");
    expect(cart.lines[0]).toMatchObject({
      menuItemId: "p1",
      quantity: 2,
      notes: "cold",
      modifiers: ["no lid"],
      stockLeft: 7,
      discount: { type: DiscountType.AMOUNT, value: "5.00" },
    });
    // Not in the catalogue → a quick-sale line that keeps its price and name.
    expect(cart.lines[1]).toMatchObject({ menuItemId: null, openPrice: true, unitPrice: "5.00", name: "Misc 5" });
    expect(toRequest(cart).lines[1]).toMatchObject({ unitPrice: "5.00", name: "Misc 5" });
  });
});
