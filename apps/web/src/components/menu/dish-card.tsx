"use client";

import { cn, formatMoney } from "@snapdine/ui";
import { Flame, Plus, Star } from "lucide-react";
import { orderableMax, type PublicMenuItem } from "@/lib/menu/public-menu";

export function VegMark({ className }: { className?: string }) {
  return (
    <span
      className={cn(
        "inline-flex size-4 shrink-0 items-center justify-center rounded-[3px] border-2 border-tone-success bg-background",
        className,
      )}
      title="Vegetarian"
    >
      <span className="size-1.5 rounded-full bg-tone-success" />
      <span className="sr-only">Vegetarian</span>
    </span>
  );
}

export function RatingChip({
  rating,
  className,
}: {
  rating: PublicMenuItem["rating"];
  className?: string;
}) {
  if (!rating) return null;
  return (
    <span
      className={cn(
        "inline-flex items-center gap-1 text-sm font-semibold",
        className,
      )}
    >
      <Star className="size-3.5 fill-amber-400 text-amber-400" aria-hidden />
      {rating.average.toFixed(1)}
      <span className="font-normal text-muted-foreground">
        ({rating.count})
      </span>
      <span className="sr-only">out of 5 from {rating.count} ratings</span>
    </span>
  );
}

/**
 * Module 10: "Sold out" (greyed, can't add) or a gentle "Only N left" nudge.
 * Text + icon, never colour alone. Renders nothing for normal dishes.
 */
export function StockTag({
  item,
  className,
}: {
  item: Pick<PublicMenuItem, "soldOut" | "portionsLeft">;
  className?: string;
}) {
  if (item.soldOut) {
    return (
      <span
        className={cn(
          "inline-flex w-fit items-center rounded-full bg-tone-neutral-subtle px-2 py-0.5 text-xs font-bold uppercase tracking-wide text-tone-neutral-foreground",
          className,
        )}
      >
        Sold out
      </span>
    );
  }
  if (typeof item.portionsLeft === "number" && item.portionsLeft > 0) {
    return (
      <span
        className={cn(
          "inline-flex w-fit items-center gap-1 rounded-full bg-tone-warning-subtle px-2 py-0.5 text-xs font-semibold text-tone-warning-foreground",
          className,
        )}
      >
        <Flame className="size-3" aria-hidden /> Only {item.portionsLeft} left
      </span>
    );
  }
  return null;
}

// A soft, food-like gradient + initial for dishes without a photo, so the
// grid never shows broken or empty image boxes.
const PLACEHOLDER = [
  "from-orange-200 to-rose-200 dark:from-orange-900/60 dark:to-rose-900/60",
  "from-amber-200 to-lime-200 dark:from-amber-900/60 dark:to-lime-900/60",
  "from-sky-200 to-violet-200 dark:from-sky-900/60 dark:to-violet-900/60",
  "from-emerald-200 to-teal-200 dark:from-emerald-900/60 dark:to-teal-900/60",
];
export function DishImage({
  item,
  className,
}: {
  item: PublicMenuItem;
  className?: string;
}) {
  if (item.photoUrl) {
    return (
      // eslint-disable-next-line @next/next/no-img-element -- restaurant-hosted photos, arbitrary origins
      <img
        src={item.photoUrl}
        alt=""
        loading="lazy"
        decoding="async"
        className={cn("bg-muted object-cover", className)}
      />
    );
  }
  const tone = PLACEHOLDER[item.name.length % PLACEHOLDER.length];
  return (
    <div
      aria-hidden
      className={cn(
        "grid place-items-center bg-gradient-to-br",
        tone,
        className,
      )}
    >
      <span className="text-3xl font-black text-foreground/30">
        {item.name.slice(0, 1).toUpperCase()}
      </span>
    </div>
  );
}

/** Delivery-app style dish card: big photo, name, rating, price, quick add. */
export function DishCard({
  item,
  currency,
  quantity,
  onOpen,
  onQuickAdd,
}: {
  item: PublicMenuItem;
  currency: string;
  quantity: number;
  onOpen: () => void;
  /** Omit for read-only menus (marketplace preview): no add button. */
  onQuickAdd?: () => void;
}) {
  const soldOut = !!item.soldOut;
  const atMax = quantity >= orderableMax(item);
  return (
    <li className={cn("group relative", soldOut && "opacity-70")}>
      <button
        type="button"
        onClick={onOpen}
        className={cn(
          "flex w-full gap-3 rounded-2xl border bg-card p-3 text-left shadow-sm transition active:scale-[0.99] sm:flex-col sm:p-0",
          quantity > 0 && "border-primary/50 ring-1 ring-primary/30",
        )}
      >
        <DishImage
          item={item}
          className={cn(
            "order-2 size-28 shrink-0 rounded-xl sm:order-none sm:aspect-[4/3] sm:h-auto sm:w-full sm:rounded-b-none sm:rounded-t-2xl",
            soldOut && "grayscale",
          )}
        />
        <span className="flex min-w-0 flex-1 flex-col gap-1 sm:px-4 sm:pb-4">
          <span className="flex items-start gap-2">
            {item.isVegetarian && <VegMark className="mt-1" />}
            <span className="font-semibold leading-snug">{item.name}</span>
          </span>
          <RatingChip rating={item.rating} />
          <StockTag item={item} />
          {item.description && (
            <span className="line-clamp-2 text-sm text-muted-foreground">
              {item.description}
            </span>
          )}
          <span className="mt-auto pt-1 font-bold tabular-nums">
            {formatMoney(item.price, currency)}
          </span>
        </span>
      </button>
      {/* Quick add sits on the photo corner, outside the open-details button. */}
      {onQuickAdd && !soldOut && (
        <button
          type="button"
          onClick={onQuickAdd}
          disabled={atMax && quantity > 0}
          aria-label={
            quantity
              ? `Add another ${item.name} (${quantity} in cart)`
              : `Add ${item.name}`
          }
          className="absolute bottom-4 right-4 grid h-10 min-w-10 place-items-center rounded-full bg-background px-2 text-primary shadow-md ring-1 ring-border transition active:scale-90 disabled:cursor-not-allowed sm:bottom-auto sm:top-3"
        >
          {quantity ? (
            <span className="px-1 text-sm font-bold tabular-nums">
              {quantity}
            </span>
          ) : (
            <Plus className="size-5" aria-hidden />
          )}
        </button>
      )}
    </li>
  );
}
