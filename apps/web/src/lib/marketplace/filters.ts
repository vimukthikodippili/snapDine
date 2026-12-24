import type { MarketplaceSort } from "@snapdine/types";

// URL is the source of truth for filters: shareable, back-button friendly.
export interface ExploreFilters {
  q: string;
  cuisine: string[];
  rating: number | null;
  price: number[];
  open: boolean;
  available: boolean;
  sort: MarketplaceSort;
}

export function filtersFrom(params: URLSearchParams): ExploreFilters {
  const list = (key: string) => (params.get(key) ?? "").split(",").map((v) => v.trim()).filter(Boolean);
  const rating = Number(params.get("rating"));
  const sort = params.get("sort");
  return {
    q: params.get("q") ?? "",
    cuisine: list("cuisine"),
    rating: rating >= 1 && rating <= 5 ? rating : null,
    price: list("price").map(Number).filter((n) => n >= 1 && n <= 3),
    open: params.get("open") === "1",
    available: params.get("available") === "1",
    sort: sort === "rating" || sort === "distance" ? sort : "relevance",
  };
}

export function filtersToParams(f: ExploreFilters): URLSearchParams {
  const p = new URLSearchParams();
  if (f.q) p.set("q", f.q);
  if (f.cuisine.length) p.set("cuisine", f.cuisine.join(","));
  if (f.rating) p.set("rating", String(f.rating));
  if (f.price.length) p.set("price", f.price.join(","));
  if (f.open) p.set("open", "1");
  if (f.available) p.set("available", "1");
  if (f.sort !== "relevance") p.set("sort", f.sort);
  return p;
}

/** Web filters → API query string (plus the visitor's location, if shared). */
export function apiParams(f: ExploreFilters, point: { lat: number; lng: number } | null): URLSearchParams {
  const p = new URLSearchParams();
  if (f.q) p.set("query", f.q);
  if (f.cuisine.length) p.set("cuisine", f.cuisine.join(","));
  if (f.rating) p.set("minRating", String(f.rating));
  if (f.price.length) p.set("price", f.price.join(","));
  if (f.open) p.set("openNow", "true");
  if (f.available) p.set("available", "true");
  if (point) {
    p.set("lat", point.lat.toFixed(5));
    p.set("lng", point.lng.toFixed(5));
  }
  p.set("sort", f.sort === "distance" && !point ? "relevance" : f.sort);
  return p;
}
