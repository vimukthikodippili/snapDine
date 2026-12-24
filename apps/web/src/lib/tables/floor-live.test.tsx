import { TableStatus, type FloorTable, type TableStatusChangedEvent } from "@snapdine/types";
import { FloorPlanGrid } from "@snapdine/ui";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, render, screen } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { RealtimeProvider } from "@/lib/realtime/realtime-provider";
import { createFakeSocket, type FakeSocket } from "@/test/fake-socket";
import { useLiveFloor } from "./use-live-floor";

// --- Fakes ----------------------------------------------------------------------

const mocks = vi.hoisted(() => ({
  socket: null as FakeSocket | null,
  authFetch: vi.fn(),
}));

vi.mock("@/lib/socket-client", () => ({
  createRealtimeSocket: () => mocks.socket,
}));
vi.mock("@/lib/auth/auth-context", () => ({
  useAuth: () => ({ status: "authenticated", authFetch: mocks.authFetch }),
}));

// --- Harness ---------------------------------------------------------------------

const T1: FloorTable = {
  id: "t1",
  label: "T1",
  capacity: 4,
  section: null,
  sortOrder: 0,
  status: TableStatus.OCCUPIED,
  statusChangedAt: new Date(Date.now() - 5 * 60_000).toISOString(),
  qrIssuedAt: null,
  assignedWaiter: { id: "w1", name: "Wendy Waiter" },
  activeOrderCount: 0,
  billSettled: false,
  openCall: null,
};

const orderedEvent = (changedAt = new Date().toISOString()): TableStatusChangedEvent => ({
  restaurantId: "r1",
  tableId: "t1",
  status: TableStatus.ORDERED,
  previousStatus: TableStatus.OCCUPIED,
  changedAt,
  isOverride: false,
  actor: { type: "SYSTEM" },
});

// The same composition every staff floor uses: live hook + shared grid.
function LiveFloor() {
  const { tables, recentlyChanged } = useLiveFloor();
  return <FloorPlanGrid tables={tables} highlightIds={recentlyChanged} />;
}

function renderFloor() {
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={queryClient}>
      <RealtimeProvider getToken={async () => "staff-token"} enabled>
        <LiveFloor />
      </RealtimeProvider>
    </QueryClientProvider>,
  );
}

beforeEach(() => {
  mocks.socket = createFakeSocket();
  mocks.authFetch.mockReset().mockResolvedValue([T1]);
});

// --- Tests ---------------------------------------------------------------------------

describe("live floor (another staff member's screen)", () => {
  it("shows ORDERED within 2 seconds of the server event, without refetching", async () => {
    renderFloor();
    await screen.findByRole("button", { name: /Table T1, Occupied/ });
    expect(mocks.authFetch).toHaveBeenCalledTimes(1);

    const sentAt = Date.now();
    act(() => mocks.socket!.serverEmit("table.status_changed", orderedEvent()));

    const tile = await screen.findByRole(
      "button",
      { name: /Table T1, Ordered/ },
      { timeout: 2000 },
    );
    expect(Date.now() - sentAt).toBeLessThan(2000);
    expect(tile).toHaveAttribute("data-status", "ORDERED");
    // Flashes so staff notice, and is announced for screen readers.
    expect(tile.className).toContain("animate-status-flash");
    expect(screen.getByText("Table T1 is now Ordered.")).toBeInTheDocument();
    // Pushed, not polled: still exactly one fetch.
    expect(mocks.authFetch).toHaveBeenCalledTimes(1);
  });

  it("ignores an out-of-order event older than what the tile shows", async () => {
    renderFloor();
    await screen.findByRole("button", { name: /Table T1, Occupied/ });

    const stale = new Date(Date.parse(T1.statusChangedAt) - 60_000).toISOString();
    act(() => mocks.socket!.serverEmit("table.status_changed", orderedEvent(stale)));

    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(screen.getByRole("button", { name: /Table T1, Occupied/ })).toBeInTheDocument();
  });

  it("resyncs from the API after a reconnect (events missed while offline)", async () => {
    renderFloor();
    await screen.findByRole("button", { name: /Table T1/ });
    mocks.authFetch.mockResolvedValue([{ ...T1, status: TableStatus.NEEDS_BILL }]);

    act(() => {
      mocks.socket!.fire("disconnect");
      mocks.socket!.connect();
    });

    await screen.findByRole("button", { name: /Table T1, Needs bill/ });
    expect(mocks.authFetch).toHaveBeenCalledTimes(2);
  });
});
