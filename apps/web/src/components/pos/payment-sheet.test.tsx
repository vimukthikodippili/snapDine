import { PaymentMethod, type PosPayResult } from "@snapdine/types";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import type { TenderRow } from "@/lib/pos/tenders";
import { PaymentSheet } from "./payment-sheet";

const paid = (change: string): PosPayResult =>
  ({
    change,
    replayed: false,
    order: { receiptNo: "SD/2026-27/000042", pickupToken: null, lines: [], totals: { total: "179.55" } },
  }) as unknown as PosPayResult;

function setup(total = "179.55", change = "0.00", cashOnly = false) {
  const onPay = vi.fn<(rows: TenderRow[]) => Promise<PosPayResult>>(async () => paid(change));
  render(
    <PaymentSheet
      open
      onOpenChange={() => undefined}
      total={total}
      currency="INR"
      itemCount={3}
      onPay={onPay}
      onPrint={() => undefined}
      onNewSale={() => undefined}
      cashOnly={cashOnly}
    />,
  );
  return { onPay };
}

const key = (k: string) => fireEvent.click(screen.getByRole("button", { name: k }));

describe("payment sheet", () => {
  it("Exact pays the whole bill in cash with no change", async () => {
    const { onPay } = setup();
    fireEvent.click(screen.getByRole("button", { name: /^Exact/ }));
    await waitFor(() => expect(onPay).toHaveBeenCalledTimes(1));
    expect(onPay.mock.calls[0]![0]).toEqual([
      expect.objectContaining({ method: PaymentMethod.CASH, amount: 17_955, tendered: 17_955 }),
    ]);
    expect(await screen.findByText("SD/2026-27/000042")).toBeInTheDocument();
  });

  it("shows change as cash is typed, then the change due once paid", async () => {
    const { onPay } = setup("179.55", "320.45");
    ["5", "0", "0"].forEach(key);
    expect(screen.getByText(/Change ₹320\.45/)).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: /Charge ₹179\.55/ }));
    await waitFor(() => expect(onPay).toHaveBeenCalledTimes(1));
    expect(onPay.mock.calls[0]![0][0]).toMatchObject({ amount: 17_955, tendered: 50_000 });
    expect(await screen.findByText("Change due")).toBeInTheDocument();
    expect(screen.getByText("₹320.45")).toBeInTheDocument();
  });

  it("splits: 400 cash then the rest on card, with a card reference", async () => {
    const { onPay } = setup("1000.00");
    ["4", "0", "0"].forEach(key);
    fireEvent.click(screen.getByRole("button", { name: /Add ₹400\.00 · split/ }));
    expect(onPay).not.toHaveBeenCalled();
    expect(screen.getByRole("list", { name: "Payments so far" })).toHaveTextContent("₹600.00");

    fireEvent.click(screen.getByRole("radio", { name: /Card/ }));
    fireEvent.change(screen.getByLabelText("Payment reference"), { target: { value: "4242" } });
    fireEvent.click(screen.getByRole("button", { name: /Charge ₹600\.00/ }));
    await waitFor(() => expect(onPay).toHaveBeenCalledTimes(1));
    expect(onPay.mock.calls[0]![0]).toEqual([
      expect.objectContaining({ method: PaymentMethod.CASH, amount: 40_000 }),
      expect.objectContaining({ method: PaymentMethod.CARD, amount: 60_000, reference: "4242" }),
    ]);
  });

  it("won't charge a card more than is left", () => {
    const { onPay } = setup("100.00");
    fireEvent.click(screen.getByRole("radio", { name: /Card/ }));
    ["2", "0", "0"].forEach(key);
    fireEvent.click(screen.getByRole("button", { name: /Charge ₹100\.00/ }));
    expect(screen.getByRole("alert")).toHaveTextContent(/can’t be more than/);
    expect(onPay).not.toHaveBeenCalled();
  });

  it("offline: only cash can be chosen, and the sheet says why", () => {
    setup("179.55", "0.00", true);
    expect(screen.getByRole("radio", { name: /Cash/ })).toBeEnabled();
    expect(screen.getByRole("radio", { name: /Card/ })).toBeDisabled();
    expect(screen.getByRole("radio", { name: /UPI/ })).toBeDisabled();
    expect(screen.getByRole("radio", { name: /Other/ })).toBeDisabled();
    expect(screen.getByText(/only cash can be taken/i)).toBeInTheDocument();
  });
});
