import {
  AUDIT_SAVED_VIEWS,
  AuditActorType,
  AuditCategory,
  AuditOutcome,
  AuditSeverity,
  type AuditActorView,
  type AuditSavedViewKey,
} from "@snapdine/types";
import {
  BadgeCheck,
  Bot,
  Boxes,
  Calculator,
  ChefHat,
  CircleAlert,
  CircleCheck,
  CircleX,
  CreditCard,
  Download,
  Info,
  KeyRound,
  LayoutGrid,
  LifeBuoy,
  Receipt,
  Settings,
  ShieldAlert,
  ShieldCheck,
  Siren,
  TriangleAlert,
  UsersRound,
  UtensilsCrossed,
  Webhook,
  type LucideIcon,
} from "lucide-react";

// Module 12 — how the activity log looks and reads. Pure helpers only (no
// React state), so they are unit-tested on their own.

// --- Categories ------------------------------------------------------------------

export const CATEGORY_META: Record<AuditCategory, { label: string; icon: LucideIcon }> = {
  [AuditCategory.AUTH]: { label: "Sign-in", icon: KeyRound },
  [AuditCategory.STAFF]: { label: "Staff", icon: UsersRound },
  [AuditCategory.MENU]: { label: "Menu", icon: UtensilsCrossed },
  [AuditCategory.TABLES]: { label: "Tables", icon: LayoutGrid },
  [AuditCategory.ORDERS]: { label: "Orders", icon: ChefHat },
  [AuditCategory.PAYMENTS]: { label: "Payments", icon: CreditCard },
  [AuditCategory.POS]: { label: "Register", icon: Calculator },
  [AuditCategory.INVENTORY]: { label: "Inventory", icon: Boxes },
  [AuditCategory.SETTINGS]: { label: "Settings", icon: Settings },
  [AuditCategory.BILLING]: { label: "Billing", icon: Receipt },
  [AuditCategory.SECURITY]: { label: "Security", icon: ShieldCheck },
  [AuditCategory.EXPORT]: { label: "Exports", icon: Download },
  [AuditCategory.SUPPORT]: { label: "SnapDine support", icon: LifeBuoy },
  [AuditCategory.SYSTEM]: { label: "System", icon: Bot },
};

// --- Severity & outcome: colour always comes with an icon and a word --------------

export const SEVERITY_META: Record<
  AuditSeverity,
  { label: string; icon: LucideIcon; className: string; rail: string }
> = {
  [AuditSeverity.INFO]: {
    label: "Info",
    icon: Info,
    className: "bg-muted text-muted-foreground",
    rail: "bg-border",
  },
  [AuditSeverity.NOTICE]: {
    label: "Notice",
    icon: BadgeCheck,
    className: "bg-primary/10 text-primary",
    rail: "bg-primary/50",
  },
  [AuditSeverity.WARNING]: {
    label: "Warning",
    icon: TriangleAlert,
    className: "bg-tone-warning-subtle text-tone-warning-foreground",
    rail: "bg-tone-warning",
  },
  [AuditSeverity.CRITICAL]: {
    label: "Critical",
    icon: Siren,
    className: "bg-tone-danger-subtle text-tone-danger-foreground",
    rail: "bg-tone-danger",
  },
};

export const OUTCOME_META: Record<AuditOutcome, { label: string; icon: LucideIcon; className: string }> = {
  [AuditOutcome.SUCCESS]: {
    label: "Done",
    icon: CircleCheck,
    className: "bg-tone-success-subtle text-tone-success-foreground",
  },
  [AuditOutcome.DENIED]: {
    label: "Blocked",
    icon: ShieldAlert,
    className: "bg-tone-warning-subtle text-tone-warning-foreground",
  },
  [AuditOutcome.FAILED]: {
    label: "Failed",
    icon: CircleX,
    className: "bg-tone-danger-subtle text-tone-danger-foreground",
  },
};

export const SEVERITY_ORDER = [
  AuditSeverity.INFO,
  AuditSeverity.NOTICE,
  AuditSeverity.WARNING,
  AuditSeverity.CRITICAL,
] as const;

// --- Actors ------------------------------------------------------------------------

const ROLE_LABELS: Record<string, string> = {
  OWNER: "Owner",
  MANAGER: "Manager",
  RESTAURANT_ADMIN: "Manager",
  WAITER: "Waiter",
  KITCHEN: "Kitchen",
  CASHIER: "Cashier",
  SUPER_ADMIN: "SnapDine support",
  SYSTEM: "Automatic",
  WEBHOOK: "Payment provider",
  CUSTOMER: "Guest",
};

