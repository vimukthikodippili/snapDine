import { Injectable } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import {
  ErrorCode,
  InventoryItemDetail,
  InventoryItemType,
  InventoryItemView,
  InventoryOverview,
  InventoryUnit,
  KitchenStockView,
  MenuItemTracking,
  MenuTrackingMode,
  ShoppingList,
  STOCK_LEVEL_SEVERITY,
  StockLevel,
  StockMovementType,
  SupplierView,
  UnavailableReason,
  UpdateTrackingRequest,
  UpsertInventoryItemRequest,
  WasteReason,
  AuditCategory,
} from '@snapdine/types';
import { AppException } from '../../common/errors';
import { AuditService } from '../audit/audit.service';
import { diffFields, omit } from '../audit/lib/diff';
import { PrismaService } from '../../prisma/prisma.service';
import { InventoryAlertsService } from './inventory-alerts.service';
import { InventoryAvailabilityService } from './inventory-availability.service';
import { InventoryMenuSyncService } from './inventory-menu-sync.service';
import { InventoryService } from './inventory.service';
import { D, fmtQty, levelFor, suggestedOrderQty, ZERO } from './stock-math';

const MOVEMENT_HISTORY = 50;

const itemInclude = {
  supplier: { select: { id: true, name: true } },
  _count: { select: { recipeLines: true } },
} satisfies Prisma.InventoryItemInclude;
type ItemRow = Prisma.InventoryItemGetPayload<{ include: typeof itemInclude }>;

export function toItemView(r: ItemRow): InventoryItemView {
  return {
    id: r.id,
    name: r.name,
    type: r.type as InventoryItemType,
    unit: r.unit as InventoryUnit,
    category: r.category,
    currentQty: fmtQty(r.currentQty),
    reorderLevel: fmtQty(r.reorderLevel),
    criticalLevel: fmtQty(r.criticalLevel),
    reorderToQty: r.reorderToQty ? fmtQty(r.reorderToQty) : null,
    costPerUnit: D(r.costPerUnit).toFixed(4),
    level: r.level as StockLevel,
    supplier: r.supplier,
    usedInCount: r._count.recipeLines,
    updatedAt: r.updatedAt.toISOString(),
  };
}

const bySeverityThenName = (a: InventoryItemView, b: InventoryItemView) =>
  STOCK_LEVEL_SEVERITY[b.level] - STOCK_LEVEL_SEVERITY[a.level] ||
  a.name.localeCompare(b.name);

