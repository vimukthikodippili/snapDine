import { PaymentShareKind, type GuestBill } from "@snapdine/types";
import { act, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { callLabel } from "@/components/guest/call-waiter";
import { CountdownRing, cookProgress } from "@/components/guest/countdown-ring";
import { shouldOfferInstall } from "@/components/guest/install-prompt";
import { clockOffset } from "@/lib/kitchen/kitchen-time";
import { addToCart, cartTotals, quantityOf, setQuantity } from "@/lib/menu/cart";
import { equalShares, previewShare } from "./checkout-math";

const SERVER_NOW = Date.parse("2026-10-21T19:00:00.000Z");
const MIN = 60_000;
const at = (ms: number) => new Date(ms).toISOString();

describe("countdown ring", () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  const ring = (offset: number) =>
    render(
      <CountdownRing
        estimatedReadyAt={at(SERVER_NOW + 12 * MIN)}
        acceptedAt={at(SERVER_NOW)}
        cookMinutes={12}
        offset={offset}
      />,
    );

  it.each([
    ["5 minutes fast", 5 * MIN],
    ["5 minutes slow", -5 * MIN],
  ])("shows exactly 12:00 when the phone clock is %s", (_l, skew) => {
    vi.setSystemTime(SERVER_NOW + skew);
    ring(clockOffset(at(SERVER_NOW)));
    expect(screen.getByRole("timer").textContent).toContain("12:00");
    expect(screen.getByRole("progressbar")).toHaveAttribute("aria-valuenow", "0");
  });

  it("ticks down and fills the ring", () => {
    vi.setSystemTime(SERVER_NOW);
    ring(0);
    act(() => vi.advanceTimersByTime(6 * MIN));
    expect(screen.getByRole("timer").textContent).toContain("6:00");
    expect(screen.getByRole("progressbar")).toHaveAttribute("aria-valuenow", "50");
  });

  it("goes calm, not red, when running over", () => {
    vi.setSystemTime(SERVER_NOW + 13 * MIN);
    ring(0);
    expect(screen.getByRole("timer").textContent).toContain("Almost");
    expect(screen.getByText(/Taking a little longer/)).toBeInTheDocument();
    expect(cookProgress({ estimatedReadyAt: at(SERVER_NOW + 12 * MIN), acceptedAt: null, cookMinutes: 12 }, SERVER_NOW + 13 * MIN)).toMatchObject({
      progress: 1,
      overdue: true,
    });
  });
});

describe("split maths (matches the API)", () => {
  it("rounds shares half-up and gives the remainder to the last", () => {
    expect(equalShares(61845, 2)).toEqual({ share: 30923, last: 30922 });
    expect(equalShares(10000, 3)).toEqual({ share: 3333, last: 3334 });
  });

  const bill = (over: Partial<GuestBill>): GuestBill => ({
    table: { id: "t", label: "T1" },
    currency: "INR",
    tippingEnabled: true,
    waiterName: "Wendy",
    taxRatePercent: "5.00",
    serviceChargePercent: "0.00",
    orders: [],
    subtotal: "589.00",
    taxAmount: "29.45",
    serviceCharge: "0.00",
    total: "618.45",
    paidAmount: "0.00",
    balance: "618.45",
    settled: false,
    lockedMode: null,
    split: null,
    myItems: { amount: "261.98", orderIds: ["o1"] },
    myReceipts: [],
    paymentProvider: "TEST" as GuestBill["paymentProvider"],
    ...over,
  });

  it("previews what this phone pays for each mode", () => {
    expect(previewShare(bill({}), PaymentShareKind.FULL, 2)).toBe(61845);
    expect(previewShare(bill({}), PaymentShareKind.EQUAL_SHARE, 2)).toBe(30923);
    expect(previewShare(bill({}), PaymentShareKind.MY_ITEMS, 2)).toBe(26198);
    // Last share of a locked split clears the balance exactly.
    const last = bill({
      balance: "309.22",
      paidAmount: "309.23",
      split: { parts: 2, shareAmount: "309.23", lastShareAmount: "309.22", paidShares: 1 },
    });
    expect(previewShare(last, PaymentShareKind.EQUAL_SHARE, 2)).toBe(30922);
  });
});

describe("cart lines with notes", () => {
  const pizza = { id: "p", name: "Pizza", price: "249.50" };

  it("keeps a dish with notes on its own line and stacks identical ones", () => {
    let cart = setQuantity([], pizza, 1);
    cart = addToCart(cart, pizza, 1, "no olives");
    cart = addToCart(cart, pizza, 2, " no olives ");
    expect(cart).toHaveLength(2);
    expect(cart.find((l) => l.notes === "no olives")!.quantity).toBe(3);
    expect(quantityOf(cart, "p")).toBe(4);
    expect(cartTotals(cart)).toEqual({ items: 4, totalMinor: 4 * 24950 });
  });
});

describe("guest UI rules", () => {
  it("labels the call-waiter button by the call's state", () => {
    expect(callLabel(undefined, null)).toBe("Call waiter");
    expect(callLabel("OPEN" as never, null)).toBe("Calling…");
    expect(callLabel("ACKNOWLEDGED" as never, "Wendy")).toBe("Wendy is on the way");
  });

  it("offers install only after the first order, once, and never inside the app", () => {
    const base = { orderedOnce: true, dismissed: false, standalone: false, canPrompt: true, ios: false };
    expect(shouldOfferInstall(base)).toBe(true);
    expect(shouldOfferInstall({ ...base, orderedOnce: false })).toBe(false);
    expect(shouldOfferInstall({ ...base, dismissed: true })).toBe(false);
    expect(shouldOfferInstall({ ...base, standalone: true })).toBe(false);
    expect(shouldOfferInstall({ ...base, canPrompt: false, ios: true })).toBe(true);
  });
});
