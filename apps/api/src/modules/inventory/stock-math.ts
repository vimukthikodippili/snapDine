import { Prisma } from '@prisma/client';
import { STOCK_LEVEL_SEVERITY, StockLevel } from '@snapdine/types';

// Pure stock arithmetic, all in Decimal (never JS floats). Shared by order
// placement (oversell check), the public menu ("Only N left"), the kitchen
// deduction and the reports — so every screen agrees on what "available" is.

export type Dec = Prisma.Decimal;
export const D = (v: Prisma.Decimal.Value): Dec => new Prisma.Decimal(v);
export const ZERO = D(0);

/** IN_STOCK > reorderLevel ≥ LOW > criticalLevel ≥ CRITICAL > 0 ≥ OUT. */
export function levelFor(
  qty: Prisma.Decimal.Value,
  reorderLevel: Prisma.Decimal.Value,
  criticalLevel: Prisma.Decimal.Value,
): StockLevel {
  const q = D(qty);
  if (q.lte(0)) return StockLevel.OUT;
  if (q.lte(criticalLevel)) return StockLevel.CRITICAL;
  if (q.lte(reorderLevel)) return StockLevel.LOW;
  return StockLevel.IN_STOCK;
}

export const isWorse = (next: StockLevel, prev: StockLevel) =>
  STOCK_LEVEL_SEVERITY[next] > STOCK_LEVEL_SEVERITY[prev];

export interface RecipeNeed {
  inventoryItemId: string;
  qtyPerPortion: Prisma.Decimal.Value;
}

/**
 * Whole portions a recipe can still make from `remaining` stock per item
 * (stock minus what orders waiting for the kitchen already hold). An
 * ingredient missing from `remaining` counts as zero. No lines → unlimited.
 */
export function recipePortions(
  lines: RecipeNeed[],
  remaining: ReadonlyMap<string, Dec>,
): number {
  if (!lines.length) return Number.POSITIVE_INFINITY;
  let min = Number.POSITIVE_INFINITY;
  for (const line of lines) {
    const have = remaining.get(line.inventoryItemId) ?? ZERO;
    const per = D(line.qtyPerPortion);
    const portions =
      have.lte(0) || per.lte(0) ? 0 : have.div(per).floor().toNumber();
    min = Math.min(min, portions);
  }
  return Math.max(0, min);
}

/** Portions dish: what's left after reservations, never negative. */
export function portionsLeft(
  remaining: number | null,
  reserved: number,
): number {
  return Math.max(0, (remaining ?? 0) - reserved);
}

/** Shopping list: top up to reorderToQty (or 2× reorder level when unset). */
export function suggestedOrderQty(item: {
  currentQty: Prisma.Decimal.Value;
  reorderLevel: Prisma.Decimal.Value;
  reorderToQty: Prisma.Decimal.Value | null;
}): Dec {
  const target =
    item.reorderToQty !== null
      ? D(item.reorderToQty)
      : D(item.reorderLevel).mul(2);
  const need = target.sub(D(item.currentQty).gt(0) ? item.currentQty : 0);
  return need.gt(0) ? need.toDecimalPlaces(3, Prisma.Decimal.ROUND_UP) : ZERO;
}

/** Receiving at a new price: the stock's cost becomes the weighted average. */
export function weightedCost(
  currentQty: Prisma.Decimal.Value,
  currentCost: Prisma.Decimal.Value,
  addedQty: Prisma.Decimal.Value,
  addedCost: Prisma.Decimal.Value,
): Dec {
  const onHand = D(currentQty).gt(0) ? D(currentQty) : ZERO;
  const total = onHand.add(addedQty);
  if (total.lte(0)) return D(addedCost);
  return onHand
    .mul(currentCost)
    .add(D(addedQty).mul(addedCost))
    .div(total)
    .toDecimalPlaces(4);
}

export const fmtQty = (v: Prisma.Decimal.Value) => D(v).toFixed(3);
