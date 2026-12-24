"use client";

import { ORDER_LINE_QTY_MAX } from "@snapdine/types";
import { Badge, EmptyState, Input, cn, formatMoney, toast } from "@snapdine/ui";
import { Minus, Plus, Search, SearchX, X } from "lucide-react";
import { useDeferredValue, useMemo, useState } from "react";
import { addToCart, capDishQuantity, quantityOf, setQuantity, type Cart } from "@/lib/menu/cart";
import { orderableMax, type PublicMenu, type PublicMenuItem } from "@/lib/menu/public-menu";
import { CategoryTabs, useScrollSpy } from "./category-tabs";
import { DishCard, StockTag, VegMark } from "./dish-card";
import { DishSheet } from "./dish-sheet";

export { VegMark };

function QuantityStepper({
  item,
  quantity,
  onChange,
}: {
  item: PublicMenuItem;
  quantity: number;
  onChange: (quantity: number) => void;
}) {
  const max = Math.min(ORDER_LINE_QTY_MAX, orderableMax(item));
  if (item.soldOut && !quantity) {
    return (
      <span className="inline-flex h-11 min-w-[5.5rem] items-center justify-center rounded-xl border-2 border-dashed px-3 text-sm font-semibold text-muted-foreground">
        Sold out
      </span>
    );
  }
  if (!quantity) {
    return (
      <button
        type="button"
        onClick={() => onChange(1)}
        aria-label={`Add ${item.name}`}
        className="inline-flex h-11 min-w-[5.5rem] items-center justify-center gap-1.5 rounded-xl border-2 border-primary bg-background px-4 text-sm font-bold text-primary transition active:scale-95"
      >
        <Plus className="size-4" aria-hidden /> Add
      </button>
    );
  }
  return (
    <div
      role="group"
      aria-label={`${item.name} quantity`}
      className="inline-flex h-11 items-center rounded-xl bg-primary text-primary-foreground shadow-sm"
    >
      <button
        type="button"
        onClick={() => onChange(quantity - 1)}
        aria-label={quantity === 1 ? `Remove ${item.name}` : `One less ${item.name}`}
        className="grid size-11 place-items-center rounded-l-xl transition active:scale-90"
      >
        <Minus className="size-4" aria-hidden />
      </button>
      <output aria-live="polite" className="min-w-[1.75rem] text-center text-base font-bold tabular-nums">
        {quantity}
      </output>
      <button
        type="button"
        onClick={() => onChange(quantity + 1)}
        disabled={quantity >= max}
        aria-label={`One more ${item.name}`}
        className="grid size-11 place-items-center rounded-r-xl transition active:scale-90 disabled:opacity-50"
      >
        <Plus className="size-4" aria-hidden />
      </button>
    </div>
  );
}

/** Compact row: the waiter's fast list (Module 5). */
function ItemRow({
  item,
  currency,
  quantity,
  onQuantity,
}: {
  item: PublicMenuItem;
  currency: string;
  quantity?: number;
  onQuantity?: (quantity: number) => void;
}) {
  const ordering = !!onQuantity;
  return (
    <li className={cn("flex gap-4 p-4", ordering && quantity && "bg-primary/5", item.soldOut && "opacity-60")}>
      <div className="min-w-0 flex-1 space-y-1.5">
        <div className="flex items-center gap-2">
          {item.isVegetarian && <VegMark />}
          <h3 className="font-semibold leading-snug">{item.name}</h3>
        </div>
        {item.description && <p className="line-clamp-2 text-sm text-muted-foreground">{item.description}</p>}
        <p className="font-semibold tabular-nums">{formatMoney(item.price, currency)}</p>
        <StockTag item={item} />
        {item.allergens.length > 0 && (
          <div className="flex flex-wrap gap-1.5">
            {item.allergens.map((allergen) => (
              <Badge key={allergen} variant="neutral" className="capitalize">
                {allergen}
              </Badge>
            ))}
          </div>
        )}
      </div>
      <div className="flex shrink-0 flex-col items-end justify-between gap-3">
        {item.photoUrl && (
          // eslint-disable-next-line @next/next/no-img-element -- restaurant-hosted photos, arbitrary origins
          <img src={item.photoUrl} alt="" loading="lazy" className="size-20 rounded-lg object-cover sm:size-24" />
        )}
        {ordering && <QuantityStepper item={item} quantity={quantity ?? 0} onChange={onQuantity} />}
      </div>
    </li>
  );
}

const anchor = (id: string | null) => `cat-${id ?? "more"}`;

/**
 * The menu as guests and waiters see it — built once, shared by the guest
 * PWA (`variant="guest"`: photo cards, scroll-spy tabs, detail sheet) and
 * the waiter's manual order (`variant="compact"`: fast rows). Pass `cart` +
 * `onCartChange` to make dishes orderable; without them it's read-only.
 */
