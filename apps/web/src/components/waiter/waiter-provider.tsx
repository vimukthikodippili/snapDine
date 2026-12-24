"use client";

import {
  needsAttention,
  OrderStatus,
  SOCKET_EVENTS,
  type FloorTable,
  type OrderStatusChangedEvent,
  type TableCallEvent,
  type WaiterAssignedEvent,
} from "@snapdine/types";
import { toast } from "@snapdine/ui";
import { usePathname, useRouter } from "next/navigation";
import { createContext, useContext, useEffect, useMemo, useRef } from "react";
import { useAuth } from "@/lib/auth/auth-context";
import { useRealtimeEvent } from "@/lib/realtime/realtime-provider";
import { useLiveFloor } from "@/lib/tables/use-live-floor";
import { useAcknowledgeCall, useServeOrder, useShift } from "@/lib/waiter/use-waiter";

type LiveFloor = ReturnType<typeof useLiveFloor>;

interface WaiterContextValue extends LiveFloor {
  mine: FloorTable[];
  /** My tables with food waiting or guests wanting the bill. */
  attention: FloorTable[];
  shift: ReturnType<typeof useShift>;
}

const WaiterContext = createContext<WaiterContextValue | null>(null);

export function useWaiter(): WaiterContextValue {
  const context = useContext(WaiterContext);
  if (!context) throw new Error("useWaiter must be used inside <WaiterProvider>");
  return context;
}

/** A guest pressed "Call waiter" and nobody has answered yet. */
export const isCalling = (t: FloorTable) => t.openCall?.status === "OPEN";

/** Most urgent first: a waiting call, then food getting cold, then bills; oldest first. */
export function byUrgency(a: FloorTable, b: FloorTable) {
  const rank = (t: FloorTable) => (isCalling(t) ? 0 : t.status === "READY_TO_SERVE" ? 1 : 2);
  return rank(a) - rank(b) || Date.parse(a.statusChangedAt) - Date.parse(b.statusChangedAt);
}

/** Pure: which of these tables are mine and need me now. */
export function attentionFor(tables: FloorTable[], userId: string | undefined) {
  const mine = tables.filter((t) => t.assignedWaiter?.id === userId);
  return { mine, attention: mine.filter((t) => needsAttention(t) || isCalling(t)).sort(byUrgency) };
}

// One live floor for the whole waiter app (mounting useLiveFloor twice would
// apply every event twice), plus the waiter's alerts: food ready at one of
// my tables, a table handed to me. Also mirrors the attention count onto the
// tab title and the installed app's icon badge.
export function WaiterProvider({ children }: { children: React.ReactNode }) {
  const { user } = useAuth();
  const router = useRouter();
  const pathname = usePathname();
  const floor = useLiveFloor();
  const shift = useShift();
  const serve = useServeOrder();
  const acknowledge = useAcknowledgeCall();
  const tablesRef = useRef(floor.tables);
  tablesRef.current = floor.tables;
  const { mine, attention } = useMemo(() => attentionFor(floor.tables, user?.id), [floor.tables, user?.id]);

  const mineRef = useRef(mine);
  mineRef.current = mine;

  useRealtimeEvent<OrderStatusChangedEvent>(SOCKET_EVENTS.ORDER_STATUS_CHANGED, (event) => {
    if (event.status !== OrderStatus.READY || event.previousStatus === OrderStatus.READY) return;
    const table = mineRef.current.find((t) => t.id === event.tableId);
    if (!table) return;
    navigator.vibrate?.([120, 60, 120]);
    toast.success(`${table.label} — food is ready`, {
      description: "Pick it up from the pass.",
      duration: 10_000,
      action: {
        label: "Served",
        onClick: () => serve.mutate({ orderId: event.orderId, tableId: table.id, tableLabel: table.label }),
      },
    });
  });

  useRealtimeEvent<WaiterAssignedEvent>(SOCKET_EVENTS.WAITER_ASSIGNED, (event) => {
    if (event.waiterId !== user?.id) return;
    navigator.vibrate?.(80);
    toast.info(`${event.tableLabel} is yours`, {
      description:
        event.reason === "SHIFT_ENDED" ? "Handed over by a colleague going off shift." : "New guests just sat down.",
      action: { label: "Open", onClick: () => router.push(`/waiter/tables?table=${event.tableId}`) },
    });
  });

  // "Call waiter" (Module 6): urgent for my tables — or any table nobody owns.
  useRealtimeEvent<TableCallEvent>(SOCKET_EVENTS.TABLE_CALL_CREATED, (event) => {
    const table = tablesRef.current.find((t) => t.id === event.tableId);
    const owner = table?.assignedWaiter?.id;
    if (owner && owner !== user?.id) return;
    navigator.vibrate?.([300, 100, 300, 100, 300]);
    const why = event.call.reason === "BILL" ? "wants the bill" : event.call.reason === "HELP" ? "needs something" : "is calling you";
    toast.warning(`${event.tableLabel} ${why}`, {
      description: owner ? "Your table." : "Nobody is assigned — can you help?",
      duration: 20_000,
      action: { label: "On my way", onClick: () => acknowledge.mutate(event.call.id) },
    });
  });

  // "(2) My tables · SnapDine" + the home-screen icon badge where supported.
  const count = attention.length;
  useEffect(() => {
    const base = document.title.replace(/^\(\d+\)\s*/, "");
    document.title = count ? `(${count}) ${base}` : base;
    const nav = navigator as Navigator & { setAppBadge?: (n?: number) => Promise<void>; clearAppBadge?: () => Promise<void> };
    if (count) void nav.setAppBadge?.(count).catch(() => undefined);
    else void nav.clearAppBadge?.().catch(() => undefined);
  }, [count, pathname]);

  const value = useMemo(() => ({ ...floor, mine, attention, shift }), [floor, mine, attention, shift]);
  return <WaiterContext.Provider value={value}>{children}</WaiterContext.Provider>;
}
