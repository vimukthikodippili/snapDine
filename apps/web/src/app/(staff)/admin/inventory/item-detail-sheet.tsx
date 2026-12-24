"use client";

import { StockMovementType, UNIT_LABEL, type InventoryItemView, type StockMovementView } from "@snapdine/types";
import {
  Badge,
  Button,
  Sheet,
  SheetBody,
  SheetContent,
  SheetDescription,
  SheetHeader,
  SheetTitle,
  Skeleton,
  cn,
  formatMoney,
} from "@snapdine/ui";
import { History, PackagePlus, Pencil, Scale, Trash2, UtensilsCrossed } from "lucide-react";
import type { StockAction } from "@/components/inventory/stock-action-sheet";
import { StockBar, StockStatusChip } from "@/components/inventory/stock-status";
import { errorMessage } from "@/lib/api-client";
import { formatQty, movementLabel, signedQty } from "@/lib/inventory/inventory-ui";
import { useInventoryItem } from "@/lib/inventory/use-inventory";

const when = (iso: string) =>
  new Date(iso).toLocaleString([], { day: "numeric", month: "short", hour: "numeric", minute: "2-digit" });

const MOVEMENT_DOT: Record<StockMovementType, string> = {
  [StockMovementType.PURCHASE]: "bg-tone-success",
  [StockMovementType.SALE]: "bg-primary",
  [StockMovementType.WASTE]: "bg-tone-danger",
  [StockMovementType.ADJUSTMENT]: "bg-tone-neutral",
  [StockMovementType.REVERSAL]: "bg-tone-warning",
};

/** One item, everything about it: where it stands, what uses it, what happened to it. */
export function ItemDetailSheet({
  itemId,
  currency,
  onClose,
  onAction,
  onEdit,
}: {
  itemId: string | null;
  currency: string;
  onClose: () => void;
  onAction: (item: InventoryItemView, action: StockAction) => void;
  onEdit: (item: InventoryItemView) => void;
}) {
  const detail = useInventoryItem(itemId);
  const item = detail.data;

  return (
    <Sheet open={!!itemId} onOpenChange={(open) => !open && onClose()}>
      <SheetContent className="sm:w-[34rem]">
        <SheetHeader>
          <SheetTitle>{item?.name ?? "Stock item"}</SheetTitle>
          <SheetDescription>
            {item ? [item.type === "SUPPLY" ? "Supply" : "Ingredient", item.category, item.supplier?.name].filter(Boolean).join(" · ") : "Loading…"}
          </SheetDescription>
        </SheetHeader>
        <SheetBody>
          {detail.isPending && (
            <div className="space-y-4">
              <Skeleton className="h-24 w-full" />
              <Skeleton className="h-40 w-full" />
            </div>
          )}
          {detail.isError && <p className="text-sm text-destructive">{errorMessage(detail.error)}</p>}
          {item && (
            <>
              <section className="space-y-3 rounded-xl border p-4">
                <div className="flex items-start justify-between gap-3">
                  <div>
                    <p className="text-sm text-muted-foreground">In stock</p>
                    <p className="text-3xl font-bold tabular-nums">{formatQty(item.currentQty, item.unit)}</p>
                  </div>
                  <StockStatusChip level={item.level} size="lg" />
                </div>
                <StockBar item={item} />
                <dl className="grid grid-cols-3 gap-3 text-sm">
                  <Stat label="Reorder at" value={formatQty(item.reorderLevel, item.unit)} />
                  <Stat label="Critical at" value={formatQty(item.criticalLevel, item.unit)} />
                  <Stat label="Order up to" value={item.reorderToQty ? formatQty(item.reorderToQty, item.unit) : "—"} />
                  <Stat label={`Cost / ${UNIT_LABEL[item.unit]}`} value={formatMoney(item.costPerUnit, currency)} />
                  <Stat
                    label="Stock value"
                    value={formatMoney(Math.max(0, Number(item.currentQty) * Number(item.costPerUnit)).toFixed(2), currency)}
                  />
                </dl>
                <div className="grid grid-cols-2 gap-2 pt-1 sm:grid-cols-4">
                  <Button size="sm" onClick={() => onAction(item, "receive")}>
                    <PackagePlus /> Stock in
                  </Button>
                  <Button size="sm" variant="outline" onClick={() => onAction(item, "waste")}>
                    <Trash2 /> Waste
                  </Button>
                  <Button size="sm" variant="outline" onClick={() => onAction(item, "adjust")}>
                    <Scale /> Count
                  </Button>
                  <Button size="sm" variant="outline" onClick={() => onEdit(item)}>
                    <Pencil /> Edit
                  </Button>
                </div>
              </section>

              <section className="space-y-2">
                <h3 className="flex items-center gap-2 text-sm font-semibold">
                  <UtensilsCrossed className="size-4 text-muted-foreground" aria-hidden /> Used in
                </h3>
                {item.usedIn.length === 0 ? (
                  <p className="text-sm text-muted-foreground">No recipes use this yet. Add it to a dish from Menu → Stock tracking.</p>
                ) : (
                  <ul className="divide-y rounded-xl border">
                    {item.usedIn.map((d) => (
                      <li key={d.menuItemId} className="flex items-center justify-between gap-3 px-3 py-2.5 text-sm">
                        <span className="min-w-0 truncate font-medium">{d.name}</span>
                        <span className="flex shrink-0 items-center gap-2">
                          <span className="tabular-nums text-muted-foreground">{formatQty(d.qtyPerPortion, item.unit)} / portion</span>
                          {!d.isAvailable && <Badge variant="danger">Sold out</Badge>}
                        </span>
                      </li>
                    ))}
                  </ul>
                )}
              </section>

              <section className="space-y-2">
                <h3 className="flex items-center gap-2 text-sm font-semibold">
                  <History className="size-4 text-muted-foreground" aria-hidden /> History
                </h3>
                {item.movements.length === 0 ? (
                  <p className="text-sm text-muted-foreground">Nothing recorded yet.</p>
                ) : (
                  <ol className="relative space-y-0 border-l pl-5">
                    {item.movements.map((m) => (
                      <Movement key={m.id} m={m} unit={item.unit} />
                    ))}
                  </ol>
                )}
              </section>
            </>
          )}
        </SheetBody>
      </SheetContent>
    </Sheet>
  );
}

function Stat({ label, value }: { label: string; value: string }) {
  return (
    <div>
      <dt className="text-xs text-muted-foreground">{label}</dt>
      <dd className="font-semibold tabular-nums">{value}</dd>
    </div>
  );
}

function Movement({ m, unit }: { m: StockMovementView; unit: InventoryItemView["unit"] }) {
  const positive = Number(m.qtyDelta) > 0;
  return (
    <li className="relative pb-4 last:pb-0">
      <span aria-hidden className={cn("absolute -left-[1.6rem] top-1.5 size-2.5 rounded-full ring-4 ring-card", MOVEMENT_DOT[m.type])} />
      <div className="flex items-baseline justify-between gap-3">
        <p className="text-sm font-medium">{movementLabel(m)}</p>
        <p className={cn("shrink-0 text-sm font-semibold tabular-nums", positive ? "text-tone-success-foreground" : "text-foreground")}>
          {signedQty(m.qtyDelta, unit)}
        </p>
      </div>
      <p className="text-xs text-muted-foreground">
        {when(m.createdAt)}
        {m.actorName ? ` · ${m.actorName}` : ""} · left {formatQty(m.qtyAfter, unit)}
      </p>
      {m.reason && <p className="mt-0.5 text-xs italic text-muted-foreground">“{m.reason}”</p>}
    </li>
  );
}
