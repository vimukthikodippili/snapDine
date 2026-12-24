import { PaymentMethod, QUICK_CASH, type PosTenderInput } from "@snapdine/types";
import { fromMinor } from "@/lib/money";

// Payment-sheet maths, in integer paise. One entry box: for cash it's the
// cash handed over (the sale takes what it needs, the rest is change); for
// card / UPI / other it's the amount charged (never more than is left).

export interface TenderRow {
  id: string;
  method: PaymentMethod;
  /** Applied to the bill. */
  amount: number;
  /** Cash handed over (cash only). */
  tendered: number | null;
  reference: string | null;
}

export const paidOf = (rows: TenderRow[]) => rows.reduce((s, r) => s + r.amount, 0);
export const remainingOf = (total: number, rows: TenderRow[]) => Math.max(0, total - paidOf(rows));
export const changeOf = (rows: TenderRow[]) =>
  rows.reduce((s, r) => s + (r.tendered !== null ? r.tendered - r.amount : 0), 0);

let seq = 0;

/** The row an entry makes, or an error message for the cashier. */
export function makeTender(
  method: PaymentMethod,
  entry: number,
  remaining: number,
  reference: string | null = null,
): TenderRow | { error: string } {
  if (!Number.isFinite(entry) || entry <= 0) return { error: "Enter an amount." };
  if (remaining <= 0) return { error: "This sale is already paid." };
  if (method === PaymentMethod.CASH) {
    return {
      id: `t${++seq}`,
      method,
      amount: Math.min(entry, remaining),
      tendered: entry,
      reference: null,
    };
  }
  if (entry > remaining) {
    return { error: "Card, UPI and other payments can’t be more than what’s left to pay." };
  }
  return { id: `t${++seq}`, method, amount: entry, tendered: null, reference: reference?.trim() || null };
}

/** What POST /pos/orders/:id/pay takes. */
export function toPayments(rows: TenderRow[]): PosTenderInput[] {
  return rows.map((r) => ({
    method: r.method,
    amount: fromMinor(r.amount),
    tendered: r.tendered !== null ? fromMinor(r.tendered) : null,
    reference: r.reference,
  }));
}

/**
 * Quick-cash buttons for what's due: the next round amounts a customer is
 * likely to hand over, then the notes that cover it. At most `max`.
 */
export function quickCash(due: number, currency = "INR", max = 5): number[] {
  if (due <= 0) return [];
  const notes = (QUICK_CASH[currency] ?? QUICK_CASH.INR!).map((n) => n * 100);
  const steps = [1000, 5000, 10000, 50000];
  const candidates = new Set<number>();
  for (const step of steps) {
    const up = Math.ceil(due / step) * step;
    if (up > due) candidates.add(up);
  }
  for (const n of notes) if (n > due) candidates.add(n);
  return [...candidates].sort((a, b) => a - b).slice(0, max);
}
