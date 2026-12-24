import {
  OrderSource,
  OrderStatus,
  type GuestOrder,
  type GuestOrdersResponse,
  type OrderCookTimeSetEvent,
  type OrderStatusChangedEvent,
} from "@snapdine/types";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { MenuBrowser } from "@/components/menu/menu-browser";
import type { StoredGuestSession } from "@/lib/guest-session";
import { GuestProvider } from "@/lib/guest/guest-context";
import { cartTotals, type Cart } from "@/lib/menu/cart";
import type { PublicMenu } from "@/lib/menu/public-menu";
import { RealtimeProvider } from "@/lib/realtime/realtime-provider";
import { createFakeSocket, type FakeSocket } from "@/test/fake-socket";
import { OrderStatusPage } from "./order-status";
import { useState } from "react";

const mocks = vi.hoisted(() => ({
  socket: null as FakeSocket | null,
  apiFetch: vi.fn(),
}));

vi.mock("@/lib/socket-client", () => ({ createRealtimeSocket: () => mocks.socket }));
vi.mock("@/lib/api-client", async (original) => ({
  ...(await original<typeof import("@/lib/api-client")>()),
  apiFetch: mocks.apiFetch,
}));

const SESSION: StoredGuestSession = {
  accessToken: "guest-token",
  expiresAt: new Date(Date.now() + 3_600_000).toISOString(),
  restaurant: { id: "r1", name: "Bistro", slug: "bistro", logoUrl: null },
  table: { id: "t1", label: "T4" },
  qrToken: "qr-1",
};

const now = Date.now();
const ORDER: GuestOrder = {
  id: "o1",
  code: "AB12",
  status: OrderStatus.PLACED,
  source: OrderSource.QR_GUEST,
  mine: true,
  paid: false,
  items: [{ id: "i1", menuItemId: "m1", name: "Margherita", quantity: 2, notes: "Extra crispy", unitPrice: "249.50" }],
  subtotal: "499.00",
  createdAt: new Date(now - 60_000).toISOString(),
  statusChangedAt: new Date(now - 60_000).toISOString(),
  acceptedAt: null,
  readyAt: null,
  servedAt: null,
  cookMinutes: null,
  estimatedReadyAt: null,
  rejectionReason: null,
};

function renderStatus() {
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={queryClient}>
      <RealtimeProvider getToken={async () => SESSION.accessToken} enabled>
        <GuestProvider session={SESSION}>
          <OrderStatusPage />
        </GuestProvider>
      </RealtimeProvider>
    </QueryClientProvider>,
  );
}

const status = (to: OrderStatus, from: OrderStatus, at: number): OrderStatusChangedEvent => ({
  restaurantId: "r1",
  orderId: "o1",
  tableId: "t1",
  status: to,
  previousStatus: from,
  changedAt: new Date(at).toISOString(),
});

const currentStep = () =>
  within(screen.getByRole("list", { name: "Order progress" }))
    .getAllByRole("listitem")
    .find((li) => li.getAttribute("aria-current") === "step")
    ?.textContent?.replace(/ — now/, "");

beforeEach(() => {
  mocks.socket = createFakeSocket();
  mocks.apiFetch.mockReset().mockImplementation(async (path: string) => {
    if (path === "/customer/orders") {
      return { orders: [ORDER], serverTime: new Date().toISOString() } satisfies GuestOrdersResponse;
    }
    if (path === "/customer/reviews/state") return { submitted: false, reviewable: false, dishes: [] };
    if (path === "/customer/bill") return {};
    return null;
  });
});

