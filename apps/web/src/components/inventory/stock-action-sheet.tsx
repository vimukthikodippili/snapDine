"use client";

import {
  INVENTORY_LIMITS,
  UNIT_LABEL,
  WASTE_REASON_LABEL,
  WasteReason,
  type InventoryItemView,
  type InventoryUnit,
} from "@snapdine/types";
import {
  Button,
  FormField,
  Input,
  Sheet,
  SheetBody,
  SheetContent,
  SheetDescription,
  SheetHeader,
  SheetTitle,
  Textarea,
  cn,
} from "@snapdine/ui";
import { Minus, PackagePlus, Plus, Scale, Trash2 } from "lucide-react";
import { useEffect, useState } from "react";
import { formatQty, isQtyString, qtyString, stepFor, stepQty } from "@/lib/inventory/inventory-ui";
import { useInventoryAction } from "@/lib/inventory/use-inventory";
import { StockStatusChip } from "./stock-status";

export type StockAction = "waste" | "receive" | "adjust";

const COPY: Record<StockAction, { title: string; icon: typeof Trash2; cta: string }> = {
  waste: { title: "Log waste", icon: Trash2, cta: "Log waste" },
  receive: { title: "Stock in", icon: PackagePlus, cta: "Add to stock" },
  adjust: { title: "Adjust count", icon: Scale, cta: "Save count" },
};

const QUICK_REASONS = [WasteReason.SPOILED, WasteReason.DROPPED, WasteReason.OVERCOOKED, WasteReason.STAFF_MEAL, WasteReason.OTHER];

/** Big ± stepper with an editable value: taps for the usual, typing when needed. */
export function QtyStepper({
  value,
  onChange,
  unit,
  id,
  label,
  min = 0,
}: {
  value: string;
  onChange: (value: string) => void;
  unit: InventoryUnit;
  id: string;
  label: string;
  min?: number;
}) {
  const step = stepFor(unit);
  const n = Number(value) || 0;
  return (
    <div className="flex items-stretch gap-2" role="group" aria-label={label}>
      <Button
        type="button"
        variant="outline"
        className="size-14 shrink-0 rounded-xl [&_svg]:size-6"
        aria-label={`Less (−${step} ${UNIT_LABEL[unit]})`}
        disabled={n <= min}
        onClick={() => onChange(qtyString(stepQty(n, -step, min)))}
      >
        <Minus />
      </Button>
      <div className="relative flex-1">
        <Input
          id={id}
          inputMode="decimal"
          autoComplete="off"
          value={value}
          onChange={(e) => onChange(e.target.value.replace(",", "."))}
          className="h-14 rounded-xl pr-14 text-center text-2xl font-bold tabular-nums"
          aria-label={`${label} in ${UNIT_LABEL[unit]}`}
        />
        <span className="pointer-events-none absolute inset-y-0 right-4 flex items-center text-sm font-semibold text-muted-foreground">
          {UNIT_LABEL[unit]}
        </span>
      </div>
      <Button
        type="button"
        variant="outline"
        className="size-14 shrink-0 rounded-xl [&_svg]:size-6"
        aria-label={`More (+${step} ${UNIT_LABEL[unit]})`}
        onClick={() => onChange(qtyString(stepQty(n, step)))}
      >
        <Plus />
      </Button>
    </div>
  );
}

/**
 * Stock in / Log waste / Adjust count for one item, in two taps for the
 * common case. Shared by the admin stock sheet and the kitchen screen; the
 * kitchen can't set prices (`canEditCost`) and uses its own endpoints.
 */
