import { fireEvent, render, screen } from "@testing-library/react";
import { useState } from "react";
import { describe, expect, it } from "vitest";
import { parseTip, tipLooksHigh } from "@/lib/guest/checkout-math";
import { TipSelector, resolveTip, type TipChoice } from "./tip-selector";

describe("tip maths", () => {
  it("parses typed tips without turning junk into a silent zero", () => {
    expect(parseTip("")).toEqual({ minor: 0, error: null });
    expect(parseTip(" 49.5 ")).toEqual({ minor: 4950, error: null });
    expect(parseTip("abc").error).toMatch(/amount/);
    expect(parseTip("-5").error).toMatch(/amount/);
    expect(parseTip("1.234").error).toMatch(/amount/);
  });

  it("flags a tip bigger than the bill as a likely typo", () => {
    expect(tipLooksHigh(50_000, 42_000)).toBe(true);
    expect(tipLooksHigh(4_200, 42_000)).toBe(false);
    expect(tipLooksHigh(100, 0)).toBe(false);
  });

  it("resolves a percentage against this phone's share", () => {
    expect(resolveTip({ kind: "percent", value: 10 }, 14_000)).toEqual({ minor: 1_400, error: null });
    expect(resolveTip({ kind: "none" }, 14_000).minor).toBe(0);
  });
});

function Harness({ bill = 14_000 }: { bill?: number }) {
  const [tip, setTip] = useState<TipChoice>({ kind: "none" });
  return <TipSelector value={tip} onChange={setTip} billMinor={bill} currency="INR" waiterName="Meena" />;
}

describe("TipSelector", () => {
  it("is one radio group whose chips show what each percentage adds", () => {
    render(<Harness />);
    const group = screen.getByRole("radiogroup", { name: /add a tip for meena/i });
    const radios = screen.getAllByRole("radio");
    expect(group).toContainElement(radios[0]!);
    expect(radios.map((r) => r.getAttribute("aria-checked"))).toEqual(["true", "false", "false", "false", "false"]);
    // 10% of ₹140.00 = ₹14.00, printed on the chip itself.
    expect(screen.getByRole("radio", { name: /10%/ })).toHaveTextContent("₹14.00");

    fireEvent.click(screen.getByRole("radio", { name: /10%/ }));
    expect(screen.getByRole("radio", { name: /10%/ })).toHaveAttribute("aria-checked", "true");
    expect(screen.getByText(/₹14\.00 goes to Meena/)).toBeInTheDocument();
  });

  it("moves between chips with the arrow keys (roving focus)", () => {
    render(<Harness />);
    const none = screen.getByRole("radio", { name: "None" });
    expect(none).toHaveAttribute("tabindex", "0");
    fireEvent.keyDown(none, { key: "ArrowRight" });
    const five = screen.getByRole("radio", { name: /^5%/ });
    expect(five).toHaveAttribute("aria-checked", "true");
    expect(five).toHaveFocus();
    fireEvent.keyDown(five, { key: "ArrowLeft" });
    fireEvent.keyDown(screen.getByRole("radio", { name: "None" }), { key: "ArrowLeft" });
    expect(screen.getByRole("radio", { name: "Other" })).toHaveAttribute("aria-checked", "true");
  });

  it("validates a typed tip and warns when it is more than the bill", () => {
    render(<Harness bill={4_000} />);
    fireEvent.click(screen.getByRole("radio", { name: "Other" }));
    const input = screen.getByLabelText("Tip amount");

    fireEvent.change(input, { target: { value: "12x" } });
    expect(input).toHaveAttribute("aria-invalid", "true");
    expect(screen.getByText(/enter an amount like/i)).toBeInTheDocument();

    fireEvent.change(input, { target: { value: "500" } });
    expect(input).toHaveAttribute("aria-invalid", "false");
    expect(screen.getByText(/more than your bill/i)).toBeInTheDocument();
  });
});
