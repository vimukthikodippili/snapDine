import type { GatewayCheckout, RazorpayVerifyRequest } from "@snapdine/types";

const SCRIPT_URL = "https://checkout.razorpay.com/v1/checkout.js";

interface RazorpaySuccess {
  razorpay_payment_id: string;
  razorpay_order_id: string;
  razorpay_signature: string;
}
interface RazorpayInstance {
  open(): void;
  on(event: "payment.failed", handler: (response: { error?: { description?: string } }) => void): void;
}
type RazorpayCtor = new (options: Record<string, unknown>) => RazorpayInstance;

declare global {
  interface Window {
    Razorpay?: RazorpayCtor;
  }
}

/** The guest closed Checkout without paying — nothing was charged. */
export class PaymentCancelledError extends Error {
  constructor(public readonly lastFailure: string | null = null) {
    super(lastFailure ?? "Payment cancelled");
  }
}

let loading: Promise<RazorpayCtor> | null = null;

/** Loads Checkout.js once per page (only when someone actually pays). */
export function loadRazorpay(): Promise<RazorpayCtor> {
  if (typeof window === "undefined") return Promise.reject(new Error("Razorpay needs a browser"));
  if (window.Razorpay) return Promise.resolve(window.Razorpay);
  loading ??= new Promise<RazorpayCtor>((resolve, reject) => {
    const script = document.createElement("script");
    script.src = SCRIPT_URL;
    script.async = true;
    script.onload = () => (window.Razorpay ? resolve(window.Razorpay) : reject(new Error("Razorpay failed to load")));
    script.onerror = () => {
      loading = null;
      reject(new Error("Couldn’t load the payment window. Check your connection and try again."));
    };
    document.head.appendChild(script);
  });
  return loading;
}

/**
 * Opens Razorpay Checkout (UPI, cards, netbanking, wallets) and resolves with
 * what our API needs to verify the payment. Rejects with PaymentCancelledError
 * when the guest closes the window (after any failed attempts inside it).
 */
export async function payWithRazorpay(
  checkout: Extract<GatewayCheckout, { provider: "RAZORPAY" }>,
  opts: { name: string; description: string; email?: string; color?: string },
): Promise<RazorpayVerifyRequest> {
  const Razorpay = await loadRazorpay();
  return new Promise((resolve, reject) => {
    let lastFailure: string | null = null;
    const rzp = new Razorpay({
      key: checkout.keyId,
      amount: checkout.amount,
      currency: checkout.currency,
      order_id: checkout.orderId,
      name: opts.name,
      description: opts.description,
      prefill: opts.email ? { email: opts.email } : {},
      theme: { color: opts.color ?? "#d03d11" },
      retry: { enabled: true },
      handler: (response: RazorpaySuccess) =>
        resolve({
          razorpayOrderId: response.razorpay_order_id,
          razorpayPaymentId: response.razorpay_payment_id,
          razorpaySignature: response.razorpay_signature,
        }),
      modal: { ondismiss: () => reject(new PaymentCancelledError(lastFailure)), confirm_close: true },
    });
    // A failed attempt keeps the window open for another try; remember why.
    rzp.on("payment.failed", (response) => {
      lastFailure = response.error?.description ?? "Your payment didn’t go through.";
    });
    rzp.open();
  });
}

interface RazorpaySubscriptionSuccess {
  razorpay_payment_id: string;
  razorpay_subscription_id: string;
  razorpay_signature: string;
}

/**
 * Module 9: opens Razorpay Checkout for a SnapDine subscription so the owner
 * authorises the recurring mandate (card / UPI AutoPay). Resolves with the
 * proof our API verifies; rejects with PaymentCancelledError on close.
 */
export async function authorizeRazorpaySubscription(
  checkout: { keyId: string; subscriptionId: string },
  opts: { name: string; description: string; email?: string; color?: string },
): Promise<{ subscriptionId: string; paymentId: string; signature: string }> {
  const Razorpay = await loadRazorpay();
  return new Promise((resolve, reject) => {
    let lastFailure: string | null = null;
    const rzp = new Razorpay({
      key: checkout.keyId,
      subscription_id: checkout.subscriptionId,
      name: opts.name,
      description: opts.description,
      prefill: opts.email ? { email: opts.email } : {},
      theme: { color: opts.color ?? "#d03d11" },
      handler: (response: RazorpaySubscriptionSuccess) =>
        resolve({
          subscriptionId: response.razorpay_subscription_id,
          paymentId: response.razorpay_payment_id,
          signature: response.razorpay_signature,
        }),
      modal: { ondismiss: () => reject(new PaymentCancelledError(lastFailure)), confirm_close: true },
    });
    rzp.on("payment.failed", (response) => {
      lastFailure = response.error?.description ?? "The authorisation didn’t go through.";
    });
    rzp.open();
  });
}
