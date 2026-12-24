"use client";

import {
  SOCKET_EVENTS,
  type FloorTable,
  type OrderStatusChangedEvent,
  type TableStatus,
  type TableStatusLogEntry,
} from "@snapdine/types";
import { TABLE_STATUS_META, toast } from "@snapdine/ui";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { ApiError, errorMessage } from "@/lib/api-client";
import { useAuth } from "@/lib/auth/auth-context";
import { useRealtimeEvent } from "@/lib/realtime/realtime-provider";
import { FLOOR_KEY, upsertTable } from "./floor-cache";

export interface TransitionVariables {
  table: FloorTable;
  to: TableStatus;
  /** Manual override (requires reason). */
  override?: boolean;
  reason?: string;
}

export const historyKey = (tableId: string) => ["table-history", tableId] as const;

// Moves a table through the state machine with an optimistic update: the
// tile changes instantly, and rolls back if the server says no. Always sends
// the status the user saw, so acting on a stale screen fails safely with
// TABLE_STATUS_CONFLICT instead of overwriting a colleague's change.
export function useTableTransition() {
  const { authFetch } = useAuth();
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: ({ table, to, override, reason }: TransitionVariables) =>
      authFetch<FloorTable>(
        `/staff/tables/${table.id}/${override ? "override" : "transitions"}`,
        {
          method: "POST",
          body: { to, expectedStatus: table.status, ...(override ? { reason } : {}) },
        },
      ),
    onMutate: async ({ table, to }) => {
      await queryClient.cancelQueries({ queryKey: FLOOR_KEY });
      const previous = queryClient.getQueryData<FloorTable[]>(FLOOR_KEY);
      // Status only: statusChangedAt stays server-authored, so the client
      // clock can never make a genuine server event look "older".
      queryClient.setQueryData<FloorTable[]>(FLOOR_KEY, (tables) =>
        tables?.map((t) => (t.id === table.id ? { ...t, status: to } : t)),
      );
      return { previous };
    },
    onError: (error, { table }, context) => {
      queryClient.setQueryData(FLOOR_KEY, context?.previous);
      if (error instanceof ApiError && error.code === "TABLE_STATUS_CONFLICT") {
        toast.warning(error.message, { description: "The floor has been refreshed." });
        void queryClient.invalidateQueries({ queryKey: FLOOR_KEY });
        return;
      }
      toast.error(`Couldn't update table ${table.label}`, {
        description: errorMessage(error),
      });
    },
    onSuccess: (updated, { override }) => {
      queryClient.setQueryData<FloorTable[]>(FLOOR_KEY, (tables) =>
        upsertTable(tables, updated),
      );
      void queryClient.invalidateQueries({ queryKey: historyKey(updated.id) });
      toast.success(
        `Table ${updated.label} · ${TABLE_STATUS_META[updated.status].label}`,
        override ? { description: "Override recorded in the table history." } : undefined,
      );
    },
  });
}

export function useTableHistory(tableId: string | null) {
  const { authFetch } = useAuth();
  return useQuery({
    queryKey: historyKey(tableId ?? ""),
    queryFn: () =>
      authFetch<TableStatusLogEntry[]>(`/staff/tables/${tableId}/history?limit=15`),
    enabled: !!tableId,
  });
}

export interface OpenOrder {
  id: string;
  status: string;
  totalAmount: string;
  createdAt: string;
  items: Array<{
    id: string;
    quantity: number;
    unitPrice: string;
    notes: string | null;
    menuItem: { name: string };
  }>;
  source?: "QR_GUEST" | "WAITER_MANUAL";
}

export function useTableOrders(tableId: string | null, enabled = true) {
  const { authFetch } = useAuth();
  const queryClient = useQueryClient();
  // Kitchen progress shows up live in the open sheet.
  useRealtimeEvent<OrderStatusChangedEvent>(SOCKET_EVENTS.ORDER_STATUS_CHANGED, (event) => {
    if (event.tableId === tableId) void queryClient.invalidateQueries({ queryKey: ["table-orders", tableId] });
  });
  return useQuery({
    queryKey: ["table-orders", tableId],
    queryFn: () => authFetch<OpenOrder[]>(`/staff/tables/${tableId}/orders`),
    enabled: !!tableId && enabled,
  });
}

export function useUpdateTable() {
  const { authFetch } = useAuth();
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ id, ...body }: { id: string } & Record<string, unknown>) =>
      authFetch<FloorTable>(`/admin/tables/${id}`, { method: "PATCH", body }),
    onSuccess: (table) =>
      queryClient.setQueryData<FloorTable[]>(FLOOR_KEY, (tables) =>
        upsertTable(tables, table),
      ),
    onError: (error) => toast.error("Couldn't save the table", { description: errorMessage(error) }),
  });
}
