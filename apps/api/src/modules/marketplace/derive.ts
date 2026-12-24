import type { PriceLevel } from '@snapdine/types';

// Price bands by currency (major units, for the median dish price):
// [cheap-below, mid-below]. Anything at or above the second is ₹₹₹.
const PRICE_BANDS: Record<string, [number, number]> = {
  INR: [250, 600],
  LKR: [1500, 4000],
  USD: [15, 35],
  EUR: [15, 35],
  GBP: [12, 30],
  AUD: [20, 45],
  AED: [50, 120],
};
const DEFAULT_BANDS = PRICE_BANDS.USD!;

/** ₹ / ₹₹ / ₹₹₹ from the median price of the dishes on the menu. */
export function priceLevel(
  median: number | null,
  currency: string,
): PriceLevel | null {
  if (median === null || !Number.isFinite(median)) return null;
  const [low, mid] = PRICE_BANDS[currency.toUpperCase()] ?? DEFAULT_BANDS;
  return median < low ? 1 : median < mid ? 2 : 3;
}

/** Great-circle distance in km (haversine). */
export function distanceKm(
  a: { lat: number; lng: number },
  b: { lat: number; lng: number },
): number {
  const rad = (d: number) => (d * Math.PI) / 180;
  const dLat = rad(b.lat - a.lat);
  const dLng = rad(b.lng - a.lng);
  const h =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(rad(a.lat)) * Math.cos(rad(b.lat)) * Math.sin(dLng / 2) ** 2;
  return 2 * 6371 * Math.asin(Math.min(1, Math.sqrt(h)));
}
