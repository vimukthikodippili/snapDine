import {
  TableStatus,
  type FloorTable,
  type TableStatusChangedEvent,
  type WaiterAssignedEvent,
} from "@snapdine/types";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, render, screen, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { RealtimeProvider } from "@/lib/realtime/realtime-provider";
import { createFakeSocket, type FakeSocket } from "@/test/fake-socket";
import { AttentionBell } from "./waiter-chrome";
import { attentionFor, WaiterProvider } from "./waiter-provider";

const mocks = vi.hoisted(() => ({
  socket: null as FakeSocket | null,
  authFetch: vi.fn(),
}));

vi.mock("@/lib/socket-client", () => ({ createRealtimeSocket: () => mocks.socket }));
vi.mock("@/lib/auth/auth-context", () => ({
  useAuth: () => ({ status: "authenticated", authFetch: mocks.authFetch, user: { id: "me" } }),
}));
vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: vi.fn(), replace: vi.fn() }),
  usePathname: () => "/waiter/tables",
}));

const minutesAgo = (m: number) => new Date(Date.now() - m * 60_000).toISOString();
const table = (id: string, status: TableStatus, waiter: string | null, age = 5): FloorTable => ({
  id,
  label: id.toUpperCase(),
  capacity: 4,
  section: null,
  sortOrder: 0,
  status,
  statusChangedAt: minutesAgo(age),
  qrIssuedAt: null,
  assignedWaiter: waiter ? { id: waiter, name: waiter } : null,
  activeOrderCount: 0,
  billSettled: false,
  openCall: null,
});

describe("attentionFor", () => {
  it("counts only my tables with food waiting or a bill request, food first", () => {
    const tables = [
      table("t1", TableStatus.NEEDS_BILL, "me", 9),
      table("t2", TableStatus.READY_TO_SERVE, "me", 1),
      table("t3", TableStatus.READY_TO_SERVE, "someone-else"),
      table("t4", TableStatus.OCCUPIED, "me"),
      table("t5", TableStatus.ORDERED, "me"),
    ];
    const { mine, attention } = attentionFor(tables, "me");
    expect(mine.map((t) => t.id)).toEqual(["t1", "t2", "t4", "t5"]);
    expect(attention.map((t) => t.id)).toEqual(["t2", "t1"]);
  });
});

describe("waiter attention badge (live)", () => {
  beforeEach(() => {
    mocks.socket = createFakeSocket();
    mocks.authFetch.mockReset().mockImplementation(async (path: string) => {
      if (path === "/staff/tables") {
        return [table("t1", TableStatus.ORDERED, "me"), table("t2", TableStatus.OCCUPIED, null)];
      }
      if (path === "/waiter/shift") return { onShift: true, startedAt: minutesAgo(60) };
      return {};
    });
  });

  function renderBell() {
    const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    return render(
      <QueryClientProvider client={queryClient}>
        <RealtimeProvider getToken={async () => "waiter-token"} enabled>
          <WaiterProvider>
            <AttentionBell />
          </WaiterProvider>
        </RealtimeProvider>
      </QueryClientProvider>,
    );
  }

  const statusEvent = (tableId: string, status: TableStatus, previousStatus: TableStatus): TableStatusChangedEvent => ({
    restaurantId: "r1",
    tableId,
    status,
    previousStatus,
    changedAt: new Date().toISOString(),
    isOverride: false,
    actor: { type: "SYSTEM" },
  });

  it("counts up when my table's food is ready and when a table is handed to me", async () => {
    renderBell();
    await screen.findByRole("button", { name: "No tables need you" });

    act(() =>
      mocks.socket!.serverEmit(
        "table.status_changed",
        statusEvent("t1", TableStatus.READY_TO_SERVE, TableStatus.ORDERED),
      ),
    );
    await screen.findByRole("button", { name: "1 table needs you" });

    // Someone else's table needing attention doesn't count…
    act(() =>
      mocks.socket!.serverEmit("table.status_changed", statusEvent("t2", TableStatus.NEEDS_BILL, TableStatus.OCCUPIED)),
    );
    await new Promise((r) => setTimeout(r, 20));
    expect(screen.getByRole("button", { name: "1 table needs you" })).toBeInTheDocument();

    // …until it's handed to me.
    const handed: WaiterAssignedEvent = {
      restaurantId: "r1",
      tableId: "t2",
      tableLabel: "T2",
      waiterId: "me",
      waiterName: "Me",
      previousWaiterId: null,
      reason: "SHIFT_ENDED",
    };
    act(() => mocks.socket!.serverEmit("waiter.assigned", handed));
    await waitFor(() => expect(screen.getByRole("button", { name: "2 tables need you" })).toBeInTheDocument());
    expect(document.title).toMatch(/^\(2\)/);
    // Pushed, not polled.
    expect(mocks.authFetch.mock.calls.filter(([p]) => p === "/staff/tables")).toHaveLength(1);
  });
});
