import {
  DiscountType,
  OrderType,
  TaxClass,
  type PosBillDiscountInput,
  type PosOrderView,
  type PosProduct,
  type UpsertPosOrderRequest,
} from "@snapdine/types";
import { fromMinor, percentOfMinor, toMinor } from "@/lib/money";

// The register's cart. It lives in the browser (instant, works while the
// network blips) and is sent whole to the API when a discount needs
// checking, when the sale is held and when it's paid — the API reprices it
// and its totals are the ones that count. The maths below mirrors the API's
// (apps/api/src/modules/pos/pos-pricing.ts) in integer paise, for display.

export interface CartLine {
  key: string;
  /** null = quick sale (no menu entry). */
  menuItemId: string | null;
  name: string;
  unitPrice: string;
  quantity: number;
  notes: string | null;
  modifiers: string[];
  openPrice: boolean;
  taxClass: TaxClass;
  discount: PosBillDiscountInput | null;
  /** Module 10 hint from the catalogue (null = not tracked). */
  stockLeft: number | null;
}

export interface Cart {
  orderId: string | null;
  orderType: OrderType;
  lines: CartLine[];
  discount: PosBillDiscountInput | null;
  discountReason: string | null;
}

export const emptyCart = (orderType: OrderType = OrderType.COUNTER): Cart => ({
  orderId: null,
  orderType,
  lines: [],
  discount: null,
  discountReason: null,
});

let keySeq = 0;
const newKey = () => `l${Date.now().toString(36)}${(keySeq++).toString(36)}`;

/** Adds one of a product; taps on a plain product stack on its line. */
export function addProduct(cart: Cart, product: PosProduct, price?: string): Cart {
  const existing = !product.openPrice
    ? cart.lines.find(
        (l) => l.menuItemId === product.id && !l.notes && !l.modifiers.length && !l.discount,
      )
    : undefined;
  if (existing) return setQuantity(cart, existing.key, existing.quantity + 1);
  return {
    ...cart,
    lines: [
      ...cart.lines,
      {
        key: newKey(),
        menuItemId: product.id,
        name: product.variantName ? `${product.name} · ${product.variantName}` : product.name,
        unitPrice: price ?? product.price,
        quantity: 1,
        notes: null,
        modifiers: [],
        openPrice: product.openPrice,
        taxClass: product.taxClass,
        discount: null,
        stockLeft: product.stockLeft,
      },
    ],
  };
}

export function addQuickSale(cart: Cart, name: string, price: string): Cart {
  return {
    ...cart,
    lines: [
      ...cart.lines,
      {
        key: newKey(),
        menuItemId: null,
        name: name.trim() || "Quick sale",
        unitPrice: price,
        quantity: 1,
        notes: null,
        modifiers: [],
        openPrice: true,
        taxClass: TaxClass.STANDARD,
        discount: null,
        stockLeft: null,
      },
    ],
  };
}

export const QTY_MAX = 999;

/** 0 removes the line. Capped by the stock hint and the register limit. */
export function setQuantity(cart: Cart, key: string, quantity: number): Cart {
  if (quantity <= 0) return removeLine(cart, key);
  return {
    ...cart,
    lines: cart.lines.map((l) =>
      l.key === key
        ? { ...l, quantity: Math.min(quantity, QTY_MAX, l.stockLeft ?? QTY_MAX) }
        : l,
    ),
  };
}

export function updateLine(cart: Cart, key: string, patch: Partial<Pick<CartLine, "notes" | "modifiers" | "discount" | "unitPrice" | "name">>): Cart {
  return { ...cart, lines: cart.lines.map((l) => (l.key === key ? { ...l, ...patch } : l)) };
}

export function removeLine(cart: Cart, key: string): Cart {
  return { ...cart, lines: cart.lines.filter((l) => l.key !== key) };
}

export const itemCount = (cart: Cart) => cart.lines.reduce((n, l) => n + l.quantity, 0);
export const hasDiscount = (cart: Cart) =>
  !!cart.discount || cart.lines.some((l) => !!l.discount);

/** What the API's POST/PUT /pos/orders takes. */
export function toRequest(cart: Cart, managerPin?: string | null): UpsertPosOrderRequest {
  return {
    orderType: cart.orderType,
    lines: cart.lines.map((l) => ({
      menuItemId: l.menuItemId,
      quantity: l.quantity,
      notes: l.notes,
      modifiers: l.modifiers,
      unitPrice: l.openPrice ? l.unitPrice : null,
      name: l.openPrice ? l.name : null,
      discount: l.discount,
    })),
    discount: cart.discount,
    discountReason: hasDiscount(cart) ? cart.discountReason : null,
    managerPin: managerPin ?? null,
  };
}

