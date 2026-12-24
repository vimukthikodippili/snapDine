"use client";

import type { Availability, MarketplaceProfile, ReviewPage, ReviewSnippet } from "@snapdine/types";
import { Button, EmptyState, cn } from "@snapdine/ui";
import {
  BarChart3,
  Clock,
  ConciergeBell,
  MapPin,
  MessageSquareQuote,
  Navigation,
  Phone,
  QrCode,
  Star,
  Table2,
  UtensilsCrossed,
} from "lucide-react";
import { useEffect, useState } from "react";
import { DishCard } from "@/components/menu/dish-card";
import { DishSheet } from "@/components/menu/dish-sheet";
import { apiFetch } from "@/lib/api-client";
import { formatTime, priceLabel, weekdayName } from "@/lib/marketplace/format";
import type { PublicMenuItem } from "@/lib/menu/public-menu";
import { AvailabilityDot, CoverImage, LogoAvatar, RatingBadge } from "./bits";

// --- Live availability (hero badge) ----------------------------------------------------

function useLive(slug: string, initial: Availability, intervalMs = 20_000) {
  const [availability, setAvailability] = useState(initial);
  useEffect(() => {
    const poll = async () => {
      if (document.visibilityState === "hidden") return;
      try {
        const next = await apiFetch<Record<string, Availability>>(`/public/availability?slugs=${encodeURIComponent(slug)}`);
        if (next[slug]) setAvailability(next[slug]);
      } catch {
        // keep the last known state
      }
    };
    const timer = setInterval(poll, intervalMs);
    document.addEventListener("visibilitychange", poll);
    return () => {
      clearInterval(timer);
      document.removeEventListener("visibilitychange", poll);
    };
  }, [slug, intervalMs]);
  return availability;
}

function Hero({ profile }: { profile: MarketplaceProfile }) {
  const availability = useLive(profile.slug, profile.availability);
  const price = priceLabel(profile.priceLevel, profile.currency);
  return (
    <section aria-label={profile.name} className="relative">
      <div className="relative h-56 overflow-hidden sm:h-80">
        <CoverImage name={profile.name} coverUrl={profile.coverUrl} logoUrl={null} eager className="size-full" />
        <div className="absolute inset-0 bg-gradient-to-t from-black/70 via-black/20 to-transparent" aria-hidden />
      </div>
      <div className="container relative -mt-20 sm:-mt-24">
        <div className="flex flex-col gap-4 sm:flex-row sm:items-end">
          <LogoAvatar name={profile.name} logoUrl={profile.logoUrl} className="size-24 text-4xl shadow-lg ring-4 sm:size-28" />
          <div className="min-w-0 flex-1 space-y-2 sm:pb-1">
            <h1 className="text-balance text-3xl font-black tracking-tight sm:text-4xl sm:text-white sm:drop-shadow">
              {profile.name}
            </h1>
            <div className="flex flex-wrap items-center gap-x-3 gap-y-1.5 text-sm sm:text-white/90">
              <RatingBadge rating={profile.rating} />
              {profile.cuisineTags.length > 0 && <span>{profile.cuisineTags.join(" · ")}</span>}
              {price && <span aria-label={`Price level ${profile.priceLevel} of 3`}>{price}</span>}
              <span className="inline-flex items-center gap-1">
                <MapPin className="size-3.5" aria-hidden /> {profile.address.city}
              </span>
            </div>
          </div>
        </div>
        <div
          className={cn(
            "mt-5 inline-flex items-center gap-3 rounded-2xl border bg-card px-4 py-3 shadow-sm",
            availability.state === "AVAILABLE" && "border-tone-success/50 bg-tone-success-subtle/60",
          )}
          aria-live="polite"
        >
          <AvailabilityDot availability={availability} size="lg" />
          {availability.state === "AVAILABLE" && availability.closesAt && (
            <span className="text-sm text-muted-foreground">· open until {formatTime(availability.closesAt)}</span>
          )}
        </div>
      </div>
    </section>
  );
}

// --- Tabs -------------------------------------------------------------------------

const TABS = [
  { id: "menu", label: "Menu" },
  { id: "reviews", label: "Reviews" },
  { id: "info", label: "Info" },
] as const;
type TabId = (typeof TABS)[number]["id"];

