import { ErrorCode, InventoryUnit, StockLevel, type InventoryItemView, type ShoppingList } from "@snapdine/types";
import { describe, expect, it } from "vitest";
import { ApiError } from "@/lib/api-client";
import { capDishQuantity, quantityOf, type Cart } from "@/lib/menu/cart";
import { orderableMax, patchStock, type PublicMenuItem } from "@/lib/menu/public-menu";
import { overLimit, stockLimitMessage, stockLimitsFrom } from "@/lib/menu/stock-errors";
import {
  alertSignature,
  byUrgency,
  foodCostPercent,
  foodCostTone,
  formatQty,
  isQtyString,
  needingAttention,
  shoppingListText,
  stepFor,
  stepQty,
  stockFillPercent,
} from "./inventory-ui";

const item = (over: Partial<InventoryItemView>): InventoryItemView => ({
  id: "i1",
  name: "Rice",
  type: "INGREDIENT" as InventoryItemView["type"],
  unit: InventoryUnit.KG,
  category: null,
  currentQty: "10.000",
  reorderLevel: "5.000",
  criticalLevel: "2.000",
  reorderToQty: null,
  costPerUnit: "80.0000",
  level: StockLevel.IN_STOCK,
  supplier: null,
  usedInCount: 0,
  updatedAt: "2026-12-24T10:00:00.000Z",
  ...over,
});

describe("stock bar", () => {
  it("puts the reorder level at the halfway mark", () => {
    expect(stockFillPercent(item({ currentQty: "5" }))).toBe(50);
    expect(stockFillPercent(item({ currentQty: "10" }))).toBe(100);
    expect(stockFillPercent(item({ currentQty: "2.5" }))).toBe(25);
  });
  it("uses the order-up-to target as full when set, and never overflows", () => {
    expect(stockFillPercent(item({ currentQty: "10", reorderToQty: "20" }))).toBe(50);
    expect(stockFillPercent(item({ currentQty: "50", reorderToQty: "20" }))).toBe(100);
  });
  it("is empty at zero and shows a sliver for a trace", () => {
    expect(stockFillPercent(item({ currentQty: "0" }))).toBe(0);
    expect(stockFillPercent(item({ currentQty: "0.01" }))).toBe(2);
  });
});

describe("quantities", () => {
  it("formats without float noise or trailing zeros", () => {
    expect(formatQty("12.500", InventoryUnit.KG)).toBe("12.5 kg");
    expect(formatQty("120.000", InventoryUnit.PCS)).toBe("120 pcs");
    expect(formatQty(0.1 + 0.2, InventoryUnit.L)).toBe("0.3 L");
  });
  it("steps by a unit-appropriate amount, never below zero", () => {
    expect(stepFor(InventoryUnit.G)).toBe(100);
    expect(stepFor(InventoryUnit.KG)).toBe(0.5);
    expect(stepQty(0.1, 0.2)).toBe(0.3);
    expect(stepQty(0.3, -0.5)).toBe(0);
  });
  it("validates what the API accepts", () => {
    expect(isQtyString("2.5")).toBe(true);
    expect(isQtyString("0.0005")).toBe(false);
    expect(isQtyString("0")).toBe(false);
    expect(isQtyString("0", { allowZero: true })).toBe(true);
    expect(isQtyString("-1")).toBe(false);
    expect(isQtyString("abc")).toBe(false);
  });
});

describe("urgency and the dashboard banner", () => {
  const list = [
    item({ id: "a", name: "Oil", level: StockLevel.LOW }),
    item({ id: "b", name: "Rice", level: StockLevel.IN_STOCK }),
    item({ id: "c", name: "Chicken", level: StockLevel.OUT }),
    item({ id: "d", name: "Basil", level: StockLevel.CRITICAL }),
  ];
  it("lists only what needs ordering, worst first", () => {
    expect(needingAttention(list).map((i) => i.name)).toEqual(["Chicken", "Basil", "Oil"]);
    expect([...list].sort(byUrgency)[3].name).toBe("Rice");
  });
  it("changes signature when anything gets worse, so a dismissed banner comes back", () => {
    const before = alertSignature(list);
    expect(alertSignature([...list].reverse())).toBe(before); // order doesn't matter
    const worse = list.map((i) => (i.id === "a" ? { ...i, level: StockLevel.CRITICAL } : i));
    expect(alertSignature(worse)).not.toBe(before);
  });
});

