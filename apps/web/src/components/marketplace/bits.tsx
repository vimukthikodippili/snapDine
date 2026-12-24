import type { Availability, RatingSummary } from "@snapdine/types";
import { TONE_CLASSES, cn } from "@snapdine/ui";
import { Star } from "lucide-react";
import { availabilityLabel } from "@/lib/marketplace/format";

/**
 * Live availability: a dot in the floor's own colours (green = tables
 * free, gray = full/closed) — always with words, never colour alone.
 */
export function AvailabilityDot({
  availability,
  className,
  size = "sm",
}: {
  availability: Availability;
  className?: string;
  size?: "sm" | "lg";
}) {
  const { tone, text, live } = availabilityLabel(availability);
  return (
    <span
      className={cn("inline-flex items-center gap-1.5 font-medium", size === "lg" ? "text-base" : "text-sm", className)}
      data-state={availability.state}
    >
      <span className={cn("relative flex", size === "lg" ? "size-3" : "size-2.5")} aria-hidden>
        {live && tone === "success" && (
          <span className="absolute inline-flex size-full animate-ping rounded-full bg-tone-success opacity-50 motion-reduce:hidden" />
        )}
        <span className={cn("relative inline-flex size-full rounded-full", TONE_CLASSES[tone].solid)} />
      </span>
      <span className={tone === "success" ? TONE_CLASSES.success.text : "text-muted-foreground"}>{text}</span>
    </span>
  );
}

/** ★ 4.6 (120) — or "New" until there are enough reviews to be fair. */
export function RatingBadge({ rating, className }: { rating: RatingSummary | null; className?: string }) {
  if (!rating) {
    return (
      <span className={cn("inline-flex items-center rounded-full bg-primary/10 px-2 py-0.5 text-xs font-bold text-primary", className)}>
        New
      </span>
    );
  }
  return (
    <span
      className={cn("inline-flex items-center gap-1 rounded-full bg-foreground px-2 py-0.5 text-xs font-bold text-background", className)}
      aria-label={`Rated ${rating.average.toFixed(1)} out of 5 from ${rating.count} reviews`}
    >
      <Star className="size-3 fill-amber-400 text-amber-400" aria-hidden />
      {rating.average.toFixed(1)}
      <span className="font-medium opacity-70">({rating.count})</span>
    </span>
  );
}

// Warm gradient + initial for restaurants without photos yet — the grid
// never shows empty boxes.
const FALLBACKS = [
  "from-orange-300 via-rose-300 to-amber-200 dark:from-orange-900 dark:via-rose-900 dark:to-amber-900",
  "from-amber-200 via-lime-200 to-emerald-300 dark:from-amber-900 dark:via-lime-900 dark:to-emerald-900",
  "from-sky-200 via-indigo-200 to-violet-300 dark:from-sky-900 dark:via-indigo-900 dark:to-violet-900",
  "from-rose-200 via-fuchsia-200 to-orange-200 dark:from-rose-900 dark:via-fuchsia-900 dark:to-orange-900",
];
export function CoverImage({
  name,
  coverUrl,
  logoUrl,
  className,
  eager,
}: {
  name: string;
  coverUrl: string | null;
  logoUrl: string | null;
  className?: string;
  eager?: boolean;
}) {
  if (coverUrl) {
    return (
      // eslint-disable-next-line @next/next/no-img-element -- restaurant-hosted media, arbitrary origins
      <img
        src={coverUrl}
        alt=""
        loading={eager ? "eager" : "lazy"}
        decoding="async"
        className={cn("bg-muted object-cover", className)}
      />
    );
  }
  const tone = FALLBACKS[name.length % FALLBACKS.length];
  return (
    <div aria-hidden className={cn("grid place-items-center bg-gradient-to-br", tone, className)}>
      {logoUrl ? (
        // eslint-disable-next-line @next/next/no-img-element -- restaurant-hosted logo
        <img src={logoUrl} alt="" className="size-16 rounded-2xl object-cover opacity-90 shadow-lg" />
      ) : (
        <span className="text-5xl font-black text-foreground/25">{name.slice(0, 1).toUpperCase()}</span>
      )}
    </div>
  );
}

export function LogoAvatar({ name, logoUrl, className }: { name: string; logoUrl: string | null; className?: string }) {
  return logoUrl ? (
    // eslint-disable-next-line @next/next/no-img-element -- restaurant-hosted logo
    <img src={logoUrl} alt="" className={cn("rounded-xl bg-background object-cover ring-2 ring-background", className)} />
  ) : (
    <span
      aria-hidden
      className={cn("grid place-items-center rounded-xl bg-primary font-black text-primary-foreground ring-2 ring-background", className)}
    >
      {name.slice(0, 1).toUpperCase()}
    </span>
  );
}
