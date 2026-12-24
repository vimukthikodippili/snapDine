"use client";

import type { MarketplaceList, MarketplaceSort } from "@snapdine/types";
import { Button, EmptyState, ErrorState, Input, Skeleton, cn } from "@snapdine/ui";
import { useInfiniteQuery } from "@tanstack/react-query";
import { LocateFixed, Search, SearchX, SlidersHorizontal, X } from "lucide-react";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { useEffect, useMemo, useState, useTransition } from "react";
import { apiFetch, errorMessage } from "@/lib/api-client";
import { useLiveAvailability } from "@/lib/marketplace/use-live-availability";
import { apiParams, filtersFrom, filtersToParams, type ExploreFilters } from "@/lib/marketplace/filters";
import { RestaurantCard } from "./restaurant-card";

const POINT_KEY = "snapdine.near-me";
function loadPoint(): { lat: number; lng: number } | null {
  try {
    const raw = sessionStorage.getItem(POINT_KEY);
    return raw ? JSON.parse(raw) : null;
  } catch {
    return null;
  }
}

function Chip({ active, onClick, children }: { active: boolean; onClick: () => void; children: React.ReactNode }) {
  return (
    <button
      type="button"
      aria-pressed={active}
      onClick={onClick}
      className={cn(
        "inline-flex h-9 shrink-0 items-center gap-1.5 rounded-full border px-3.5 text-sm font-semibold transition",
        active ? "border-foreground bg-foreground text-background" : "bg-card hover:bg-accent",
      )}
    >
      {children}
    </button>
  );
}