/** A held / pending sale back into the cart (stock hints refresh from the catalogue). */
export function cartFromOrder(order: PosOrderView, catalog?: PosProduct[]): Cart {
  const byId = new Map((catalog ?? []).map((p) => [p.id, p]));
  return {
    orderId: order.id,
    orderType: order.orderType,
    discount:
      order.discount && Number(order.discount.value) > 0 && Number(order.totals.billDiscount) > 0
        ? { type: order.discount.type, value: order.discount.value }
        : null,
    discountReason: order.discount?.reason || null,
    lines: order.lines.map((l) => {
      const product = byId.get(l.menuItemId);
      const quick = !product;
      return {
        key: newKey(),
        menuItemId: quick ? null : l.menuItemId,
        name: l.name,
        unitPrice: l.unitPrice,
        quantity: l.quantity,
        notes: l.notes,
        modifiers: l.modifiers,
        openPrice: quick || product.openPrice,
        taxClass: l.taxClass,
        // Line discounts come back as amounts.
        discount: Number(l.lineDiscount) > 0 ? { type: DiscountType.AMOUNT, value: l.lineDiscount } : null,
        stockLeft: product?.stockLeft ?? null,
      };
    }),
  };
}

// --- Display maths (integer paise, mirrors the API) --------------------------------

export interface PreviewSettings {
  taxRatePercent: string;
  serviceChargePercent: string;
  taxInclusive: boolean;
}

export interface PreviewTotals {
  subtotal: number;
  discountTotal: number;
  taxAmount: number;
  serviceCharge: number;
  total: number;
  lineTotals: number[];
}

function discountOnMinor(base: number, d: PosBillDiscountInput | null): number {
  if (!d || base <= 0) return 0;
  const value = Number(d.value);
  if (!(value > 0)) return 0;
  const off = d.type === DiscountType.PERCENT ? percentOfMinor(base, Math.min(value, 100)) : toMinor(d.value);
  return Math.min(off, base);
}

export function previewTotals(cart: Cart, s: PreviewSettings): PreviewTotals {
  const gross = cart.lines.map((l) => toMinor(l.unitPrice) * l.quantity);
  const afterLine = gross.map((g, i) => g - discountOnMinor(g, cart.lines[i]!.discount));
  const sum = afterLine.reduce((a, b) => a + b, 0);
  const billOff = discountOnMinor(sum, cart.discount);
  // Pro-rate like the API: floor each share, the biggest line takes the rest.
  const shares = afterLine.map((v) => (sum > 0 ? Math.floor((billOff * v) / sum) : 0));
  if (billOff > 0 && afterLine.length) {
    const biggest = afterLine.indexOf(Math.max(...afterLine));
    shares[biggest]! += billOff - shares.reduce((a, b) => a + b, 0);
  }
  const net = afterLine.map((v, i) => v - shares[i]!);
  const standard = net.reduce((a, v, i) => (cart.lines[i]!.taxClass === TaxClass.STANDARD ? a + v : a), 0);
  const exempt = net.reduce((a, v, i) => (cart.lines[i]!.taxClass === TaxClass.EXEMPT ? a + v : a), 0);
  const rate = Number(s.taxRatePercent) || 0;
  const tax = s.taxInclusive ? Math.round((standard * rate) / (100 + rate)) : percentOfMinor(standard, rate);
  const taxable = (s.taxInclusive ? standard - tax : standard) + exempt;
  const service = percentOfMinor(taxable, Number(s.serviceChargePercent) || 0);
  const subtotal = gross.reduce((a, b) => a + b, 0);
  return {
    subtotal,
    discountTotal: subtotal - (standard + exempt),
    taxAmount: tax,
    serviceCharge: service,
    total: standard + exempt + (s.taxInclusive ? 0 : tax) + service,
    lineTotals: afterLine,
  };
}

/** Effective % off the whole sale (what the cashier's limit is checked against). */
export function discountPercent(t: PreviewTotals): number {
  return t.subtotal > 0 ? (t.discountTotal * 100) / t.subtotal : 0;
}

export const minorString = fromMinor;