/** Items, recipes and the read models of the inventory screens. */
@Injectable()
export class InventoryCatalogService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly ledger: InventoryService,
    private readonly availability: InventoryAvailabilityService,
    private readonly alerts: InventoryAlertsService,
    private readonly menuSync: InventoryMenuSyncService,
    private readonly audit: AuditService,
  ) {}

  // --- Read models -----------------------------------------------------------------

  async overview(
    restaurantId: string,
    includeArchived = false,
  ): Promise<InventoryOverview> {
    const [rows, restaurant] = await Promise.all([
      this.prisma.inventoryItem.findMany({
        where: { restaurantId, ...(includeArchived ? {} : { isActive: true }) },
        include: itemInclude,
        orderBy: { name: 'asc' },
      }),
      this.prisma.restaurant.findUniqueOrThrow({
        where: { id: restaurantId },
        select: { currency: true },
      }),
    ]);
    const items = rows.map(toItemView);
    const counts = Object.fromEntries(
      Object.values(StockLevel).map((l) => [l, 0]),
    ) as Record<StockLevel, number>;
    let value = ZERO;
    for (const r of rows) {
      if (!r.isActive) continue;
      counts[r.level as StockLevel] += 1;
      if (D(r.currentQty).gt(0))
        value = value.add(D(r.currentQty).mul(r.costPerUnit));
    }
    return {
      items,
      counts,
      stockValue: value.toFixed(2),
      currency: restaurant.currency,
    };
  }

  async detail(restaurantId: string, id: string): Promise<InventoryItemDetail> {
    const row = await this.prisma.inventoryItem.findFirst({
      where: { id, restaurantId },
      include: {
        ...itemInclude,
        recipeLines: {
          select: {
            qtyPerPortion: true,
            menuItem: {
              select: {
                id: true,
                name: true,
                isAvailable: true,
                archivedAt: true,
              },
            },
          },
        },
        movements: {
          orderBy: { createdAt: 'desc' },
          take: MOVEMENT_HISTORY,
          include: {
            actor: { select: { firstName: true, lastName: true, email: true } },
          },
        },
      },
    });
    if (!row) throw notFound();
    return {
      ...toItemView(row),
      usedIn: row.recipeLines
        .filter((l) => !l.menuItem.archivedAt)
        .map((l) => ({
          menuItemId: l.menuItem.id,
          name: l.menuItem.name,
          qtyPerPortion: fmtQty(l.qtyPerPortion),
          isAvailable: l.menuItem.isAvailable,
        }))
        .sort((a, b) => a.name.localeCompare(b.name)),
      movements: row.movements.map((m) => ({
        id: m.id,
        type: m.type as StockMovementType,
        qtyDelta: fmtQty(m.qtyDelta),
        qtyAfter: fmtQty(m.qtyAfter),
        wasteReason: (m.wasteReason as WasteReason | null) ?? null,
        reason: m.reason,
        actorName: m.actor
          ? [m.actor.firstName, m.actor.lastName].filter(Boolean).join(' ') ||
            m.actor.email
          : null,
        orderId: m.orderId,
        createdAt: m.createdAt.toISOString(),
      })),
    };
  }

  /** The kitchen's list: worst first, plus dishes counted in portions. */
  async kitchenView(restaurantId: string): Promise<KitchenStockView> {
    const [rows, dishes] = await Promise.all([
      this.prisma.inventoryItem.findMany({
        where: { restaurantId, isActive: true },
        include: itemInclude,
      }),
      this.prisma.menuItem.findMany({
        where: {
          restaurantId,
          archivedAt: null,
          trackingMode: MenuTrackingMode.PORTIONS,
        },
        select: {
          id: true,
          name: true,
          portionsRemaining: true,
          isAvailable: true,
        },
        orderBy: { name: 'asc' },
      }),
    ]);
    return {
      items: rows.map(toItemView).sort(bySeverityThenName),
      portionDishes: dishes.map((d) => ({
        menuItemId: d.id,
        name: d.name,
        portionsRemaining: d.portionsRemaining ?? 0,
        isAvailable: d.isAvailable,
      })),
    };
  }

  async shoppingList(restaurantId: string): Promise<ShoppingList> {
    const [rows, restaurant] = await Promise.all([
      this.prisma.inventoryItem.findMany({
        where: {
          restaurantId,
          isActive: true,
          level: { not: StockLevel.IN_STOCK },
        },
        include: { ...itemInclude, supplier: true },
        orderBy: { name: 'asc' },
      }),
      this.prisma.restaurant.findUniqueOrThrow({
        where: { id: restaurantId },
        select: { name: true, currency: true },
      }),
    ]);
    const groups = new Map<string, ShoppingList['groups'][number]>();
    let estimate = ZERO;
    for (const r of rows) {
      const suggested = suggestedOrderQty(r);
      estimate = estimate.add(suggested.mul(r.costPerUnit));
      const key = r.supplier?.id ?? '';
      if (!groups.has(key)) {
        groups.set(key, {
          supplier: r.supplier
            ? {
                id: r.supplier.id,
                name: r.supplier.name,
                phone: r.supplier.phone,
                email: r.supplier.email,
                notes: r.supplier.notes,
                itemCount: 0,
              }
            : null,
          lines: [],
        });
      }
      const g = groups.get(key)!;
      g.lines.push({
        item: toItemView({
          ...r,
          supplier: r.supplier && { id: r.supplier.id, name: r.supplier.name },
        }),
        suggestedQty: fmtQty(suggested),
      });
      if (g.supplier) g.supplier.itemCount = g.lines.length;
    }
    // Named suppliers first, "no supplier" last.
    const ordered = [...groups.values()].sort((a, b) =>
      !a.supplier
        ? 1
        : !b.supplier
          ? -1
          : a.supplier.name.localeCompare(b.supplier.name),
    );
    return {
      restaurantName: restaurant.name,
      generatedAt: new Date().toISOString(),
      groups: ordered,
      currency: restaurant.currency,
      estimatedCost: estimate.toFixed(2),
    };
  }

  // --- Items -----------------------------------------------------------------------

  async create(
    restaurantId: string,
    dto: UpsertInventoryItemRequest,
    actorId: string,
  ): Promise<InventoryItemDetail> {
    assertThresholds(dto);
    if (dto.supplierId) await this.assertSupplier(restaurantId, dto.supplierId);
    const opening = D(dto.openingQty ?? 0);
    const id = await this.ledger.run(async (tx, outbox) => {
      const item = await tx.inventoryItem
        .create({
          data: {
            restaurantId,
            name: dto.name,
            type: dto.type,
            unit: dto.unit,
            category: dto.category ?? null,
            reorderLevel: dto.reorderLevel,
            criticalLevel: dto.criticalLevel,
            reorderToQty: dto.reorderToQty ?? null,
            costPerUnit: dto.costPerUnit,
            supplierId: dto.supplierId ?? null,
            // Starts at the level its opening stock will have: no alert storm on creation.
            level: levelFor(opening, dto.reorderLevel, dto.criticalLevel),
          },
        })
        .catch(duplicateName(dto.name));
      await this.audit.change(tx, {
        model: 'InventoryItem',
        before: null,
        after: item,
        metadata: opening.gt(0) ? { openingQty: fmtQty(opening) } : undefined,
      });
      if (opening.gt(0)) {
        await this.ledger.applyMovement(
          tx,
          {
            restaurantId,
            inventoryItemId: item.id,
            type: StockMovementType.ADJUSTMENT,
            qtyDelta: opening,
            actorId,
            reason: 'Opening stock',
          },
          outbox,
        );
      }
      return item.id;
    });
    return this.detail(restaurantId, id);
  }

  async update(
    restaurantId: string,
    id: string,
    dto: Partial<UpsertInventoryItemRequest>,
  ): Promise<InventoryItemDetail> {
    const current = await this.prisma.inventoryItem.findFirst({
      where: { id, restaurantId },
      include: { _count: { select: { recipeLines: true } } },
    });
    if (!current) throw notFound();
    const merged = {
      reorderLevel: dto.reorderLevel ?? fmtQty(current.reorderLevel),
      criticalLevel: dto.criticalLevel ?? fmtQty(current.criticalLevel),
    };
    assertThresholds(merged);
    if (dto.unit && dto.unit !== current.unit && current._count.recipeLines) {
      throw AppException.conflict(
        ErrorCode.INVENTORY_ITEM_IN_USE,
        'Recipes use this item in its current unit. Remove it from those recipes before changing the unit.',
      );
    }
    if (dto.supplierId) await this.assertSupplier(restaurantId, dto.supplierId);
    await this.ledger.run(async (tx, outbox) => {
      const row = await tx.inventoryItem
        .update({
          where: { id },
          data: {
            name: dto.name,
            type: dto.type,
            unit: dto.unit,
            category: dto.category === undefined ? undefined : dto.category,
            reorderLevel: dto.reorderLevel,
            criticalLevel: dto.criticalLevel,
            reorderToQty:
              dto.reorderToQty === undefined ? undefined : dto.reorderToQty,
            costPerUnit: dto.costPerUnit,
            supplierId:
              dto.supplierId === undefined ? undefined : dto.supplierId,
          },
        })
        .catch(duplicateName(dto.name ?? current.name));
      const before = omit(current, '_count');
      await this.audit.change(tx, {
        model: 'InventoryItem',
        before,
        after: row,
      });
      // New thresholds can change the level (and alert) without any movement.
      await this.alerts.evaluate(tx, row, outbox);
    });
    return this.detail(restaurantId, id);
  }

  /** Archive (history stays); refused while a dish's recipe still uses it. */
  async archive(restaurantId: string, id: string): Promise<InventoryOverview> {
    const item = await this.prisma.inventoryItem.findFirst({
      where: { id, restaurantId },
      include: {
        recipeLines: {
          where: { menuItem: { archivedAt: null } },
          select: { menuItem: { select: { name: true } } },
        },
      },
    });
    if (!item) throw notFound();
    if (item.recipeLines.length) {
      const names = item.recipeLines.map((l) => l.menuItem.name);
      throw AppException.conflict(
        ErrorCode.INVENTORY_ITEM_IN_USE,
        `${item.name} is used in ${names.length === 1 ? names[0] : `${names.length} dishes`}. Remove it from ${names.length === 1 ? 'that recipe' : 'those recipes'} first.`,
        names.map((name) => ({ field: 'recipes', message: name })),
      );
    }
    await this.prisma.$transaction(async (tx) => {
      const after = await tx.inventoryItem.update({
        where: { id },
        data: { isActive: false },
      });
      await tx.stockAlert.updateMany({
        where: { inventoryItemId: id, status: 'OPEN' },
        data: { status: 'RESOLVED', resolvedAt: new Date() },
      });
      const before = omit(item, 'recipeLines');
      await this.audit.change(tx, {
        model: 'InventoryItem',
        before,
        after,
        action: 'inventory.item.deleted',
      });
    });
    return this.overview(restaurantId);
  }

  async restore(
    restaurantId: string,
    id: string,
  ): Promise<InventoryItemDetail> {
    await this.prisma.$transaction(async (tx) => {
      const before = await tx.inventoryItem.findFirst({
        where: { id, restaurantId },
      });
      if (!before) throw notFound();
      if (before.isActive) return;
      const after = await tx.inventoryItem.update({
        where: { id },
        data: { isActive: true },
      });
      await this.audit.change(tx, {
        model: 'InventoryItem',
        before,
        after,
        action: 'inventory.item.restored',
      });
    });
    return this.detail(restaurantId, id);
  }

  // --- Menu item tracking ------------------------------------------------------------

  async tracking(
    restaurantId: string,
    menuItemId: string,
  ): Promise<MenuItemTracking> {
    const dish = await this.prisma.menuItem.findFirst({
      where: { id: menuItemId, restaurantId },
      select: {
        id: true,
        trackingMode: true,
        portionsRemaining: true,
        unavailableReason: true,
        recipeLines: {
          select: {
            qtyPerPortion: true,
            inventoryItem: {
              select: { id: true, name: true, unit: true, costPerUnit: true },
            },
          },
          orderBy: { inventoryItem: { name: 'asc' } },
        },
      },
    });
    if (!dish) {
      throw AppException.notFound(
        ErrorCode.MENU_ITEM_NOT_FOUND,
        'That dish doesn’t exist.',
      );
    }
    const available = await this.availability.forDishes(
      this.prisma,
      restaurantId,
      [dish],
    );
    const isRecipe = dish.trackingMode === MenuTrackingMode.RECIPE;
    const cost = dish.recipeLines.reduce(
      (s, l) => s.add(D(l.qtyPerPortion).mul(l.inventoryItem.costPerUnit)),
      ZERO,
    );
    return {
      menuItemId: dish.id,
      trackingMode: dish.trackingMode as MenuTrackingMode,
      portionsRemaining: dish.portionsRemaining,
      unavailableReason:
        (dish.unavailableReason as UnavailableReason | null) ?? null,
      lines: dish.recipeLines.map((l) => ({
        inventoryItemId: l.inventoryItem.id,
        name: l.inventoryItem.name,
        unit: l.inventoryItem.unit as InventoryUnit,
        qtyPerPortion: fmtQty(l.qtyPerPortion),
        costPerUnit: D(l.inventoryItem.costPerUnit).toFixed(4),
      })),
      recipeCost: isRecipe ? cost.toFixed(2) : null,
      portionsAvailable: available.get(dish.id) ?? null,
    };
  }

  async updateTracking(
    restaurantId: string,
    menuItemId: string,
    dto: UpdateTrackingRequest,
    actorId: string,
  ): Promise<MenuItemTracking> {
    const lines = dto.lines ?? [];
    if (dto.trackingMode === MenuTrackingMode.RECIPE) {
      if (!lines.length) {
        throw recipeInvalid(
          'Add at least one ingredient or supply to the recipe.',
        );
      }
      const ids = lines.map((l) => l.inventoryItemId);
      if (new Set(ids).size !== ids.length) {
        throw recipeInvalid('Each item can appear only once in a recipe.');
      }
      const found = await this.prisma.inventoryItem.findMany({
        where: { id: { in: ids }, restaurantId, isActive: true },
        select: { id: true },
      });
      if (found.length !== ids.length) {
        const known = new Set(found.map((f) => f.id));
        throw recipeInvalid(
          'Some recipe items don’t exist or were archived.',
          ids
            .filter((id) => !known.has(id))
            .map((id) => ({
              field: 'lines',
              inventoryItemId: id,
              message: 'Unknown item',
            })),
        );
      }
    }
    if (
      dto.trackingMode === MenuTrackingMode.PORTIONS &&
      (dto.portionsRemaining === undefined || dto.portionsRemaining === null)
    ) {
      throw recipeInvalid('Set how many portions you have.');
    }

    await this.ledger.run(async (tx, outbox) => {
      const [dish] = await tx.$queryRaw<
        Array<{
          name: string;
          trackingMode: string;
          isAvailable: boolean;
          unavailableReason: string | null;
        }>
      >`
        SELECT name, "trackingMode"::text AS "trackingMode", "isAvailable", "unavailableReason"::text AS "unavailableReason"
        FROM "MenuItem" WHERE id = ${menuItemId} AND "restaurantId" = ${restaurantId} AND "archivedAt" IS NULL
        FOR UPDATE`;
      if (!dish) {
        throw AppException.notFound(
          ErrorCode.MENU_ITEM_NOT_FOUND,
          'That dish is no longer on the menu.',
        );
      }
      const previousLines = await tx.recipeLine.findMany({
        where: { menuItemId },
        select: {
          inventoryItemId: true,
          qtyPerPortion: true,
          inventoryItem: { select: { name: true, unit: true } },
        },
      });
      await tx.recipeLine.deleteMany({ where: { menuItemId } });
      if (dto.trackingMode === MenuTrackingMode.RECIPE) {
        await tx.recipeLine.createMany({
          data: lines.map((l) => ({
            restaurantId,
            menuItemId,
            inventoryItemId: l.inventoryItemId,
            qtyPerPortion: l.qtyPerPortion,
          })),
        });
      }
      await this.recordRecipe(tx, restaurantId, menuItemId, dish, dto, {
        before: previousLines,
        after: lines,
      });
      const autoOff =
        !dish.isAvailable &&
        dish.unavailableReason === UnavailableReason.AUTO_OUT_OF_STOCK;
      await tx.menuItem.update({
        where: { id: menuItemId },
        data: {
          trackingMode: dto.trackingMode,
          ...(dto.trackingMode !== MenuTrackingMode.PORTIONS
            ? { portionsRemaining: null }
            : {}),
          // No longer tracked: inventory has no say in its availability.
          ...(dto.trackingMode === MenuTrackingMode.NONE && autoOff
            ? { isAvailable: true, unavailableReason: null }
            : {}),
        },
      });
      outbox.touchDish(restaurantId, menuItemId);

      if (dto.trackingMode === MenuTrackingMode.PORTIONS) {
        const current = await tx.menuItem.findUniqueOrThrow({
          where: { id: menuItemId },
          select: {
            portionsRemaining: true,
            isAvailable: true,
            unavailableReason: true,
          },
        });
        const delta = dto.portionsRemaining! - (current.portionsRemaining ?? 0);
        if (delta !== 0) {
          await this.ledger.applyDishMovement(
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
        } else {
          await this.menuSync.syncPortionDish(
            tx,
            restaurantId,
            { id: menuItemId, ...current },
            outbox,
          );
        }
      } else if (dto.trackingMode === MenuTrackingMode.RECIPE) {
        await this.menuSync.syncRecipeDishes(
          tx,
          restaurantId,
          [
            ...new Set([
              ...lines.map((l) => l.inventoryItemId),
              ...previousLines.map((l) => l.inventoryItemId),
            ]),
          ],
          outbox,
        );
      }
    });
    return this.tracking(restaurantId, menuItemId);
  }

  /** One entry per save, in plain words: "Flour 0.2 kg · Cheese 0.05 kg". */
  private async recordRecipe(
    tx: Prisma.TransactionClient,
    restaurantId: string,
    menuItemId: string,
    dish: { name: string; trackingMode: string },
    dto: UpdateTrackingRequest,
    lines: {
      before: Array<{
        qtyPerPortion: Prisma.Decimal;
        inventoryItem: { name: string; unit: string };
      }>;
      after: Array<{ inventoryItemId: string; qtyPerPortion: string }>;
    },
  ): Promise<void> {
    const items = lines.after.length
      ? await tx.inventoryItem.findMany({
          where: {
            id: { in: lines.after.map((l) => l.inventoryItemId) },
            restaurantId,
          },
          select: { id: true, name: true, unit: true },
        })
      : [];
    const byId = new Map(items.map((i) => [i.id, i]));
    const describe = (
      list: Array<{ name: string; unit: string; qty: Prisma.Decimal.Value }>,
    ) =>
      list
        .map((l) => `${l.name} ${fmtQty(D(l.qty))} ${l.unit.toLowerCase()}`)
        .sort()
        .join(' · ') || null;
    const recipeBefore = describe(
      lines.before.map((l) => ({
        name: l.inventoryItem.name,
        unit: l.inventoryItem.unit,
        qty: l.qtyPerPortion,
      })),
    );
    const recipeAfter =
      dto.trackingMode === MenuTrackingMode.RECIPE
        ? describe(
            lines.after.map((l) => ({
              name: byId.get(l.inventoryItemId)?.name ?? 'Unknown item',
              unit: byId.get(l.inventoryItemId)?.unit ?? '',
              qty: l.qtyPerPortion,
            })),
          )
        : null;
    const changes = diffFields(
      { trackingMode: dish.trackingMode, recipe: recipeBefore },
      { trackingMode: dto.trackingMode, recipe: recipeAfter },
    );
    if (!Object.keys(changes).length) return;
    await this.audit.record(
      {
        category: AuditCategory.INVENTORY,
        action: 'inventory.recipe.updated',
        restaurantId,
        entity: { type: 'MenuItem', id: menuItemId, label: dish.name },
        changes,
      },
      { db: tx },
    );
  }

  private async assertSupplier(restaurantId: string, supplierId: string) {
    const s = await this.prisma.supplier.findFirst({
      where: { id: supplierId, restaurantId, archivedAt: null },
    });
    if (!s)
      throw AppException.notFound(
        ErrorCode.SUPPLIER_NOT_FOUND,
        'That supplier doesn’t exist.',
      );
  }
}

