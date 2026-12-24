import { OrderStatus, type KitchenTicket } from "@snapdine/types";
import { useSyncExternalStore } from "react";

// --- Server-corrected clock ------------------------------------------------------
// Kitchen tablets and guest phones have unreliable clocks. Every timer is
// computed in *server* time: offset = serverTime − device time, measured
// whenever the server tells us its time (queue fetch, cook-time events).

export function clockOffset(serverTimeIso: string, deviceNow = Date.now()): number {
  return Date.parse(serverTimeIso) - deviceNow;
}

/** Milliseconds until `targetIso`, in server time (negative = overdue). */
export function remainingMs(targetIso: string, offset: number, deviceNow = Date.now()): number {
  return Date.parse(targetIso) - (deviceNow + offset);
}

/** "12:00", "8:05", "1:02:10" — for both countdowns and elapsed timers. */
export function formatClock(ms: number): string {
  const total = Math.max(0, Math.floor(Math.abs(ms) / 1000));
  const h = Math.floor(total / 3600);
  const m = Math.floor((total % 3600) / 60);
  const s = total % 60;
  const pad = (n: number) => String(n).padStart(2, "0");
  return h ? `${h}:${pad(m)}:${pad(s)}` : `${m}:${pad(s)}`;
}

// One shared 1-second ticker for every timer on the board.
const listeners = new Set<() => void>();
let timer: ReturnType<typeof setInterval> | null = null;
let tick = Date.now();
function subscribe(listener: () => void) {
  listeners.add(listener);
  if (!timer) {
    // Fresh reading on (re)start; React re-renders if it moved since render.
    tick = Date.now();
    timer = setInterval(() => {
      tick = Date.now();
      listeners.forEach((l) => l());
    }, 1000);
  }
  return () => {
    listeners.delete(listener);
    if (!listeners.size && timer) {
      clearInterval(timer);
      timer = null;
    }
  };
}
/** Device time, updated every second. */
export function useSecondTicker(): number {
  return useSyncExternalStore(subscribe, () => tick, () => tick);
}

/**
 * Countdown to `estimatedReadyAt` (spec: drives the guest countdown in
 * Module 6). Correct regardless of the device clock thanks to `serverTime`.
 */
export function useCountdown(estimatedReadyAt: string | null, offset: number) {
  const now = useSecondTicker();
  if (!estimatedReadyAt) return null;
  const ms = remainingMs(estimatedReadyAt, offset, now);
  return { ms, overdue: ms < 0, label: formatClock(ms) };
}

// --- Ticket urgency ------------------------------------------------------------------

export type Urgency = "ok" | "warn" | "late";

const MIN = 60_000;

/**
 * How worried the pass should be about a ticket, at server time `serverNow`:
 *  • New     — waiting to be accepted: < 2 min ok, < 5 min warn, else late.
 *  • Cooking — share of the estimate used: < 70% ok, < 100% warn, else late.
 *  • Ready   — waiting for pickup: < 3 min ok, < 6 min warn, else late.
 */
export function ticketUrgency(ticket: KitchenTicket, serverNow: number): Urgency {
  const since = (iso: string | null) => (iso ? serverNow - Date.parse(iso) : 0);
  switch (ticket.status) {
    case OrderStatus.PLACED: {
      const waited = since(ticket.createdAt);
      return waited < 2 * MIN ? "ok" : waited < 5 * MIN ? "warn" : "late";
    }
    case OrderStatus.ACCEPTED:
    case OrderStatus.PREPARING: {
      if (!ticket.estimatedReadyAt || !ticket.acceptedAt) return "ok";
      const total = Date.parse(ticket.estimatedReadyAt) - Date.parse(ticket.acceptedAt);
      const used = total > 0 ? since(ticket.acceptedAt) / total : 1;
      return used < 0.7 ? "ok" : used < 1 ? "warn" : "late";
    }
    case OrderStatus.READY: {
      const waited = since(ticket.readyAt ?? ticket.statusChangedAt);
      return waited < 3 * MIN ? "ok" : waited < 6 * MIN ? "warn" : "late";
    }
    default:
      return "ok";
  }
}

const URGENCY_RANK: Record<Urgency, number> = { late: 0, warn: 1, ok: 2 };

/** Board order: overdue cooking first, then oldest first. */
export function sortTickets(tickets: KitchenTicket[], serverNow: number): KitchenTicket[] {
  return [...tickets].sort((a, b) => {
    const cooking = (t: KitchenTicket) => t.status === OrderStatus.PREPARING || t.status === OrderStatus.ACCEPTED;
    if (cooking(a) && cooking(b)) {
      const byUrgency = URGENCY_RANK[ticketUrgency(a, serverNow)] - URGENCY_RANK[ticketUrgency(b, serverNow)];
      if (byUrgency) return byUrgency;
    }
    return Date.parse(a.createdAt) - Date.parse(b.createdAt);
  });
}
