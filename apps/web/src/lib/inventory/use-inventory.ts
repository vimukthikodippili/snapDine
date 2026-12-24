"use client";

import {
  ErrorCode,
  SOCKET_EVENTS,
  type InventoryItemDetail,
  type InventoryOverview,
  type InventoryReport,
  type InventoryReportRange,
  type KitchenStockView,
  type MenuItemTracking,
  type ShoppingList,
  type SupplierView,
} from "@snapdine/types";
import { toast } from "@snapdine/ui";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useEffect, useRef } from "react";
import { ApiError, errorMessage, type RequestOptions } from "@/lib/api-client";
import { useAuth } from "@/lib/auth/auth-context";
import { useRealtimeEvent } from "@/lib/realtime/realtime-provider";

// Module 10 data layer. Every inventory query lives under one root key, so
// a socket event or a mutation refreshes the whole feature in one call.
export const INVENTORY_KEY = ["inventory"] as const;
export const inventoryKeys = {
  overview: [...INVENTORY_KEY, "overview"] as const,
  item: (id: string) => [...INVENTORY_KEY, "item", id] as const,
  suppliers: [...INVENTORY_KEY, "suppliers"] as const,
  shopping: [...INVENTORY_KEY, "shopping-list"] as const,
  report: (range: InventoryReportRange) => [...INVENTORY_KEY, "report", range] as const,
  kitchen: [...INVENTORY_KEY, "kitchen"] as const,
  tracking: (menuItemId: string) => [...INVENTORY_KEY, "tracking", menuItemId] as const,
};

/** The plan doesn't include inventory: screens show the upgrade card. */
export const isPlanLocked = (error: unknown) =>
  error instanceof ApiError && error.code === ErrorCode.PLAN_UPGRADE_REQUIRED;

// Don't hammer the API when the feature is locked or the item is gone.
const retry = (count: number, error: unknown) =>
  !(error instanceof ApiError && error.status >= 400 && error.status < 500) && count < 2;

/** Stock changes anywhere (kitchen, another manager, an order) refresh open screens. */
function useInventoryLive() {
  const queryClient = useQueryClient();
  const timer = useRef<ReturnType<typeof setTimeout>>();
  const refresh = () => {
    clearTimeout(timer.current);
    timer.current = setTimeout(() => void queryClient.invalidateQueries({ queryKey: INVENTORY_KEY }), 400);
  };
  useRealtimeEvent(SOCKET_EVENTS.INVENTORY_ITEM_CHANGED, refresh);
  useRealtimeEvent(SOCKET_EVENTS.INVENTORY_LOW_STOCK, refresh);
  useRealtimeEvent(SOCKET_EVENTS.INVENTORY_RESTOCKED, refresh);
  useEffect(() => () => clearTimeout(timer.current), []);
}

export function useInventoryOverview({ enabled = true }: { enabled?: boolean } = {}) {
  const { authFetch } = useAuth();
  useInventoryLive();
  return useQuery({
    queryKey: inventoryKeys.overview,
    queryFn: () => authFetch<InventoryOverview>("/admin/inventory"),
    staleTime: 30_000,
    retry,
    enabled,
  });
}

export function useInventoryItem(id: string | null) {
  const { authFetch } = useAuth();
  return useQuery({
    queryKey: inventoryKeys.item(id ?? ""),
    queryFn: () => authFetch<InventoryItemDetail>(`/admin/inventory/items/${id}`),
    enabled: !!id,
    retry,
  });
}

export function useSuppliers({ enabled = true }: { enabled?: boolean } = {}) {
  const { authFetch } = useAuth();
  return useQuery({
    queryKey: inventoryKeys.suppliers,
    queryFn: () => authFetch<SupplierView[]>("/admin/inventory/suppliers"),
    staleTime: 60_000,
    retry,
    enabled,
  });
}

export function useShoppingList({ enabled = true }: { enabled?: boolean } = {}) {
  const { authFetch } = useAuth();
  return useQuery({
    queryKey: inventoryKeys.shopping,
    queryFn: () => authFetch<ShoppingList>("/admin/inventory/shopping-list"),
    retry,
    enabled,
  });
}

export function useInventoryReport(range: InventoryReportRange) {
  const { authFetch } = useAuth();
  return useQuery({
    queryKey: inventoryKeys.report(range),
    queryFn: () => authFetch<InventoryReport>(`/admin/inventory/reports?range=${range}`),
    staleTime: 60_000,
    retry,
  });
}

export function useKitchenStock() {
  const { authFetch } = useAuth();
  useInventoryLive();
  return useQuery({
    queryKey: inventoryKeys.kitchen,
    queryFn: () => authFetch<KitchenStockView>("/kitchen/stock"),
    staleTime: 15_000,
    retry,
  });
}

export function useMenuTracking(menuItemId: string | null) {
  const { authFetch } = useAuth();
  return useQuery({
    queryKey: inventoryKeys.tracking(menuItemId ?? ""),
    queryFn: () => authFetch<MenuItemTracking>(`/admin/menu/items/${menuItemId}/tracking`),
    enabled: !!menuItemId,
    retry,
  });
}

export interface InventoryCall {
  path: string;
  method: NonNullable<RequestOptions["method"]>;
  body?: unknown;
  /** Toast on success; omit for silent calls. */
  success?: string;
}

/**
 * One mutation runner for every inventory write: friendly success toast,
 * the API's own message on failure (it already says what to fix), and a
 * refresh of everything inventory-related — including the menu, whose
 * dishes may have just sold out or come back.
 */
export function useInventoryAction<T = unknown>({ onSuccess }: { onSuccess?: (result: T) => void } = {}) {
  const { authFetch } = useAuth();
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (call: InventoryCall) => authFetch<T>(call.path, { method: call.method, body: call.body }),
    onSuccess: (result, call) => {
      if (call.success) toast.success(call.success);
      void queryClient.invalidateQueries({ queryKey: INVENTORY_KEY });
      void queryClient.invalidateQueries({ queryKey: ["admin-menu"] });
      onSuccess?.(result);
    },
    onError: (error) => toast.error("That didn't work", { description: errorMessage(error) }),
  });
}
