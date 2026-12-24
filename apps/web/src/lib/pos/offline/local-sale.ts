import {
  OrderSource,
  OrderStatus,
  PaymentMethod,
  TaxClass,
  type OfflineSale,
  type PosConfig,
  type PosOrderView,
  type PosPayResult,
  type PosReceipt,
  type PosTotals,
  type ShiftView,
} from "@snapdine/types";
import { fromMinor } from "@/lib/money";
import { previewTotals, toRequest, type Cart } from "../cart";
import { changeOf, toPayments, type TenderRow } from "../tenders";

// A sale rung up with no network: what goes in the queue, what's printed,
// and what the payment sheet shows. Totals use the same maths as the API
// (cart.ts mirrors pos-pricing.ts); the API reprices on sync and its
// figures are the official ones.

export interface LocalSale {
  sale: OfflineSale;
  receipt: PosReceipt;
  result: PosPayResult;
}

function totalsOf(cart: Cart, cfg: PosConfig): PosTotals {
  const t = previewTotals(cart, cfg);
  const lineTotalsSum = t.lineTotals.reduce((a, b) => a + b, 0);
  const lineDiscounts = t.subtotal - lineTotalsSum;
  const taxable = t.total - t.serviceCharge - t.taxAmount;
  const rate = cfg.taxRatePercent;
  return {
    subtotal: fromMinor(t.subtotal),
    lineDiscounts: fromMinor(lineDiscounts),
    billDiscount: fromMinor(t.discountTotal - lineDiscounts),
    discountTotal: fromMinor(t.discountTotal),
    taxableAmount: fromMinor(taxable),
    taxAmount: fromMinor(t.taxAmount),
    serviceCharge: fromMinor(t.serviceCharge),
    total: fromMinor(t.total),
    taxInclusive: cfg.taxInclusive,
    taxBreakdown: t.taxAmount > 0 ? [{ taxClass: TaxClass.STANDARD, ratePercent: rate, taxable: fromMinor(taxable), tax: fromMinor(t.taxAmount) }] : [],
  };
}

export function buildLocalSale({
  cart,
  rows,
  cfg,
  shift,
  offlineRef,
  clientId,
  soldAt = new Date(),
}: {
  cart: Cart;
  rows: TenderRow[];
  cfg: PosConfig;
  shift: ShiftView;
  offlineRef: string;
  clientId: string;
  soldAt?: Date;
}): LocalSale {
  if (rows.some((r) => r.method !== PaymentMethod.CASH)) {
    throw new Error("Only cash can be taken while offline.");
  }
  const req = toRequest(cart);
  const totals = totalsOf(cart, cfg);
  const preview = previewTotals(cart, cfg);
  const payments = toPayments(rows);
  const change = fromMinor(changeOf(rows));
  const at = soldAt.toISOString();

  const sale: OfflineSale = {
    clientId,
    idempotencyKey: clientId,
    offlineRef,
    soldAt: at,
    draftId: cart.orderId ?? null,
    orderType: req.orderType,
    lines: req.lines,
    discount: req.discount ?? null,
    discountReason: req.discountReason ?? null,
    payments,
  };

  const receipt: PosReceipt = {
    copy: false,
    restaurant: { name: cfg.restaurantName, address: "", phone: null, taxId: null },
    header: cfg.receiptHeader,
    footer: [cfg.receiptFooter, "Offline receipt — the official number follows when the till reconnects."].filter(Boolean).join("\n"),
    receiptNo: null,
    offlineRef,
    issuedAt: at,
    cashier: shift.cashier.name,
    register: shift.register.name,
    orderType: req.orderType,
    pickupToken: null,
    table: null,
    lines: cart.lines.map((l, i) => ({
      name: l.name,
      quantity: l.quantity,
      unitPrice: l.unitPrice,
      total: fromMinor(preview.lineTotals[i]!),
      discount: fromMinor(Math.round(Number(l.unitPrice) * 100) * l.quantity - preview.lineTotals[i]!),
      modifiers: l.modifiers,
      notes: l.notes,
    })),
    totals,
    discountReason: req.discountReason ?? null,
    payments: payments.map((p, i) => ({
      method: p.method,
      amount: p.amount,
      tendered: p.tendered ?? null,
      change: i === payments.length - 1 && Number(change) > 0 ? change : null,
      reference: null,
    })),
    refunds: [],
    currency: cfg.currency,
    publicUrl: null,
  };

  const order: PosOrderView = {
    id: clientId,
    status: OrderStatus.BILLED,
    orderType: req.orderType,
    source: OrderSource.POS,
    lines: cart.lines.map((l, i) => ({
      id: l.key,
      menuItemId: l.menuItemId ?? "",
      name: l.name,
      quantity: l.quantity,
      unitPrice: l.unitPrice,
      notes: l.notes,
      modifiers: l.modifiers,
      lineDiscount: receipt.lines[i]!.discount,
      lineTotal: receipt.lines[i]!.total,
      refundedQty: 0,
      taxClass: l.taxClass,
      goesToKitchen: false,
    })),
    totals,
    discount: null,
    table: null,
    heldLabel: null,
    pickupToken: null,
    counterCode: null,
    customerName: null,
    receiptNo: null,
    offlineRef,
    cashier: shift.cashier.name,
    payments: payments.map((p, i) => ({
      id: `${clientId}-${i}`,
      method: p.method,
      amount: p.amount,
      tendered: p.tendered ?? null,
      change: receipt.payments[i]!.change,
      reference: null,
      refunded: "0.00",
      createdAt: at,
    })),
    refunds: [],
    paidAt: at,
    createdAt: at,
    expiresAt: null,
  };

  return { sale, receipt, result: { order, change, replayed: false } };
}
