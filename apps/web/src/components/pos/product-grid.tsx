"use client";

import type { PosCatalog, PosProduct } from "@snapdine/types";
import { Input, Skeleton, cn } from "@snapdine/ui";
import { Barcode, Search, Star } from "lucide-react";
import { forwardRef, useMemo, useState } from "react";
import { formatMinor, toMinor } from "@/lib/money";

const QUICK = "__quick";
const ALL = "__all";

export function filterProducts(products: PosProduct[], tab: string, query: string): PosProduct[] {
  const q = query.trim().toLowerCase();
  return products.filter((p) => {
    if (q) {
      return (
        p.name.toLowerCase().includes(q) ||
        p.sku?.toLowerCase() === q ||
        p.barcode === q.trim()
      );
    }
    if (tab === QUICK) return p.quickKey;
    if (tab === ALL) return true;
    return p.categoryId === tab;
  });
}

export const ProductGrid = forwardRef<
  HTMLInputElement,
  {
    catalog: PosCatalog | undefined;
    loading: boolean;
    currency: string;
    onPick: (product: PosProduct) => void;
    /** Product id that was just added (pulses briefly). */
    flash: string | null;
  }
>(function ProductGrid({ catalog, loading, currency, onPick, flash }, searchRef) {
  const products = useMemo(() => catalog?.products ?? [], [catalog]);
  const hasQuick = products.some((p) => p.quickKey);
  const [tab, setTab] = useState<string>(hasQuick ? QUICK : ALL);
  const [query, setQuery] = useState("");
  const shown = useMemo(() => filterProducts(products, tab, query), [products, tab, query]);
  const tabs = [
    ...(hasQuick ? [{ id: QUICK, name: "Quick keys" }] : []),
    { id: ALL, name: "All" },
    ...(catalog?.categories ?? []).filter((c) => products.some((p) => p.categoryId === c.id)).map((c) => ({ id: c.id!, name: c.name })),
  ];

  return (
    <section className="flex min-h-0 flex-1 flex-col gap-3" aria-label="Products">
      <div className="relative">
        <Search className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" aria-hidden />
        <Input
          ref={searchRef}
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          onKeyDown={(e) => {
            // Enter on a single match adds it — scanners pointed at the search box work too.
            if (e.key === "Enter" && shown.length === 1) {
              onPick(shown[0]!);
              setQuery("");
            }
            if (e.key === "Escape") {
              setQuery("");
              e.currentTarget.blur();
            }
          }}
          placeholder="Search name, SKU or barcode   ( / )"
          className="h-12 pl-9 text-base"
          aria-label="Search products"
        />
        <Barcode className="pointer-events-none absolute right-3 top-1/2 size-5 -translate-y-1/2 text-muted-foreground" aria-hidden />
      </div>

      {!query && (
        <div className="-mx-1 flex gap-1.5 overflow-x-auto px-1 pb-1" role="tablist" aria-label="Categories">
          {tabs.map((t) => (
            <button
              key={t.id}
              role="tab"
              type="button"
              aria-selected={tab === t.id}
              onClick={() => setTab(t.id)}
              className={cn(
                "flex shrink-0 items-center gap-1.5 rounded-full px-4 py-2 text-sm font-semibold transition",
                tab === t.id ? "bg-primary text-primary-foreground" : "bg-background text-muted-foreground hover:bg-accent",
              )}
            >
              {t.id === QUICK && <Star className="size-3.5" aria-hidden />}
              {t.name}
            </button>
          ))}
        </div>
      )}

      <div className="grid min-h-0 flex-1 auto-rows-min grid-cols-2 gap-2 overflow-y-auto pb-24 sm:grid-cols-3 xl:grid-cols-4 2xl:grid-cols-5 lg:pb-2">
        {loading &&
          Array.from({ length: 12 }).map((_, i) => <Skeleton key={i} className="h-28 rounded-xl" />)}
        {!loading && !shown.length && (
          <p className="col-span-full py-12 text-center text-sm text-muted-foreground">
            {query ? `Nothing matches “${query}”.` : "No products here yet."}
          </p>
        )}
        {shown.map((p) => {
          const soldOut = !p.isAvailable || p.stockLeft === 0;
          const low = p.stockLeft !== null && p.stockLeft > 0 && p.stockLeft <= 5;
          return (
            <button
              key={p.id}
              type="button"
              disabled={soldOut}
              onClick={() => onPick(p)}
              className={cn(
                "group relative flex h-28 flex-col justify-between overflow-hidden rounded-xl border bg-background p-3 text-left shadow-sm transition hover:border-primary/50 hover:shadow active:scale-[0.97] disabled:cursor-not-allowed disabled:opacity-50",
                flash === p.id && "ring-2 ring-primary",
              )}
              aria-label={`${p.name}, ${formatMinor(toMinor(p.price), currency)}${soldOut ? ", sold out" : low ? `, only ${p.stockLeft} left` : ""}`}
            >
              {p.photoUrl && (
                // eslint-disable-next-line @next/next/no-img-element -- storage URL
                <img src={p.photoUrl} alt="" className="absolute inset-0 size-full object-cover opacity-15" />
              )}
              <span className="relative line-clamp-2 text-sm font-semibold leading-tight">
                {p.name}
                {p.variantName && <span className="font-normal text-muted-foreground"> · {p.variantName}</span>}
              </span>
              <span className="relative flex items-end justify-between gap-1">
                <span className="text-base font-bold tabular-nums">
                  {p.openPrice ? "Enter price" : formatMinor(toMinor(p.price), currency)}
                </span>
                {soldOut ? (
                  <span className="rounded bg-tone-neutral-subtle px-1.5 py-0.5 text-[11px] font-semibold text-tone-neutral-foreground">Sold out</span>
                ) : low ? (
                  <span className="rounded bg-tone-warning-subtle px-1.5 py-0.5 text-[11px] font-semibold text-tone-warning-foreground">
                    {p.stockLeft} left
                  </span>
                ) : null}
              </span>
            </button>
          );
        })}
      </div>
    </section>
  );
});
