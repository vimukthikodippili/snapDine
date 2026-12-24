import { percentOfMinor } from "@/lib/money";

// Pure checkout maths for the waiter's payment screen (all in minor units).

export const TIP_PERCENTS = [5, 10, 15] as const;

/** Tip as a percentage of the bill, rounded half-up to the minor unit. */
export function tipFromPercent(billMinor: number, percent: number): number {
  return percentOfMinor(billMinor, percent);
}

/**
 * One-tap "cash received" amounts: the exact sum, then the next round
 * amounts a guest typically hands over (₹100s, then common notes).
 */
export function quickTenders(dueMinor: number): number[] {
  if (dueMinor <= 0) return [];
  const steps = [10_000, 50_000, 100_000, 200_000]; // ₹100, ₹500, ₹1000, ₹2000 in paise
  const options = new Set<number>([dueMinor]);
  for (const step of steps) {
    const rounded = Math.ceil(dueMinor / step) * step;
    if (rounded > dueMinor) options.add(rounded);
  }
  return [...options].sort((a, b) => a - b).slice(0, 4);
}

/** Change to hand back; negative means the guest is short. */
export function changeDue(tenderedMinor: number, dueMinor: number): number {
  return tenderedMinor - dueMinor;
}

/** A fresh key per payment attempt (retries of the same attempt reuse it). */
export function newIdempotencyKey(): string {
  try {
    return crypto.randomUUID();
  } catch {
    return `pay-${Date.now()}-${Math.random().toString(36).slice(2, 12)}`;
  }
}
