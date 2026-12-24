import type { Availability, MarketplaceCard } from "@snapdine/types";
import { cn } from "@snapdine/ui";
import { MapPin } from "lucide-react";
import Link from "next/link";
import { formatDistance, priceLabel } from "@/lib/marketplace/format";
import { AvailabilityDot, CoverImage, LogoAvatar, RatingBadge } from "./bits";

export function RestaurantCard({
  card,
  availability = card.availability,
  cardRef,
  priority,
}: {
  card: MarketplaceCard;
  /** Live override from polling. */
  availability?: Availability;
  cardRef?: (el: Element | null) => void;
  priority?: boolean;
}) {
  const price = priceLabel(card.priceLevel, card.currency);
  const distance = formatDistance(card.distanceKm);
  return (
    <li ref={cardRef}>
      <Link
        href={`/restaurants/${card.slug}`}
        className="group block overflow-hidden rounded-2xl border bg-card shadow-sm transition hover:-translate-y-0.5 hover:shadow-soft focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring motion-reduce:hover:translate-y-0"
      >
        <div className="relative">
          <CoverImage
            name={card.name}
            coverUrl={card.coverUrl}
            logoUrl={card.logoUrl}
            eager={priority}
            className="aspect-[16/9] w-full transition duration-500 group-hover:scale-[1.03] motion-reduce:group-hover:scale-100"
          />
          <RatingBadge rating={card.rating} className="absolute right-3 top-3 shadow" />
          {card.coverUrl && (
            <LogoAvatar name={card.name} logoUrl={card.logoUrl} className="absolute -bottom-5 left-4 size-11 text-lg shadow" />
          )}
        </div>
        <div className={cn("space-y-1.5 px-4 pb-4", card.coverUrl ? "pt-7" : "pt-3")}>
          <h3 className="truncate text-lg font-bold leading-tight">{card.name}</h3>
          <p className="truncate text-sm text-muted-foreground">
            {[card.cuisineTags.slice(0, 3).join(" · "), price].filter(Boolean).join("  ·  ") || "Restaurant"}
          </p>
          <div className="flex items-center justify-between gap-3 pt-1">
            <AvailabilityDot availability={availability} />
            <span className="inline-flex shrink-0 items-center gap-1 text-sm text-muted-foreground">
              <MapPin className="size-3.5" aria-hidden />
              {distance ?? card.city}
            </span>
          </div>
        </div>
      </Link>
    </li>
  );
}
