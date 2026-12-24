"use client";

import {
  ErrorCode,
  SOCKET_EVENTS,
  type CreatedOrder,
  type EarningsRange,
  type ManualOrderItem,
  type ManualPaymentRequest,
  type ManualPaymentResult,
  type ManualTipRequest,
  type OrderStatusChangedEvent,
  type ShiftChangedEvent,
  type ShiftState,
  type TableBill,
  type WaiterEarnings,
} from "@snapdine/types";
import { toast } from "@snapdine/ui";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { ApiError, errorMessage } from "@/lib/api-client";
import { useAuth } from "@/lib/auth/auth-context";
import { useRealtimeEvent } from "@/lib/realtime/realtime-provider";

export const SHIFT_KEY = ["waiter-shift"] as const;
export const billKey = (tableId: string | null) => ["table-bill", tableId] as const;
export const earningsKey = (range: EarningsRange) => ["waiter-earnings", range] as const;

// --- Shift -------------------------------------------------------------------------------

export function useShift() {
  const { authFetch, user } = useAuth();
  const queryClient = useQueryClient();
  const shift = useQuery({
    queryKey: SHIFT_KEY,
    queryFn: () => authFetch<ShiftState>("/waiter/shift"),
  });

  // Clocked in/out on another device: stay in step.
  useRealtimeEvent<ShiftChangedEvent>(SOCKET_EVENTS.SHIFT_CHANGED, (event) => {
    if (event.userId === user?.id) {
      queryClient.setQueryData<ShiftState>(SHIFT_KEY, { onShift: event.onShift, startedAt: event.startedAt });
    }
  });

  const toggle = useMutation({
    mutationFn: (start: boolean) =>
      authFetch<ShiftState>(start ? "/waiter/shift/start" : "/waiter/shift/end", { method: "POST" }),
    onSuccess: (state) => {
      queryClient.setQueryData(SHIFT_KEY, state);
      toast.success(state.onShift ? "You're on shift" : "Shift ended", {
        description: state.onShift
          ? "New tables will be shared with you."
          : "Your open tables were handed to a colleague on shift.",
      });
    },
    onError: (error) => {
      // Already in the state we asked for (another tab): just resync.
      if (
        error instanceof ApiError &&
        (error.code === ErrorCode.SHIFT_ALREADY_OPEN || error.code === ErrorCode.SHIFT_NOT_OPEN)
      ) {
        void queryClient.invalidateQueries({ queryKey: SHIFT_KEY });
        return;
      }
      toast.error("Couldn't change your shift", { description: errorMessage(error) });
    },
  });

  return { shift, onShift: shift.data?.onShift ?? false, startedAt: shift.data?.startedAt ?? null, toggle };
}

// --- Orders --------------------------------------------------------------------------------

export function useManualOrder() {
  const { authFetch } = useAuth();
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (body: { tableId: string; items: ManualOrderItem[] }) =>
      authFetch<CreatedOrder>("/waiter/orders/manual", { method: "POST", body }),
    onSuccess: (_order, { tableId }) => {
      void queryClient.invalidateQueries({ queryKey: ["table-orders", tableId] });
      void queryClient.invalidateQueries({ queryKey: billKey(tableId) });
    },
  });
}

export function useServeOrder() {
  const { authFetch } = useAuth();
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ orderId }: { orderId: string; tableId: string | null; tableLabel?: string }) =>
      authFetch<{ id: string }>(`/waiter/orders/${orderId}/serve`, { method: "POST" }),
    onSuccess: (_r, { tableId, tableLabel }) => {
      void queryClient.invalidateQueries({ queryKey: ["table-orders", tableId] });
      void queryClient.invalidateQueries({ queryKey: billKey(tableId) });
      toast.success(tableLabel ? `Served at ${tableLabel}` : "Marked served");
    },
    onError: (error, { tableId }) => {
      void queryClient.invalidateQueries({ queryKey: ["table-orders", tableId] });
      toast.error("Couldn't mark it served", { description: errorMessage(error) });
    },
  });
}

// --- Bill & payment ------------------------------------------------------------------------

export function useTableBill(tableId: string | null) {
  const { authFetch } = useAuth();
  const queryClient = useQueryClient();
  // Kitchen progress / serving changes what's payable: keep the bill fresh.
  useRealtimeEvent<OrderStatusChangedEvent>(SOCKET_EVENTS.ORDER_STATUS_CHANGED, (event) => {
    if (tableId && event.tableId === tableId) void queryClient.invalidateQueries({ queryKey: billKey(tableId) });
  });
  return useQuery({
    queryKey: billKey(tableId),
    queryFn: () => authFetch<TableBill>(`/waiter/tables/${tableId}/bill`),
    enabled: !!tableId,
  });
}

export function usePayTable() {
  const { authFetch } = useAuth();
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (body: ManualPaymentRequest) =>
      authFetch<ManualPaymentResult>("/waiter/payments/manual", { method: "POST", body }),
    onSuccess: (result) => {
      void queryClient.invalidateQueries({ queryKey: billKey(result.tableId) });
      void queryClient.invalidateQueries({ queryKey: ["table-orders", result.tableId] });
      void queryClient.invalidateQueries({ queryKey: ["waiter-earnings"] });
    },
  });
}

// --- Earnings & tips -------------------------------------------------------------------------

export function useEarnings(range: EarningsRange) {
  const { authFetch } = useAuth();
  return useQuery({
    queryKey: earningsKey(range),
    queryFn: () => authFetch<WaiterEarnings>(`/waiter/earnings?range=${range}`),
  });
}

export function useLogTip() {
  const { authFetch } = useAuth();
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (body: ManualTipRequest) => authFetch("/waiter/tips/manual", { method: "POST", body }),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ["waiter-earnings"] });
      toast.success("Tip logged", { description: "It's in your earnings." });
    },
    onError: (error) => toast.error("Couldn't log the tip", { description: errorMessage(error) }),
  });
}

// --- Table calls (Module 6) --------------------------------------------------------------

export function useAcknowledgeCall() {
  const { authFetch } = useAuth();
  return useMutation({
    mutationFn: (callId: string) => authFetch(`/waiter/table-calls/${callId}/acknowledge`, { method: "POST" }),
    onSuccess: () => toast.success("The guest knows you’re on the way"),
    onError: (error) => toast.error("Couldn’t answer the call", { description: errorMessage(error) }),
  });
}

export function useResolveCall() {
  const { authFetch } = useAuth();
  return useMutation({
    mutationFn: (callId: string) => authFetch(`/waiter/table-calls/${callId}/resolve`, { method: "POST" }),
    onError: (error) => toast.error("Couldn’t close the call", { description: errorMessage(error) }),
  });
}
