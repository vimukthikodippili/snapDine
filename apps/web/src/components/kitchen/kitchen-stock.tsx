"use client";

import { INVENTORY_LIMITS, StockLevel, type InventoryItemView, type KitchenStockView } from "@snapdine/types";
import {
  Button,
  EmptyState,
  ErrorState,
  Input,
  Sheet,
  SheetBody,
  SheetContent,
  SheetDescription,
  SheetHeader,
  SheetTitle,
  Skeleton,
  cn,
} from "@snapdine/ui";
import { CakeSlice, Minus, PackagePlus, PackageSearch, Plus, Search, Trash2, X } from "lucide-react";
import { useRouter, useSearchParams } from "next/navigation";
import { useDeferredValue, useEffect, useMemo, useState } from "react";
import { PlanUpgradeCard } from "@/components/inventory/plan-upgrade-card";
import { StockActionSheet, type StockAction } from "@/components/inventory/stock-action-sheet";
import { StockBar, StockStatusChip } from "@/components/inventory/stock-status";
import { errorMessage } from "@/lib/api-client";
import { byUrgency, formatQty } from "@/lib/inventory/inventory-ui";
import { isPlanLocked, useInventoryAction, useKitchenStock } from "@/lib/inventory/use-inventory";

type Dish = KitchenStockView["portionDishes"][number];

/** Big ± for today's portion count — no keyboard needed for the usual numbers. */
function PortionsSheet({ dish, onClose }: { dish: Dish | null; onClose: () => void }) {
  const [count, setCount] = useState(0);
  useEffect(() => setCount(dish?.portionsRemaining ?? 0), [dish]);
  const save = useInventoryAction({ onSuccess: onClose });
  if (!dish) return null;
  const bump = (d: number) => setCount((c) => Math.max(0, Math.min(INVENTORY_LIMITS.portionsMax, c + d)));
  return (
    <Sheet open onOpenChange={(open) => !open && onClose()}>
      <SheetContent className="sm:w-[28rem]">
        <SheetHeader>
          <SheetTitle>Today&apos;s portions — {dish.name}</SheetTitle>
          <SheetDescription>How many are ready to sell? Guests see &ldquo;Only N left&rdquo; when it gets low.</SheetDescription>
        </SheetHeader>
        <SheetBody className="space-y-6">
          <div className="flex items-center justify-center gap-4">
            <Button variant="outline" className="size-16 rounded-2xl [&_svg]:size-7" aria-label="One fewer" onClick={() => bump(-1)} disabled={count <= 0}>
              <Minus />
            </Button>
            <Input
              aria-label="Portions"
              inputMode="numeric"
              value={String(count)}
              onChange={(e) => setCount(Math.min(INVENTORY_LIMITS.portionsMax, Number(e.target.value.replace(/\D/g, "")) || 0))}
              className="h-16 w-32 rounded-2xl text-center text-4xl font-black tabular-nums"
            />
            <Button variant="outline" className="size-16 rounded-2xl [&_svg]:size-7" aria-label="One more" onClick={() => bump(1)}>
              <Plus />
            </Button>
          </div>
          <div className="grid grid-cols-4 gap-2">
            {[0, 10, 20, 30].map((n) => (
              <Button key={n} variant={count === n ? "default" : "outline"} className="h-12 text-base" onClick={() => setCount(n)}>
                {n === 0 ? "Sold out" : n}
              </Button>
            ))}
          </div>
        </SheetBody>
        <div className="border-t bg-card p-4 pb-[max(1rem,env(safe-area-inset-bottom))]">
          <Button
            size="lg"
            className="h-14 w-full text-base"
            loading={save.isPending}
            onClick={() =>
              save.mutate({
                path: `/kitchen/stock/dishes/${dish.menuItemId}/portions`,
                method: "PUT",
                body: { portions: count },
                success: count === 0 ? `${dish.name} marked sold out` : `${dish.name}: ${count} portions ready`,
              })
            }
          >
            Save · {count} portion{count === 1 ? "" : "s"}
          </Button>
        </div>
      </SheetContent>
    </Sheet>
  );
}

function ItemRow({ item, onAction }: { item: InventoryItemView; onAction: (a: StockAction) => void }) {
  return (
    <li
      className={cn(
        "flex flex-col gap-3 rounded-2xl border bg-card p-4 sm:flex-row sm:items-center",
        item.level === StockLevel.OUT && "border-tone-danger/50",
        item.level === StockLevel.CRITICAL && "border-tone-danger/30",
      )}
    >
      <div className="min-w-0 flex-1 space-y-2">
        <div className="flex flex-wrap items-center gap-2">
          <span className="text-lg font-bold">{item.name}</span>
          <StockStatusChip level={item.level} />
        </div>
        <div className="flex items-center gap-3">
          <span className="w-28 shrink-0 text-base font-semibold tabular-nums">{formatQty(item.currentQty, item.unit)}</span>
          <StockBar item={item} className="h-2 max-w-xs" />
        </div>
      </div>
      <div className="grid grid-cols-2 gap-2 sm:w-72">
        <Button variant="outline" size="lg" className="h-14 text-base" onClick={() => onAction("waste")}>
          <Trash2 /> Waste
        </Button>
        <Button size="lg" className="h-14 text-base" onClick={() => onAction("receive")}>
          <PackagePlus /> Receive
        </Button>
      </div>
    </li>
  );
}

