import {
  OrderSource,
  OrderStatus,
  type KitchenQueue,
  type KitchenStockView,
  type KitchenTicket,
  type OrderCookTimeSetEvent,
  type OrderStatusChangedEvent,
} from "@snapdine/types";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { RealtimeProvider } from "@/lib/realtime/realtime-provider";
import { createFakeSocket, type FakeSocket } from "@/test/fake-socket";
import { KitchenBoard } from "./kitchen-board";

const mocks = vi.hoisted(() => ({
  socket: null as FakeSocket | null,
  authFetch: vi.fn(),
  push: vi.fn(),
  toast: vi.fn(),
  stock: null as unknown,
}));

vi.mock("next/navigation", () => ({ useRouter: () => ({ push: mocks.push, replace: vi.fn() }) }));
vi.mock("@snapdine/ui", async (importOriginal) => {
  const ui = await importOriginal<typeof import("@snapdine/ui")>();
  const toast = Object.assign(mocks.toast, { success: vi.fn(), error: vi.fn(), warning: vi.fn(), info: vi.fn() });
  return { ...ui, toast };
});

vi.mock("@/lib/socket-client", () => ({ createRealtimeSocket: () => mocks.socket }));
vi.mock("@/lib/auth/auth-context", () => ({
  useAuth: () => ({ status: "authenticated", authFetch: mocks.authFetch }),
}));

const MIN = 60_000;
const now = Date.now();
const at = (ms: number) => new Date(ms).toISOString();

const TICKET: KitchenTicket = {
  id: "o1",
  code: "AB12",
  status: OrderStatus.PLACED,
  table: { id: "t1", label: "T7" },
  items: [
    { id: "i1", menuItemId: "m1", name: "Margherita", quantity: 2, notes: "No basil", isAvailable: true },
  ],
  createdAt: at(now - MIN),
  statusChangedAt: at(now - MIN),
  acceptedAt: null,
  readyAt: null,
  cookMinutes: null,
  estimatedReadyAt: null,
  source: OrderSource.QR_GUEST,
};

const statusEvent = (
  status: OrderStatus,
  previousStatus: OrderStatus,
  changedAt: number,
  extra: Partial<OrderStatusChangedEvent> = {},
): OrderStatusChangedEvent => ({
  restaurantId: "r1",
  orderId: "o1",
  tableId: "t1",
  status,
  previousStatus,
  changedAt: at(changedAt),
  ...extra,
});

function renderBoard() {
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={queryClient}>
      <RealtimeProvider getToken={async () => "kitchen-token"} enabled>
        <KitchenBoard />
      </RealtimeProvider>
    </QueryClientProvider>,
  );
}

const column = (name: RegExp) => screen.getByRole("region", { name });
const ticketIn = (col: RegExp) => within(column(col)).queryByRole("article", { name: /Table T7/ });

beforeEach(() => {
  mocks.socket = createFakeSocket();
  mocks.authFetch.mockReset().mockImplementation(async (path: string) => {
    if (path === "/kitchen/orders") return { tickets: [TICKET], serverTime: at(Date.now()) } satisfies KitchenQueue;
    if (path === "/kitchen/stock") return mocks.stock;
    return {};
  });
  mocks.stock = { items: [], portionDishes: [] } satisfies KitchenStockView;
  mocks.push.mockReset();
  mocks.toast.mockReset();
});