describe("guest live status", () => {
  it("moves Placed → Preparing (with a 12:00 ring) → Ready from socket events alone", async () => {
    renderStatus();
    await screen.findByRole("article", { name: "Order AB12" });
    expect(currentStep()).toBe("Placed");
    expect(screen.getByText("“Extra crispy”")).toBeInTheDocument();
    const fetches = mocks.apiFetch.mock.calls.filter(([p]) => p === "/customer/orders").length;

    const cook: OrderCookTimeSetEvent = {
      restaurantId: "r1",
      orderId: "o1",
      tableId: "t1",
      cookMinutes: 12,
      estimatedReadyAt: new Date(Date.now() + 12 * 60_000).toISOString(),
      serverTime: new Date().toISOString(),
    };
    act(() => {
      mocks.socket!.serverEmit("order.status_changed", status(OrderStatus.PREPARING, OrderStatus.PLACED, Date.now()));
      mocks.socket!.serverEmit("order.cook_time_set", cook);
    });
    await waitFor(() => expect(currentStep()).toBe("Preparing"));
    expect(screen.getByRole("timer").textContent).toMatch(/1[12]:\d\d/);

    act(() => mocks.socket!.serverEmit("order.status_changed", status(OrderStatus.READY, OrderStatus.PREPARING, Date.now() + 1)));
    await waitFor(() => expect(currentStep()).toBe("Ready"));
    expect(screen.getByText(/Ready! It’s on its way/)).toBeInTheDocument();

    // Pushed, not polled.
    expect(mocks.apiFetch.mock.calls.filter(([p]) => p === "/customer/orders")).toHaveLength(fetches);
  });
});

// --- Menu: scroll-spy + detail sheet -------------------------------------------------

const MENU: PublicMenu = {
  restaurant: { id: "r1", name: "Bistro", logoUrl: null, currency: "INR" },
  categories: [
    {
      id: "c1",
      name: "Pizza",
      items: [
        {
          id: "m1",
          name: "Margherita",
          description: "Tomato, mozzarella, basil",
          price: "249.50",
          photoUrl: null,
          isVegetarian: true,
          allergens: ["gluten", "dairy"],
          rating: { average: 4.6, count: 23 },
        },
      ],
    },
    {
      id: "c2",
      name: "Drinks",
      items: [{ id: "m2", name: "Lime soda", description: null, price: "90", photoUrl: null, isVegetarian: true, allergens: [], rating: null }],
    },
  ],
};

describe("guest menu", () => {
  let observed: Array<{ el: Element; cb: IntersectionObserverCallback }> = [];
  beforeEach(() => {
    observed = [];
    class FakeObserver {
      constructor(private cb: IntersectionObserverCallback) {}
      observe(el: Element) {
        observed.push({ el, cb: this.cb });
      }
      disconnect() {}
      unobserve() {}
      takeRecords() {
        return [];
      }
    }
    vi.stubGlobal("IntersectionObserver", FakeObserver);
    window.scrollTo = vi.fn() as never;
  });

  function Harness() {
    const [cart, setCart] = useState<Cart>([]);
    const { items, totalMinor } = cartTotals(cart);
    return (
      <>
        <MenuBrowser menu={MENU} variant="guest" cart={cart} onCartChange={setCart} />
        <output data-testid="totals">
          {items}:{totalMinor}:{cart.map((l) => l.notes).join("|")}
        </output>
      </>
    );
  }

  it("highlights the category scrolled into view", () => {
    render(<Harness />);
    const tab = (name: string) => screen.getByRole("button", { name });
    expect(tab("Pizza")).toHaveAttribute("aria-current", "true");

    const drinks = observed.find((o) => o.el.id === "cat-c2")!;
    const pizza = observed.find((o) => o.el.id === "cat-c1")!;
    act(() =>
      drinks.cb(
        [
          { target: pizza.el, isIntersecting: false } as unknown as IntersectionObserverEntry,
          { target: drinks.el, isIntersecting: true } as unknown as IntersectionObserverEntry,
        ],
        {} as IntersectionObserver,
      ),
    );
    expect(tab("Drinks")).toHaveAttribute("aria-current", "true");
    expect(tab("Pizza")).not.toHaveAttribute("aria-current");
  });

  it("opens a dish, adds 2 with a note, and quick-adds another", () => {
    render(<Harness />);
    expect(screen.getByText("4.6")).toBeInTheDocument();
    fireEvent.click(screen.getByText("Margherita"));
    const dialog = screen.getByRole("dialog");
    expect(within(dialog).getByText("gluten")).toBeInTheDocument();
    fireEvent.click(within(dialog).getByRole("button", { name: "One more" }));
    fireEvent.change(within(dialog).getByLabelText(/Special instructions/), { target: { value: "less spicy" } });
    fireEvent.click(within(dialog).getByRole("button", { name: /Add to cart · ₹499\.00/ }));
    expect(screen.getByTestId("totals").textContent).toBe("2:49900:less spicy");

    fireEvent.click(screen.getByRole("button", { name: "Add another Margherita (2 in cart)" }));
    expect(screen.getByTestId("totals").textContent).toBe("3:74850:less spicy|");
  });
});
