"use client";

import {
  INVENTORY_LIMITS,
  MenuTrackingMode,
  UNIT_LABEL,
  type AdminMenuItem,
  type MenuItemTracking,
} from "@snapdine/types";
import { Button, Input, NativeSelect, Skeleton, cn, formatMoney } from "@snapdine/ui";
import { Boxes, Minus, PackageSearch, Plus, Trash2 } from "lucide-react";
import Link from "next/link";
import { useEffect, useMemo, useState } from "react";
import { errorMessage } from "@/lib/api-client";
import { foodCostPercent, foodCostTone, formatQty, isQtyString } from "@/lib/inventory/inventory-ui";
import { isPlanLocked, useInventoryAction, useInventoryOverview, useMenuTracking } from "@/lib/inventory/use-inventory";

interface Line {
  inventoryItemId: string;
  qtyPerPortion: string;
}

const MODES: Array<{ value: MenuTrackingMode; label: string; hint: string }> = [
  { value: MenuTrackingMode.NONE, label: "Don't track", hint: "Always orderable unless you switch it off." },
  { value: MenuTrackingMode.PORTIONS, label: "Portions", hint: "Count ready portions — great for desserts and specials." },
  { value: MenuTrackingMode.RECIPE, label: "Recipe", hint: "Uses ingredients from your stock with every sale." },
];

const TONE_TEXT = {
  success: "text-tone-success-foreground",
  warning: "text-tone-warning-foreground",
  danger: "text-tone-danger-foreground",
  neutral: "text-muted-foreground",
} as const;

/**
 * Menu editor → "Stock tracking": how a dish draws on inventory. Saved on
 * its own (it's a different endpoint from the dish details), so a manager
 * can tune a recipe without touching the rest of the form.
 */