describe("food cost", () => {
  it("rates recipe cost against price", () => {
    expect(foodCostPercent(70, 200)).toBe(35);
    expect(foodCostTone(35)).toBe("success");
    expect(foodCostTone(40)).toBe("warning");
    expect(foodCostTone(46)).toBe("danger");
    expect(foodCostPercent(10, 0)).toBeNull();
    expect(foodCostTone(null)).toBe("neutral");
  });
});

describe("shopping list text", () => {
  const list: ShoppingList = {
    restaurantName: "Demo Bistro",
    generatedAt: "2026-12-24T10:00:00.000Z",
    currency: "INR",
    estimatedCost: "2000.00",
    groups: [
      {
        supplier: { id: "s1", name: "Fresh Farms", phone: "98765 43210", email: null, notes: null, itemCount: 2 },
        lines: [
          { item: item({ id: "c", name: "Chicken" }), suggestedQty: "12.000" },
          { item: item({ id: "o", name: "Oil", unit: InventoryUnit.L }), suggestedQty: "4.500" },
        ],
      },
      { supplier: null, lines: [{ item: item({ id: "b", name: "Boxes", unit: InventoryUnit.PCS }), suggestedQty: "60" }] },
    ],
  };
  it("is WhatsApp-ready: grouped by supplier with phone, one line per item", () => {
    const text = shoppingListText(list);
    expect(text).toContain("Demo Bistro — order list (24 Dec 2026)");
    expect(text).toContain("*Fresh Farms*\n📞 98765 43210\n• Chicken — 12 kg\n• Oil — 4.5 L");
    expect(text).toContain("*No supplier*\n• Boxes — 60 pcs");
  });
  it("uses the amounts the manager edited", () => {
    expect(shoppingListText(list, { c: "15" })).toContain("• Chicken — 15 kg");
  });
});

describe("ordering against stock (guest cart & waiter)", () => {
  const cart: Cart = [
    { key: "m1", menuItemId: "m1", name: "Tiramisu", price: "220.00", quantity: 2, notes: "" },
    { key: "m1:x", menuItemId: "m1", name: "Tiramisu", price: "220.00", quantity: 3, notes: "no cocoa" },
    { key: "m2", menuItemId: "m2", name: "Soup", price: "150.00", quantity: 1, notes: "" },
  ];
  it("caps a dish across all its lines, newest giving way first", () => {
    const capped = capDishQuantity(cart, "m1", 3);
    expect(quantityOf(capped, "m1")).toBe(3);
    expect(capped.find((l) => l.key === "m1")?.quantity).toBe(2);
    expect(capped.find((l) => l.key === "m1:x")?.quantity).toBe(1);
    expect(capDishQuantity(cart, "m1", 0).map((l) => l.menuItemId)).toEqual(["m2"]);
  });
  it("reads a 409 INSUFFICIENT_STOCK into per-dish limits", () => {
    const error = new ApiError({
      status: 409,
      code: ErrorCode.INSUFFICIENT_STOCK,
      message: "Sorry, only 2 Tiramisu left.",
      details: [{ field: "items", menuItemId: "m1", name: "Tiramisu", available: 2, message: "Sorry, only 2 Tiramisu left." }],
    });
    const limits = stockLimitsFrom(error)!;
    expect(limits.get("m1")).toBe(2);
    expect(overLimit(limits, "m1", quantityOf(cart, "m1"))).toBe(true);
    expect(overLimit(limits, "m2", 1)).toBe(false);
    expect(stockLimitMessage(2)).toBe("Sorry, only 2 left");
    expect(stockLimitMessage(0)).toMatch(/Sold out/);
  });
  it("treats unavailable dishes as 0 left and ignores unrelated errors", () => {
    const gone = new ApiError({
      status: 409,
      code: ErrorCode.MENU_ITEM_UNAVAILABLE,
      message: "x",
      details: [{ menuItemId: "m2", message: "gone" }],
    });
    expect(stockLimitsFrom(gone)?.get("m2")).toBe(0);
    expect(stockLimitsFrom(new ApiError({ status: 500, code: "UNKNOWN", message: "x" }))).toBeNull();
  });
  it("knows how many a guest may add, and patches live stock changes", () => {
    expect(orderableMax({ soldOut: true })).toBe(0);
    expect(orderableMax({ portionsLeft: 3 })).toBe(3);
    expect(orderableMax({})).toBe(Number.POSITIVE_INFINITY);
    const menu: { categories: Array<{ items: PublicMenuItem[] }> } = { categories: [{ items: [{ id: "m1", name: "T", price: "1", photoUrl: null, description: null, isVegetarian: false, allergens: [] }] }] };
    expect(patchStock(menu, "m1", { soldOut: true }).categories[0].items[0].soldOut).toBe(true);
  });
});
