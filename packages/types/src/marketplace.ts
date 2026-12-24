// Module 7 — public marketplace contract (no auth). Everything here is
// derived live from data restaurants already maintain: profile & hours
// (Module 3), tables (Module 2), menu, and guest reviews (Module 6).

/** ₹ / ₹₹ / ₹₹₹ — derived from the median dish price, never entered. */
export type PriceLevel = 1 | 2 | 3;
export const PRICE_LEVELS: readonly PriceLevel[] = [1, 2, 3];

export const MARKETPLACE_SORTS = ['relevance', 'rating', 'distance'] as const;
export type MarketplaceSort = (typeof MARKETPLACE_SORTS)[number];

export const MARKETPLACE_PAGE_MAX = 48;
export const AVAILABILITY_SLUGS_MAX = 50;
/** A restaurant's rating is shown from this many reviews up (else "New"). */
export const RESTAURANT_RATING_MIN_COUNT = 3;

// COUNTER (Module 11): open, no tables — order at the counter.
export type AvailabilityState = 'AVAILABLE' | 'FULL' | 'CLOSED' | 'NO_TABLES' | 'COUNTER';

/** Live "at a glance" availability — counts only, never which tables. */
export interface Availability {
  availableTables: number;
  totalTables: number;
  state: AvailabilityState;
  openNow: boolean;
  /** "HH:mm" local, when open and closing today. */
  closesAt: string | null;
  /** Next opening ("HH:mm" local) and whether it's today, when closed. */
  opensAt: { time: string; dayOfWeek: number; today: boolean } | null;
}

export interface RatingSummary {
  average: number;
  count: number;
}

export interface MarketplaceCard {
  id: string;
  slug: string;
  name: string;
  logoUrl: string | null;
  coverUrl: string | null;
  cuisineTags: string[];
  city: string;
  /** null until RESTAURANT_RATING_MIN_COUNT reviews ("New"). */
  rating: RatingSummary | null;
  priceLevel: PriceLevel | null;
  currency: string;
  /** Kilometres from the visitor, when they shared a location and the restaurant has a pin. */
  distanceKm: number | null;
  availability: Availability;
}

export interface MarketplaceList {
  items: MarketplaceCard[];
  nextCursor: string | null;
  total: number;
  facets: { cuisines: Array<{ tag: string; count: number }> };
}

export interface MarketplaceQuery {
  query?: string;
  cuisine?: string[];
  minRating?: number;
  price?: PriceLevel[];
  openNow?: boolean;
  available?: boolean;
  lat?: number;
  lng?: number;
  sort?: MarketplaceSort;
  cursor?: string;
  limit?: number;
}

export interface ReviewSnippet {
  id: string;
  rating: number;
  comment: string | null;
  createdAt: string;
  /** Dishes the guest rated, e.g. "Margherita ★5". */
  dishes: Array<{ name: string; rating: number }>;
}

export interface OpeningDay {
  dayOfWeek: number; // 0 = Sunday
  opensAt: string;
  closesAt: string;
  isClosed: boolean;
  isToday: boolean;
}

export interface MenuPreviewItem {
  id: string;
  name: string;
  description: string | null;
  price: string;
  photoUrl: string | null;
  isVegetarian: boolean;
  allergens: string[];
  rating: RatingSummary | null;
}

export interface MarketplaceProfile {
  id: string;
  slug: string;
  name: string;
  description: string | null;
  logoUrl: string | null;
  coverUrl: string | null;
  cuisineTags: string[];
  priceLevel: PriceLevel | null;
  currency: string;
  hasWaiterService: boolean;
  phone: string | null;
  address: {
    line1: string;
    line2: string | null;
    city: string;
    state: string | null;
    postalCode: string | null;
    country: string;
  };
  location: { lat: number; lng: number } | null;
  timezone: string;
  hours: OpeningDay[];
  availability: Availability;
  rating: (RatingSummary & { distribution: [number, number, number, number, number] }) | null;
  reviewCount: number;
  menu: {
    popular: MenuPreviewItem[];
    categories: Array<{ name: string; count: number }>;
    dishCount: number;
  };
  recentReviews: ReviewSnippet[];
  updatedAt: string;
}

export interface ReviewPage {
  items: ReviewSnippet[];
  nextCursor: string | null;
}

export interface SitemapEntry {
  slug: string;
  updatedAt: string;
}
