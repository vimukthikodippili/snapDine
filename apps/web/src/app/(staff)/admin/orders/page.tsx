"use client";

import { OrderStatus } from "@snapdine/types";
import { Button, Card, CardContent, ErrorState, PageHeader, cn } from "@snapdine/ui";
import { useState } from "react";
import { LoadMore, OrderList, useLiveOrders } from "@/components/orders/live-orders";
import { useMyRestaurant } from "@/components/staff/admin-sidebar";
import { errorMessage } from "@/lib/api-client";

const FILTERS: Array<{ id: string; label: string; statuses: OrderStatus[] }> = [
  { id: "all", label: "All", statuses: [] },
  {
    id: "open",
    label: "In progress",
    statuses: [OrderStatus.PLACED, OrderStatus.ACCEPTED, OrderStatus.PREPARING, OrderStatus.READY],
  },
  { id: "served", label: "Served", statuses: [OrderStatus.SERVED] },
  { id: "cancelled", label: "Cancelled", statuses: [OrderStatus.CANCELLED] },
];

export default function OrdersPage() {
  const restaurant = useMyRestaurant();
  const [filter, setFilter] = useState(FILTERS[0]);
  const { query, orders, freshIds } = useLiveOrders(filter.statuses, 25);

  return (
    <div className="space-y-6">
      <PageHeader title="Orders" description="Every order across all tables, live as guests place them." />

      <div className="inline-flex rounded-xl bg-muted p-1" role="radiogroup" aria-label="Filter orders">
        {FILTERS.map((f) => (
          <button
            key={f.id}
            type="button"
            role="radio"
            aria-checked={filter.id === f.id}
            onClick={() => setFilter(f)}
            className={cn(
              "rounded-lg px-3 py-1.5 text-sm font-semibold transition-colors",
              filter.id === f.id ? "bg-background shadow-sm" : "text-muted-foreground hover:text-foreground",
            )}
          >
            {f.label}
          </button>
        ))}
      </div>

      {query.isError ? (
        <ErrorState
          title="Couldn't load orders"
          description={errorMessage(query.error)}
          action={<Button onClick={() => query.refetch()}>Try again</Button>}
        />
      ) : (
        <Card>
          <CardContent className="p-3 sm:p-4">
            <OrderList
              orders={orders}
              freshIds={freshIds}
              currency={restaurant.data?.currency ?? "INR"}
              loading={query.isPending}
            />
            <LoadMore query={query} />
          </CardContent>
        </Card>
      )}
    </div>
  );
}
