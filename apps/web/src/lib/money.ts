// Client-side money is kept in minor units (paise/cents) as integers, so
// adding up a cart never drifts (0.1 + 0.2). The API's Decimal strings
// ("249.50") are parsed exactly, without going through floats.

/** "249.5" | "249.50" | "1,000" → 24950. Invalid input → NaN. */
export function toMinor(amount: string | number): number {
  const text = String(amount).replace(/,/g, "").trim();
  const match = /^(-)?(\d+)(?:\.(\d{0,2}))?$/.exec(text);
  if (!match) return Number.NaN;
  const [, sign, whole, fraction = ""] = match;
  const minor = Number(whole) * 100 + Number(fraction.padEnd(2, "0"));
  return sign ? -minor : minor;
}

/** 24950 → "249.50" (the API's wire format). */
export function fromMinor(minor: number): string {
  const sign = minor < 0 ? "-" : "";
  const abs = Math.abs(Math.round(minor));
  return `${sign}${Math.floor(abs / 100)}.${String(abs % 100).padStart(2, "0")}`;
}

/** `percent`% of an amount, rounded half-up like the API. */
export function percentOfMinor(minor: number, percent: number): number {
  return Math.round((minor * percent) / 100);
}

export function formatMinor(minor: number, currency = "INR", locale = "en-IN"): string {
  return new Intl.NumberFormat(locale, { style: "currency", currency }).format(minor / 100);
}