export function MenuBrowser({
  menu,
  currency = menu.restaurant.currency ?? "INR",
  cart,
  onCartChange,
  variant = "compact",
  stickyClassName = "top-16",
  stickyOffset = 64,
}: {
  menu: PublicMenu;
  currency?: string;
  cart?: Cart;
  onCartChange?: (cart: Cart) => void;
  variant?: "compact" | "guest";
  /** Where the category bar sticks (below the page's own header). */
  stickyClassName?: string;
  /** Pixel height above the sticky bar, for scroll-spy (guest variant). */
  stickyOffset?: number;
}) {
  const [query, setQuery] = useState("");
  const deferred = useDeferredValue(query.trim().toLowerCase());
  const [searching, setSearching] = useState(false);
  const [legacyActive, setLegacyActive] = useState<string | null>(null);
  const [open, setOpen] = useState<PublicMenuItem | null>(null);
  const ordering = !!cart && !!onCartChange;
  const guest = variant === "guest";

  const categories = useMemo(() => {
    if (!deferred) return menu.categories;
    return menu.categories
      .map((c) => ({
        ...c,
        items: c.items.filter(
          (i) => i.name.toLowerCase().includes(deferred) || i.description?.toLowerCase().includes(deferred),
        ),
      }))
      .filter((c) => c.items.length > 0);
  }, [menu.categories, deferred]);

  const sectionIds = useMemo(() => categories.map((c) => anchor(c.id)), [categories]);
  // Sticky bar height ≈ 112px (search row + tabs) under the page header.
  const [spyActive, jumpTo] = useScrollSpy(guest ? sectionIds : [], stickyOffset + 112);

  const quickAdd = (item: PublicMenuItem) => {
    if (!ordering) return setOpen(item);
    if (item.soldOut) return;
    if (quantityOf(cart, item.id) >= orderableMax(item)) {
      toast.info(`Only ${item.portionsLeft ?? 0} ${item.name} left`, { duration: 2000 });
      return;
    }
    onCartChange(setQuantity(cart, item, (cart.find((l) => l.key === item.id)?.quantity ?? 0) + 1));
    navigator.vibrate?.(15);
  };

  const searchBox = (
    <label className="relative block flex-1">
      <span className="sr-only">Search the menu</span>
      <Search className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" />
      <Input
        type="search"
        value={query}
        autoFocus={guest && searching}
        onChange={(e) => setQuery(e.target.value)}
        placeholder="Search dishes"
        className="h-11 rounded-full pl-9 text-base"
      />
    </label>
  );

  return (
    <div className="space-y-6">
      <div className={cn("sticky z-20 -mx-4 space-y-3 bg-background/90 px-4 pb-3 pt-2 backdrop-blur", stickyClassName)}>
        {guest ? (
          <div className="flex items-center gap-2">
            {searching ? (
              <>
                {searchBox}
                <button
                  type="button"
                  aria-label="Close search"
                  onClick={() => {
                    setSearching(false);
                    setQuery("");
                  }}
                  className="grid size-11 place-items-center rounded-full hover:bg-accent"
                >
                  <X className="size-5" />
                </button>
              </>
            ) : (
              <>
                <div className="min-w-0 flex-1">
                  {!deferred && menu.categories.length > 1 && (
                    <CategoryTabs
                      categories={categories.map((c) => ({ id: anchor(c.id), name: c.name }))}
                      active={spyActive}
                      onSelect={jumpTo}
                    />
                  )}
                </div>
                <button
                  type="button"
                  aria-label="Search the menu"
                  onClick={() => setSearching(true)}
                  className="grid size-11 shrink-0 place-items-center rounded-full border bg-card"
                >
                  <Search className="size-5" />
                </button>
              </>
            )}
          </div>
        ) : (
          <>
            {searchBox}
            {!deferred && menu.categories.length > 1 && (
              <nav aria-label="Menu categories" className="scrollbar-none -mx-4 flex gap-2 overflow-x-auto px-4">
                {menu.categories.map((category) => {
                  const id = anchor(category.id);
                  return (
                    <a
                      key={id}
                      href={`#${id}`}
                      onClick={() => setLegacyActive(id)}
                      className={cn(
                        "shrink-0 rounded-full border px-4 py-2 text-sm font-medium transition-colors",
                        legacyActive === id ? "border-primary bg-primary text-primary-foreground" : "bg-card hover:bg-accent",
                      )}
                    >
                      {category.name}
                    </a>
                  );
                })}
              </nav>
            )}
          </>
        )}
      </div>

      {categories.length === 0 && (
        <EmptyState
          icon={<SearchX />}
          title={`Nothing matches “${query.trim()}”`}
          description="Try another name, or clear the search."
        />
      )}

      {categories.map((category) => (
        <section key={anchor(category.id)} id={anchor(category.id)} className="scroll-mt-44 space-y-3">
          <h2 className={cn("font-bold tracking-tight", guest ? "text-2xl" : "text-xl")}>{category.name}</h2>
          {guest ? (
            <ul className="grid gap-3 sm:grid-cols-2">
              {category.items.map((item) => (
                <DishCard
                  key={item.id}
                  item={item}
                  currency={currency}
                  quantity={cart ? quantityOf(cart, item.id) : 0}
                  onOpen={() => setOpen(item)}
                  onQuickAdd={() => quickAdd(item)}
                />
              ))}
            </ul>
          ) : (
            <ul className="divide-y overflow-hidden rounded-xl border bg-card">
              {category.items.map((item) => (
                <ItemRow
                  key={item.id}
                  item={item}
                  currency={currency}
                  {...(ordering
                    ? {
                        quantity: quantityOf(cart, item.id),
                        onQuantity: (qty: number) => onCartChange(setQuantity(cart, item, qty)),
                      }
                    : {})}
                />
              ))}
            </ul>
          )}
        </section>
      ))}

      {guest && (
        <DishSheet
          item={open}
          currency={currency}
          readOnly={!ordering}
          onClose={() => setOpen(null)}
          onAdd={(item, qty, notes) => {
            if (ordering) {
              const max = orderableMax(item);
              let next = addToCart(cart, item, qty, notes);
              if (quantityOf(next, item.id) > max) {
                // Never let the cart ask for more than the kitchen has left.
                next = capDishQuantity(next, item.id, max);
                toast.info(`Only ${max} ${item.name} left — your cart has all of them`, { duration: 2500 });
              } else {
                toast.success(`Added ${qty} × ${item.name}`, { duration: 1500 });
              }
              onCartChange(next);
            }
            setOpen(null);
          }}
        />
      )}
    </div>
  );
}