/** Pure: which tab a URL hash selects (unknown → menu). */
export function tabFromHash(hash: string): TabId {
  const id = hash.replace(/^#/, "");
  return (TABS.find((t) => t.id === id)?.id ?? "menu") as TabId;
}

// --- Menu tab ------------------------------------------------------------------------

function MenuTab({ profile }: { profile: MarketplaceProfile }) {
  const [open, setOpen] = useState<PublicMenuItem | null>(null);
  const items: PublicMenuItem[] = profile.menu.popular;
  return (
    <div className="space-y-8">
      <OrderHint />
      <section className="space-y-4">
        <div className="flex items-baseline justify-between gap-3">
          <h2 className="text-2xl font-bold tracking-tight">Popular dishes</h2>
          <span className="text-sm text-muted-foreground">{profile.menu.dishCount} dishes on the menu</span>
        </div>
        <ul className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
          {items.map((item) => (
            <DishCard
              key={item.id}
              item={item}
              currency={profile.currency}
              quantity={0}
              onOpen={() => setOpen(item)}
            />
          ))}
        </ul>
      </section>
      {profile.menu.categories.length > 0 && (
        <section className="space-y-3">
          <h2 className="text-lg font-bold">Also on the menu</h2>
          <ul className="flex flex-wrap gap-2">
            {profile.menu.categories.map((c) => (
              <li key={c.name} className="rounded-full border bg-card px-3 py-1.5 text-sm">
                {c.name} <span className="text-muted-foreground">{c.count}</span>
              </li>
            ))}
          </ul>
        </section>
      )}
      <DishSheet item={open} currency={profile.currency} readOnly onClose={() => setOpen(null)} onAdd={() => setOpen(null)} />
    </div>
  );
}

function OrderHint() {
  return (
    <div className="flex items-center gap-4 rounded-2xl bg-primary/10 p-4">
      <span className="grid size-12 shrink-0 place-items-center rounded-xl bg-primary text-primary-foreground">
        <QrCode className="size-6" aria-hidden />
      </span>
      <p className="text-sm">
        <strong className="block text-base">Ordering happens at your table</strong>
        Scan the QR code on your table when you’re seated — your order goes straight to the kitchen.
      </p>
    </div>
  );
}

// --- Reviews tab ------------------------------------------------------------------------

/** Ratings distribution — one hue, labelled bars, and a table view. */
export function RatingBars({ distribution }: { distribution: [number, number, number, number, number] }) {
  const [asTable, setAsTable] = useState(false);
  const total = distribution.reduce((a, b) => a + b, 0) || 1;
  const rows = [5, 4, 3, 2, 1].map((stars) => ({ stars, count: distribution[stars - 1]! }));
  return (
    <div className="space-y-2">
      <div className="flex justify-end">
        <Button variant="ghost" size="sm" onClick={() => setAsTable((v) => !v)} aria-pressed={asTable}>
          {asTable ? <BarChart3 /> : <Table2 />} {asTable ? "Bars" : "Table"}
        </Button>
      </div>
      {asTable ? (
        <table className="w-full text-sm">
          <thead className="text-xs uppercase tracking-wider text-muted-foreground">
            <tr>
              <th scope="col" className="py-1 text-left">Stars</th>
              <th scope="col" className="py-1 text-right">Reviews</th>
              <th scope="col" className="py-1 text-right">Share</th>
            </tr>
          </thead>
          <tbody className="tabular-nums">
            {rows.map((r) => (
              <tr key={r.stars} className="border-t">
                <td className="py-1.5">{r.stars} ★</td>
                <td className="py-1.5 text-right">{r.count}</td>
                <td className="py-1.5 text-right">{Math.round((r.count / total) * 100)}%</td>
              </tr>
            ))}
          </tbody>
        </table>
      ) : (
        <ul className="space-y-1.5" aria-label="Ratings breakdown">
          {rows.map((r) => (
            <li key={r.stars} className="grid grid-cols-[2.5rem_1fr_2.5rem] items-center gap-3 text-sm">
              <span className="tabular-nums text-muted-foreground">{r.stars} ★</span>
              <span className="h-2.5 overflow-hidden rounded-full bg-muted" aria-hidden>
                <span className="block h-full rounded-full bg-chart-1" style={{ width: `${(r.count / total) * 100}%` }} />
              </span>
              <span className="text-right tabular-nums">{r.count}</span>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

function ReviewCard({ review }: { review: ReviewSnippet }) {
  return (
    <li className="space-y-2 rounded-2xl border bg-card p-4">
      <div className="flex items-center justify-between gap-3">
        <span className="inline-flex" aria-label={`${review.rating} out of 5`}>
          {[1, 2, 3, 4, 5].map((n) => (
            <Star key={n} className={n <= review.rating ? "size-4 fill-amber-400 text-amber-400" : "size-4 text-muted-foreground/30"} aria-hidden />
          ))}
        </span>
        <span className="text-xs text-muted-foreground">
          Guest · {new Date(review.createdAt).toLocaleDateString([], { day: "numeric", month: "short", year: "numeric" })}
        </span>
      </div>
      {review.comment && <p className="text-sm leading-relaxed">“{review.comment}”</p>}
      {review.dishes.length > 0 && (
        <ul className="flex flex-wrap gap-1.5">
          {review.dishes.map((d) => (
            <li key={d.name} className="rounded-full bg-muted px-2.5 py-0.5 text-xs">
              {d.name} · {d.rating}★
            </li>
          ))}
        </ul>
      )}
    </li>
  );
}

function ReviewsTab({ profile }: { profile: MarketplaceProfile }) {
  const [reviews, setReviews] = useState<ReviewSnippet[]>(profile.recentReviews);
  const [cursor, setCursor] = useState<string | null | undefined>(undefined);
  const [loading, setLoading] = useState(false);

  const more = async () => {
    setLoading(true);
    try {
      const page = await apiFetch<ReviewPage>(
        `/public/restaurants/${profile.slug}/reviews${cursor ? `?cursor=${cursor}` : ""}`,
      );
      // The first fetch replaces the 5-review preview with the first full page.
      setReviews((prev) => (cursor === undefined ? page.items : [...prev, ...page.items]));
      setCursor(page.nextCursor);
    } finally {
      setLoading(false);
    }
  };

  if (!profile.reviewCount) {
    return (
      <EmptyState
        icon={<MessageSquareQuote />}
        title="No reviews yet"
        description="Guests can rate their meal from their phone after it’s served — be one of the first."
      />
    );
  }
  return (
    <div className="grid gap-8 lg:grid-cols-[18rem_1fr]">
      <aside className="space-y-4">
        <div className="rounded-2xl border bg-card p-5 text-center">
          <p className="text-5xl font-black tabular-nums">{profile.rating ? profile.rating.average.toFixed(1) : "New"}</p>
          <p className="text-sm text-muted-foreground">
            {profile.reviewCount} review{profile.reviewCount === 1 ? "" : "s"} from diners who ate here
          </p>
        </div>
        {profile.rating && <RatingBars distribution={profile.rating.distribution} />}
      </aside>
      <div className="space-y-4">
        <ul className="space-y-3">
          {reviews.map((r) => (
            <ReviewCard key={r.id} review={r} />
          ))}
        </ul>
        {(cursor === undefined ? profile.reviewCount > reviews.length : !!cursor) && (
          <Button variant="outline" loading={loading} onClick={more}>
            Show more reviews
          </Button>
        )}
      </div>
    </div>
  );
}

// --- Info tab ----------------------------------------------------------------------------

function InfoTab({ profile }: { profile: MarketplaceProfile }) {
  const { address, location } = profile;
  const addressLine = [address.line1, address.line2, address.city, address.state, address.postalCode]
    .filter(Boolean)
    .join(", ");
  const directions = location
    ? `https://www.google.com/maps/dir/?api=1&destination=${location.lat},${location.lng}`
    : `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(`${profile.name}, ${addressLine}`)}`;
  const bbox = location
    ? [location.lng - 0.008, location.lat - 0.005, location.lng + 0.008, location.lat + 0.005].join(",")
    : null;

  return (
    <div className="grid gap-8 lg:grid-cols-2">
      <section className="space-y-3">
        <h2 className="flex items-center gap-2 text-lg font-bold">
          <Clock className="size-5" aria-hidden /> Opening hours
        </h2>
        {profile.hours.length ? (
          <table className="w-full text-sm">
            <tbody>
              {[1, 2, 3, 4, 5, 6, 0].map((d) => {
                const day = profile.hours.find((h) => h.dayOfWeek === d);
                if (!day) return null;
                return (
                  <tr key={d} className={cn("border-b last:border-0", day.isToday && "font-semibold")}>
                    <th scope="row" className="py-2 text-left font-medium">
                      {weekdayName(d)}
                      {day.isToday && <span className="ml-2 rounded-full bg-primary/10 px-2 py-0.5 text-xs text-primary">Today</span>}
                    </th>
                    <td className="py-2 text-right tabular-nums">
                      {day.isClosed ? <span className="text-muted-foreground">Closed</span> : `${formatTime(day.opensAt)} – ${formatTime(day.closesAt)}`}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        ) : (
          <p className="text-sm text-muted-foreground">Hours haven’t been published yet.</p>
        )}
        <ul className="space-y-2 pt-2 text-sm">
          {profile.phone && (
            <li>
              <a href={`tel:${profile.phone}`} className="inline-flex items-center gap-2 font-medium text-primary">
                <Phone className="size-4" aria-hidden /> {profile.phone}
              </a>
            </li>
          )}
          {profile.hasWaiterService && (
            <li className="inline-flex items-center gap-2">
              <ConciergeBell className="size-4 text-muted-foreground" aria-hidden /> Table service with your own waiter
            </li>
          )}
        </ul>
      </section>

      <section className="space-y-3">
        <h2 className="flex items-center gap-2 text-lg font-bold">
          <MapPin className="size-5" aria-hidden /> Address
        </h2>
        <p className="text-sm">{addressLine}</p>
        {bbox && (
          <iframe
            title={`Map showing ${profile.name}`}
            src={`https://www.openstreetmap.org/export/embed.html?bbox=${bbox}&layer=mapnik&marker=${location!.lat},${location!.lng}`}
            loading="lazy"
            referrerPolicy="no-referrer"
            className="h-56 w-full rounded-2xl border"
          />
        )}
        <Button asChild variant="outline">
          <a href={directions} target="_blank" rel="noopener noreferrer">
            <Navigation /> Get directions
          </a>
        </Button>
      </section>
    </div>
  );
}

// --- Page body -------------------------------------------------------------------------

export function RestaurantProfile({ profile }: { profile: MarketplaceProfile }) {
  const [tab, setTab] = useState<TabId>("menu");
  useEffect(() => {
    const sync = () => setTab(tabFromHash(window.location.hash));
    sync();
    window.addEventListener("hashchange", sync);
    return () => window.removeEventListener("hashchange", sync);
  }, []);
  const select = (id: TabId) => {
    setTab(id);
    history.replaceState(null, "", `#${id}`);
  };

  return (
    <>
      <Hero profile={profile} />
      <div className="sticky top-16 z-30 mt-8 border-b bg-background/90 backdrop-blur">
        <div className="container">
          <div role="tablist" aria-label="Restaurant details" className="flex gap-6">
            {TABS.map((t) => (
              <button
                key={t.id}
                id={`tab-${t.id}`}
                role="tab"
                type="button"
                aria-selected={tab === t.id}
                aria-controls={`panel-${t.id}`}
                onClick={() => select(t.id)}
                className={cn(
                  "relative py-4 text-sm font-semibold transition-colors",
                  tab === t.id ? "text-foreground" : "text-muted-foreground hover:text-foreground",
                )}
              >
                {t.label}
                {t.id === "reviews" && profile.reviewCount > 0 && (
                  <span className="ml-1.5 text-muted-foreground">{profile.reviewCount}</span>
                )}
                {tab === t.id && <span className="absolute inset-x-0 -bottom-px h-0.5 rounded-full bg-primary" aria-hidden />}
              </button>
            ))}
          </div>
        </div>
      </div>
      <div className="container py-8" role="tabpanel" id={`panel-${tab}`} aria-labelledby={`tab-${tab}`}>
        {tab === "menu" && <MenuTab profile={profile} />}
        {tab === "reviews" && <ReviewsTab profile={profile} />}
        {tab === "info" && <InfoTab profile={profile} />}
      </div>
      {profile.description && (
        <div className="container pb-16">
          <p className="flex max-w-2xl gap-2 text-muted-foreground">
            <UtensilsCrossed className="mt-1 size-4 shrink-0" aria-hidden />
            {profile.description}
          </p>
        </div>
      )}
    </>
  );
}
