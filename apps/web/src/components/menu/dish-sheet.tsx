"use client";

import { ORDER_LINE_QTY_MAX, ORDER_NOTE_MAX } from "@snapdine/types";
import {
  Badge,
  Button,
  Sheet,
  SheetContent,
  SheetDescription,
  SheetTitle,
  Textarea,
  formatMoney,
} from "@snapdine/ui";
import { Minus, Plus } from "lucide-react";
import { useEffect, useState } from "react";
import { orderableMax, type PublicMenuItem } from "@/lib/menu/public-menu";
import { formatMinor, toMinor } from "@/lib/money";
import { DishImage, RatingChip, StockTag, VegMark } from "./dish-card";

/** Full details for one dish: photo, description, allergens, quantity + notes. */
export function DishSheet({
  item,
  currency,
  onClose,
  onAdd,
  readOnly = false,
}: {
  item: PublicMenuItem | null;
  currency: string;
  onClose: () => void;
  onAdd: (item: PublicMenuItem, quantity: number, notes: string) => void;
  /** Browsing without a table session: details only, no ordering. */
  readOnly?: boolean;
}) {
  const [quantity, setQuantity] = useState(1);
  const soldOut = !!item?.soldOut;
  const max = item ? Math.min(ORDER_LINE_QTY_MAX, orderableMax(item)) : ORDER_LINE_QTY_MAX;
  const [notes, setNotes] = useState("");
  useEffect(() => {
    setQuantity(1);
    setNotes("");
  }, [item?.id]);

  return (
    <Sheet open={!!item} onOpenChange={(open) => !open && onClose()}>
      <SheetContent className="sm:w-[28rem]">
        {item && (
          <>
            <div className="min-h-0 flex-1 overflow-y-auto">
              <DishImage item={item} className="aspect-[4/3] w-full" />
              <div className="space-y-4 px-5 py-5">
                <div className="space-y-1.5">
                  <div className="flex items-start gap-2 pr-8">
                    {item.isVegetarian && <VegMark className="mt-1.5" />}
                    <SheetTitle className="text-2xl leading-tight">{item.name}</SheetTitle>
                  </div>
                  <div className="flex items-center gap-3">
                    <span className="text-lg font-bold tabular-nums">{formatMoney(item.price, currency)}</span>
                    <RatingChip rating={item.rating} />
                  </div>
                  <StockTag item={item} />
                </div>
                <SheetDescription className="text-base text-foreground/80">
                  {item.description || "Freshly prepared in our kitchen."}
                </SheetDescription>
                {item.allergens.length > 0 && (
                  <div className="space-y-1.5">
                    <p className="text-xs font-semibold uppercase tracking-wider text-muted-foreground">Contains</p>
                    <div className="flex flex-wrap gap-1.5">
                      {item.allergens.map((a) => (
                        <Badge key={a} variant="neutral" className="capitalize">
                          {a}
                        </Badge>
                      ))}
                    </div>
                  </div>
                )}
                {!readOnly && (
                <div className="space-y-1.5">
                  <label htmlFor="dish-notes" className="text-sm font-semibold">
                    Special instructions <span className="font-normal text-muted-foreground">(optional)</span>
                  </label>
                  <Textarea
                    id="dish-notes"
                    rows={2}
                    maxLength={ORDER_NOTE_MAX}
                    value={notes}
                    onChange={(e) => setNotes(e.target.value)}
                    placeholder="e.g. less spicy, no onions"
                  />
                </div>
                )}
              </div>
            </div>
            {!readOnly && soldOut && (
              <div className="border-t bg-card p-4 pb-[max(1rem,env(safe-area-inset-bottom))]">
                <Button size="lg" className="h-12 w-full text-base" disabled>
                  Sold out for now
                </Button>
              </div>
            )}
            {!readOnly && !soldOut && (
            <div className="flex items-center gap-3 border-t bg-card p-4 pb-[max(1rem,env(safe-area-inset-bottom))]">
              <div className="inline-flex h-12 items-center rounded-xl border-2" role="group" aria-label="Quantity">
                <button
                  type="button"
                  className="grid size-11 place-items-center disabled:opacity-40"
                  onClick={() => setQuantity((q) => Math.max(1, q - 1))}
                  disabled={quantity <= 1}
                  aria-label="One less"
                >
                  <Minus className="size-4" />
                </button>
                <output aria-live="polite" className="min-w-[1.5rem] text-center font-bold tabular-nums">
                  {quantity}
                </output>
                <button
                  type="button"
                  className="grid size-11 place-items-center disabled:opacity-40"
                  onClick={() => setQuantity((q) => Math.min(max, q + 1))}
                  disabled={quantity >= max}
                  aria-label="One more"
                >
                  <Plus className="size-4" />
                </button>
              </div>
              <Button size="lg" className="h-12 flex-1 text-base" onClick={() => onAdd(item, quantity, notes)}>
                Add to cart · {formatMinor(toMinor(item.price) * quantity, currency)}
              </Button>
            </div>
            )}
          </>
        )}
      </SheetContent>
    </Sheet>
  );
}
