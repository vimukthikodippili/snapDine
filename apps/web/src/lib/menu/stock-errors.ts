import { ErrorCode, type InsufficientStockDetail } from "@snapdine/types";
import { ApiError } from "@/lib/api-client";

/** menuItemId → how many can still be ordered (0 = sold out / unavailable). */
export type StockLimits = ReadonlyMap<string, number>;

/**
 * Reads a failed order placement: which dishes can't be ordered as asked and
 * how many are left. Returns null for any other error, so callers fall back
 * to their generic message. The cart is never cleared — the guest or waiter
 * fixes just the affected lines.
 */
export function stockLimitsFrom(error: unknown): StockLimits | null {
  if (!(error instanceof ApiError)) return null;
  if (error.code === ErrorCode.INSUFFICIENT_STOCK) {
    const limits = new Map<string, number>();
    for (const d of error.details as InsufficientStockDetail[]) {
      if (d.menuItemId) limits.set(String(d.menuItemId), Math.max(0, Number(d.available) || 0));
    }
    return limits;
  }
  if (error.code === ErrorCode.MENU_ITEM_UNAVAILABLE || error.code === ErrorCode.MENU_ITEM_NOT_FOUND) {
    return new Map(error.details.filter((d) => d.menuItemId).map((d) => [String(d.menuItemId), 0]));
  }
  return null;
}

/** Friendly line under a cart row whose dish ran short. */
export function stockLimitMessage(available: number): string {
  return available <= 0 ? "Sold out — please remove it" : `Sorry, only ${available} left`;
}

/** Toast copy after a refused placement. */
export function stockLimitsToast(limits: StockLimits): { title: string; description: string } {
  const allGone = [...limits.values()].every((n) => n === 0);
  return allGone
    ? { title: "Something just sold out", description: "Remove it to send the rest." }
    : { title: "Not enough left for your order", description: "We kept your cart — adjust the highlighted dishes and send again." };
}

/** Whether a dish's total quantity in the cart still exceeds its limit. */
export function overLimit(limits: StockLimits, menuItemId: string, quantity: number): boolean {
  const max = limits.get(menuItemId);
  return max !== undefined && quantity > max;
}
