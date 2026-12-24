import { fireEvent, render, screen } from "@testing-library/react";
import { useState } from "react";
import { describe, expect, it } from "vitest";
import { cartTotals, setNotes, setQuantity, toOrderItems, type Cart } from "@/lib/menu/cart";
import type { PublicMenu } from "@/lib/menu/public-menu";
import { fromMinor, toMinor } from "@/lib/money";
import { MenuBrowser } from "./menu-browser";

const MENU: PublicMenu = {
  restaurant: { id: "r1", name: "Bistro", logoUrl: null, currency: "INR" },
  categories: [
    {
      id: "c1",
      name: "Mains",
      items: [
        { id: "m1", name: "Margherita", description: "Tomato, basil", price: "249.50", photoUrl: null, isVegetarian: true, allergens: [] },
        { id: "m2", name: "Pepperoni", description: null, price: "299", photoUrl: null, isVegetarian: false, allergens: ["gluten"] },
      ],
    },
    {
      id: "c2",
      name: "Drinks",
      items: [{ id: "m3", name: "Lime soda", description: null, price: "0.10", photoUrl: null, isVegetarian: true, allergens: [] }],
    },
  ],
};

describe("money", () => {
  it("parses and prints decimal strings exactly", () => {
    expect(toMinor("249.5")).toBe(24950);
    expect(toMinor("1,000")).toBe(100000);
    expect(toMinor("12.345")).toBeNaN();
    expect(fromMinor(24950)).toBe("249.50");
    expect(fromMinor(5)).toBe("0.05");
  });
});

describe("cart", () => {
  const item = MENU.categories[0]!.items[0]!;

  it("adds, increments, clamps and removes lines", () => {
    let cart: Cart = [];
    cart = setQuantity(cart, item, 1);
    cart = setQuantity(cart, item, 3);
    expect(cart).toEqual([expect.objectContaining({ menuItemId: "m1", quantity: 3 })]);
    expect(setQuantity(cart, item, 500)[0]!.quantity).toBe(50);
    expect(setQuantity(cart, item, 0)).toEqual([]);
  });

  it("totals without float drift and sends trimmed notes", () => {
    let cart: Cart = [];
    const soda = MENU.categories[1]!.items[0]!;
    cart = setQuantity(cart, soda, 3); // 3 × 0.10 must be exactly 0.30
    cart = setQuantity(cart, item, 2);
    cart = setNotes(cart, "m1", "  no basil  ");
    expect(cartTotals(cart)).toEqual({ items: 5, totalMinor: 30 + 49900 });
    expect(toOrderItems(cart)).toEqual([
      { menuItemId: "m3", quantity: 3 },
      { menuItemId: "m1", quantity: 2, notes: "no basil" },
    ]);
  });
});

describe("MenuBrowser", () => {
  function Harness() {
    const [cart, setCart] = useState<Cart>([]);
    const { items, totalMinor } = cartTotals(cart);
    return (
      <>
        <MenuBrowser menu={MENU} cart={cart} onCartChange={setCart} />
        <output data-testid="totals">
          {items} · {fromMinor(totalMinor)}
        </output>
      </>
    );
  }

  it("orders with one tap per dish and a stepper after that", () => {
    render(<Harness />);
    fireEvent.click(screen.getByRole("button", { name: "Add Margherita" }));
    fireEvent.click(screen.getByRole("button", { name: "One more Margherita" }));
    fireEvent.click(screen.getByRole("button", { name: "Add Pepperoni" }));
    expect(screen.getByTestId("totals").textContent).toBe("3 · 798.00");
    expect(screen.getByRole("group", { name: "Margherita quantity" }).textContent).toContain("2");

    fireEvent.click(screen.getByRole("button", { name: "Remove Pepperoni" }));
    expect(screen.getByTestId("totals").textContent).toBe("2 · 499.00");
    expect(screen.getByRole("button", { name: "Add Pepperoni" })).toBeInTheDocument();
  });

  it("searches across categories", () => {
    render(<Harness />);
    fireEvent.change(screen.getByPlaceholderText("Search dishes"), { target: { value: "soda" } });
    expect(screen.getByText("Lime soda")).toBeInTheDocument();
    expect(screen.queryByText("Margherita")).toBeNull();
    fireEvent.change(screen.getByPlaceholderText("Search dishes"), { target: { value: "zzz" } });
    expect(screen.getByText(/Nothing matches/)).toBeInTheDocument();
  });

  it("is read-only without a cart (guest menu today)", () => {
    render(<MenuBrowser menu={MENU} />);
    expect(screen.getByText("Margherita")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /Add/ })).toBeNull();
  });
});
