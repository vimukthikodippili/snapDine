import { PaymentProvider, PaymentShareKind, PaymentStatus, type ReceiptView } from "@snapdine/types";
import { render, screen, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { payLabel, shareProgress } from "@/components/guest/guest-checkout";
import { isEmail } from "@/components/guest/receipt-card";
import { ReceiptDocument } from "@/components/payments/receipt-document";
import { PaymentCancelledError, payWithRazorpay } from "./razorpay";

const CHECKOUT = { provider: PaymentProvider.RAZORPAY, keyId: "rzp_test_abc", orderId: "order_123", amount: 22578, currency: "INR" } as const;

interface CheckoutOptions {
  key: string;
  order_id: string;
  prefill: { email?: string };
  handler: (response: { razorpay_order_id: string; razorpay_payment_id: string; razorpay_signature: string }) => void;
  modal: { ondismiss: () => void };
}

/** Stands in for Checkout.js: records the options and lets a test play the guest. */
class FakeRazorpay {
  static last: FakeRazorpay | null = null;
  failed: ((response: { error?: { description?: string } }) => void) | null = null;
  opened = false;
  constructor(public readonly options: CheckoutOptions) {
    FakeRazorpay.last = this;
  }
  on(_event: string, handler: (response: { error?: { description?: string } }) => void) {
    this.failed = handler;
  }
  open() {
    this.opened = true;
  }
}

const opened = async () => {
  await vi.waitFor(() => expect(FakeRazorpay.last?.opened).toBe(true));
  return FakeRazorpay.last!;
};

describe("Razorpay checkout", () => {
  beforeEach(() => {
    FakeRazorpay.last = null;
    window.Razorpay = FakeRazorpay as never;
  });
  afterEach(() => {
    delete window.Razorpay;
  });

  it("opens Checkout for our order and returns what the API verifies", async () => {
    const paying = payWithRazorpay(CHECKOUT, { name: "Demo Bistro", description: "Table 4", email: "a@b.co" });
    const rzp = await opened();
    expect(rzp.options).toMatchObject({
      key: "rzp_test_abc",
      order_id: "order_123",
      amount: 22578,
      currency: "INR",
      name: "Demo Bistro",
      prefill: { email: "a@b.co" },
    });
    rzp.options.handler({ razorpay_order_id: "order_123", razorpay_payment_id: "pay_9", razorpay_signature: "f".repeat(64) });
    await expect(paying).resolves.toEqual({
      razorpayOrderId: "order_123",
      razorpayPaymentId: "pay_9",
      razorpaySignature: "f".repeat(64),
    });
  });

  it("closing the window is a cancellation, not an error", async () => {
    const paying = payWithRazorpay(CHECKOUT, { name: "Demo Bistro", description: "Table 4" });
    const rzp = await opened();
    expect(rzp.options.prefill).toEqual({});
    rzp.options.modal.ondismiss();
    const error = await paying.catch((e) => e);
    expect(error).toBeInstanceOf(PaymentCancelledError);
    expect(error.lastFailure).toBeNull();
  });

  it("remembers why an attempt failed so the guest can retry with context", async () => {
    const paying = payWithRazorpay(CHECKOUT, { name: "Demo Bistro", description: "Table 4" });
    const rzp = await opened();
    rzp.failed!({ error: { description: "Your bank declined this payment." } });
    rzp.options.modal.ondismiss();
    const error = await paying.catch((e) => e);
    expect(error).toBeInstanceOf(PaymentCancelledError);
    expect(error.lastFailure).toBe("Your bank declined this payment.");
  });
});

describe("checkout copy", () => {
  it("says who is still to pay", () => {
    expect(shareProgress(2, 3)).toBe("2 of 3 paid · waiting for 1");
    expect(shareProgress(0, 4)).toBe("0 of 4 paid · waiting for 4");
    expect(shareProgress(3, 3)).toBe("All 3 shares paid");
  });

  it("walks the Pay button through each stage", () => {
    expect(payLabel("idle", false, "₹225.78")).toBe("Pay ₹225.78");
    expect(payLabel("opening", false, "₹225.78")).toMatch(/Preparing/);
    expect(payLabel("paying", false, "₹225.78")).toMatch(/Complete the payment/);
    expect(payLabel("confirming", false, "₹225.78")).toBe("Confirming…");
    expect(payLabel("confirming", true, "₹225.78")).toBe("Still confirming with your bank…");
  });

  it.each([
    ["guest@example.com", true],
    ["  guest@example.com ", true],
    ["guest@example", false],
    ["guest example.com", false],
    ["", false],
    [`${"a".repeat(250)}@b.co`, false],
  ])("validates receipt email %j", (value, ok) => {
    expect(isEmail(value)).toBe(ok);
  });
});

const RECEIPT: ReceiptView = {
  paymentId: "p1",
  receiptNumber: "SD-261022-0007",
  issuedAt: "2026-10-22T15:11:00.000Z",
  issuedAtLocal: "22 Oct 2026, 8:41 pm",
  restaurant: { name: "Demo Bistro", address: "12 MG Road, Bengaluru", phone: "+91 80 1234 5678" },
  table: "T4",
  currency: "INR",
  kind: PaymentShareKind.EQUAL_SHARE,
  shareLabel: "Your share · 1 of 3",
  lines: [
    { name: "Paneer Tikka", quantity: 2, unitPrice: "250.00", total: "500.00" },
    { name: "Masala Chai", quantity: 3, unitPrice: "40.00", total: "120.00" },
  ],
  subtotal: "620.00",
  taxLabel: "GST 5%",
  taxAmount: "31.00",
  serviceLabel: null,
  serviceCharge: "0.00",
  billTotal: "651.00",
  amount: "217.00",
  tipAmount: "20.00",
  charged: "237.00",
  refundedAmount: "0.00",
  method: "UPI",
  providerReference: "pay_9",
  status: PaymentStatus.PAID,
};

describe("receipt", () => {
  it("lays out a split share like a till slip", () => {
    render(<ReceiptDocument receipt={RECEIPT} />);
    const slip = screen.getByRole("article", { name: "Receipt SD-261022-0007" });
    const text = slip.textContent!;
    expect(text).toContain("Demo Bistro");
    expect(text).toContain("Table T4");
    expect(text).toContain("2× Paneer Tikka");
    expect(text).toContain("GST 5%");
    expect(text).toContain("Your share · 1 of 3");
    expect(text).toMatch(/Tip.*20\.00/);
    expect(text).toMatch(/Paid.*237\.00/);
    expect(text).toContain("UPI · pay_9");
    expect(within(slip).queryByText(/refunded/)).toBeNull();
    expect(within(slip).queryByText(/Service/)).toBeNull();
  });

  it("shows a refund and skips the share rows for a full payment", () => {
    render(
      <ReceiptDocument
        receipt={{ ...RECEIPT, kind: PaymentShareKind.FULL, shareLabel: null, tipAmount: "0.00", refundedAmount: "651.00", status: PaymentStatus.REFUNDED }}
      />,
    );
    const text = screen.getByRole("article").textContent!;
    expect(text).toMatch(/651\.00 refunded/);
    expect(text).not.toContain("Table total");
    expect(text).not.toMatch(/Tip/);
  });
});
