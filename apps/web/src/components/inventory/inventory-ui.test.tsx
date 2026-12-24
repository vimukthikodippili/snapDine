import {
  ErrorCode,
  InventoryUnit,
  NotificationKind,
  StockLevel,
  type InventoryItemView,
  type NotificationList,
} from "@snapdine/types";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { createContext, useContext, useState } from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { GuestCart } from "@/components/guest/guest-cart";
import { DishCard } from "@/components/menu/dish-card";
import { NotificationBell } from "@/components/staff/notification-bell";
import { ApiError } from "@/lib/api-client";
import type { Cart } from "@/lib/menu/cart";
import type { PublicMenuItem } from "@/lib/menu/public-menu";
import { RealtimeProvider } from "@/lib/realtime/realtime-provider";
import { createFakeSocket, type FakeSocket } from "@/test/fake-socket";
import { StockActionSheet } from "./stock-action-sheet";

const mocks = vi.hoisted(() => ({
  socket: null as FakeSocket | null,
  authFetch: vi.fn(),
  guestFetch: vi.fn(),
  useGuest: (() => ({})) as () => unknown,
}));

vi.mock("@/lib/socket-client", () => ({ createRealtimeSocket: () => mocks.socket }));
vi.mock("@/lib/auth/auth-context", () => ({
  useAuth: () => ({ status: "authenticated", authFetch: mocks.authFetch, user: { isOwner: true } }),
}));
vi.mock("@/lib/guest/guest-context", () => ({ useGuest: () => mocks.useGuest() }));
vi.mock("next/navigation", () => ({ useRouter: () => ({ push: vi.fn(), replace: vi.fn() }) }));

const client = () => new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } });

const dish = (over: Partial<PublicMenuItem>): PublicMenuItem => ({
  id: "m1",
  name: "Tiramisu",
  description: null,
  price: "220.00",
  photoUrl: null,
  isVegetarian: true,
  allergens: [],
  ...over,
});

beforeEach(() => {
  mocks.socket = createFakeSocket();
  mocks.authFetch.mockReset();
  mocks.guestFetch.mockReset();
});

describe("dish card stock states", () => {
  it("nudges with “Only N left” and stops at that many", () => {
    const onQuickAdd = vi.fn();
    render(
      <ul>
        <DishCard item={dish({ portionsLeft: 2 })} currency="INR" quantity={2} onOpen={vi.fn()} onQuickAdd={onQuickAdd} />
      </ul>,
    );
    expect(screen.getByText("Only 2 left")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /Add another Tiramisu/ })).toBeDisabled();
  });

  it("greys out a sold-out dish with no way to add it", () => {
    render(
      <ul>
        <DishCard item={dish({ soldOut: true })} currency="INR" quantity={0} onOpen={vi.fn()} onQuickAdd={vi.fn()} />
      </ul>,
    );
    expect(screen.getByText("Sold out")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /Add Tiramisu/ })).toBeNull();
  });
});

// --- Guest cart: a 409 keeps the cart and explains what to change -----------------------

const CartContext = createContext<{ cart: Cart; setCart: (c: Cart) => void } | null>(null);
function GuestHarness({ initial }: { initial: Cart }) {
  const [cart, setCart] = useState<Cart>(initial);
  return (
    <QueryClientProvider client={client()}>
      <CartContext.Provider value={{ cart, setCart }}>
        <GuestCart />
      </CartContext.Provider>
    </QueryClientProvider>
  );
}

function useHarnessGuest() {
  return { ...useContext(CartContext)!, base: "/order/r1", guestFetch: mocks.guestFetch };
}

describe("guest cart when stock runs short", () => {
  it("keeps the cart, says how many are left, and fixes it in one tap", async () => {
    mocks.useGuest = useHarnessGuest;
    mocks.guestFetch.mockRejectedValue(
      new ApiError({
        status: 409,
        code: ErrorCode.INSUFFICIENT_STOCK,
        message: "Sorry, only 2 Tiramisu left.",
        details: [{ field: "items", menuItemId: "m1", name: "Tiramisu", available: 2, message: "Sorry, only 2 Tiramisu left." }],
      }),
    );
    render(
      <GuestHarness
        initial={[
          { key: "m1", menuItemId: "m1", name: "Tiramisu", price: "220.00", quantity: 4, notes: "" },
          { key: "m2", menuItemId: "m2", name: "Soup", price: "150.00", quantity: 1, notes: "" },
        ]}
      />,
    );
    fireEvent.click(screen.getByRole("button", { name: /Place order/ }));

    expect(await screen.findByText("Sorry, only 2 left")).toBeInTheDocument();
    // Nothing was thrown away, but sending is blocked until it's fixed.
    expect(screen.getByText("Soup")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /Place order/ })).toBeDisabled();

    fireEvent.click(screen.getByRole("button", { name: "Set to 2" }));
    expect(screen.queryByText("Sorry, only 2 left")).toBeNull();
    expect(screen.getByRole("group", { name: "Tiramisu quantity" }).textContent).toContain("2");
    expect(screen.getByRole("button", { name: /Place order/ })).toBeEnabled();
    expect(screen.getByRole("button", { name: "One more Tiramisu" })).toBeDisabled();
  });
});

