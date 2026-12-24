import {
  InventoryUnit,
  STOCK_LEVEL_SEVERITY,
  StockLevel,
  StockMovementType,
  UNIT_LABEL,
  WASTE_REASON_LABEL,
  type InventoryItemView,
  type ShoppingList,
  type StockMovementView,
} from "@snapdine/types";
import { CircleAlert, CircleCheck, CircleSlash, TriangleAlert, type LucideIcon } from "lucide-react";

// Module 10 — the stock status language. Every screen (admin table, kitchen
// list, dashboard widget, KDS strip) reads from here, so "Low" means and
// looks the same everywhere. Colour is always paired with an icon + label.

export type StockTone = "success" | "warning" | "danger";

export const STOCK_LEVEL_META: Record<
  StockLevel,
  { label: string; tone: StockTone; icon: LucideIcon; chip: string; bar: string; description: string }
> = {
  [StockLevel.IN_STOCK]: {
    label: "In stock",
    tone: "success",
    icon: CircleCheck,
    chip: "bg-tone-success-subtle text-tone-success-foreground",
    bar: "bg-tone-success",
    description: "Above the reorder level",
  },
  [StockLevel.LOW]: {
    label: "Low",
    tone: "warning",
    icon: TriangleAlert,
    chip: "bg-tone-warning-subtle text-tone-warning-foreground",
    bar: "bg-tone-warning",
    description: "At or below the reorder level — time to order",
  },
  [StockLevel.CRITICAL]: {
    label: "Critical",
    tone: "danger",
    icon: CircleAlert,
    chip: "bg-tone-danger-subtle text-tone-danger-foreground ring-1 ring-tone-danger/40",
    bar: "bg-tone-danger",
    description: "Almost gone — dishes may sell out soon",
  },
  [StockLevel.OUT]: {
    label: "Out",
    tone: "danger",
    icon: CircleSlash,
    chip: "bg-tone-danger text-white",
    bar: "bg-tone-danger",
    description: "None left — dishes using it are sold out",
  },
};

export const LEVEL_FILTERS = [StockLevel.LOW, StockLevel.CRITICAL, StockLevel.OUT] as const;

/** Worst first, then by name: what needs attention is always on top. */
export function byUrgency<T extends Pick<InventoryItemView, "level" | "name">>(a: T, b: T): number {
  return STOCK_LEVEL_SEVERITY[b.level] - STOCK_LEVEL_SEVERITY[a.level] || a.name.localeCompare(b.name);
}

export const isAlerting = (level: StockLevel) => STOCK_LEVEL_SEVERITY[level] >= STOCK_LEVEL_SEVERITY[StockLevel.CRITICAL];

/**
 * Fill of the stock bar, 0–100. The reorder level sits at 50%, so "half
 * full" means "time to order" at a glance whatever the unit; 2× the reorder
 * level (or the reorder-to target) reads as full.
 */
export function stockFillPercent(item: Pick<InventoryItemView, "currentQty" | "reorderLevel" | "reorderToQty">): number {
  const qty = Number(item.currentQty);
  if (!(qty > 0)) return 0;
  const reorder = Number(item.reorderLevel);
  const full = Number(item.reorderToQty) > 0 ? Number(item.reorderToQty) : reorder > 0 ? reorder * 2 : qty;
  if (!(full > 0)) return 100;
  return Math.max(2, Math.min(100, Math.round((qty / full) * 100)));
}

/** "12.5 kg", "120 pcs" — trailing zeros trimmed, never float noise. */
export function formatQty(qty: string | number, unit: InventoryUnit): string {
  return `${trimQty(qty)} ${UNIT_LABEL[unit]}`;
}

export function trimQty(qty: string | number): string {
  const n = typeof qty === "number" ? qty : Number(qty);
  if (!Number.isFinite(n)) return String(qty);
  return Number(n.toFixed(3)).toLocaleString("en-IN", { maximumFractionDigits: 3 });
}

/** Stepper increment that suits the unit: 0.5 kg, 100 g, 0.5 L, 100 ml, 1 pc. */
export function stepFor(unit: InventoryUnit): number {
  switch (unit) {
    case InventoryUnit.G:
    case InventoryUnit.ML:
      return 100;
    case InventoryUnit.KG:
    case InventoryUnit.L:
      return 0.5;
    default:
      return 1;
  }
}

