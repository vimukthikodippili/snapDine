"use client";

import {
  SOCKET_EVENTS,
  type AdminOrderSummary,
  type OrderStatus,
  type OrderStatusChangedEvent,
  type Paginated,
} from "@snapdine/types";
import { Badge, Button, EmptyState, Skeleton, cn, formatMoney, formatElapsed, useNow } from "@snapdine/ui";
import { useInfiniteQuery, useQueryClient, type InfiniteData } from "@tanstack/react-query";
import { ReceiptText } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { useAuth } from "@/lib/auth/auth-context";
import { orderStatusMeta } from "@/lib/orders/order-status-meta";
import { useRealtimeEvent } from "@/lib/realtime/realtime-provider";

export const ordersKey = (statuses: OrderStatus[]) => ["admin-orders", statuses] as const;

// Newest-first order feed with "load more" (cursor pages) that stays live:
// a new order refetches the first page and slides in at the top.
export function useLiveOrders(statuses: OrderStatus[] = [], pageSize = 20) {
  const { authFetch } = useAuth();
  const queryClient = useQueryClient();
  const [freshIds, setFreshIds] = useState<Set<string>>(new Set());
  const timers = useRef<ReturnType<typeof setTimeout>[]>([]);

  const query = useInfiniteQuery({
    queryKey: ordersKey(statuses),
    initialPageParam: null as string | null,
    queryFn: ({ pageParam }) => {
      const params = new URLSearchParams({ limit: String(pageSize) });
      if (statuses.length) params.set("status", statuses.join(","));
      if (pageParam) params.set("cursor", pageParam);
      return authFetch<Paginated<AdminOrderSummary>>(`/admin/orders?${params}`);
    },
    getNextPageParam: (last) => last.nextCursor,
  });

  useRealtimeEvent<{ orderId: string }>(SOCKET_EVENTS.ORDER_CREATED, (event) => {
    setFreshIds((prev) => new Set(prev).add(event.orderId));
    timers.current.push(
      setTimeout(() => setFreshIds((prev) => {
        const next = new Set(prev);
        next.delete(event.orderId);
        return next;
      }), 4000),
    );
    void queryClient.invalidateQueries({ queryKey: ["admin-orders"] });
  });
  // Kitchen progress (accepted, cooking, ready, served) updates rows in place.
  useRealtimeEvent<OrderStatusChangedEvent>(SOCKET_EVENTS.ORDER_STATUS_CHANGED, (event) =>
    queryClient.setQueriesData<InfiniteData<Paginated<AdminOrderSummary>>>({ queryKey: ["admin-orders"] }, (data) =>
      data && {
        ...data,
        pages: data.pages.map((page) => ({
          ...page,
          items: page.items.map((o) => (o.id === event.orderId ? { ...o, status: event.status } : o)),
        })),
      },
    ),
  );
  useEffect(() => () => timers.current.forEach(clearTimeout), []);

  const orders = query.data?.pages.flatMap((p) => p.items) ?? [];
  return { query, orders, freshIds };
}

export function OrderRow({ order, currency, fresh }: { order: AdminOrderSummary; currency: string; fresh?: boolean }) {
  const nowMs = useNow();
  const badge = orderStatusMeta(order.status);
  return (
    <li
      className={cn(
        "flex items-center gap-3 rounded-lg px-3 py-3 transition-colors",
        fresh && "bg-primary/5 motion-safe:animate-fade-in-up",
      )}
    >
      <span className="flex size-10 shrink-0 items-center justify-center rounded-lg bg-muted text-sm font-bold">
        {order.table?.label ?? "—"}
      </span>
      <div className="min-w-0 flex-1">
        <p className="truncate text-sm font-semibold">
          {order.table ? `Table ${order.table.label}` : "No table"} · {order.itemCount} item{order.itemCount === 1 ? "" : "s"}
        </p>
        <p className="text-xs text-muted-foreground">
          <time dateTime={order.createdAt} title={new Date(order.createdAt).toLocaleString()}>
            {formatElapsed(order.createdAt, nowMs) === "just now" ? "just now" : `${formatElapsed(order.createdAt, nowMs)} ago`}
          </time>
        </p>
      </div>
      <div className="flex flex-col items-end gap-1">
        <span className="text-sm font-semibold tabular-nums">{formatMoney(order.totalAmount, currency)}</span>
        <Badge variant={badge.variant} className="px-2 text-[11px]">
          {badge.label}
        </Badge>
      </div>
    </li>
  );
}

export function OrderList({
  orders,
  freshIds,
  currency,
  loading,
  limit,
}: {
  orders: AdminOrderSummary[];
  freshIds: Set<string>;
  currency: string;
  loading: boolean;
  limit?: number;
}) {
  if (loading) {
    return (
      <div className="space-y-2" aria-busy aria-label="Loading orders">
        {Array.from({ length: 4 }).map((_, i) => (
          <Skeleton key={i} className="h-14 w-full" />
        ))}
      </div>
    );
  }
  if (!orders.length) {
    return (
      <EmptyState
        icon={<ReceiptText />}
        title="No orders yet"
        description="Orders appear here the moment guests place them from their table."
        className="py-6"
      />
    );
  }
  return (
    <ul className="divide-y" aria-live="polite" aria-label="Orders, newest first">
      {(limit ? orders.slice(0, limit) : orders).map((order) => (
        <OrderRow key={order.id} order={order} currency={currency} fresh={freshIds.has(order.id)} />
      ))}
    </ul>
  );
}

export function LoadMore({ query }: { query: ReturnType<typeof useLiveOrders>["query"] }) {
  if (!query.hasNextPage) return null;
  return (
    <div className="flex justify-center pt-2">
      <Button variant="outline" onClick={() => query.fetchNextPage()} loading={query.isFetchingNextPage}>
        Load older orders
      </Button>
    </div>
  );
}
