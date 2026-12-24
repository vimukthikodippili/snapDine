"use client";

import { SOCKET_EVENTS, StockLevel, type InventoryLowStockEvent } from "@snapdine/types";
import { toast } from "@snapdine/ui";
import { CircleAlert, Package } from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { formatQty, isAlerting, STOCK_LEVEL_META } from "@/lib/inventory/inventory-ui";
import { isPlanLocked, useKitchenStock } from "@/lib/inventory/use-inventory";
import { useRealtimeEvent } from "@/lib/realtime/realtime-provider";

/**
 * KDS: a toast when something runs low mid-service, and a strip that stays
 * at the top of the queue while anything is Critical or Out — the cooks see
 * it without leaving the tickets. Silent when inventory isn't in the plan.
 */
export function KitchenStockStrip() {
  const router = useRouter();
  const stock = useKitchenStock();

  useRealtimeEvent<InventoryLowStockEvent>(SOCKET_EVENTS.INVENTORY_LOW_STOCK, (event) => {
    const meta = STOCK_LEVEL_META[event.level];
    const text = `${event.name}: ${formatQty(event.currentQty, event.unit)} left`;
    const opts = {
      description: meta.description,
      duration: event.level === StockLevel.OUT ? 12_000 : 6_000,
      action: { label: "Stock", onClick: () => router.push("/kitchen/stock") },
    };
    if (event.level === StockLevel.LOW) toast.warning(`Running low — ${text}`, opts);
    else toast.error(`${event.level === StockLevel.OUT ? "Out of stock" : "Critically low"} — ${text}`, opts);
  });

  if (isPlanLocked(stock.error) || !stock.data) return null;
  const urgent = stock.data.items.filter((i) => isAlerting(i.level));
  if (!urgent.length) return null;
  const out = urgent.filter((i) => i.level === StockLevel.OUT);

  return (
    <Link
      href="/kitchen/stock"
      role="status"
      className="flex items-center gap-3 rounded-xl bg-tone-danger-subtle px-4 py-3 text-base font-semibold text-tone-danger-foreground ring-1 ring-tone-danger/40 transition hover:ring-tone-danger"
    >
      <CircleAlert className="size-6 shrink-0" aria-hidden />
      <span className="min-w-0 flex-1 truncate">
        {out.length > 0 && <>Out: {out.map((i) => i.name).join(", ")}. </>}
        {urgent.length > out.length && (
          <>
            Critical:{" "}
            {urgent
              .filter((i) => i.level === StockLevel.CRITICAL)
              .map((i) => `${i.name} (${formatQty(i.currentQty, i.unit)})`)
              .join(", ")}
          </>
        )}
      </span>
      <span className="hidden shrink-0 items-center gap-1.5 text-sm sm:inline-flex">
        <Package className="size-4" aria-hidden /> Stock
      </span>
    </Link>
  );
}
