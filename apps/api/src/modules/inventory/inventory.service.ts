import { Injectable } from '@nestjs/common';
import { Prisma, StockMovementType as DbMovementType } from '@prisma/client';
import {
  ErrorCode,
  InsufficientStockDetail,
  MenuTrackingMode,
  StockMovementType,
  UNIT_LABEL,
  InventoryUnit,
  WasteReason,
  AuditCategory,
} from '@snapdine/types';
import { AppException } from '../../common/errors';
import { AuditService } from '../audit/audit.service';
import { PrismaService } from '../../prisma/prisma.service';
import { InventoryAlertsService } from './inventory-alerts.service';
import { InventoryAvailabilityService } from './inventory-availability.service';
import { InventoryMenuSyncService } from './inventory-menu-sync.service';
import {
  D,
  Dec,
  fmtQty,
  portionsLeft,
  recipePortions,
  weightedCost,
  ZERO,
} from './stock-math';
import { StockOutbox } from './stock-outbox';

type Tx = Prisma.TransactionClient;

export interface InventoryMovementInput {
  restaurantId: string;
  inventoryItemId: string;
  type: StockMovementType;
  qtyDelta: Dec;
  actorId?: string | null;
  reason?: string | null;
  wasteReason?: WasteReason | null;
  orderId?: string | null;
  orderItemId?: string | null;
  /** PURCHASE: new cost per unit for this delivery. */
  unitCost?: Dec | null;
}

export interface PlacementLine {
  menuItemId: string;
  quantity: number;
}

export interface PlacementDish {
  id: string;
  name: string;
  trackingMode: MenuTrackingMode | string;
}

interface InventoryRow {
  id: string;
  restaurantId: string;
  name: string;
  unit: InventoryUnit;
  currentQty: Prisma.Decimal;
  reorderLevel: Prisma.Decimal;
  criticalLevel: Prisma.Decimal;
  costPerUnit: Prisma.Decimal;
  level: string;
}

/**
 * The stock ledger (Module 10). `currentQty` / `portionsRemaining` change
 * only here, always together with a StockMovement row, always with atomic
 * `SET qty = qty + delta` updates (never read-then-write), and every change
 * is re-evaluated for alerts and auto-86 in the same transaction. Events and
 * emails go out after commit (StockOutbox).
 *
 * Lock order everywhere: inventory items (by id), then dishes (by id) — so
 * placement and acceptance can never deadlock each other.
 */