// --- Kitchen waste quick-pick ---------------------------------------------------------------

const stockItem: InventoryItemView = {
  id: "inv1",
  name: "Chicken",
  type: "INGREDIENT" as InventoryItemView["type"],
  unit: InventoryUnit.KG,
  category: null,
  currentQty: "3.000",
  reorderLevel: "2.000",
  criticalLevel: "1.000",
  reorderToQty: null,
  costPerUnit: "300.0000",
  level: StockLevel.IN_STOCK,
  supplier: null,
  usedInCount: 2,
  updatedAt: "2026-12-24T10:00:00.000Z",
};

describe("log waste in two taps", () => {
  it("picks a reason, steps the amount and posts it to the kitchen endpoint", async () => {
    mocks.authFetch.mockResolvedValue({ items: [], portionDishes: [] });
    const onClose = vi.fn();
    render(
      <QueryClientProvider client={client()}>
        <StockActionSheet item={stockItem} action="waste" scope="kitchen" orderId="o1" onClose={onClose} />
      </QueryClientProvider>,
    );
    const submit = screen.getByRole("button", { name: /Log waste/ });
    expect(submit).toBeDisabled(); // a reason is required

    fireEvent.click(screen.getByRole("button", { name: "Dropped" }));
    fireEvent.click(screen.getByRole("button", { name: /More \(\+0\.5 kg\)/ })); // 0.5 → 1
    expect(screen.getByText("Stock after: 2 kg")).toBeInTheDocument();
    fireEvent.click(submit);

    await waitFor(() =>
      expect(mocks.authFetch).toHaveBeenCalledWith("/kitchen/stock/items/inv1/waste", {
        method: "POST",
        body: { qty: "1", reason: "DROPPED", note: undefined, orderId: "o1" },
      }),
    );
    await waitFor(() => expect(onClose).toHaveBeenCalled());
  });

  it("won't let the kitchen waste more than is on the shelf", () => {
    render(
      <QueryClientProvider client={client()}>
        <StockActionSheet item={stockItem} action="waste" scope="kitchen" onClose={vi.fn()} />
      </QueryClientProvider>,
    );
    fireEvent.click(screen.getByRole("button", { name: "Spoiled" }));
    fireEvent.change(screen.getByLabelText("Quantity in kg"), { target: { value: "5" } });
    expect(screen.getByText(/more than the 3 kg in stock/)).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /Log waste/ })).toBeDisabled();
  });
});

// --- Notification bell ------------------------------------------------------------------------

const note = (id: string, readAt: string | null, level = StockLevel.LOW) => ({
  id,
  kind: NotificationKind.STOCK_LOW,
  payload: { itemId: "inv1", name: "Chicken", level, currentQty: "1.500", unit: InventoryUnit.KG },
  readAt,
  createdAt: new Date().toISOString(),
});

describe("notification bell", () => {
  it("counts unread, updates live, and marks everything read", async () => {
    const list: NotificationList = { items: [note("n1", null)], unread: 1 };
    mocks.authFetch.mockImplementation(async (path: string) => {
      if (path === "/notifications") return list;
      if (path === "/notifications/read-all") return { items: list.items.map((i) => ({ ...i, readAt: "x" })), unread: 0 };
      return {};
    });
    render(
      <QueryClientProvider client={client()}>
        <RealtimeProvider getToken={async () => "t"} enabled>
          <NotificationBell />
        </RealtimeProvider>
      </QueryClientProvider>,
    );
    const bell = await screen.findByRole("button", { name: "1 unread notification" });

    act(() => {
      mocks.socket!.serverEmit("notification.created", { userId: "u1", notification: note("n2", null, StockLevel.OUT) });
    });
    expect(await screen.findByRole("button", { name: "2 unread notifications" })).toBe(bell);

    fireEvent.click(bell);
    const panel = await screen.findByRole("dialog");
    expect(within(panel).getByText("Chicken has run out")).toBeInTheDocument();
    fireEvent.click(within(panel).getByRole("button", { name: /Mark all read/ }));
    await waitFor(() => expect(mocks.authFetch).toHaveBeenCalledWith("/notifications/read-all", { method: "POST" }));
    expect(await screen.findByRole("button", { name: "Notifications" })).toBeInTheDocument();
  });
});
