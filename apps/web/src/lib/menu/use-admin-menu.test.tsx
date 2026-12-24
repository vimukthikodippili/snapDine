import { MenuTrackingMode, TaxClass, type AdminMenu, type AdminMenuItem } from "@snapdine/types";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, renderHook, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { MENU_KEY, removeItem, upsertItem, useMenuActions } from "./use-admin-menu";

const mocks = vi.hoisted(() => ({ authFetch: vi.fn() }));
vi.mock("@/lib/auth/auth-context", () => ({ useAuth: () => ({ authFetch: mocks.authFetch }) }));
vi.mock("@snapdine/ui", () => ({ toast: { success: vi.fn(), error: vi.fn() } }));

const item = (overrides: Partial<AdminMenuItem>): AdminMenuItem => ({
  id: "i1",
  categoryId: "c1",
  name: "Margherita",
  description: null,
  price: "249.00",
  photoKey: null,
  photoUrl: null,
  isVegetarian: true,
  allergens: [],
  isAvailable: true,
  sortOrder: 0,
  archivedAt: null,
  updatedAt: "2026-10-20T10:00:00.000Z",
  trackingMode: MenuTrackingMode.NONE,
  portionsRemaining: null,
  unavailableReason: null,
  barcode: null,
  sku: null,
  taxClass: TaxClass.STANDARD,
  isRetailProduct: false,
  quickKey: false,
  openPrice: false,
  ...overrides,
});

const menu = (): AdminMenu => ({
  categories: [
    { id: "c1", name: "Mains", sortOrder: 0, isActive: true, items: [item({}), item({ id: "i2", name: "Soup", sortOrder: 1 })] },
    { id: "c2", name: "Drinks", sortOrder: 1, isActive: true, items: [] },
  ],
  uncategorized: [],
});

describe("menu cache helpers", () => {
  it("moves an item to its new category on upsert", () => {
    const next = upsertItem(menu(), item({ categoryId: "c2", sortOrder: 0 }));
    expect(next.categories[0].items.map((i) => i.id)).toEqual(["i2"]);
    expect(next.categories[1].items.map((i) => i.id)).toEqual(["i1"]);
  });

  it("moves uncategorised items and removes archived ones", () => {
    const moved = upsertItem(menu(), item({ categoryId: null }));
    expect(moved.uncategorized.map((i) => i.id)).toEqual(["i1"]);
    expect(removeItem(menu(), "i2").categories[0].items.map((i) => i.id)).toEqual(["i1"]);
  });
});

describe("availability switch", () => {
  let client: QueryClient;
  const wrapper = ({ children }: { children: React.ReactNode }) => (
    <QueryClientProvider client={client}>{children}</QueryClientProvider>
  );

  beforeEach(() => {
    client = new QueryClient({ defaultOptions: { mutations: { retry: false } } });
    client.setQueryData(MENU_KEY, menu());
    mocks.authFetch.mockReset();
  });

  const availability = () =>
    client.getQueryData<AdminMenu>(MENU_KEY)!.categories[0].items.find((i) => i.id === "i1")!.isAvailable;

  it("flips the item instantly, before the server answers", async () => {
    let resolve!: (v: unknown) => void;
    mocks.authFetch.mockReturnValue(new Promise((r) => (resolve = r)));
    const { result } = renderHook(() => useMenuActions(), { wrapper });

    act(() => result.current.setAvailability.mutate({ id: "i1", isAvailable: false }));
    await waitFor(() => expect(availability()).toBe(false));
    expect(mocks.authFetch).toHaveBeenCalledWith("/admin/menu/items/i1/availability", {
      method: "PATCH",
      body: { isAvailable: false },
    });
    resolve(item({ isAvailable: false }));
  });

  it("rolls back if the server refuses", async () => {
    mocks.authFetch.mockRejectedValue(new Error("nope"));
    const { result } = renderHook(() => useMenuActions(), { wrapper });

    act(() => result.current.setAvailability.mutate({ id: "i1", isAvailable: false }));
    await waitFor(() => expect(result.current.setAvailability.isError).toBe(true));
    expect(availability()).toBe(true);
  });
});