@Injectable()
export class InventoryService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly alerts: InventoryAlertsService,
    private readonly menuSync: InventoryMenuSyncService,
    private readonly availability: InventoryAvailabilityService,
    private readonly audit: AuditService,
  ) {}

  /** Runs stock work in one transaction and announces it after commit. */
  async run<T>(work: (tx: Tx, outbox: StockOutbox) => Promise<T>): Promise<T> {
    const outbox = new StockOutbox();
    const result = await this.prisma.$transaction((tx) => work(tx, outbox));
    await this.alerts.flush(outbox);
    return result;
  }

  flush(outbox: StockOutbox): Promise<void> {
    return this.alerts.flush(outbox);
  }

  // --- Oversell protection (order placement) ---------------------------------------

  /**
   * Inside the placement transaction: can every tracked line be served from
   * what's left after orders still waiting for the kitchen? Locks the stock
   * rows involved, so concurrent placements for the last portions serialise
   * and exactly the right number succeed. Throws 409 INSUFFICIENT_STOCK.
   */
  async assertCanFulfil(
    tx: Tx,
    restaurantId: string,
    lines: PlacementLine[],
    dishes: PlacementDish[],
  ): Promise<void> {
    const byId = new Map(dishes.map((d) => [d.id, d]));
    const wanted = new Map<string, number>();
    for (const line of lines) {
      const dish = byId.get(line.menuItemId);
      if (!dish || dish.trackingMode === MenuTrackingMode.NONE) continue;
      wanted.set(
        line.menuItemId,
        (wanted.get(line.menuItemId) ?? 0) + line.quantity,
      );
    }
    if (!wanted.size) return;

    const tracked = [...wanted.keys()].sort();
    const recipeDishIds = tracked.filter(
      (id) => byId.get(id)!.trackingMode === MenuTrackingMode.RECIPE,
    );
    const portionDishIds = tracked.filter(
      (id) => byId.get(id)!.trackingMode === MenuTrackingMode.PORTIONS,
    );
    const recipe = recipeDishIds.length
      ? await tx.recipeLine.findMany({
          where: { menuItemId: { in: recipeDishIds }, restaurantId },
          select: {
            menuItemId: true,
            inventoryItemId: true,
            qtyPerPortion: true,
          },
        })
      : [];
    const itemIds = [...new Set(recipe.map((l) => l.inventoryItemId))].sort();

    const stock = itemIds.length
      ? await tx.$queryRaw<Array<{ id: string; currentQty: Prisma.Decimal }>>`
          SELECT id, "currentQty" FROM "InventoryItem"
          WHERE id = ANY(${itemIds}) AND "restaurantId" = ${restaurantId}
          ORDER BY id FOR UPDATE`
      : [];
    const portions = portionDishIds.length
      ? await tx.$queryRaw<
          Array<{ id: string; portionsRemaining: number | null }>
        >`
          SELECT id, "portionsRemaining" FROM "MenuItem"
          WHERE id = ANY(${portionDishIds}) AND "restaurantId" = ${restaurantId}
          ORDER BY id FOR UPDATE`
      : [];
    const reserved = await this.availability.reservations(
      tx,
      restaurantId,
      portionDishIds,
      itemIds,
    );

    const remaining = new Map<string, Dec>(
      stock.map((s) => [
        s.id,
        D(s.currentQty).sub(reserved.items.get(s.id) ?? ZERO),
      ]),
    );
    const dishLeft = new Map<string, number>(
      portions.map((p) => [
        p.id,
        portionsLeft(p.portionsRemaining, reserved.dishes.get(p.id) ?? 0),
      ]),
    );

    const short: InsufficientStockDetail[] = [];
    for (const id of tracked) {
      const dish = byId.get(id)!;
      const qty = wanted.get(id)!;
      if (dish.trackingMode === MenuTrackingMode.PORTIONS) {
        const available = dishLeft.get(id) ?? 0;
        if (qty > available) short.push(shortDetail(dish, available));
        else dishLeft.set(id, available - qty);
        continue;
      }
      const own = recipe.filter((l) => l.menuItemId === id);
      if (!own.length) continue; // a recipe with no lines tracks nothing
      const available = recipePortions(own, remaining);
      if (qty > available) {
        short.push(shortDetail(dish, available));
        continue;
      }
      // Later lines of this order compete for the same ingredients.
      for (const l of own) {
        remaining.set(
          l.inventoryItemId,
          remaining.get(l.inventoryItemId)!.sub(D(l.qtyPerPortion).mul(qty)),
        );
      }
    }
    if (short.length) {
      const message =
        short.length === 1
          ? short[0]!.available === 0
            ? `Sorry, ${short[0]!.name} just sold out.`
            : `Sorry, only ${short[0]!.available} ${short[0]!.name} left.`
          : `Sorry, some dishes are running out: ${short
              .map((s) =>
                s.available
                  ? `only ${s.available} ${s.name}`
                  : `${s.name} sold out`,
              )
              .join(', ')}.`;
      throw AppException.conflict(ErrorCode.INSUFFICIENT_STOCK, message, short);
    }
  }

  // --- Kitchen accept / cancel -----------------------------------------------------

  /**
   * Inside the accept transaction: deduct every tracked line (SALE). Claimed
   * once per order via Order.stockDeductedAt; the partial unique indexes on
   * StockMovement are the second line of defence. Going below zero (stock
   * was corrected down after the order was placed) is still recorded, raises
   * OUT and flags the order for a manager.
   */
  async deductForOrder(
    tx: Tx,
    restaurantId: string,
    orderId: string,
    actorId: string | null,
    outbox: StockOutbox,
  ): Promise<void> {
    const claim = await tx.order.updateMany({
      where: { id: orderId, restaurantId, stockDeductedAt: null },
      data: { stockDeductedAt: new Date() },
    });
    if (!claim.count) return;

    const items = await tx.orderItem.findMany({
      where: { orderId },
      select: {
        id: true,
        quantity: true,
        menuItem: {
          select: {
            id: true,
            trackingMode: true,
            recipeLines: {
              select: { inventoryItemId: true, qtyPerPortion: true },
            },
          },
        },
      },
    });
    const invOps: Array<{
      inventoryItemId: string;
      qty: Dec;
      orderItemId: string;
    }> = [];
    const dishOps: Array<{
      menuItemId: string;
      qty: number;
      orderItemId: string;
    }> = [];
    for (const oi of items) {
      if (oi.menuItem.trackingMode === MenuTrackingMode.PORTIONS) {
        dishOps.push({
          menuItemId: oi.menuItem.id,
          qty: oi.quantity,
          orderItemId: oi.id,
        });
      } else if (oi.menuItem.trackingMode === MenuTrackingMode.RECIPE) {
        for (const l of oi.menuItem.recipeLines) {
          invOps.push({
            inventoryItemId: l.inventoryItemId,
            qty: D(l.qtyPerPortion).mul(oi.quantity),
            orderItemId: oi.id,
          });
        }
      }
    }
    invOps.sort(
      (a, b) =>
        a.inventoryItemId.localeCompare(b.inventoryItemId) ||
        a.orderItemId.localeCompare(b.orderItemId),
    );
    dishOps.sort(
      (a, b) =>
        a.menuItemId.localeCompare(b.menuItemId) ||
        a.orderItemId.localeCompare(b.orderItemId),
    );

    let wentNegative = false;
    for (const op of invOps) {
      const row = await this.applyMovement(
        tx,
        {
          restaurantId,
          inventoryItemId: op.inventoryItemId,
          type: StockMovementType.SALE,
          qtyDelta: op.qty.neg(),
          actorId,
          orderId,
          orderItemId: op.orderItemId,
        },
        outbox,
      );
      if (row.currentQty.lt(0)) wentNegative = true;
    }
    for (const op of dishOps) {
      const short = await this.applyDishMovement(
        tx,
        {
          restaurantId,
          menuItemId: op.menuItemId,
          type: StockMovementType.SALE,
          delta: -op.qty,
          actorId,
          orderId,
          orderItemId: op.orderItemId,
        },
        outbox,
      );
      if (short) wentNegative = true;
    }
    if (wentNegative) {
      await tx.order.update({
        where: { id: orderId },
        data: { needsStockReview: true },
      });
    }
  }

  /**
   * An accepted order was rejected/cancelled: put back exactly what its SALE
   * rows took (REVERSAL rows). Once per order. Returns whether anything was
   * restored (the UI then offers "log as waste instead?").
   */
  async reverseForOrder(
    tx: Tx,
    restaurantId: string,
    orderId: string,
    actorId: string | null,
    outbox: StockOutbox,
  ): Promise<boolean> {
    const claim = await tx.order.updateMany({
      where: {
        id: orderId,
        restaurantId,
        stockDeductedAt: { not: null },
        stockReversedAt: null,
      },
      data: { stockReversedAt: new Date() },
    });
    if (!claim.count) return false;
    const sales = await tx.stockMovement.findMany({
      where: { orderId, restaurantId, type: DbMovementType.SALE },
      orderBy: [
        { inventoryItemId: 'asc' },
        { menuItemId: 'asc' },
        { orderItemId: 'asc' },
      ],
    });
    for (const sale of sales) {
      if (sale.inventoryItemId) {
        await this.applyMovement(
          tx,
          {
            restaurantId,
            inventoryItemId: sale.inventoryItemId,
            type: StockMovementType.REVERSAL,
            qtyDelta: D(sale.qtyDelta).neg(),
            actorId,
            orderId,
            orderItemId: sale.orderItemId,
            reason: 'Order cancelled after the kitchen accepted it',
          },
          outbox,
        );
      } else if (sale.menuItemId) {
        await this.applyDishMovement(
          tx,
          {
            restaurantId,
            menuItemId: sale.menuItemId,
            type: StockMovementType.REVERSAL,
            delta: -D(sale.qtyDelta).toNumber(),
            actorId,
            orderId,
            orderItemId: sale.orderItemId,
            reason: 'Order cancelled after the kitchen accepted it',
          },
          outbox,
        );
      }
    }
    return sales.length > 0;
  }

  /**
   * Module 11 refunds: put back what `quantity` of each refunded line took
   * (pro rata of its SALE rows — exactly what was deducted, even if the
   * recipe changed since). REVERSAL rows carry the order but not the line,
   * so a line refunded in several goes can be restocked each time; the
   * caller guards quantities with OrderItem.refundedQty under the order lock.
   */
  async returnLines(
    tx: Tx,
    restaurantId: string,
    orderId: string,
    lines: Array<{
      orderItemId: string;
      quantity: number;
      lineQuantity: number;
    }>,
    actorId: string | null,
    outbox: StockOutbox,
  ): Promise<number> {
    const byLine = new Map(lines.map((l) => [l.orderItemId, l]));
    const sales = await tx.stockMovement.findMany({
      where: {
        orderId,
        restaurantId,
        type: DbMovementType.SALE,
        orderItemId: { in: [...byLine.keys()] },
      },
      orderBy: [
        { inventoryItemId: 'asc' },
        { menuItemId: 'asc' },
        { orderItemId: 'asc' },
      ],
    });
    const reason = 'Refunded at the counter — back on the shelf';
    let restored = 0;
    for (const sale of sales) {
      const line = byLine.get(sale.orderItemId!)!;
      const share = D(sale.qtyDelta)
        .neg()
        .mul(line.quantity)
        .div(line.lineQuantity);
      if (share.lte(0)) continue;
      if (sale.inventoryItemId) {
        await this.applyMovement(
          tx,
          {
            restaurantId,
            inventoryItemId: sale.inventoryItemId,
            type: StockMovementType.REVERSAL,
            qtyDelta: share.toDecimalPlaces(3),
            actorId,
            orderId,
            reason,
          },
          outbox,
        );
      } else if (sale.menuItemId) {
        await this.applyDishMovement(
          tx,
          {
            restaurantId,
            menuItemId: sale.menuItemId,
            type: StockMovementType.REVERSAL,
            delta: Math.round(share.toNumber()),
            actorId,
            orderId,
            reason,
          },
          outbox,
        );
      }
      restored++;
    }
    return restored;
  }

  // --- Manual stock operations -----------------------------------------------------

  async receive(
    restaurantId: string,
    itemId: string,
    input: { qty: string; costPerUnit?: string; note?: string },
    actorId: string,
  ) {
    const qty = positive(input.qty, 'qty');
    return this.run(async (tx, outbox) => {
      const item = await this.lockItem(tx, restaurantId, itemId);
      const cost =
        input.costPerUnit !== undefined ? D(input.costPerUnit) : null;
      if (cost) {
        await tx.inventoryItem.update({
          where: { id: itemId },
          data: {
            costPerUnit: weightedCost(
              item.currentQty,
              item.costPerUnit,
              qty,
              cost,
            ),
          },
        });
      }
      await this.applyMovement(
        tx,
        {
          restaurantId,
          inventoryItemId: itemId,
          type: StockMovementType.PURCHASE,
          qtyDelta: qty,
          actorId,
          reason: input.note || null,
          unitCost: cost,
        },
        outbox,
      );
      await this.recordStock(tx, item, 'inventory.received', {
        amount: qty,
        reason: input.note,
        metadata: { costPerUnit: cost?.toFixed(2) ?? null },
      });
      return itemId;
    });
  }

  async logWaste(
    restaurantId: string,
    itemId: string,
    input: {
      qty: string;
      reason: WasteReason;
      note?: string;
      orderId?: string;
    },
    actorId: string,
  ) {
    const qty = positive(input.qty, 'qty');
    return this.run(async (tx, outbox) => {
      const item = await this.lockItem(tx, restaurantId, itemId);
      if (qty.gt(item.currentQty)) {
        throw AppException.unprocessable(
          ErrorCode.STOCK_WOULD_GO_NEGATIVE,
          `Only ${fmtQty(item.currentQty)} ${UNIT_LABEL[item.unit]} of ${item.name} is in stock. Use “Adjust” if the count is wrong.`,
          [
            {
              field: 'qty',
              message: 'More than is in stock',
              available: fmtQty(item.currentQty),
            },
          ],
        );
      }
      if (input.orderId)
        await this.assertOrder(tx, restaurantId, input.orderId);
      await this.applyMovement(
        tx,
        {
          restaurantId,
          inventoryItemId: itemId,
          type: StockMovementType.WASTE,
          qtyDelta: qty.neg(),
          actorId,
          wasteReason: input.reason,
          reason: input.note || null,
          orderId: input.orderId ?? null,
        },
        outbox,
      );
      await this.recordStock(tx, item, 'inventory.waste', {
        amount: qty,
        reason: [input.reason.toLowerCase().replace(/_/g, ' '), input.note]
          .filter(Boolean)
          .join(' — '),
        metadata: { wasteReason: input.reason, orderId: input.orderId ?? null },
      });
      return itemId;
    });
  }

  /** A stock count: set to what's really on the shelf, with a reason. */
  async adjust(
    restaurantId: string,
    itemId: string,
    input: { countedQty: string; reason: string },
    actorId: string,
  ) {
    const counted = D(input.countedQty);
    if (counted.lt(0)) {
      throw AppException.unprocessable(
        ErrorCode.STOCK_WOULD_GO_NEGATIVE,
        'A counted quantity can’t be negative.',
      );
    }
    return this.run(async (tx, outbox) => {
      const item = await this.lockItem(tx, restaurantId, itemId);
      const delta = counted.sub(item.currentQty);
      if (delta.isZero()) return itemId;
      await this.applyMovement(
        tx,
        {
          restaurantId,
          inventoryItemId: itemId,
          type: StockMovementType.ADJUSTMENT,
          qtyDelta: delta,
          actorId,
          reason: input.reason,
        },
        outbox,
      );
      const unit = UNIT_LABEL[item.unit];
      await this.recordStock(tx, item, 'inventory.adjusted', {
        reason: input.reason,
        changes: {
          currentQty: {
            from: fmtQty(item.currentQty),
            to: fmtQty(counted),
          },
        },
        vars: {
          from: `${fmtQty(item.currentQty)} ${unit}`,
          to: `${fmtQty(counted)} ${unit}`,
        },
      });
      return itemId;
    });
  }

  /** PORTIONS dish: "we made 20 plates today". */
  async setPortions(
    restaurantId: string,
    menuItemId: string,
    portions: number,
    actorId: string,
  ) {
    return this.run(async (tx, outbox) => {
      const [dish] = await tx.$queryRaw<
        Array<{ portionsRemaining: number | null; trackingMode: string }>
      >`
        SELECT "portionsRemaining", "trackingMode" FROM "MenuItem"
        WHERE id = ${menuItemId} AND "restaurantId" = ${restaurantId} AND "archivedAt" IS NULL
        FOR UPDATE`;
      if (!dish) {
        throw AppException.notFound(
          ErrorCode.MENU_ITEM_NOT_FOUND,
          'That dish is no longer on the menu.',
        );
      }
      if (dish.trackingMode !== MenuTrackingMode.PORTIONS) {
        throw AppException.unprocessable(
          ErrorCode.RECIPE_INVALID,
          'This dish isn’t tracked by portions. Change its tracking in the menu editor first.',
        );
      }
      const delta = portions - (dish.portionsRemaining ?? 0);
      if (delta !== 0) {
        await this.applyDishMovement(
          tx,
          {
            restaurantId,
            menuItemId,
            type: StockMovementType.ADJUSTMENT,
            delta,
            actorId,
            reason: 'Portions set',
          },
          outbox,
        );
        const dishRow = await tx.menuItem.findUniqueOrThrow({
          where: { id: menuItemId },
          select: { name: true },
        });
        await this.audit.record(
          {
            category: AuditCategory.INVENTORY,
            action: 'inventory.portions_set',
            restaurantId,
            entity: { type: 'MenuItem', id: menuItemId, label: dishRow.name },
            changes: {
              portionsRemaining: {
                from: dish.portionsRemaining ?? 0,
                to: portions,
              },
            },
            vars: { amount: portions },
          },
          { db: tx },
        );
      }
      return menuItemId;
    });
  }

  /** Manual stock work, in the same transaction as the movement. */
  private async recordStock(
    tx: Tx,
    item: InventoryRow,
    action: string,
    opts: {
      amount?: Prisma.Decimal;
      reason?: string | null;
      changes?: Record<string, { from: unknown; to: unknown }>;
      vars?: { from?: string; to?: string };
      metadata?: Record<string, unknown>;
    },
  ): Promise<void> {
    const unit = UNIT_LABEL[item.unit];
    await this.audit.record(
      {
        category: AuditCategory.INVENTORY,
        action,
        restaurantId: item.restaurantId,
        entity: { type: 'InventoryItem', id: item.id, label: item.name },
        reason: opts.reason || undefined,
        changes: opts.changes,
        metadata: {
          ...(opts.amount ? { qty: fmtQty(opts.amount), unit: item.unit } : {}),
          ...opts.metadata,
        },
        vars: {
          ...(opts.amount ? { amount: `${fmtQty(opts.amount)} ${unit}` } : {}),
          ...opts.vars,
        },
      },
      { db: tx },
    );
  }

  // --- The only writers of stock ---------------------------------------------------

  async applyMovement(
    tx: Tx,
    m: InventoryMovementInput,
    outbox: StockOutbox,
  ): Promise<InventoryRow> {
    const [row] = await tx.$queryRaw<InventoryRow[]>`
      UPDATE "InventoryItem"
      SET "currentQty" = "currentQty" + ${m.qtyDelta.toFixed(3)}::numeric, "updatedAt" = NOW()
      WHERE id = ${m.inventoryItemId} AND "restaurantId" = ${m.restaurantId}
      RETURNING id, "restaurantId", name, unit::text AS unit, "currentQty", "reorderLevel",
                "criticalLevel", "costPerUnit", level::text AS level`;
    if (!row) {
      throw AppException.notFound(
        ErrorCode.INVENTORY_ITEM_NOT_FOUND,
        'That stock item no longer exists.',
      );
    }
    await tx.stockMovement.create({
      data: {
        restaurantId: m.restaurantId,
        inventoryItemId: m.inventoryItemId,
        type: m.type,
        qtyDelta: m.qtyDelta,
        qtyAfter: row.currentQty,
        unitCost: m.unitCost ?? row.costPerUnit,
        wasteReason: m.wasteReason ?? null,
        reason: m.reason ?? null,
        orderId: m.orderId ?? null,
        orderItemId: m.orderItemId ?? null,
        actorId: m.actorId ?? null,
      },
    });
    await this.alerts.evaluate(tx, row, outbox);
    return row;
  }

  /** PORTIONS dishes. Never below zero; returns true when it would have been. */
  async applyDishMovement(
    tx: Tx,
    m: {
      restaurantId: string;
      menuItemId: string;
      type: StockMovementType;
      delta: number;
      actorId?: string | null;
      reason?: string | null;
      orderId?: string | null;
      orderItemId?: string | null;
    },
    outbox: StockOutbox,
  ): Promise<boolean> {
    const [row] = await tx.$queryRaw<
      Array<{
        before: number | null;
        after: number;
        isAvailable: boolean;
        unavailableReason: string | null;
      }>
    >`
      UPDATE "MenuItem" mi
      SET "portionsRemaining" = GREATEST(0, COALESCE(b.before, 0) + ${m.delta}::int), "updatedAt" = NOW()
      FROM (SELECT id, "portionsRemaining" AS before FROM "MenuItem"
            WHERE id = ${m.menuItemId} AND "restaurantId" = ${m.restaurantId} FOR UPDATE) b
      WHERE mi.id = b.id
      RETURNING b.before, mi."portionsRemaining" AS after, mi."isAvailable",
                mi."unavailableReason"::text AS "unavailableReason"`;
    if (!row) {
      throw AppException.notFound(
        ErrorCode.MENU_ITEM_NOT_FOUND,
        'That dish is no longer on the menu.',
      );
    }
    const actual = row.after - (row.before ?? 0);
    await tx.stockMovement.create({
      data: {
        restaurantId: m.restaurantId,
        menuItemId: m.menuItemId,
        type: m.type,
        qtyDelta: actual,
        qtyAfter: row.after,
        reason: m.reason ?? null,
        orderId: m.orderId ?? null,
        orderItemId: m.orderItemId ?? null,
        actorId: m.actorId ?? null,
      },
    });
    await this.menuSync.syncPortionDish(
      tx,
      m.restaurantId,
      {
        id: m.menuItemId,
        isAvailable: row.isAvailable,
        unavailableReason: row.unavailableReason,
        portionsRemaining: row.after,
      },
      outbox,
    );
    return (row.before ?? 0) + m.delta < 0;
  }

  async lockItem(
    tx: Tx,
    restaurantId: string,
    itemId: string,
  ): Promise<InventoryRow> {
    const [row] = await tx.$queryRaw<InventoryRow[]>`
      SELECT id, "restaurantId", name, unit::text AS unit, "currentQty", "reorderLevel",
             "criticalLevel", "costPerUnit", level::text AS level
      FROM "InventoryItem" WHERE id = ${itemId} AND "restaurantId" = ${restaurantId}
      FOR UPDATE`;
    if (!row) {
      throw AppException.notFound(
        ErrorCode.INVENTORY_ITEM_NOT_FOUND,
        'That stock item no longer exists.',
      );
    }
    return row;
  }

  private async assertOrder(tx: Tx, restaurantId: string, orderId: string) {
    const order = await tx.order.findFirst({
      where: { id: orderId, restaurantId },
      select: { id: true },
    });
    if (!order)
      throw AppException.notFound(
        ErrorCode.ORDER_NOT_FOUND,
        'That order doesn’t exist.',
      );
  }
}

function shortDetail(
  dish: PlacementDish,
  available: number,
): InsufficientStockDetail {
  return {
    field: 'items',
    menuItemId: dish.id,
    name: dish.name,
    available,
    message: available ? `Only ${available} left` : 'Sold out',
  };
}

function positive(value: string, field: string): Dec {
  const qty = D(value);
  if (qty.lte(0)) {
    throw AppException.badRequest(
      ErrorCode.VALIDATION_FAILED,
      `${field} must be more than zero.`,
      [{ field, message: 'Must be more than zero' }],
    );
  }
  return qty;
}
