import { AUDIT_LIMITS } from '@snapdine/types';

// Secrets never reach the audit trail. A key is secret when one of its words
// (camelCase / snake_case / kebab-case split) is in SECRET_WORDS, or it
// contains one of SECRET_FRAGMENTS. Word matching keeps "shipping" or
// "pinned" readable while "managerPin" and "pin_hash" are hidden.

const SECRET_WORDS = new Set([
  'password',
  'passwd',
  'passcode',
  'pin',
  'pins',
  'token',
  'tokens',
  'secret',
  'secrets',
  'otp',
  'cvv',
  'cvc',
  'card',
  'authorization',
  'signature',
  'apikey',
  'cookie',
  'hash',
]);
const SECRET_FRAGMENTS = ['password', 'secret', 'apikey', 'api_key', 'token'];
/** Look secret by name, but are public values (a pickup number, a count). */
const SAFE_KEYS = new Set(['pickuptoken', 'pickuptokens', 'tokencount']);

export const REDACTED = '[redacted]';
export const CHANGED = '[changed]';

function words(key: string): string[] {
  return key
    .replace(/([a-z0-9])([A-Z])/g, '$1 $2')
    .split(/[^A-Za-z0-9]+/)
    .filter(Boolean)
    .map((w) => w.toLowerCase());
}

export function isSecretKey(key: string): boolean {
  const lower = key.toLowerCase();
  if (SAFE_KEYS.has(lower)) return false;
  if (SECRET_FRAGMENTS.some((f) => lower.includes(f))) return true;
  const parts = words(key);
  if (parts.some((w) => SECRET_WORDS.has(w))) return true;
  // "apiKey" → ["api", "key"]
  return parts.join('').includes('apikey');
}

const MAX_DEPTH = 8;

/** Deep copy with every secret value replaced. Safe on cycles and odd types. */
export function redact(
  value: unknown,
  depth = 0,
  seen = new WeakSet<object>(),
): unknown {
  if (value === null || value === undefined) return value;
  if (typeof value === 'bigint') return value.toString();
  if (typeof value !== 'object') return value;
  if (value instanceof Date) return value.toISOString();
  if (Buffer.isBuffer(value)) return `[binary ${value.length} bytes]`;
  if (depth >= MAX_DEPTH) return '[nested]';
  if (seen.has(value)) return '[circular]';
  seen.add(value);
  // Prisma.Decimal and friends serialise through toJSON.
  if (
    typeof (value as { toJSON?: unknown }).toJSON === 'function' &&
    !Array.isArray(value)
  ) {
    return (value as { toJSON(): unknown }).toJSON();
  }
  if (Array.isArray(value)) return value.map((v) => redact(v, depth + 1, seen));
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
    out[k] = isSecretKey(k)
      ? v === null || v === undefined || v === ''
        ? v
        : REDACTED
      : redact(v, depth + 1, seen);
  }
  return out;
}

/**
 * Redacts, then caps the serialised size. Too big → a string preview and
 * `truncated: true` (callers put that flag in metadata).
 */
export function redactForStorage(
  value: unknown,
  maxBytes: number = AUDIT_LIMITS.bodyMaxBytes,
): { value: unknown; truncated: boolean } {
  const clean = redact(value);
  if (clean === undefined) return { value: undefined, truncated: false };
  const json = JSON.stringify(clean);
  if (json === undefined || Buffer.byteLength(json, 'utf8') <= maxBytes) {
    return { value: clean, truncated: false };
  }
  // Cut on a character boundary, then mark it clearly as partial.
  let preview = json.slice(0, maxBytes);
  while (Buffer.byteLength(preview, 'utf8') > maxBytes)
    preview = preview.slice(0, -1);
  return { value: `${preview}…`, truncated: true };
}
