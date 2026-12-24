import { OrderSource, OrderStatus, type KitchenTicket } from "@snapdine/types";
import { act, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { clampMinutes } from "@/components/kitchen/cook-time-stepper";
import { clockOffset, formatClock, ticketUrgency, useCountdown } from "./kitchen-time";
import { applyCookTime, applyMenuEvent, applyStatusEvent, type QueueState } from "./queue-cache";

const SERVER_NOW = Date.parse("2026-10-20T12:00:00.000Z");
const MIN = 60_000;
const at = (ms: number) => new Date(ms).toISOString();

function ticket(overrides: Partial<KitchenTicket> = {}): KitchenTicket {
  return {
    id: "o1",
    code: "AB12",
    status: OrderStatus.PLACED,
    table: { id: "t1", label: "T1" },
    items: [{ id: "i1", menuItemId: "m1", name: "Margherita", quantity: 2, notes: null, isAvailable: true }],
    createdAt: at(SERVER_NOW),
    statusChangedAt: at(SERVER_NOW),
    acceptedAt: null,
    readyAt: null,
    cookMinutes: null,
    estimatedReadyAt: null,
    source: OrderSource.QR_GUEST,
    ...overrides,
  };
}

describe("useCountdown (skew-corrected)", () => {
  function Countdown({ target, offset }: { target: string; offset: number }) {
    const countdown = useCountdown(target, offset);
    return <output>{countdown?.overdue ? `over ${countdown.label}` : countdown?.label}</output>;
  }

  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  // The server says "ready in 12 minutes"; the device clock is off by ±5 min.
  it.each([
    ["5 minutes fast", +5 * MIN],
    ["5 minutes slow", -5 * MIN],
    ["exact", 0],
  ])("shows 12:00 when the device clock is %s", (_label, skew) => {
    vi.setSystemTime(SERVER_NOW + skew);
    const offset = clockOffset(at(SERVER_NOW)); // measured on receipt
    render(<Countdown target={at(SERVER_NOW + 12 * MIN)} offset={offset} />);
    expect(screen.getByRole("status").textContent).toBe("12:00");
  });

  it("ticks down every second and flips to overdue", () => {
    vi.setSystemTime(SERVER_NOW + 3 * MIN); // device clock 3 min fast
    const offset = clockOffset(at(SERVER_NOW));
    render(<Countdown target={at(SERVER_NOW + 2_000)} offset={offset} />);
    expect(screen.getByRole("status").textContent).toBe("0:02");
    act(() => vi.advanceTimersByTime(1000));
    expect(screen.getByRole("status").textContent).toBe("0:01");
    act(() => vi.advanceTimersByTime(4000));
    expect(screen.getByRole("status").textContent).toBe("over 0:03");
  });

  it("formats hours for very long cooks", () => {
    expect(formatClock(65 * MIN + 10_000)).toBe("1:05:10");
  });
});

describe("ticket urgency", () => {
  it.each([
    [1.9, "ok"],
    [2, "warn"],
    [4.9, "warn"],
    [5, "late"],
  ])("a new ticket waiting %s min is %s", (minutes, expected) => {
    expect(ticketUrgency(ticket(), SERVER_NOW + minutes * MIN)).toBe(expected);
  });

  it.each([
    [6.9, "ok"], // < 70% of a 10 minute estimate
    [7, "warn"],
    [9.9, "warn"],
    [10, "late"],
  ])("a 10-minute cook at %s min is %s", (minutes, expected) => {
    const cooking = ticket({
      status: OrderStatus.PREPARING,
      acceptedAt: at(SERVER_NOW),
      cookMinutes: 10,
      estimatedReadyAt: at(SERVER_NOW + 10 * MIN),
    });
    expect(ticketUrgency(cooking, SERVER_NOW + minutes * MIN)).toBe(expected);
  });
});

describe("cook-time stepper bounds", () => {
  it("clamps to 1–180 minutes", () => {
    expect(clampMinutes(0)).toBe(1);
    expect(clampMinutes(-10)).toBe(1);
    expect(clampMinutes(500)).toBe(180);
    expect(clampMinutes(12.4)).toBe(12);
    expect(clampMinutes(Number.NaN)).toBe(15);
  });
});

describe("queue cache", () => {
  const state = (t = ticket()): QueueState => ({ tickets: [t], offset: 0 });

  it("drops a status event older than what the board shows", () => {
    const s = state(ticket({ status: OrderStatus.PREPARING, statusChangedAt: at(SERVER_NOW) }));
    const stale = applyStatusEvent(s, {
      restaurantId: "r1",
      orderId: "o1",
      tableId: "t1",
      status: OrderStatus.PLACED,
      previousStatus: OrderStatus.PREPARING,
      changedAt: at(SERVER_NOW - 1000),
    });
    expect(stale).toBe(s);
  });

  it("takes a served ticket off the board", () => {
    const next = applyStatusEvent(state(ticket({ status: OrderStatus.READY })), {
      restaurantId: "r1",
      orderId: "o1",
      tableId: "t1",
      status: OrderStatus.SERVED,
      previousStatus: OrderStatus.READY,
      changedAt: at(SERVER_NOW + MIN),
    });
    expect(next.tickets).toHaveLength(0);
  });

  it("re-times a ticket and flags a sold-out dish", () => {
    let s = applyCookTime(state(ticket({ status: OrderStatus.PREPARING })), {
      restaurantId: "r1",
      orderId: "o1",
      tableId: "t1",
      cookMinutes: 20,
      estimatedReadyAt: at(SERVER_NOW + 20 * MIN),
      serverTime: at(SERVER_NOW),
    });
    expect(s.tickets[0]).toMatchObject({ cookMinutes: 20, estimatedReadyAt: at(SERVER_NOW + 20 * MIN) });
    s = applyMenuEvent(s, { restaurantId: "r1", menuItemId: "m1", visible: false, isAvailable: false });
    expect(s.tickets[0]!.items[0]!.isAvailable).toBe(false);
    // Unrelated dish: same object back, no re-render.
    expect(applyMenuEvent(s, { restaurantId: "r1", menuItemId: "zz", visible: false, isAvailable: false })).toBe(s);
  });
});
