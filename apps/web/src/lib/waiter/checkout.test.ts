import { describe, expect, it } from "vitest";
import { changeDue, newIdempotencyKey, quickTenders, tipFromPercent } from "./checkout";

describe("waiter checkout maths", () => {
  it("rounds percentage tips half-up to the paisa", () => {
    // 10% of ₹677.35 = 67.735 → 67.74
    expect(tipFromPercent(67735, 10)).toBe(6774);
    expect(tipFromPercent(10000, 5)).toBe(500);
  });

  it("offers exact cash first, then the next round amounts", () => {
    // ₹727.35 due → exact, ₹800, ₹1000, ₹2000
    expect(quickTenders(72735)).toEqual([72735, 80000, 100000, 200000]);
    // Already round: no duplicate of the exact amount.
    expect(quickTenders(50000)).toEqual([50000, 100000, 200000]);
    expect(quickTenders(0)).toEqual([]);
  });

  it("computes change, negative when the guest is short", () => {
    expect(changeDue(100000, 72735)).toBe(27265);
    expect(changeDue(70000, 72735)).toBe(-2735);
  });

  it("makes a fresh idempotency key per attempt", () => {
    const a = newIdempotencyKey();
    expect(a.length).toBeGreaterThanOrEqual(8);
    expect(newIdempotencyKey()).not.toBe(a);
  });
});