/** Kitchen stock: log waste, book deliveries, set today's portions — all by tapping. */
export function KitchenStock() {
  const stock = useKitchenStock();
  const params = useSearchParams();
  const router = useRouter();
  const orderId = params.get("order") ?? undefined;
  const orderCode = params.get("code");
  const [query, setQuery] = useState("");
  const deferred = useDeferredValue(query.trim().toLowerCase());
  const [attentionOnly, setAttentionOnly] = useState(false);
  const [action, setAction] = useState<{ item: InventoryItemView; action: StockAction } | null>(null);
  const [dish, setDish] = useState<Dish | null>(null);

  const items = useMemo(() => {
    const list = (stock.data?.items ?? []).slice().sort(byUrgency);
    return list.filter(
      (i) => (!attentionOnly || i.level !== StockLevel.IN_STOCK) && (!deferred || i.name.toLowerCase().includes(deferred)),
    );
  }, [stock.data, attentionOnly, deferred]);

  if (isPlanLocked(stock.error)) return <PlanUpgradeCard error={stock.error} />;
  if (stock.isError) {
    return (
      <ErrorState
        title="Couldn't load stock"
        description={errorMessage(stock.error)}
        action={<Button onClick={() => stock.refetch()}>Try again</Button>}
      />
    );
  }

  const dishes = stock.data?.portionDishes ?? [];
  const attention = (stock.data?.items ?? []).filter((i) => i.level !== StockLevel.IN_STOCK).length;

  return (
    <div className="space-y-5">
      <header>
        <h1 className="text-3xl font-black tracking-tight">Stock</h1>
        <p className="text-base text-muted-foreground">Log waste and deliveries as they happen — managers see it instantly.</p>
      </header>

      {orderId && (
        <div role="status" className="flex items-center justify-between gap-3 rounded-xl bg-tone-warning-subtle px-4 py-3 text-tone-warning-foreground">
          <p className="font-semibold">
            Logging waste for cancelled order {orderCode ?? ""} — pick what was cooked and tap Waste.
          </p>
          <Button variant="ghost" size="icon" aria-label="Stop logging for this order" onClick={() => router.replace("/kitchen/stock")}>
            <X />
          </Button>
        </div>
      )}

      {dishes.length > 0 && (
        <section className="space-y-3" aria-labelledby="portions-title">
          <h2 id="portions-title" className="flex items-center gap-2 text-xl font-black">
            <CakeSlice className="size-5" aria-hidden /> Today&apos;s portions
          </h2>
          <ul className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
            {dishes.map((d) => (
              <li key={d.menuItemId}>
                <button
                  type="button"
                  onClick={() => setDish(d)}
                  className={cn(
                    "flex h-20 w-full items-center justify-between gap-3 rounded-2xl border-2 bg-card px-4 text-left transition active:scale-[0.99]",
                    d.portionsRemaining === 0 ? "border-tone-danger/50" : "hover:border-primary",
                  )}
                >
                  <span className="min-w-0">
                    <span className="block truncate text-lg font-bold">{d.name}</span>
                    <span className="text-sm text-muted-foreground">Tap to set</span>
                  </span>
                  <span
                    className={cn(
                      "shrink-0 text-3xl font-black tabular-nums",
                      d.portionsRemaining === 0 && "text-base font-bold uppercase text-tone-danger-foreground",
                    )}
                  >
                    {d.portionsRemaining === 0 ? "Sold out" : d.portionsRemaining}
                  </span>
                </button>
              </li>
            ))}
          </ul>
        </section>
      )}

      <section className="space-y-3" aria-labelledby="items-title">
        <div className="flex flex-col gap-3 sm:flex-row sm:items-center">
          <h2 id="items-title" className="mr-auto text-xl font-black">
            Ingredients & supplies
          </h2>
          <div className="flex gap-2">
            <Button variant={attentionOnly ? "outline" : "default"} className="h-12" aria-pressed={!attentionOnly} onClick={() => setAttentionOnly(false)}>
              All
            </Button>
            <Button variant={attentionOnly ? "default" : "outline"} className="h-12" aria-pressed={attentionOnly} onClick={() => setAttentionOnly(true)}>
              Running low <span className="tabular-nums opacity-80">{attention}</span>
            </Button>
          </div>
        </div>
        <label className="relative block">
          <span className="sr-only">Search stock</span>
          <Search className="pointer-events-none absolute left-4 top-1/2 size-5 -translate-y-1/2 text-muted-foreground" aria-hidden />
          <Input
            type="search"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Find an item…"
            className="h-12 rounded-xl pl-12 text-base"
          />
        </label>

        {stock.isPending ? (
          <div className="space-y-3">
            {Array.from({ length: 4 }).map((_, i) => (
              <Skeleton key={i} className="h-24 rounded-2xl" />
            ))}
          </div>
        ) : items.length === 0 ? (
          <EmptyState
            icon={<PackageSearch />}
            title={stock.data?.items.length ? "Nothing matches" : "No stock items yet"}
            description={
              stock.data?.items.length
                ? attentionOnly
                  ? "Nothing is running low right now."
                  : "Try a different name."
                : "A manager adds ingredients and supplies in Admin → Inventory."
            }
            className="rounded-2xl border border-dashed bg-card"
          />
        ) : (
          <ul className="space-y-3">
            {items.map((item) => (
              <ItemRow key={item.id} item={item} onAction={(a) => setAction({ item, action: a })} />
            ))}
          </ul>
        )}
      </section>

      <StockActionSheet
        item={action?.item ?? null}
        action={action?.action ?? "waste"}
        scope="kitchen"
        orderId={action?.action === "waste" ? orderId : undefined}
        onClose={() => setAction(null)}
      />
      <PortionsSheet dish={dish} onClose={() => setDish(null)} />
    </div>
  );
}
