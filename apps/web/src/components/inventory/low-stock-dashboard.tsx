"use client";

import { StockLevel } from "@snapdine/types";
import { Button, Card, CardContent, CardDescription, CardHeader, CardTitle, Skeleton, cn } from "@snapdine/ui";
import { ArrowRight, CircleAlert, PackageCheck, TriangleAlert, X } from "lucide-react";
import Link from "next/link";
import { useEffect, useState } from "react";
import { alertSignature, formatQty, needingAttention } from "@/lib/inventory/inventory-ui";
import { isPlanLocked, useInventoryOverview } from "@/lib/inventory/use-inventory";
import { StockBar, StockStatusChip } from "./stock-status";

const DISMISS_KEY = "snapdine.low-stock-dismissed";

/** "N items running low" — stronger when anything is Critical/Out; dismissable until things change. */
export function LowStockBanner() {
  const overview = useInventoryOverview();
  const [dismissed, setDismissed] = useState<string | null>(null);
  useEffect(() => {
    try {
      setDismissed(sessionStorage.getItem(DISMISS_KEY));
    } catch {
      /* storage blocked: banner just can't be dismissed for long */
    }
  }, []);

  const items = overview.data?.items ?? [];
  const low = needingAttention(items);
  const signature = alertSignature(items);
  if (!low.length || dismissed === signature) return null;

  const urgent = low.filter((i) => i.level === StockLevel.CRITICAL || i.level === StockLevel.OUT).length;
  const out = low.filter((i) => i.level === StockLevel.OUT).length;
  const Icon = urgent ? CircleAlert : TriangleAlert;
  const dismiss = () => {
    setDismissed(signature);
    try {
      sessionStorage.setItem(DISMISS_KEY, signature);
    } catch {
      /* ignore */
    }
  };

  return (
    <div
      role="status"
      className={cn(
        "flex flex-col gap-3 rounded-xl border p-4 animate-fade-in-up sm:flex-row sm:items-center sm:justify-between",
        urgent
          ? "border-tone-danger/40 bg-tone-danger-subtle text-tone-danger-foreground"
          : "border-tone-warning/40 bg-tone-warning-subtle text-tone-warning-foreground",
      )}
    >
      <div className="flex gap-3">
        <Icon className="mt-0.5 size-5 shrink-0" aria-hidden />
        <div>
          <p className="font-semibold">
            {low.length} item{low.length === 1 ? "" : "s"} running low
            {out > 0 && ` · ${out} out of stock`}
          </p>
          <p className="text-sm">
            {low
              .slice(0, 3)
              .map((i) => i.name)
              .join(", ")}
            {low.length > 3 ? ` and ${low.length - 3} more` : ""}
            {out > 0 ? " — dishes using them are sold out." : "."}
          </p>
        </div>
      </div>
      <div className="flex shrink-0 gap-2">
        <Button asChild size="sm" variant={urgent ? "destructive" : "default"}>
          <Link href="/admin/inventory?tab=shopping">Shopping list</Link>
        </Button>
        <Button size="sm" variant="ghost" onClick={dismiss} aria-label="Dismiss until something changes" className="text-current">
          <X />
        </Button>
      </div>
    </div>
  );
}

/** Top 5 items needing attention, for the dashboard. Hidden when the plan has no inventory. */
export function LowStockWidget() {
  const overview = useInventoryOverview();
  if (isPlanLocked(overview.error) || overview.isError) return null;
  const items = overview.data?.items ?? [];
  if (overview.isSuccess && items.length === 0) return null; // not using inventory yet
  const low = needingAttention(items).slice(0, 5);

  return (
    <Card>
      <CardHeader className="flex-row items-start justify-between gap-4 space-y-0">
        <div className="space-y-1.5">
          <CardTitle>Low stock</CardTitle>
          <CardDescription>Worst first</CardDescription>
        </div>
        <Button asChild variant="ghost" size="sm">
          <Link href="/admin/inventory">
            Inventory <ArrowRight />
          </Link>
        </Button>
      </CardHeader>
      <CardContent>
        {overview.isPending ? (
          <div className="space-y-3">
            {Array.from({ length: 3 }).map((_, i) => (
              <Skeleton key={i} className="h-10 w-full" />
            ))}
          </div>
        ) : low.length === 0 ? (
          <div className="flex flex-col items-center gap-2 py-6 text-center text-sm text-muted-foreground">
            <PackageCheck className="size-6 text-tone-success" aria-hidden />
            Everything is above its reorder level.
          </div>
        ) : (
          <ul className="space-y-3">
            {low.map((i) => (
              <li key={i.id}>
                <Link href={`/admin/inventory?item=${i.id}`} className="block space-y-1.5 rounded-lg p-1 hover:bg-accent">
                  <div className="flex items-center justify-between gap-2">
                    <span className="truncate text-sm font-semibold">{i.name}</span>
                    <StockStatusChip level={i.level} />
                  </div>
                  <StockBar item={i} />
                  <p className="text-xs text-muted-foreground">
                    {formatQty(i.currentQty, i.unit)} left · reorder at {formatQty(i.reorderLevel, i.unit)}
                  </p>
                </Link>
              </li>
            ))}
          </ul>
        )}
      </CardContent>
    </Card>
  );
}