export const roleLabel = (role: string | null | undefined) =>
  role ? (ROLE_LABELS[role] ?? role.charAt(0) + role.slice(1).toLowerCase()) : null;

/** Who did it, in words people use: "Nimal", "Guest", "Razorpay", "SnapDine". */
export function actorName(actor: AuditActorView): string {
  if (actor.name) return actor.name;
  switch (actor.type) {
    case AuditActorType.CUSTOMER:
      return "Guest";
    case AuditActorType.SYSTEM:
      return "SnapDine";
    case AuditActorType.WEBHOOK:
      return "Payment provider";
    case AuditActorType.SUPER_ADMIN:
      return "SnapDine support";
    default:
      return "Unknown person";
  }
}

export function actorInitials(actor: AuditActorView): string {
  const name = actorName(actor);
  const parts = name.split(/\s+/).filter(Boolean);
  return ((parts[0]?.[0] ?? "?") + (parts[1]?.[0] ?? "")).toUpperCase();
}

export function actorIcon(actor: AuditActorView): LucideIcon | null {
  switch (actor.type) {
    case AuditActorType.SYSTEM:
      return Bot;
    case AuditActorType.WEBHOOK:
      return Webhook;
    case AuditActorType.SUPER_ADMIN:
      return LifeBuoy;
    default:
      return null;
  }
}

// --- Changes -----------------------------------------------------------------------

const FIELD_LABELS: Record<string, string> = {
  price: "Price",
  name: "Name",
  isAvailable: "Available",
  isActive: "Active",
  taxRatePercent: "Tax rate (%)",
  serviceChargePercent: "Service charge (%)",
  pinHash: "Manager PIN",
  passwordHash: "Password",
  qrToken: "QR code",
  role: "Role",
  status: "Status",
  currentQty: "Quantity in stock",
  reorderLevel: "Reorder level",
  criticalLevel: "Critical level",
  costPerUnit: "Cost per unit",
  trackingMode: "Stock tracking",
  recipe: "Recipe",
  week: "Opening hours",
  plan: "Plan",
  cancelAtPeriodEnd: "Cancels at period end",
  managerCategories: "Manager can see",
};

/** "serviceChargePercent" → "Service charge percent" (or the friendly label). */
export function fieldLabel(field: string): string {
  if (FIELD_LABELS[field]) return FIELD_LABELS[field]!;
  const words = field
    .replace(/Id$/, "")
    .replace(/([a-z0-9])([A-Z])/g, "$1 $2")
    .replace(/[_-]+/g, " ")
    .toLowerCase();
  return words.charAt(0).toUpperCase() + words.slice(1);
}

const ISO_DATE = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}/;
const ENUM_LIKE = /^[A-Z]{2,}(?:_[A-Z]+)*$/;

/** One stored value as a person reads it. `null` means "nothing" (shown as an em dash). */
export function formatValue(value: unknown, locale?: string): string | null {
  if (value === null || value === undefined || value === "") return null;
  if (value === "[changed]") return "Changed (hidden for security)";
  if (value === "[redacted]") return "Hidden for security";
  if (typeof value === "boolean") return value ? "Yes" : "No";
  if (typeof value === "string") {
    if (ISO_DATE.test(value)) {
      const d = new Date(value);
      if (!Number.isNaN(d.getTime()))
        return d.toLocaleString(locale, { dateStyle: "medium", timeStyle: "short" });
    }
    if (ENUM_LIKE.test(value)) return roleLabel(value) ?? value;
    return value;
  }
  if (typeof value === "number") return String(value);
  if (Array.isArray(value)) {
    return value.length ? value.map((v) => formatValue(v, locale) ?? "—").join(", ") : null;
  }
  return JSON.stringify(value);
}

// --- Filters <-> URL ---------------------------------------------------------------

export const RANGE_PRESETS = {
  "24h": { label: "Last 24 hours", days: 1 },
  "7d": { label: "Last 7 days", days: 7 },
  "30d": { label: "Last 30 days", days: 30 },
  "90d": { label: "Last 90 days", days: 90 },
} as const;
export type RangePreset = keyof typeof RANGE_PRESETS;

export interface AuditFilters {
  range: RangePreset;
  actorId: string | null;
  categories: AuditCategory[];
  severities: AuditSeverity[];
  outcomes: AuditOutcome[];
  q: string;
  view: AuditSavedViewKey | null;
  entityType: string | null;
  entityId: string | null;
}

