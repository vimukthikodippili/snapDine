"use client";

import {
  ErrorCode,
  SOCKET_EVENTS,
  type BusinessSettings,
  type CounterQr,
  type PosReport,
  type PosReportRange,
  type CashMovementRequest,
  type CloseShiftRequest,
  type OpenShiftRequest,
  type PinStatus,
  type PosCatalog,
  type PosConfig,
  type PosOrderView,
  type PosPayRequest,
  type PosPayResult,
  type PosProduct,
  type PosReceipt,
  type PosRefundRequest,
  type RegisterView,
  type ShiftView,
  type UpdateBusinessSettingsRequest,
  type UpsertPosOrderRequest,
  type UpsertRegisterRequest,
  type ZReport,
} from "@snapdine/types";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useCallback } from "react";
import { ApiError } from "@/lib/api-client";
import { useAuth } from "@/lib/auth/auth-context";
import { useRealtimeEvent } from "@/lib/realtime/realtime-provider";

// Module 11 data layer: one root key, so a sale refreshes every register screen.
export const POS_KEY = ["pos"] as const;
export const posKeys = {
  config: [...POS_KEY, "config"] as const,
  catalog: [...POS_KEY, "catalog"] as const,
  shift: [...POS_KEY, "shift"] as const,
  shifts: [...POS_KEY, "shifts"] as const,
  report: (id: string) => [...POS_KEY, "report", id] as const,
  orders: (view: string, q = "") => [...POS_KEY, "orders", view, q] as const,
  business: [...POS_KEY, "business"] as const,
  registers: [...POS_KEY, "registers"] as const,
  pin: [...POS_KEY, "pin"] as const,
  counterQr: [...POS_KEY, "counter-qr"] as const,
  salesReport: (range: string, orderType: string, cashierId: string) =>
    [...POS_KEY, "sales-report", range, orderType, cashierId] as const,
};

const retry = (count: number, error: unknown) =>
  !(error instanceof ApiError && error.status >= 400 && error.status < 500) && count < 2;

/** The register's approval-needed errors (open the PIN pad instead of a toast). */
export const needsPin = (error: unknown) =>
  error instanceof ApiError &&
  (error.code === ErrorCode.DISCOUNT_APPROVAL_REQUIRED || error.code === ErrorCode.MANAGER_PIN_REQUIRED);
export const pinRejected = (error: unknown) =>
  error instanceof ApiError && (error.code === ErrorCode.PIN_INVALID || error.code === ErrorCode.PIN_LOCKED);

export function usePosConfig() {
  const { authFetch } = useAuth();
  return useQuery({
    queryKey: posKeys.config,
    queryFn: () => authFetch<PosConfig>("/pos/config"),
    staleTime: 60_000,
    retry,
  });
}

export function usePosCatalog() {
  const { authFetch } = useAuth();
  const queryClient = useQueryClient();
  // Stock and availability change as other tills and the kitchen work.
  const refresh = useCallback(
    () => void queryClient.invalidateQueries({ queryKey: posKeys.catalog }),
    [queryClient],
  );
  useRealtimeEvent(SOCKET_EVENTS.MENU_ITEM_UPDATED, refresh);
  useRealtimeEvent(SOCKET_EVENTS.POS_ORDER_PAID, refresh);
  return useQuery({
    queryKey: posKeys.catalog,
    queryFn: () => authFetch<PosCatalog>("/pos/products"),
    staleTime: 60_000,
    retry,
  });
}

export function useCurrentShift() {
  const { authFetch } = useAuth();
  return useQuery({
    queryKey: posKeys.shift,
    queryFn: () => authFetch<ShiftView | null>("/pos/shifts/current"),
    staleTime: 15_000,
    retry,
  });
}

export function useShifts() {
  const { authFetch } = useAuth();
  return useQuery({
    queryKey: posKeys.shifts,
    queryFn: () => authFetch<ShiftView[]>("/pos/shifts"),
    retry,
  });
}

