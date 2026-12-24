import type { MetadataRoute } from "next";
import { fetchSitemap } from "@/lib/marketplace/server";

const SITE = process.env.NEXT_PUBLIC_SITE_URL ?? "http://localhost:5000";

// Rendered on request (never baked at build time, when the API may be
// down); the restaurant list itself is cached for 5 minutes.
export const dynamic = "force-dynamic";

// Every listed restaurant gets indexed — the marketplace is the storefront.
export default async function sitemap(): Promise<MetadataRoute.Sitemap> {
  const restaurants = await fetchSitemap();
  return [
    { url: `${SITE}/`, changeFrequency: "weekly", priority: 1 },
    { url: `${SITE}/restaurants`, changeFrequency: "hourly", priority: 0.9 },
    ...restaurants.map((r) => ({
      url: `${SITE}/restaurants/${r.slug}`,
      lastModified: r.updatedAt,
      changeFrequency: "daily" as const,
      priority: 0.7,
    })),
  ];
}
