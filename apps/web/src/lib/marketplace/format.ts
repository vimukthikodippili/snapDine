import type { Availability, PriceLevel } from "@snapdine/types";
import type { StatusTone } from "@snapdine/ui";

const WEEKDAYS = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];

/** "₹", "₹₹", "₹₹₹" in the restaurant's own currency symbol. */
export function priceLabel(level: PriceLevel | null, currency: string): string | null {
  if (!level) return null;
  let symbol = currency;
  try {
    symbol =
      new Intl.NumberFormat("en", { style: "currency", currency, currencyDisplay: "narrowSymbol" })
        .formatToParts(0)
        .find((p) => p.type === "currency")?.value ?? currency;
  } catch {
    // unknown currency code: fall back to the code itself
  }
  return symbol.repeat(level);
}

/** "350 m", "1.2 km", "24 km". */
export function formatDistance(km: number | null): string | null {
  if (km === null) return null;
  if (km < 1) return `${Math.max(50, Math.round((km * 1000) / 50) * 50)} m`;
  return km < 10 ? `${km.toFixed(1)} km` : `${Math.round(km)} km`;
}

/** "18:00" → "6 pm", "09:30" → "9:30 am". */
export function formatTime(hhmm: string): string {
  const [h = 0, m = 0] = hhmm.split(":").map(Number);
  const hour = h % 24;
  const suffix = hour >= 12 ? "pm" : "am";
  const h12 = hour % 12 || 12;
  return m ? `${h12}:${String(m).padStart(2, "0")} ${suffix}` : `${h12} ${suffix}`;
}

/**
 * The at-a-glance line on cards and the hero — the same colour language as
 * the staff floor: green = tables free; neutral gray = full / closed.
 */
export function availabilityLabel(a: Availability): { tone: StatusTone; text: string; live: boolean } {
  switch (a.state) {
    case "AVAILABLE":
      return {
        tone: "success",
        text: a.availableTables === 1 ? "1 table available now" : `${a.availableTables} tables available now`,
        live: true,
      };
    case "FULL":
      return { tone: "neutral", text: "Currently full", live: true };
    case "COUNTER":
      return {
        tone: "success",
        text: a.closesAt ? `Open now · until ${formatTime(a.closesAt)}` : "Open now",
        live: false,
      };
    case "NO_TABLES":
      return { tone: "neutral", text: a.closesAt ? `Open · until ${formatTime(a.closesAt)}` : "Open now", live: false };
    default: {
      const next = a.opensAt;
      const when = next
        ? next.today
          ? `opens ${formatTime(next.time)}`
          : `opens ${WEEKDAYS[next.dayOfWeek]} ${formatTime(next.time)}`
        : null;
      return { tone: "neutral", text: when ? `Closed · ${when}` : "Closed", live: false };
    }
  }
}

export const weekdayName = (day: number) => WEEKDAYS[day] ?? "";