export function useZReport(shiftId: string | null) {
  const { authFetch } = useAuth();
  return useQuery({
    queryKey: posKeys.report(shiftId ?? ""),
    queryFn: () => authFetch<ZReport>(`/pos/shifts/${shiftId}/report`),
    enabled: !!shiftId,
    retry,
  });
}

export function usePosOrders(view: "open" | "held" | "pending" | "today" | "shift", q = "", enabled = true) {
  const { authFetch } = useAuth();
  const queryClient = useQueryClient();
  const refresh = useCallback(
    () => void queryClient.invalidateQueries({ queryKey: [...POS_KEY, "orders"] }),
    [queryClient],
  );
  useRealtimeEvent(SOCKET_EVENTS.POS_ORDER_PAID, refresh);
  useRealtimeEvent(SOCKET_EVENTS.ORDER_STATUS_CHANGED, refresh);
  // Module 11 (B2): phone orders arriving / paid / lapsing at the counter.
  useRealtimeEvent(SOCKET_EVENTS.POS_PENDING_ORDER, refresh);
  useRealtimeEvent(SOCKET_EVENTS.POS_PENDING_RESOLVED, refresh);
  return useQuery({
    queryKey: posKeys.orders(view, q),
    queryFn: () =>
      authFetch<PosOrderView[]>(`/pos/orders?view=${view}${q ? `&q=${encodeURIComponent(q)}` : ""}`),
    enabled,
    staleTime: 10_000,
    retry,
  });
}

/** Every register write. Callers decide what to toast (errors carry a code). */
export function usePosApi() {
  const { authFetch } = useAuth();
  const queryClient = useQueryClient();
  const invalidate = () => queryClient.invalidateQueries({ queryKey: POS_KEY });

  return {
    invalidate,
    lookupBarcode: (code: string) =>
      authFetch<PosProduct>(`/pos/products/by-barcode/${encodeURIComponent(code)}`),
    saveOrder: (body: UpsertPosOrderRequest, orderId?: string | null) =>
      authFetch<PosOrderView>(orderId ? `/pos/orders/${orderId}` : "/pos/orders", {
        method: orderId ? "PUT" : "POST",
        body,
      }),
    hold: async (orderId: string, label: string | null) => {
      const res = await authFetch<PosOrderView>(`/pos/orders/${orderId}/hold`, { method: "POST", body: { label } });
      void invalidate();
      return res;
    },
    recall: (orderId: string) => authFetch<PosOrderView>(`/pos/orders/${orderId}/recall`, { method: "POST" }),
    void: async (orderId: string, reason: string) => {
      const res = await authFetch<PosOrderView>(`/pos/orders/${orderId}/void`, { method: "POST", body: { reason } });
      void invalidate();
      return res;
    },
    pay: async (orderId: string, body: PosPayRequest) => {
      const res = await authFetch<PosPayResult>(`/pos/orders/${orderId}/pay`, { method: "POST", body });
      void invalidate();
      return res;
    },
    collect: async (orderId: string) => {
      const res = await authFetch<PosOrderView>(`/pos/orders/${orderId}/collect`, { method: "POST" });
      void invalidate();
      return res;
    },
    refund: async (orderId: string, body: PosRefundRequest) => {
      const res = await authFetch<PosOrderView>(`/pos/orders/${orderId}/refund`, { method: "POST", body });
      void invalidate();
      return res;
    },
    receipt: (orderId: string, copy = false) =>
      authFetch<PosReceipt>(`/pos/orders/${orderId}/receipt${copy ? "?copy=true" : ""}`),
  };
}