export function toSupplierView(
  s: Prisma.SupplierGetPayload<{
    include: { _count: { select: { items: true } } };
  }>,
): SupplierView {
  return {
    id: s.id,
    name: s.name,
    phone: s.phone,
    email: s.email,
    notes: s.notes,
    itemCount: s._count.items,
  };
}

function assertThresholds(t: { reorderLevel: string; criticalLevel: string }) {
  if (D(t.criticalLevel).gt(t.reorderLevel)) {
    throw AppException.unprocessable(
      ErrorCode.VALIDATION_FAILED,
      'The critical level must be at or below the reorder level.',
      [{ field: 'criticalLevel', message: 'Must be ≤ reorder level' }],
    );
  }
}

function notFound() {
  return AppException.notFound(
    ErrorCode.INVENTORY_ITEM_NOT_FOUND,
    'That stock item doesn’t exist.',
  );
}

function recipeInvalid(
  message: string,
  details?: Array<{ field: string; message: string; [k: string]: unknown }>,
) {
  return AppException.unprocessable(ErrorCode.RECIPE_INVALID, message, details);
}

function duplicateName(name: string) {
  return (err: unknown): never => {
    if (
      err instanceof Prisma.PrismaClientKnownRequestError &&
      err.code === 'P2002'
    ) {
      throw AppException.conflict(
        ErrorCode.RESOURCE_CONFLICT,
        `You already have an item called “${name}”.`,
        [{ field: 'name', message: 'Already exists' }],
      );
    }
    throw err;
  };
}
