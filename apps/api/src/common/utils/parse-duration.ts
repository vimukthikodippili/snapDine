const UNIT_MS: Record<string, number> = {
  s: 1000,
  m: 60 * 1000,
  h: 60 * 60 * 1000,
  d: 24 * 60 * 60 * 1000,
};

// Parses simple durations like '15m', '30d', '4h' — the subset of formats
// this app's JWT expiry env vars actually use. Not a general-purpose
// duration parser; throws on anything else so a malformed .env value fails
// fast instead of silently producing a wrong expiry.
export function parseDurationMs(duration: string): number {
  const match = /^(\d+)(s|m|h|d)$/.exec(duration.trim());
  if (!match) {
    throw new Error(
      `Unsupported duration format: "${duration}" (expected e.g. "15m", "30d")`,
    );
  }
  const [, amount, unit] = match;
  return parseInt(amount, 10) * UNIT_MS[unit];
}