export function TrackingSection({ item, currency }: { item: AdminMenuItem; currency: string }) {
  const tracking = useMenuTracking(item.id);
  const locked = isPlanLocked(tracking.error);
  const inventory = useInventoryOverview({ enabled: !locked && tracking.isSuccess });
  const [mode, setMode] = useState<MenuTrackingMode>(MenuTrackingMode.NONE);
  const [portions, setPortions] = useState("0");
  const [lines, setLines] = useState<Line[]>([]);
  const [error, setError] = useState<string | null>(null);

  const reset = (t: MenuItemTracking) => {
    setMode(t.trackingMode);
    setPortions(String(t.portionsRemaining ?? 0));
    setLines(t.lines.map((l) => ({ inventoryItemId: l.inventoryItemId, qtyPerPortion: String(Number(l.qtyPerPortion)) })));
    setError(null);
  };
  useEffect(() => {
    if (tracking.data) reset(tracking.data);
  }, [tracking.data]);

  const save = useInventoryAction<MenuItemTracking>({ onSuccess: reset });

  const items = useMemo(
    () => (inventory.data?.items ?? []).slice().sort((a, b) => a.name.localeCompare(b.name)),
    [inventory.data],
  );
  const byId = useMemo(() => new Map(items.map((i) => [i.id, i])), [items]);
  const recipeCost = lines.reduce((sum, l) => {
    const inv = byId.get(l.inventoryItemId);
    return inv && isQtyString(l.qtyPerPortion) ? sum + Number(l.qtyPerPortion) * Number(inv.costPerUnit) : sum;
  }, 0);
  const percent = foodCostPercent(recipeCost, Number(item.price));
  const tone = foodCostTone(percent);

  if (locked) {
    return (
      <Shell>
        <p className="text-sm text-muted-foreground">{errorMessage(tracking.error)}</p>
      </Shell>
    );
  }
  if (tracking.isPending) {
    return (
      <Shell>
        <Skeleton className="h-10 w-full" />
        <Skeleton className="h-20 w-full" />
      </Shell>
    );
  }
  if (tracking.isError) {
    return (
      <Shell>
        <p className="text-sm text-destructive">{errorMessage(tracking.error)}</p>
        <Button type="button" size="sm" variant="outline" onClick={() => tracking.refetch()}>
          Try again
        </Button>
      </Shell>
    );
  }

  const submit = () => {
    setError(null);
    if (mode === MenuTrackingMode.PORTIONS) {
      const n = Number(portions);
      if (!Number.isInteger(n) || n < 0 || n > INVENTORY_LIMITS.portionsMax) return setError("Portions must be a whole number, 0 or more.");
    }
    if (mode === MenuTrackingMode.RECIPE) {
      if (!lines.length) return setError("Add at least one ingredient.");
      if (lines.some((l) => !l.inventoryItemId)) return setError("Choose an ingredient on every line.");
      if (lines.some((l) => !isQtyString(l.qtyPerPortion))) return setError("Each ingredient needs an amount per portion above 0.");
      if (new Set(lines.map((l) => l.inventoryItemId)).size !== lines.length) return setError("Each ingredient can only appear once.");
    }
    save.mutate({
      path: `/admin/menu/items/${item.id}/tracking`,
      method: "PUT",
      body: {
        trackingMode: mode,
        ...(mode === MenuTrackingMode.PORTIONS ? { portionsRemaining: Number(portions) } : {}),
        ...(mode === MenuTrackingMode.RECIPE ? { lines: lines.map((l) => ({ ...l, qtyPerPortion: l.qtyPerPortion.trim() })) } : {}),
      },
      success: `Stock tracking saved for ${item.name}`,
    });
  };

  const t = tracking.data;
  const dirty =
    mode !== t.trackingMode ||
    (mode === MenuTrackingMode.PORTIONS && Number(portions) !== (t.portionsRemaining ?? 0)) ||
    (mode === MenuTrackingMode.RECIPE &&
      JSON.stringify(lines) !==
        JSON.stringify(t.lines.map((l) => ({ inventoryItemId: l.inventoryItemId, qtyPerPortion: String(Number(l.qtyPerPortion)) }))));

  return (
    <Shell
      status={
        t.trackingMode !== MenuTrackingMode.NONE && t.portionsAvailable !== null ? (
          <span className={cn("text-xs font-semibold", t.portionsAvailable > 0 ? "text-muted-foreground" : "text-tone-danger-foreground")}>
            {t.portionsAvailable > 0 ? `${t.portionsAvailable} can be sold now` : "Sold out"}
          </span>
        ) : undefined
      }
    >
      <div role="radiogroup" aria-label="How to track this dish" className="grid grid-cols-3 gap-1 rounded-xl bg-muted p-1">
        {MODES.map((m) => (
          <button
            key={m.value}
            type="button"
            role="radio"
            aria-checked={mode === m.value}
            onClick={() => setMode(m.value)}
            className={cn(
              "rounded-lg px-2 py-2 text-sm font-semibold transition",
              mode === m.value ? "bg-background text-foreground shadow-sm" : "text-muted-foreground hover:text-foreground",
            )}
          >
            {m.label}
          </button>
        ))}
      </div>
      <p className="text-sm text-muted-foreground">{MODES.find((m) => m.value === mode)?.hint}</p>

      {mode === MenuTrackingMode.PORTIONS && (
        <div className="flex items-center gap-3">
          <div className="inline-flex h-12 items-center rounded-xl border-2" role="group" aria-label="Portions ready">
            <button
              type="button"
              className="grid size-11 place-items-center disabled:opacity-40"
              aria-label="One fewer portion"
              disabled={Number(portions) <= 0}
              onClick={() => setPortions(String(Math.max(0, (Number(portions) || 0) - 1)))}
            >
              <Minus className="size-4" />
            </button>
            <Input
              aria-label="Portions ready"
              inputMode="numeric"
              value={portions}
              onChange={(e) => setPortions(e.target.value.replace(/\D/g, ""))}
              className="h-10 w-20 border-0 text-center text-lg font-bold tabular-nums shadow-none focus-visible:ring-0"
            />
            <button
              type="button"
              className="grid size-11 place-items-center"
              aria-label="One more portion"
              onClick={() => setPortions(String((Number(portions) || 0) + 1))}
            >
              <Plus className="size-4" />
            </button>
          </div>
          <span className="text-sm text-muted-foreground">portions ready</span>
        </div>
      )}

      {mode === MenuTrackingMode.RECIPE && (
        <div className="space-y-3">
          {inventory.isPending ? (
            <Skeleton className="h-12 w-full" />
          ) : items.length === 0 ? (
            <div className="flex items-start gap-3 rounded-lg border border-dashed p-3 text-sm">
              <PackageSearch className="mt-0.5 size-4 shrink-0 text-muted-foreground" aria-hidden />
              <p>
                Add your ingredients first in{" "}
                <Link href="/admin/inventory" className="font-semibold text-primary underline-offset-4 hover:underline">
                  Inventory
                </Link>
                , then build the recipe here.
              </p>
            </div>
          ) : (
            <>
              <ul className="space-y-2">
                {lines.map((line, index) => {
                  const inv = byId.get(line.inventoryItemId);
                  const lineCost = inv && isQtyString(line.qtyPerPortion) ? Number(line.qtyPerPortion) * Number(inv.costPerUnit) : null;
                  return (
                    <li key={index} className="grid grid-cols-[1fr_7.5rem_auto] items-center gap-2">
                      <NativeSelect
                        aria-label={`Ingredient ${index + 1}`}
                        value={line.inventoryItemId}
                        onChange={(e) => setLines(lines.map((l, i) => (i === index ? { ...l, inventoryItemId: e.target.value } : l)))}
                      >
                        <option value="">Choose ingredient…</option>
                        {items.map((i) => (
                          <option key={i.id} value={i.id} disabled={i.id !== line.inventoryItemId && lines.some((l) => l.inventoryItemId === i.id)}>
                            {i.name} ({formatQty(i.currentQty, i.unit)} left)
                          </option>
                        ))}
                      </NativeSelect>
                      <div className="relative">
                        <Input
                          aria-label={`Amount of ${inv?.name ?? "ingredient"} per portion`}
                          inputMode="decimal"
                          value={line.qtyPerPortion}
                          placeholder="0.2"
                          onChange={(e) =>
                            setLines(lines.map((l, i) => (i === index ? { ...l, qtyPerPortion: e.target.value.replace(",", ".") } : l)))
                          }
                          className="pr-10 tabular-nums"
                        />
                        <span className="pointer-events-none absolute inset-y-0 right-3 flex items-center text-xs font-semibold text-muted-foreground">
                          {inv ? UNIT_LABEL[inv.unit] : ""}
                        </span>
                      </div>
                      <Button
                        type="button"
                        variant="ghost"
                        size="icon"
                        aria-label={`Remove ${inv?.name ?? "ingredient"}`}
                        onClick={() => setLines(lines.filter((_, i) => i !== index))}
                      >
                        <Trash2 />
                      </Button>
                      {lineCost !== null && (
                        <p className="col-span-3 -mt-1 text-xs text-muted-foreground tabular-nums">
                          {formatMoney(lineCost.toFixed(2), currency)} per portion
                        </p>
                      )}
                    </li>
                  );
                })}
              </ul>
              <Button
                type="button"
                variant="outline"
                size="sm"
                disabled={lines.length >= INVENTORY_LIMITS.recipeLinesMax}
                onClick={() => setLines([...lines, { inventoryItemId: "", qtyPerPortion: "" }])}
              >
                <Plus /> Add ingredient
              </Button>
              {lines.length > 0 && <FoodCost cost={recipeCost} percent={percent} tone={tone} currency={currency} />}
            </>
          )}
        </div>
      )}

      {error && (
        <p role="alert" className="text-sm font-medium text-destructive">
          {error}
        </p>
      )}
      <div className="flex justify-end gap-2">
        {dirty && (
          <Button type="button" variant="ghost" size="sm" onClick={() => reset(t)}>
            Undo
          </Button>
        )}
        <Button type="button" size="sm" variant={dirty ? "default" : "outline"} disabled={!dirty} loading={save.isPending} onClick={submit}>
          Save tracking
        </Button>
      </div>
    </Shell>
  );
}

function FoodCost({
  cost,
  percent,
  tone,
  currency,
}: {
  cost: number;
  percent: number | null;
  tone: keyof typeof TONE_TEXT;
  currency: string;
}) {
  return (
    <div className="flex items-center justify-between rounded-lg bg-muted/60 px-3 py-2 text-sm">
      <span className="text-muted-foreground">Food cost per portion</span>
      <span className="font-semibold tabular-nums">
        {formatMoney(cost.toFixed(2), currency)}
        {percent !== null && (
          <span className={cn("ml-2", TONE_TEXT[tone])}>
            {percent}% of price{tone === "danger" ? " — high" : tone === "warning" ? " — watch it" : ""}
          </span>
        )}
      </span>
    </div>
  );
}

function Shell({ children, status }: { children: React.ReactNode; status?: React.ReactNode }) {
  return (
    <section className="space-y-3 rounded-xl border p-4" aria-labelledby="tracking-title">
      <div className="flex items-center justify-between gap-2">
        <h3 id="tracking-title" className="flex items-center gap-2 text-sm font-semibold">
          <Boxes className="size-4 text-primary" aria-hidden /> Stock tracking
        </h3>
        {status}
      </div>
      {children}
    </section>
  );
}
