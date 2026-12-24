"use client";

import {
  SOCKET_EVENTS,
  type FloorTable,
  type OrderCreatedEvent,
  type OrderStatusChangedEvent,
  type TableCallEvent,
  type TableRemovedEvent,
  type TableStatusChangedEvent,
  type TableUpdatedEvent,
  type WaiterAssignedEvent,
} from "@snapdine/types";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useCallback, useEffect, useRef, useState } from "react";
import { useAuth } from "@/lib/auth/auth-context";
import { useRealtime, useRealtimeEvent } from "@/lib/realtime/realtime-provider";
import {
  FLOOR_KEY,
  applyOrderCreated,
  applyOrderStatusChanged,
  applyTableCall,
  applyStatusEvent,
  applyWaiterAssigned,
  upsertTable,
} from "./floor-cache";

const FLASH_MS = 2600;

/**
 * Subscribes to the table events every floor view needs (spec name:
 * useTableSocket). Thin by design — all state lives in the floor cache.
 */
export function useTableSocket(handlers: {
  onStatusChanged: (event: TableStatusChangedEvent) => void;
  onTableUpdated: (event: TableUpdatedEvent) => void;
  onOrderCreated: (event: OrderCreatedEvent) => void;
  onTableRemoved: (event: TableRemovedEvent) => void;
  onOrderStatusChanged: (event: OrderStatusChangedEvent) => void;
  onWaiterAssigned: (event: WaiterAssignedEvent) => void;
  onTableCall: (event: TableCallEvent) => void;
}) {
  useRealtimeEvent(SOCKET_EVENTS.TABLE_STATUS_CHANGED, handlers.onStatusChanged);
  useRealtimeEvent(SOCKET_EVENTS.TABLE_UPDATED, handlers.onTableUpdated);
  useRealtimeEvent(SOCKET_EVENTS.ORDER_CREATED, handlers.onOrderCreated);
  useRealtimeEvent(SOCKET_EVENTS.TABLE_REMOVED, handlers.onTableRemoved);
  useRealtimeEvent(SOCKET_EVENTS.ORDER_STATUS_CHANGED, handlers.onOrderStatusChanged);
  useRealtimeEvent(SOCKET_EVENTS.WAITER_ASSIGNED, handlers.onWaiterAssigned);
  useRealtimeEvent(SOCKET_EVENTS.TABLE_CALL_CREATED, handlers.onTableCall);
  useRealtimeEvent(SOCKET_EVENTS.TABLE_CALL_UPDATED, handlers.onTableCall);
}

// The live floor shared by Admin, Waiter and Kitchen: one snapshot from the
// API, then kept current by socket events — no polling. Exposes which tables
// just changed so the grid can flash them.
export function useLiveFloor() {
  const { authFetch, status } = useAuth();
  const queryClient = useQueryClient();
  const { onReconnect } = useRealtime();

  const floor = useQuery({
    queryKey: FLOOR_KEY,
    queryFn: () => authFetch<FloorTable[]>("/staff/tables"),
    enabled: status === "authenticated",
  });

  const [recentlyChanged, setRecentlyChanged] = useState<ReadonlySet<string>>(new Set());
  const timers = useRef(new Map<string, ReturnType<typeof setTimeout>>());
  const flash = useCallback((tableId: string) => {
    setRecentlyChanged((prev) => new Set(prev).add(tableId));
    clearTimeout(timers.current.get(tableId));
    timers.current.set(
      tableId,
      setTimeout(() => {
        setRecentlyChanged((prev) => {
          const next = new Set(prev);
          next.delete(tableId);
          return next;
        });
      }, FLASH_MS),
    );
  }, []);
  useEffect(() => {
    const pending = timers.current;
    return () => pending.forEach(clearTimeout);
  }, []);

  useTableSocket({
    onStatusChanged: (event) => {
      let applied = false;
      queryClient.setQueryData<FloorTable[]>(FLOOR_KEY, (tables) => {
        const next = applyStatusEvent(tables, event);
        applied = next !== tables;
        return next;
      });
      if (applied) flash(event.tableId);
    },
    onTableUpdated: (event) =>
      queryClient.setQueryData<FloorTable[]>(FLOOR_KEY, (tables) =>
        upsertTable(tables, event.table),
      ),
    onOrderCreated: (event) =>
      queryClient.setQueryData<FloorTable[]>(FLOOR_KEY, (tables) =>
        applyOrderCreated(tables, event),
      ),
    onOrderStatusChanged: (event) =>
      queryClient.setQueryData<FloorTable[]>(FLOOR_KEY, (tables) =>
        applyOrderStatusChanged(tables, event),
      ),
    onWaiterAssigned: (event) =>
      queryClient.setQueryData<FloorTable[]>(FLOOR_KEY, (tables) =>
        applyWaiterAssigned(tables, event),
      ),
    onTableCall: (event) =>
      queryClient.setQueryData<FloorTable[]>(FLOOR_KEY, (tables) =>
        applyTableCall(tables, event),
      ),
    onTableRemoved: (event) =>
      queryClient.setQueryData<FloorTable[]>(FLOOR_KEY, (tables) =>
        tables?.filter((t) => t.id !== event.tableId),
      ),
  });

  // Anything that happened while we were offline: resync from the source.
  useEffect(
    () => onReconnect(() => void queryClient.invalidateQueries({ queryKey: FLOOR_KEY })),
    [onReconnect, queryClient],
  );

  return { floor, tables: floor.data ?? [], recentlyChanged };
}
