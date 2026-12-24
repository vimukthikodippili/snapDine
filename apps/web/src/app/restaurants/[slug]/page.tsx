import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { MarketingHeader } from "@/components/marketing-header";
import { RestaurantProfile } from "@/components/marketplace/profile";
import { fetchProfile } from "@/lib/marketplace/server";

type Props = { params: { slug: string } };

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const profile = await fetchProfile(params.slug);
  // Metadata resolves before the page streams, so this sets a real 404
  // status (the root loading UI would otherwise have sent 200 already).
  if (!profile) notFound();
  const summary = [profile.cuisineTags.join(", "), profile.address.city].filter(Boolean).join(" · ");
  const description =
    profile.description?.slice(0, 160) ||
    `${profile.name} — ${summary}. See the menu, reviews and live table availability on SnapDine.`;
  return {
    title: `${profile.name}${profile.address.city ? ` · ${profile.address.city}` : ""}`,
    description,
    alternates: { canonical: `/restaurants/${profile.slug}` },
    openGraph: {
      title: profile.name,
      description,
      type: "website",
      images: profile.coverUrl ? [{ url: profile.coverUrl }] : profile.logoUrl ? [{ url: profile.logoUrl }] : [],
    },
  };
}

const DAYS = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];

export default async function RestaurantPage({ params }: Props) {
  const profile = await fetchProfile(params.slug);
  // Unlisted, suspended and unknown restaurants all look the same: not here.
  if (!profile) notFound();

  // schema.org Restaurant — rich results in search engines.
  const jsonLd = {
    "@context": "https://schema.org",
    "@type": "Restaurant",
    name: profile.name,
    description: profile.description ?? undefined,
    image: profile.coverUrl ?? profile.logoUrl ?? undefined,
    servesCuisine: profile.cuisineTags,
    telephone: profile.phone ?? undefined,
    priceRange: profile.priceLevel ? "₹".repeat(profile.priceLevel) : undefined,
    address: {
      "@type": "PostalAddress",
      streetAddress: [profile.address.line1, profile.address.line2].filter(Boolean).join(", "),
      addressLocality: profile.address.city,
      addressRegion: profile.address.state ?? undefined,
      postalCode: profile.address.postalCode ?? undefined,
      addressCountry: profile.address.country,
    },
    ...(profile.location
      ? { geo: { "@type": "GeoCoordinates", latitude: profile.location.lat, longitude: profile.location.lng } }
      : {}),
    ...(profile.rating
      ? { aggregateRating: { "@type": "AggregateRating", ratingValue: profile.rating.average, reviewCount: profile.rating.count } }
      : {}),
    openingHoursSpecification: profile.hours
      .filter((h) => !h.isClosed)
      .map((h) => ({ "@type": "OpeningHoursSpecification", dayOfWeek: DAYS[h.dayOfWeek], opens: h.opensAt, closes: h.closesAt })),
  };

  return (
    <div className="min-h-dvh bg-background">
      <MarketingHeader />
      <main>
        <RestaurantProfile profile={profile} />
      </main>
      <script
        type="application/ld+json"
        // JSON.stringify output with "<" escaped so a name can't close the tag.
        dangerouslySetInnerHTML={{ __html: JSON.stringify(jsonLd).replace(/</g, "\\u003c") }}
      />
    </div>
  );
}