export function Explore({ initial, initialKey }: { initial: MarketplaceList | null; initialKey: string }) {
  const router = useRouter();
  const pathname = usePathname();
  const params = useSearchParams();
  const filters = useMemo(() => filtersFrom(new URLSearchParams(params.toString())), [params]);
  const [, startTransition] = useTransition();
  const [point, setPoint] = useState<{ lat: number; lng: number } | null>(null);
  const [locating, setLocating] = useState(false);
  const [geoError, setGeoError] = useState<string | null>(null);
  const [text, setText] = useState(filters.q);

  useEffect(() => setPoint(loadPoint()), []);
  useEffect(() => setText(filters.q), [filters.q]);

  const update = (patch: Partial<ExploreFilters>) => {
    const next = filtersToParams({ ...filters, ...patch }).toString();
    startTransition(() => router.replace(next ? `${pathname}?${next}` : pathname, { scroll: false }));
  };

  // Debounced search-as-you-type.
  useEffect(() => {
    if (text === filters.q) return;
    const id = setTimeout(() => update({ q: text.trim() }), 350);
    return () => clearTimeout(id);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [text]);

  const query = apiParams(filters, point).toString();
  const results = useInfiniteQuery({
    queryKey: ["marketplace", query],
    queryFn: ({ pageParam }) =>
      apiFetch<MarketplaceList>(`/public/restaurants?${query}${pageParam ? `&cursor=${pageParam}` : ""}`),
    initialPageParam: "",
    getNextPageParam: (last) => last.nextCursor ?? undefined,
    // Server-rendered first page (no location, same filters).
    initialData: initial && query === initialKey ? { pages: [initial], pageParams: [""] } : undefined,
    staleTime: 30_000,
  });
  const { live, observe } = useLiveAvailability(30_000);

  const nearMe = () => {
    if (point) {
      try {
        sessionStorage.removeItem(POINT_KEY);
      } catch {
        // ignore
      }
      setPoint(null);
      if (filters.sort === "distance") update({ sort: "relevance" });
      return;
    }
    if (!("geolocation" in navigator)) {
      setGeoError("Your browser can’t share a location.");
      return;
    }
    setLocating(true);
    setGeoError(null);
    navigator.geolocation.getCurrentPosition(
      (pos) => {
        const p = { lat: pos.coords.latitude, lng: pos.coords.longitude };
        try {
          sessionStorage.setItem(POINT_KEY, JSON.stringify(p));
        } catch {
          // kept for this page only
        }
        setPoint(p);
        setLocating(false);
        update({ sort: "distance" });
      },
      (err) => {
        setLocating(false);
        setGeoError(
          err.code === err.PERMISSION_DENIED
            ? "Location is blocked — allow it in your browser to see restaurants near you."
            : "We couldn’t find your location. Try again in a moment.",
        );
      },
      { enableHighAccuracy: false, timeout: 10_000, maximumAge: 300_000 },
    );
  };

  const items = results.data?.pages.flatMap((p) => p.items) ?? [];
  const first = results.data?.pages[0];
  const facets = first?.facets.cuisines ?? [];
  const active =
    filters.cuisine.length + filters.price.length + (filters.rating ? 1 : 0) + (filters.open ? 1 : 0) + (filters.available ? 1 : 0);

  return (
    <div className="space-y-6">
      <div className="flex flex-col gap-3 sm:flex-row">
        <label className="relative flex-1">
          <span className="sr-only">Search restaurants, cuisines or dishes</span>
          <Search className="pointer-events-none absolute left-4 top-1/2 size-5 -translate-y-1/2 text-muted-foreground" />
          <Input
            type="search"
            value={text}
            onChange={(e) => setText(e.target.value)}
            placeholder="Search restaurants, cuisines or dishes"
            className="h-14 rounded-2xl pl-12 text-base shadow-sm"
          />
        </label>
        <Button
          size="lg"
          variant={point ? "default" : "outline"}
          className="h-14 rounded-2xl px-5"
          aria-pressed={!!point}
          loading={locating}
          onClick={nearMe}
        >
          {!locating && <LocateFixed />} {point ? "Near me ✓" : "Near me"}
        </Button>
      </div>
      {geoError && (
        <p role="status" className="rounded-xl bg-tone-warning-subtle px-4 py-2 text-sm text-tone-warning-foreground">
          {geoError}
        </p>
      )}

      <div className="flex items-center gap-2">
        <div className="scrollbar-none -mx-4 flex flex-1 gap-2 overflow-x-auto px-4" role="group" aria-label="Filters">
          <Chip active={filters.open} onClick={() => update({ open: !filters.open })}>
            Open now
          </Chip>
          <Chip active={filters.available} onClick={() => update({ available: !filters.available })}>
            <span className="size-2 rounded-full bg-tone-success" aria-hidden /> Tables available
          </Chip>
          {[4, 4.5].map((r) => (
            <Chip key={r} active={filters.rating === r} onClick={() => update({ rating: filters.rating === r ? null : r })}>
              ★ {r}+
            </Chip>
          ))}
          {[1, 2, 3].map((level) => (
            <Chip
              key={level}
              active={filters.price.includes(level)}
              onClick={() =>
                update({
                  price: filters.price.includes(level) ? filters.price.filter((p) => p !== level) : [...filters.price, level],
                })
              }
            >
              <span aria-label={["Budget", "Mid-range", "Premium"][level - 1]}>{"₹".repeat(level)}</span>
            </Chip>
          ))}
          {facets.map(({ tag, count }) => {
            const on = filters.cuisine.some((c) => c.toLowerCase() === tag.toLowerCase());
            return (
              <Chip
                key={tag}
                active={on}
                onClick={() =>
                  update({
                    cuisine: on
                      ? filters.cuisine.filter((c) => c.toLowerCase() !== tag.toLowerCase())
                      : [...filters.cuisine, tag],
                  })
                }
              >
                {tag} <span className="opacity-60">{count}</span>
              </Chip>
            );
          })}
        </div>
      </div>

      <div className="flex flex-wrap items-center justify-between gap-3">
        <p className="text-sm text-muted-foreground" aria-live="polite">
          {results.isSuccess && first
            ? `${first.total} restaurant${first.total === 1 ? "" : "s"}${filters.q ? ` for “${filters.q}”` : ""}`
            : " "}
        </p>
        <div className="flex items-center gap-2">
          {active > 0 && (
            <Button
              variant="ghost"
              size="sm"
              onClick={() => update({ cuisine: [], price: [], rating: null, open: false, available: false })}
            >
              <X /> Clear filters ({active})
            </Button>
          )}
          <label className="flex items-center gap-2 text-sm">
            <SlidersHorizontal className="size-4 text-muted-foreground" aria-hidden />
            <span className="sr-only">Sort by</span>
            <select
              value={filters.sort}
              onChange={(e) => update({ sort: e.target.value as MarketplaceSort })}
              className="h-9 rounded-lg border bg-card px-2 text-sm font-medium"
            >
              <option value="relevance">Recommended</option>
              <option value="rating">Top rated</option>
              <option value="distance" disabled={!point}>
                Nearest{point ? "" : " (use Near me)"}
              </option>
            </select>
          </label>
        </div>
      </div>

      {results.isPending && (
        <ul className="grid gap-5 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4" aria-busy aria-label="Loading restaurants">
          {Array.from({ length: 8 }).map((_, i) => (
            <li key={i} className="space-y-3">
              <Skeleton className="aspect-[16/9] w-full rounded-2xl" />
              <Skeleton className="h-5 w-2/3" />
              <Skeleton className="h-4 w-1/2" />
            </li>
          ))}
        </ul>
      )}
      {results.isError && (
        <ErrorState
          title="We couldn’t load restaurants"
          description={errorMessage(results.error)}
          action={<Button onClick={() => results.refetch()}>Try again</Button>}
        />
      )}
      {results.isSuccess && items.length === 0 && (
        <EmptyState
          icon={<SearchX />}
          title="No restaurants match"
          description="Try a different search, or clear a filter or two."
          action={
            active > 0 || filters.q ? (
              <Button variant="outline" onClick={() => router.replace(pathname, { scroll: false })}>
                Clear everything
              </Button>
            ) : undefined
          }
        />
      )}
      {items.length > 0 && (
        <ul className="grid gap-5 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4">
          {items.map((card, index) => (
            <RestaurantCard
              key={card.id}
              card={card}
              availability={live[card.slug] ?? card.availability}
              cardRef={observe(card.slug)}
              priority={index < 4}
            />
          ))}
        </ul>
      )}
      {results.hasNextPage && (
        <div className="flex justify-center">
          <Button
            size="lg"
            variant="outline"
            loading={results.isFetchingNextPage}
            onClick={() => results.fetchNextPage()}
          >
            Show more restaurants
          </Button>
        </div>
      )}
    </div>
  );
}
