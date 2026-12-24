import { PaymentMethod } from "@snapdine/types";
import { describe, expect, it } from "vitest";
import { typeAmount } from "@/components/pos/keypad";
import { changeOf, makeTender, paidOf, quickCash, remainingOf, toPayments, type TenderRow } from "./tenders";

const ok = (r: ReturnType<typeof makeTender>): TenderRow => {
  if ("error" in r) throw new Error(r.error);
  return r;
};

describe("tenders", () => {
  it("cash over the amount due gives change; the sale takes only what it needs", () => {
    const row = ok(makeTender(PaymentMethod.CASH, 50_000, 17_955));
    expect(row).toMatchObject({ amount: 17_955, tendered: 50_000 });
    expect(changeOf([row])).toBe(32_045);
    expect(remainingOf(17_955, [row])).toBe(0);
    expect(toPayments([row])).toEqual([{ method: "CASH", amount: "179.55", tendered: "500.00", reference: null }]);
  });

  it("card / UPI can't be more than what's left, and keep their reference", () => {
    expect(makeTender(PaymentMethod.CARD, 20_000, 10_000)).toHaveProperty("error");
    expect(ok(makeTender(PaymentMethod.UPI, 10_000, 10_000, "  UTR123 "))).toMatchObject({ reference: "UTR123", tendered: null });
  });

  it("split tender: 400 cash + 600 card settles 1,000 with no change", () => {
    const cash = ok(makeTender(PaymentMethod.CASH, 40_000, 100_000));
    const card = ok(makeTender(PaymentMethod.CARD, 60_000, remainingOf(100_000, [cash])));
    expect(paidOf([cash, card])).toBe(100_000);
    expect(changeOf([cash, card])).toBe(0);
    expect(toPayments([cash, card]).map((p) => p.method)).toEqual(["CASH", "CARD"]);
  });

  it("refuses empty entries and paid sales", () => {
    expect(makeTender(PaymentMethod.CASH, 0, 100)).toHaveProperty("error");
    expect(makeTender(PaymentMethod.CASH, 100, 0)).toHaveProperty("error");
  });

  it("suggests round amounts and notes above what's due", () => {
    const q = quickCash(17_955);
    expect(q[0]).toBe(18_000);
    expect(q).toContain(20_000);
    expect(q).toContain(50_000);
    expect(q.every((v) => v > 17_955)).toBe(true);
    expect(quickCash(0)).toEqual([]);
  });

  it("types amounts like a till keypad", () => {
    let v = "";
    for (const k of ["1", "2", ".", "5", "0", "9"] as const) v = typeAmount(v, k);
    expect(v).toBe("12.50");
    expect(typeAmount("", ".")).toBe("0.");
    expect(typeAmount("0", "7")).toBe("7");
    expect(typeAmount("", "00")).toBe("0");
    expect(typeAmount("12", "back")).toBe("1");
  });
});