export function useShiftActions() {
  const { authFetch } = useAuth();
  const queryClient = useQueryClient();
  const done = () => void queryClient.invalidateQueries({ queryKey: POS_KEY });
  const open = useMutation({
    mutationFn: (body: OpenShiftRequest) => authFetch<ShiftView>("/pos/shifts/open", { method: "POST", body }),
    onSuccess: done,
  });
  const move = useMutation({
    mutationFn: (body: CashMovementRequest) => authFetch<ShiftView>("/pos/cash-movements", { method: "POST", body }),
    onSuccess: done,
  });
  const close = useMutation({
    mutationFn: ({ id, ...body }: CloseShiftRequest & { id: string }) =>
      authFetch<ZReport>(`/pos/shifts/${id}/close`, { method: "POST", body }),
    onSuccess: done,
  });
  return { open, move, close };
}

// --- Admin: business settings & registers ---------------------------------------------

export function useBusinessSettings() {
  const { authFetch } = useAuth();
  return useQuery({
    queryKey: posKeys.business,
    queryFn: () => authFetch<BusinessSettings>("/admin/pos/business"),
    retry,
  });
}

export function useRegisters() {
  const { authFetch } = useAuth();
  return useQuery({
    queryKey: posKeys.registers,
    queryFn: () => authFetch<RegisterView[]>("/admin/pos/registers"),
    retry,
  });
}

export function usePinStatus() {
  const { authFetch } = useAuth();
  return useQuery({
    queryKey: posKeys.pin,
    queryFn: () => authFetch<PinStatus>("/me/pin"),
    retry,
  });
}

export function useBusinessActions() {
  const { authFetch } = useAuth();
  const queryClient = useQueryClient();
  const done = () => {
    void queryClient.invalidateQueries({ queryKey: POS_KEY });
    // The admin chrome hides Tables / Kitchen from these flags.
    void queryClient.invalidateQueries({ queryKey: ["my-restaurant"] });
  };
  return {
    update: useMutation({
      mutationFn: (body: UpdateBusinessSettingsRequest) =>
        authFetch<BusinessSettings>("/admin/pos/business", { method: "PATCH", body }),
      onSuccess: done,
    }),
    rotateBoard: useMutation({
      mutationFn: () => authFetch<BusinessSettings>("/admin/pos/business/board", { method: "POST" }),
      onSuccess: done,
    }),
    saveRegister: useMutation({
      mutationFn: ({ id, ...body }: UpsertRegisterRequest & { id?: string }) =>
        authFetch<RegisterView[]>(id ? `/admin/pos/registers/${id}` : "/admin/pos/registers", {
          method: id ? "PUT" : "POST",
          body,
        }),
      onSuccess: done,
    }),
    setPin: useMutation({
      mutationFn: (body: { password: string; pin: string }) => authFetch<void>("/me/pin", { method: "PUT", body }),
      onSuccess: done,
    }),
  };
}

/** Owner's counter-sales report; refreshes as sales land. */
export function usePosReport(range: PosReportRange, orderType = "", cashierId = "") {
  const { authFetch } = useAuth();
  const queryClient = useQueryClient();
  const refresh = useCallback(
    () => void queryClient.invalidateQueries({ queryKey: [...POS_KEY, "sales-report"] }),
    [queryClient],
  );
  useRealtimeEvent(SOCKET_EVENTS.POS_ORDER_PAID, refresh);
  const params = new URLSearchParams({ range });
  if (orderType) params.set("orderType", orderType);
  if (cashierId) params.set("cashierId", cashierId);
  return useQuery({
    queryKey: posKeys.salesReport(range, orderType, cashierId),
    queryFn: () => authFetch<PosReport>(`/admin/reports/pos?${params}`),
    placeholderData: (previous) => previous,
    staleTime: 30_000,
    retry,
  });
}

/** The printable "order & pay at the counter" QR (owner settings). */
export function useCounterQr(enabled: boolean) {
  const { authFetch } = useAuth();
  return useQuery({
    queryKey: posKeys.counterQr,
    queryFn: () => authFetch<CounterQr>("/admin/pos/business/counter-qr"),
    enabled,
    // Each call signs a fresh (equally valid) token; one per visit is plenty.
    staleTime: Infinity,
    retry,
  });
}
