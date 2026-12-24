"use client";

import type { InventoryItemView, StockLevel } from "@snapdine/types";
import { cn } from "@snapdine/ui";
import { formatQty, STOCK_LEVEL_META, stockFillPercent } from "@/lib/inventory/inventory-ui";

/** Icon + label + colour — readable for colour-blind staff and on dim kitchen screens. */
export function StockStatusChip({ level, className, size = "sm" }: { level: StockLevel; className?: string; size?: "sm" | "lg" }) {
  const meta = STOCK_LEVEL_META[level];
  const Icon = meta.icon;
  return (
    <span
      className={cn(
        "inline-flex w-fit items-center gap-1 rounded-full font-semibold",
        size === "lg" ? "px-3 py-1 text-sm" : "px-2.5 py-0.5 text-xs",
        meta.chip,
        className,
      )}
      title={meta.description}
    >
      <Icon className={size === "lg" ? "size-4" : "size-3.5"} aria-hidden />
      {meta.label}
    </span>
  );
}

/** Thin bar: quantity against the reorder level (which sits at the halfway mark). */
export function StockBar({
  item,
  className,
}: {
  item: Pick<InventoryItemView, "currentQty" | "reorderLevel" | "reorderToQty" | "level" | "unit" | "name">;
  className?: string;
}) {
  const fill = stockFillPercent(item);
  return (
    <div
      role="meter"
      aria-label={`${item.name} stock`}
      aria-valuemin={0}
      aria-valuemax={100}
      aria-valuenow={fill}
      aria-valuetext={`${formatQty(item.currentQty, item.unit)} — reorder at ${formatQty(item.reorderLevel, item.unit)}`}
      className={cn("relative h-1.5 w-full overflow-hidden rounded-full bg-muted", className)}
    >
      <div className={cn("h-full rounded-full transition-[width] duration-500", STOCK_LEVEL_META[item.level].bar)} style={{ width: `${fill}%` }} />
      {/* Reorder mark */}
      <span aria-hidden className="absolute inset-y-0 left-1/2 w-px bg-foreground/25" />
    </div>
  );
}
