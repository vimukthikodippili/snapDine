import { OrderType, PaymentMethod, TaxClass, type PosReceipt } from "@snapdine/types";
import { describe, expect, it } from "vitest";
import { CMD, columns, drawerKick, encodeReceipt, toPrinterText, wrap } from "./escpos";

const receipt = (over: Partial<PosReceipt> = {}): PosReceipt => ({
  copy: false,
  restaurant: { name: "Corner Mart", address: "1 Market Rd, Pune", phone: null, taxId: "29ABCDE1234F1Z5" },
  header: null,
  footer: "Exchanges within 7 days",
  receiptNo: "SD/2026-27/000042",
  offlineRef: null,
  issuedAt: "2026-12-24T10:00:00.000Z",
  cashier: "Ravi",
  register: "Front counter",
  orderType: OrderType.COUNTER,
  pickupToken: null,
  table: null,
  lines: [{ name: "Café au lait", quantity: 2, unitPrice: "90.00", total: "180.00", discount: "0", modifiers: ["Oat milk"], notes: null }],
  totals: {
    subtotal: "180.00",
    lineDiscounts: "0.00",
    billDiscount: "0.00",
    discountTotal: "0.00",
    taxableAmount: "180.00",
    taxAmount: "9.00",
    serviceCharge: "0.00",
    total: "189.00",
    taxInclusive: false,
    taxBreakdown: [{ taxClass: TaxClass.STANDARD, ratePercent: "5", taxable: "180.00", tax: "9.00" }],
  },
  discountReason: null,
  payments: [{ method: PaymentMethod.CASH, amount: "189.00", tendered: "200.00", change: "11.00", reference: null }],
  refunds: [],
  currency: "INR",
  publicUrl: null,
  ...over,
});

const text = (bytes: Uint8Array) => String.fromCharCode(...bytes);
const has = (bytes: Uint8Array, seq: readonly number[]) => {
  outer: for (let i = 0; i <= bytes.length - seq.length; i++) {
    for (let j = 0; j < seq.length; j++) if (bytes[i + j] !== seq[j]) continue outer;
    return true;
  }
  return false;
};

describe("ESC/POS receipt encoder", () => {
  it("starts with init and ends with feed + cut", () => {
    const b = encodeReceipt(receipt(), { paper: 80 });
    expect([...b.slice(0, 2)]).toEqual([...CMD.init]);
    expect([...b.slice(-4)]).toEqual([...CMD.cut]);
  });

  it("only kicks the drawer when asked", () => {
    expect(has(encodeReceipt(receipt(), { paper: 80 }), CMD.drawer)).toBe(false);
    const kicked = encodeReceipt(receipt(), { paper: 80, openDrawer: true });
    expect([...kicked.slice(2, 7)]).toEqual([0x1b, 0x70, 0x00, 0x19, 0xfa]);
    expect([...drawerKick()]).toEqual([...CMD.init, ...CMD.drawer]);
  });

  it("marks reprints as COPY", () => {
    expect(text(encodeReceipt(receipt({ copy: true }), { paper: 80 }))).toContain("*** COPY ***");
    expect(text(encodeReceipt(receipt(), { paper: 80 }))).not.toContain("COPY");
  });

  it("prints only printable ASCII (no mojibake on a code-page printer)", () => {
    const b = encodeReceipt(receipt(), { paper: 58 });
    const printable = [...b].filter((x) => x >= 0x20 || x === 0x0a);
    expect(text(Uint8Array.from(printable))).toContain("Cafe au lait");
    expect([...b].every((x) => x < 0x7f || [0xfa].includes(x))).toBe(true);
  });

  it("keeps every text line within the paper width", () => {
    for (const paper of [58, 80] as const) {
      const width = paper === 58 ? 32 : 48;
      const lines = text(encodeReceipt(receipt({ lines: [{ ...receipt().lines[0]!, name: "An extremely long product name that will not fit on one line at all" }] }), { paper }))
        // Strip ESC/GS command sequences before measuring.
        .replace(/\x1b[\x40]|\x1b[\x61\x45\x64].|\x1d\x21.|\x1d\x56..|\x1b\x70.../g, "")
        .split("\n");
      expect(Math.max(...lines.map((l) => l.length))).toBeLessThanOrEqual(width);
    }
  });

  it("shows the token, change and tax", () => {
    const t = text(encodeReceipt(receipt({ pickupToken: 42 }), { paper: 80 }));
    expect(t).toContain("#42");
    expect(t).toMatch(/Change\s+11\.00/);
    expect(t).toMatch(/Tax 5%\s+9\.00/);
  });
});

describe("receipt text helpers", () => {
  it("spells the rupee sign and folds typography", () => {
    expect(toPrinterText("₹10 – “ok” café…")).toBe('Rs.10 - "ok" cafe...');
  });
  it("aligns label and amount, wrapping long labels", () => {
    expect(columns("Tea", "20.00", 16)).toEqual(["Tea        20.00"]);
    const long = columns("A very long item name here", "20.00", 16);
    expect(long.every((l) => l.length <= 16)).toBe(true);
    expect(long[long.length - 1]!.endsWith("20.00")).toBe(true);
  });
  it("wraps words and splits words longer than a line", () => {
    expect(wrap("abc defgh ij", 5)).toEqual(["abc", "defgh", "ij"]);
    expect(wrap("abcdefghij", 4)).toEqual(["abcd", "efgh", "ij"]);
  });
});
