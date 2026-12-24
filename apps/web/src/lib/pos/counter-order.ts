import { OrderStatus, type CounterOrderStatus } from "@snapdine/types";

// The customer's side of "order from your phone, pay at the counter".
// Pure helpers: what to say at each step, and where the phone keeps its order.

export type CounterTone = "waiting" | "cooking" | "ready" | "done" | "stopped";

export interface CounterStep {
  tone: CounterTone;
  title: string;
  detail: string;
  /** Still changing → keep polling. */
  live: boolean;
  /** Show the code big (the cashier needs it). */
  showCode: boolean;
}

export function stepFor(o: Pick<CounterOrderStatus, "status" | "paid" | "pickupToken">): CounterStep {
  const token = o.pickupToken !== null ? ` Your token is #${o.pickupToken}.` : "";
  switch (o.status) {
    case OrderStatus.PENDING_PAYMENT:
      return {
        tone: "waiting",
        title: "Pay at the counter",
        detail: "Show this code to the cashier to pay." + token,
        live: true,
        showCode: true,
      };
    case OrderStatus.PLACED:
    case OrderStatus.ACCEPTED:
    case OrderStatus.PREPARING:
      return o.paid
        ? { tone: "cooking", title: "Paid — being prepared", detail: "We’ll call your token when it’s ready." + token, live: true, showCode: false }
        : {
            tone: "cooking",
            title: "Being prepared",
            detail: "Pay at the counter when you collect — show this code." + token,
            live: true,
            showCode: true,
          };
    case OrderStatus.READY:
      return {
        tone: "ready",
        title: "Ready to collect!",
        detail: o.paid ? "Head to the counter." + token : "Pay and collect at the counter — show this code." + token,
        live: true,
        showCode: !o.paid,
      };
    case OrderStatus.SERVED:
    case OrderStatus.BILLED:
      return { tone: "done", title: o.paid ? "All done — enjoy!" : "Collected", detail: "Thanks for ordering.", live: false, showCode: false };
    case OrderStatus.EXPIRED:
      return {
        tone: "stopped",
        title: "This order lapsed",
        detail: "It wasn’t paid in time, so nothing was charged. You can order again.",
        live: false,
        showCode: false,
      };
    default:
      return { tone: "stopped", title: "Order cancelled", detail: "Nothing was charged. You can order again.", live: false, showCode: false };
  }
}

/** Minutes left to pay, or null once it doesn't apply. */
export function minutesLeft(expiresAt: string | null, serverTime: string, now: number, receivedAt: number): number | null {
  if (!expiresAt) return null;
  // Use the server's clock, corrected for time since the response arrived.
  const serverNow = new Date(serverTime).getTime() + (now - receivedAt);
  return Math.max(0, Math.ceil((new Date(expiresAt).getTime() - serverNow) / 60_000));
}

const key = (restaurantId: string) => `snapdine.counter.${restaurantId}`;

/** The phone remembers its open order, so a reload or a closed tab finds it again. */
export function rememberOrder(restaurantId: string, statusToken: string | null) {
  try {
    if (statusToken) localStorage.setItem(key(restaurantId), statusToken);
    else localStorage.removeItem(key(restaurantId));
  } catch {
    // Private mode: the order still shows until the tab closes.
  }
}

export function rememberedOrder(restaurantId: string): string | null {
  try {
    return localStorage.getItem(key(restaurantId));
  } catch {
    return null;
  }
}