export const EMPTY_FILTERS: AuditFilters = {
  range: "7d",
  actorId: null,
  categories: [],
  severities: [],
  outcomes: [],
  q: "",
  view: null,
  entityType: null,
  entityId: null,
};

const pick = <T extends string>(values: string[], allowed: readonly T[]): T[] =>
  [...new Set(values)].filter((v): v is T => (allowed as readonly string[]).includes(v));

/** Reads filters from the page URL, dropping anything unknown (old links stay safe). */
export function filtersFromParams(params: URLSearchParams): AuditFilters {
  const range = params.get("range");
  const view = params.get("view");
  return {
    range: range && range in RANGE_PRESETS ? (range as RangePreset) : EMPTY_FILTERS.range,
    actorId: params.get("person") || null,
    categories: pick(params.getAll("category"), Object.values(AuditCategory)),
    severities: pick(params.getAll("severity"), Object.values(AuditSeverity)),
    outcomes: pick(params.getAll("outcome"), Object.values(AuditOutcome)),
    q: (params.get("q") ?? "").slice(0, 100),
    view: view && view in AUDIT_SAVED_VIEWS ? (view as AuditSavedViewKey) : null,
    entityType: params.get("entityType") || null,
    entityId: params.get("entityId") || null,
  };
}

/** The page URL for these filters (defaults are left out, so links stay short). */
export function filtersToParams(f: AuditFilters): URLSearchParams {
  const p = new URLSearchParams();
  if (f.range !== EMPTY_FILTERS.range) p.set("range", f.range);
  if (f.view) p.set("view", f.view);
  if (f.actorId) p.set("person", f.actorId);
  f.categories.forEach((c) => p.append("category", c));
  f.severities.forEach((s) => p.append("severity", s));
  f.outcomes.forEach((o) => p.append("outcome", o));
  if (f.q.trim()) p.set("q", f.q.trim());
  if (f.entityType && f.entityId) {
    p.set("entityType", f.entityType);
    p.set("entityId", f.entityId);
  }
  return p;
}

/** The API query string for these filters, anchored at `now`. */
export function toApiQuery(f: AuditFilters, now: Date, cursor?: string | null): string {
  const p = new URLSearchParams();
  p.set("from", new Date(now.getTime() - RANGE_PRESETS[f.range].days * 86_400_000).toISOString());
  if (f.view) p.set("view", f.view);
  if (f.actorId) p.set("actorId", f.actorId);
  f.categories.forEach((c) => p.append("category", c));
  f.severities.forEach((s) => p.append("severity", s));
  f.outcomes.forEach((o) => p.append("outcome", o));
  if (f.q.trim()) p.set("q", f.q.trim());
  if (f.entityType && f.entityId) {
    p.set("entityType", f.entityType);
    p.set("entityId", f.entityId);
  }
  if (cursor) p.set("cursor", cursor);
  return p.toString();
}

/** How many filters narrow the list (for the "Filters · 3" button on phones). */
export function activeFilterCount(f: AuditFilters): number {
  return (
    (f.range !== EMPTY_FILTERS.range ? 1 : 0) +
    (f.actorId ? 1 : 0) +
    f.categories.length +
    f.severities.length +
    f.outcomes.length +
    (f.q.trim() ? 1 : 0) +
    (f.view ? 1 : 0) +
    (f.entityId ? 1 : 0)
  );
}

// --- Time --------------------------------------------------------------------------

/** "Today", "Yesterday", "Mon 21 Dec": the day headings of the timeline. */
export function dayLabel(iso: string, now: Date, locale?: string): string {
  const d = new Date(iso);
  const startOf = (x: Date) => new Date(x.getFullYear(), x.getMonth(), x.getDate()).getTime();
  const diff = Math.round((startOf(now) - startOf(d)) / 86_400_000);
  if (diff === 0) return "Today";
  if (diff === 1) return "Yesterday";
  return d.toLocaleDateString(locale, {
    weekday: "short",
    day: "numeric",
    month: "short",
    ...(d.getFullYear() !== now.getFullYear() ? { year: "numeric" } : {}),
  });
}

export const timeLabel = (iso: string, locale?: string) =>
  new Date(iso).toLocaleTimeString(locale, { hour: "numeric", minute: "2-digit" });

export const severityIcon = (s: AuditSeverity) => SEVERITY_META[s]?.icon ?? CircleAlert;
