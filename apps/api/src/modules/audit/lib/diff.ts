import { Prisma } from '@prisma/client';
import type { AuditChange } from '@snapdine/types';
import { CHANGED, isSecretKey } from './redact';

// Field-level before/after for the audit trail. Values are normalised to
// plain JSON first (Decimal → "850.00", Date → ISO), so 850 vs "850.00"
// coming from different code paths never shows as a phantom change.

export type Changes = Record<string, AuditChange>;

export function normalize(value: unknown): unknown {
  if (value === undefined) return null;
  if (value === null) return null;
  if (Prisma.Decimal.isDecimal(value))
    return (value as Prisma.Decimal).toString();
  if (value instanceof Date) return value.toISOString();
  if (typeof value === 'bigint') return value.toString();
  if (Array.isArray(value)) return value.map(normalize);
  if (typeof value === 'object') {
    const out: Record<string, unknown> = {};
    for (const key of Object.keys(value as object).sort()) {
      out[key] = normalize((value as Record<string, unknown>)[key]);
    }
    return out;
  }
  return value;
}

/** Numbers that are the same amount compare equal ("850" vs "850.00"). */
function same(a: unknown, b: unknown): boolean {
  if (a === b) return true;
  const numeric = (v: unknown) =>
    typeof v === 'number' ||
    (typeof v === 'string' && /^-?\d+(\.\d+)?$/.test(v))
      ? Number(v)
      : NaN;
  const na = numeric(a);
  const nb = numeric(b);
  if (!Number.isNaN(na) && !Number.isNaN(nb)) return na === nb;
  return JSON.stringify(a) === JSON.stringify(b);
}

export interface DiffOptions {
  /** Only these fields (default: every key present on either side). */
  fields?: readonly string[];
  /** Never reported (timestamps, computed fields). */
  ignore?: readonly string[];
  /** Reported as changed without their values (secrets). */
  mask?: readonly string[];
}

export function diffFields(
  before: Record<string, unknown> | null | undefined,
  after: Record<string, unknown> | null | undefined,
  opts: DiffOptions = {},
): Changes {
  const b = before ?? {};
  const a = after ?? {};
  const keys = opts.fields ?? [
    ...new Set([...Object.keys(b), ...Object.keys(a)]),
  ];
  const ignore = new Set(opts.ignore ?? []);
  const mask = new Set(opts.mask ?? []);
  const out: Changes = {};
  for (const key of keys) {
    if (ignore.has(key)) continue;
    // A field only one side knows about (partial selects) isn't a change.
    if (before && after && !(key in b && key in a)) continue;
    const from = normalize(b[key]);
    const to = normalize(a[key]);
    if (same(from, to)) continue;
    out[key] =
      mask.has(key) || isSecretKey(key)
        ? {
            from: from === null ? null : CHANGED,
            to: to === null ? null : CHANGED,
          }
        : { from, to };
  }
  return out;
}

/** Percentage change between two amounts (for "large price change" rules). */
export function pctChange(from: unknown, to: unknown): number | null {
  const f = Number(from);
  const t = Number(to);
  if (!Number.isFinite(f) || !Number.isFinite(t) || f === 0) return null;
  return Math.abs(((t - f) / f) * 100);
}

/** A copy without relation/count keys, so only the row's own fields are diffed. */
export function omit<T extends object, K extends keyof T>(
  row: T,
  ...keys: K[]
): Omit<T, K> {
  const copy = { ...row };
  for (const key of keys) delete copy[key];
  return copy;
}
