import { OrderStatus } from "@snapdine/types";
import { describe, expect, it } from "vitest";
import { timeLeft, matchesPending } from "@/components/pos/pending-orders-sheet";
import type { PosOrderView } from "@snapdine/types";
import { minutesLeft, stepFor } from "./counter-order";

describe("counter order — what the customer sees", () => {
  it("waiting to pay: shows the code and token", () => {
    const s = stepFor({ status: OrderStatus.PENDING_PAYMENT, paid: false, pickupToken: 12 });
    expect(s).toMatchObject({ tone: "waiting", showCode: true, live: true });
    expect(s.detail).toContain("#12");
  });

  it("cooking before payment still needs the code; after payment it doesn't", () => {
    expect(stepFor({ status: OrderStatus.PREPARING, paid: false, pickupToken: 3 }).showCode).toBe(true);
    expect(stepFor({ status: OrderStatus.PREPARING, paid: true, pickupToken: 3 })).toMatchObject({ showCode: false, title: "Paid — being prepared" });
  });

  it("ready, done and lapsed", () => {
    expect(stepFor({ status: OrderStatus.READY, paid: true, pickupToken: 3 }).tone).toBe("ready");
    expect(stepFor({ status: OrderStatus.BILLED, paid: true, pickupToken: 3 })).toMatchObject({ tone: "done", live: false });
    expect(stepFor({ status: OrderStatus.EXPIRED, paid: false, pickupToken: null })).toMatchObject({ tone: "stopped", live: false });
    expect(stepFor({ status: OrderStatus.CANCELLED, paid: false, pickupToken: null }).title).toMatch(/cancelled/i);
  });

  it("counts the time to pay on the server's clock, not the phone's", () => {
    const server = "2026-12-24T10:00:00.000Z";
    const expires = "2026-12-24T10:15:00.000Z";
    // The phone's clock is an hour off; only the time since the response counts.
    const phoneNow = Date.parse("2026-12-24T11:00:00Z");
    expect(minutesLeft(expires, server, phoneNow, phoneNow)).toBe(15);
    expect(minutesLeft(expires, server, phoneNow + 5 * 60_000, phoneNow)).toBe(10);
    expect(minutesLeft(expires, server, phoneNow + 20 * 60_000, phoneNow)).toBe(0);
    expect(minutesLeft(null, server, phoneNow, phoneNow)).toBeNull();
  });
});

describe("register Pending tab", () => {
  const order = { counterCode: "K7QD", pickupToken: 12, customerName: "Asha" } as PosOrderView;

  it("finds an order by code prefix, token or name", () => {
    expect(matchesPending(order, "k7")).toBe(true);
    expect(matchesPending(order, "12")).toBe(true);
    expect(matchesPending(order, "ash")).toBe(true);
    expect(matchesPending(order, "ZZZZ")).toBe(false);
    expect(matchesPending(order, "")).toBe(true);
  });

  it("warns when an order is about to lapse", () => {
    const now = Date.parse("2026-12-24T10:00:00Z");
    expect(timeLeft("2026-12-24T10:10:00Z", now)).toEqual({ label: "10 min left", urgent: false });
    expect(timeLeft("2026-12-24T10:02:00Z", now)).toEqual({ label: "2 min left", urgent: true });
    expect(timeLeft("2026-12-24T09:59:00Z", now)?.label).toBe("Lapsing…");
    expect(timeLeft(null, now)).toBeNull();
  });
});
