import "server-only";
import type { MarketplaceList, MarketplaceProfile, SitemapEntry } from "@snapdine/types";
import { API_BASE_URL } from "@/lib/api-client";

// Server-side reads for the public pages. Next caches each response for 30
// seconds (one revalidation cycle), so a newly listed restaurant shows up
// within half a minute with no manual step.
export const REVALIDATE_SECONDS = 30;

async function get<T>(path: string): Promise<T | null> {
  const res = await fetch(`${API_BASE_URL}${path}`, {
    next: { revalidate: REVALIDATE_SECONDS, tags: ["marketplace"] },
    headers: { accept: "application/json" },
  });
  if (res.status === 404) return null;
  if (!res.ok) throw new Error(`Marketplace request failed (${res.status})`);
  return (await res.json()) as T;
}

export function fetchRestaurants(params: URLSearchParams) {
  const qs = params.toString();
  return get<MarketplaceList>(`/public/restaurants${qs ? `?${qs}` : ""}`);
}

export function fetchProfile(slug: string) {
  return get<MarketplaceProfile>(`/public/restaurants/${encodeURIComponent(slug)}`);
}

export async function fetchSitemap(): Promise<SitemapEntry[]> {
  try {
    return (await get<SitemapEntry[]>("/public/restaurants/sitemap")) ?? [];
  } catch {
    return []; // the sitemap must never break the build
  }
}