export function StockActionSheet({
  item,
  action,
  onClose,
  scope,
  orderId,
  initialQty,
}: {
  item: InventoryItemView | null;
  action: StockAction;
  onClose: () => void;
  scope: "admin" | "kitchen";
  /** Waste from a cancelled order (KDS "log as waste instead?"). */
  orderId?: string;
  /** Prefill, e.g. the shopping list's suggested amount. */
  initialQty?: string;
}) {
  const admin = scope === "admin";
  const [qty, setQty] = useState("");
  const [reason, setReason] = useState<WasteReason | null>(null);
  const [note, setNote] = useState("");
  const [cost, setCost] = useState("");
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!item) return;
    setQty(
      action === "adjust"
        ? qtyString(Number(item.currentQty))
        : initialQty && Number(initialQty) > 0
          ? qtyString(Number(initialQty))
          : qtyString(stepFor(item.unit)),
    );
    setReason(null);
    setNote("");
    setCost(Number(item.costPerUnit) > 0 ? String(Number(item.costPerUnit)) : "");
    setError(null);
  }, [item, action, initialQty]);

  const run = useInventoryAction({ onSuccess: onClose });
  if (!item) return null;

  const copy = COPY[action];
  const Icon = copy.icon;
  const current = Number(item.currentQty);
  const n = Number(qty);
  const validQty = isQtyString(qty, { allowZero: action === "adjust" });
  const after = action === "waste" ? current - n : action === "receive" ? current + n : n;
  const tooMuch = action === "waste" && validQty && n > current;

  const submit = () => {
    setError(null);
    if (!validQty) return setError(`Enter a quantity in ${UNIT_LABEL[item.unit]} (up to 3 decimals).`);
    if (tooMuch) return setError(`Only ${formatQty(item.currentQty, item.unit)} in stock — adjust the count if that's wrong.`);
    if (action === "waste" && !reason) return setError("Pick a reason.");
    if (action === "adjust" && !note.trim()) return setError("Say why the count changed (e.g. “Weekly count”).");
    if (admin && action === "receive" && cost && !/^\d{1,8}(\.\d{1,4})?$/.test(cost.trim())) {
      return setError("Enter the price per unit as a number, e.g. 85.50.");
    }

    const base = admin ? `/admin/inventory/items/${item.id}` : `/kitchen/stock/items/${item.id}`;
    const trimmedNote = note.trim() || undefined;
    if (action === "waste") {
      run.mutate({
        path: `${base}/waste`,
        method: "POST",
        body: { qty: qty.trim(), reason, note: trimmedNote, orderId },
        success: `Logged ${formatQty(qty, item.unit)} of ${item.name} as waste`,
      });
    } else if (action === "receive") {
      run.mutate({
        path: `${base}/receive`,
        method: "POST",
        body: { qty: qty.trim(), note: trimmedNote, ...(admin && cost.trim() ? { costPerUnit: cost.trim() } : {}) },
        success: `Added ${formatQty(qty, item.unit)} of ${item.name}`,
      });
    } else {
      run.mutate({
        path: `${base}/adjust`,
        method: "POST",
        body: { countedQty: qty.trim(), reason: note.trim() },
        success: `${item.name} count set to ${formatQty(qty, item.unit)}`,
      });
    }
  };

  return (
    <Sheet open onOpenChange={(open) => !open && onClose()}>
      <SheetContent className="sm:w-[30rem]">
        <SheetHeader>
          <SheetTitle className="flex items-center gap-2">
            <Icon className="size-5 text-primary" aria-hidden /> {copy.title} — {item.name}
          </SheetTitle>
          <SheetDescription className="flex flex-wrap items-center gap-2">
            In stock: <span className="font-semibold text-foreground">{formatQty(item.currentQty, item.unit)}</span>
            <StockStatusChip level={item.level} />
          </SheetDescription>
        </SheetHeader>
        <SheetBody>
          <form
            id="stock-action"
            className="space-y-6"
            onSubmit={(e) => {
              e.preventDefault();
              submit();
            }}
          >
            {action === "waste" && (
              <fieldset className="space-y-2">
                <legend className="text-sm font-semibold">What happened?</legend>
                <div className="grid grid-cols-2 gap-2 sm:grid-cols-3">
                  {QUICK_REASONS.map((r) => (
                    <button
                      key={r}
                      type="button"
                      aria-pressed={reason === r}
                      onClick={() => setReason(r)}
                      className={cn(
                        "h-14 rounded-xl border-2 px-3 text-sm font-semibold transition active:scale-[0.98]",
                        reason === r ? "border-primary bg-primary/10 text-primary" : "border-border hover:bg-accent",
                      )}
                    >
                      {WASTE_REASON_LABEL[r]}
                    </button>
                  ))}
                </div>
              </fieldset>
            )}

            <div className="space-y-2">
              <label htmlFor="stock-qty" className="text-sm font-semibold">
                {action === "adjust" ? "Counted quantity" : action === "waste" ? "How much?" : "How much arrived?"}
              </label>
              <QtyStepper id="stock-qty" label="Quantity" value={qty} onChange={setQty} unit={item.unit} />
              {validQty && (
                <p className={cn("text-sm", tooMuch ? "font-semibold text-destructive" : "text-muted-foreground")}>
                  {tooMuch
                    ? `That's more than the ${formatQty(item.currentQty, item.unit)} in stock.`
                    : `Stock after: ${formatQty(Math.max(0, after), item.unit)}`}
                </p>
              )}
            </div>

            {admin && action === "receive" && (
              <FormField id="stock-cost" label={`Price per ${UNIT_LABEL[item.unit]} (optional)`} hint="Your stock cost becomes the average of old and new prices.">
                <Input inputMode="decimal" value={cost} onChange={(e) => setCost(e.target.value)} placeholder="e.g. 85.50" />
              </FormField>
            )}

            <FormField
              id="stock-note"
              label={action === "adjust" ? "Reason" : "Note (optional)"}
              hint={action === "adjust" ? "Kept in the item's history." : undefined}
            >
              <Textarea
                rows={2}
                maxLength={INVENTORY_LIMITS.reasonMax}
                value={note}
                onChange={(e) => setNote(e.target.value)}
                placeholder={action === "adjust" ? "e.g. Weekly count" : action === "waste" ? "e.g. Fridge left open" : "e.g. Invoice #4411"}
              />
            </FormField>

            {error && (
              <p role="alert" className="rounded-lg bg-tone-danger-subtle px-3 py-2 text-sm font-medium text-tone-danger-foreground">
                {error}
              </p>
            )}
          </form>
        </SheetBody>
        <div className="border-t bg-card p-4 pb-[max(1rem,env(safe-area-inset-bottom))]">
          <Button
            type="submit"
            form="stock-action"
            size="lg"
            className="h-14 w-full text-base"
            loading={run.isPending}
            disabled={tooMuch || (action === "waste" && !reason)}
          >
            {!run.isPending && <Icon />} {copy.cta}
            {validQty && action !== "adjust" ? ` · ${formatQty(qty, item.unit)}` : ""}
          </Button>
        </div>
      </SheetContent>
    </Sheet>
  );
}
