import { PaymentShareKind, type GuestBill } from "@snapdine/types";
import { toMinor } from "@/lib/money";

/** Pure: equal shares in minor units, matching the API (last takes the rest). */
export function equalShares(amountMinor: number, parts: number): { share: number; last: number } {
  const share = Math.round(amountMinor / parts);
  return { share, last: amountMinor - share * (parts - 1) };
}

/**
 * A typed-in tip: blank is "no tip"; anything else must be a plain amount
 * with at most two decimals. Never silently turns "abc" or "-5" into 0.
 */
export function parseTip(text: string): { minor: number; error: string | null } {
  const trimmed = text.trim();
  if (!trimmed) return { minor: 0, error: null };
  const minor = toMinor(trimmed);
  if (Number.isNaN(minor) || minor < 0) return { minor: 0, error: "Enter an amount like 50 or 49.50." };
  return { minor, error: null };
}

/** A tip worth more than the bill itself is usually a typo (500 for 50.0). */
export function tipLooksHigh(tipMinor: number, billMinor: number): boolean {
  return billMinor > 0 && tipMinor > billMinor;
}

/**
 * What this phone would pay right now for a mode — shown before paying.
 * The API computes the real amount; this is the same rule, for display.
 */
export function previewShare(bill: GuestBill, mode: PaymentShareKind, parts: number): number {
  const balance = toMinor(bill.balance);
  switch (mode) {
    case PaymentShareKind.FULL:
      return balance;
    case PaymentShareKind.MY_ITEMS:
      return bill.myItems ? toMinor(bill.myItems.amount) : 0;
    case PaymentShareKind.EQUAL_SHARE: {
      const split = bill.split;
      if (split) {
        const remaining = split.parts - split.paidShares;
        const share = toMinor(split.shareAmount);
        return remaining <= 1 || share > balance ? balance : share;
      }
      return parts <= 1 ? balance : Math.min(balance, equalShares(balance, parts).share);
    }
    default:
      return 0;
  }
}
