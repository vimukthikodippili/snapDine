import type { Metadata } from "next";
import { Suspense } from "react";
import { Explore } from "@/components/marketplace/explore";
import { apiParams, filtersFrom } from "@/lib/marketplace/filters";
import { MarketingHeader } from "@/components/marketing-header";
import { fetchRestaurants } from "@/lib/marketplace/server";

export const metadata: Metadata = {
  title: "Restaurants near you",
  description:
    "Discover restaurants on SnapDine — see what’s on the menu, real guest reviews and which places have a table free right now.",
  alternates: { canonical: "/restaurants" },
};

export default async function RestaurantsPage({
  searchParams,
}: {
  searchParams: Record<string, string | string[] | undefined>;
}) {
  const params = new URLSearchParams(
    Object.entries(searchParams).flatMap(([k, v]) => (Array.isArray(v) ? v.map((x) => [k, x]) : v ? [[k, v]] : [])),
  );
  // First page rendered on the server (fast first paint, indexable); the
  // client takes over for filters, "near me" and live availability.
  const key = apiParams(filtersFrom(params), null).toString();
  const initial = await fetchRestaurants(new URLSearchParams(key)).catch(() => null);

  return (
    <div className="min-h-dvh bg-background">
      <MarketingHeader />
      <main className="container space-y-8 pb-20 pt-8 sm:pt-12">
        <header className="max-w-2xl space-y-3">
          <p className="text-sm font-semibold uppercase tracking-wider text-primary">SnapDine marketplace</p>
          <h1 className="text-balance text-4xl font-black tracking-tight sm:text-5xl">Find your table tonight</h1>
          <p className="text-lg text-muted-foreground">
            Real menus, honest reviews from diners who actually ate there — and you can see who has a table free
            right now.
          </p>
        </header>
        <Suspense>
          <Explore initial={initial} initialKey={key} />
        </Suspense>
      </main>
    </div>
  );
}