/** Adds a step without float drift (0.1 + 0.2 stays 0.3). */
export function stepQty(value: number, delta: number, min = 0): number {
  return Math.max(min, Math.round((value + delta) * 1000) / 1000);
}

/** Valid positive decimal with at most 3 places, as the API expects. */
export function isQtyString(value: string, { allowZero = false } = {}): boolean {
  if (!/^\d{1,9}(\.\d{1,3})?$/.test(value.trim())) return false;
  const n = Number(value);
  return allowZero ? n >= 0 : n > 0;
}

export const qtyString = (n: number) => String(Math.round(n * 1000) / 1000);

// --- Movement history ------------------------------------------------------------------

const MOVEMENT_LABEL: Record<StockMovementType, string> = {
  [StockMovementType.PURCHASE]: "Stock in",
  [StockMovementType.SALE]: "Sold",
  [StockMovementType.WASTE]: "Waste",
  [StockMovementType.ADJUSTMENT]: "Count adjusted",
  [StockMovementType.REVERSAL]: "Order cancelled — put back",
};

export function movementLabel(m: Pick<StockMovementView, "type" | "wasteReason">): string {
  if (m.type === StockMovementType.WASTE && m.wasteReason) return `Waste · ${WASTE_REASON_LABEL[m.wasteReason]}`;
  return MOVEMENT_LABEL[m.type];
}

export const signedQty = (delta: string, unit: InventoryUnit) => {
  const n = Number(delta);
  return `${n > 0 ? "+" : n < 0 ? "−" : ""}${formatQty(Math.abs(n), unit)}`;
};

// --- Shopping list export ------------------------------------------------------------------

/**
 * Plain text for WhatsApp / SMS / email: grouped by supplier, one line per
 * item, nothing that needs formatting to read well.
 */
export function shoppingListText(list: ShoppingList, overrides: Record<string, string> = {}): string {
  const date = new Date(list.generatedAt).toLocaleDateString("en-IN", { day: "numeric", month: "short", year: "numeric" });
  const out = [`🛒 ${list.restaurantName} — order list (${date})`];
  for (const group of list.groups) {
    if (!group.lines.length) continue;
    out.push("", `*${group.supplier?.name ?? "No supplier"}*`);
    if (group.supplier?.phone) out.push(`📞 ${group.supplier.phone}`);
    for (const line of group.lines) {
      const qty = overrides[line.item.id] ?? line.suggestedQty;
      out.push(`• ${line.item.name} — ${formatQty(qty, line.item.unit)}`);
    }
  }
  return out.join("\n");
}

export const shoppingLineCount = (list: ShoppingList | undefined) =>
  list?.groups.reduce((n, g) => n + g.lines.length, 0) ?? 0;

// --- Food cost -------------------------------------------------------------------------------

/** Recipe cost as a share of the menu price; null when it can't be computed. */
export function foodCostPercent(recipeCost: number, price: number): number | null {
  if (!(price > 0) || !Number.isFinite(recipeCost)) return null;
  return Math.round((recipeCost / price) * 1000) / 10;
}

/** Industry rule of thumb: ≤ 35% healthy, ≤ 45% watch it, above that it's eating the margin. */
export function foodCostTone(percent: number | null): "success" | "warning" | "danger" | "neutral" {
  if (percent === null) return "neutral";
  if (percent > 45) return "danger";
  if (percent > 35) return "warning";
  return "success";
}

// --- Dashboard banner ------------------------------------------------------------------------

/** Items that need ordering (Low, Critical or Out), worst first. */
export function needingAttention<T extends Pick<InventoryItemView, "level" | "name">>(items: T[]): T[] {
  return items.filter((i) => i.level !== StockLevel.IN_STOCK).sort(byUrgency);
}

/**
 * Identifies the current set of low items and their levels. A dismissed
 * banner stays hidden only while this is unchanged — anything getting worse
 * (or a new item running low) brings it back.
 */
export function alertSignature(items: Array<Pick<InventoryItemView, "id" | "level">>): string {
  return items
    .filter((i) => i.level !== StockLevel.IN_STOCK)
    .map((i) => `${i.id}:${i.level}`)
    .sort()
    .join("|");
}
