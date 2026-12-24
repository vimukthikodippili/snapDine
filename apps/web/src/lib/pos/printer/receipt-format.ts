import { OrderType, PAYMENT_METHOD_LABEL, type PosReceipt } from "@snapdine/types";

// Receipt text shared by the HTML receipt and the ESC/POS encoder.

export function money(amount: string, currency: string) {
  return new Intl.NumberFormat("en-IN", { style: "currency", currency }).format(Number(amount));
}

export const ORDER_TYPE_LABEL: Record<string, string> = {
  [OrderType.TAKEAWAY]: "Takeaway",
  [OrderType.COUNTER]: "Counter",
  [OrderType.DINE_IN]: "Dine-in",
  [OrderType.DELIVERY]: "Delivery",
};

export function issuedLabel(r: PosReceipt) {
  return new Date(r.issuedAt).toLocaleString("en-IN", { dateStyle: "medium", timeStyle: "short" });
}

export const methodLabel = (m: string) => PAYMENT_METHOD_LABEL[m as keyof typeof PAYMENT_METHOD_LABEL] ?? m;

export function taxLines(r: PosReceipt): Array<{ label: string; amount: string }> {
  return r.totals.taxBreakdown
    .filter((t) => Number(t.tax) > 0)
    .map((t) => ({
      label: `${r.totals.taxInclusive ? "Incl. tax" : "Tax"} ${Number(t.ratePercent)}% on ${money(t.taxable, r.currency)}`,
      amount: t.tax,
    }));
}