describe("KDS board", () => {
  it("moves a ticket New → Cooking → Ready from socket events alone", async () => {
    renderBoard();
    await screen.findByRole("article", { name: /Table T7, order AB12/ });
    expect(ticketIn(/^New/)).not.toBeNull();
    // Special instructions stand out on the ticket.
    expect(screen.getByText("No basil")).toBeInTheDocument();

    // Another tablet accepts with 12 minutes.
    const cook: OrderCookTimeSetEvent = {
      restaurantId: "r1",
      orderId: "o1",
      tableId: "t1",
      cookMinutes: 12,
      estimatedReadyAt: at(Date.now() + 12 * MIN),
      serverTime: at(Date.now()),
    };
    act(() => {
      mocks.socket!.serverEmit("order.status_changed", statusEvent(OrderStatus.PREPARING, OrderStatus.PLACED, Date.now()));
      mocks.socket!.serverEmit("order.cook_time_set", cook);
    });
    // Cache updates reach the screen on the next tick.
    await waitFor(() => expect(ticketIn(/^New/)).toBeNull());
    const cooking = ticketIn(/^Cooking/)!;
    expect(within(cooking).getByRole("timer").textContent).toMatch(/^1[12]:\d\d left$/);

    act(() =>
      mocks.socket!.serverEmit("order.status_changed", statusEvent(OrderStatus.READY, OrderStatus.PREPARING, Date.now() + 1)),
    );
    await waitFor(() => expect(ticketIn(/^Cooking/)).toBeNull());
    expect(within(ticketIn(/^Ready/)!).getByRole("button", { name: /Recall/ })).toBeInTheDocument();

    // Served from the floor: it leaves the board.
    act(() =>
      mocks.socket!.serverEmit("order.status_changed", statusEvent(OrderStatus.SERVED, OrderStatus.READY, Date.now() + 2)),
    );
    await waitFor(() => expect(screen.queryByRole("article", { name: /Table T7/ })).toBeNull());
    // Pushed, not polled.
    expect(mocks.authFetch.mock.calls.filter(([path]) => path === "/kitchen/orders")).toHaveLength(1);
  });

  it("accepts with the stepper and moves the ticket optimistically", async () => {
    renderBoard();
    const card = await screen.findByRole("article", { name: /Table T7/ });
    fireEvent.click(within(card).getByRole("button", { name: /Accept/ }));
    fireEvent.click(within(card).getByRole("button", { name: "10" }));
    fireEvent.click(within(card).getByRole("button", { name: "1 minute more" }));
    fireEvent.click(within(card).getByRole("button", { name: /Start cooking · 11 min/ }));

    await waitFor(() =>
      expect(mocks.authFetch).toHaveBeenCalledWith("/kitchen/orders/o1/accept", {
        method: "POST",
        body: { cookMinutes: 11 },
      }),
    );
    expect(ticketIn(/^Cooking/)).not.toBeNull();
  });

  it("shows a full-width warning while offline", async () => {
    renderBoard();
    await screen.findByRole("article", { name: /Table T7/ });
    act(() => {
      mocks.socket!.fire("disconnect");
    });
    expect(screen.getByRole("alert").textContent).toMatch(/Offline/);
  });

  it("keeps a strip on top while anything is critical or out (Module 10)", async () => {
    const item = (name: string, level: string, qty: string) => ({
      id: name,
      name,
      type: "INGREDIENT",
      unit: "KG",
      category: null,
      currentQty: qty,
      reorderLevel: "5",
      criticalLevel: "2",
      reorderToQty: null,
      costPerUnit: "100",
      level,
      supplier: null,
      usedInCount: 1,
      updatedAt: at(now),
    });
    mocks.stock = {
      items: [item("Chicken", "OUT", "0"), item("Rice", "CRITICAL", "1.5"), item("Oil", "LOW", "4")],
      portionDishes: [],
    };
    renderBoard();
    const strip = await screen.findByText(/Out: Chicken\. Critical: Rice \(1\.5 kg\)/);
    expect(strip.closest("a")).toHaveAttribute("href", "/kitchen/stock");
    // Low isn't urgent enough to sit on the KDS.
    expect(screen.queryByText(/Oil/)).toBeNull();
  });

  it("offers to log cooked food as waste when a cooking order is cancelled", async () => {
    mocks.authFetch.mockImplementation(async (path: string) => {
      if (path === "/kitchen/orders")
        return { tickets: [{ ...TICKET, status: OrderStatus.PREPARING }], serverTime: at(Date.now()) } satisfies KitchenQueue;
      if (path === "/kitchen/stock") return mocks.stock;
      return {};
    });
    renderBoard();
    await screen.findByRole("article", { name: /Table T7/ });
    act(() => {
      mocks.socket!.serverEmit("order.status_changed", statusEvent(OrderStatus.CANCELLED, OrderStatus.PREPARING, now));
    });
    expect(mocks.toast).toHaveBeenCalledWith(
      "Order AB12 was cancelled",
      expect.objectContaining({ action: expect.objectContaining({ label: "Log as waste" }) }),
    );
    mocks.toast.mock.calls[0][1].action.onClick();
    expect(mocks.push).toHaveBeenCalledWith("/kitchen/stock?order=o1&code=AB12");
  });
});
