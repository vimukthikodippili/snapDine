import { Injectable } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { MenuTrackingMode } from '@snapdine/types';
import { PrismaService } from '../../prisma/prisma.service';
import { D, Dec, portionsLeft, recipePortions, ZERO } from './stock-math';

type Db = Prisma.TransactionClient | PrismaService;

export interface TrackedDish {
  id: string;
  trackingMode: MenuTrackingMode | string;
  portionsRemaining: number | null;
}

export interface Reservations {
  /** PORTIONS dishes: portions held by orders the kitchen hasn't accepted yet. */
  dishes: Map<string, number>;
  /** RECIPE ingredients: quantity held by those orders. */
  items: Map<string, Dec>;
}

/**
 * "How many can we still sell?" Stock is only deducted when the kitchen
 * accepts an order, so orders still waiting (PLACED) hold a reservation:
 * available = stock − reserved. Used by order placement (under row locks),
 * the public menu ("Only N left") and the staff screens.
 */
@Injectable()
export class InventoryAvailabilityService {
  constructor(private readonly prisma: PrismaService) {}

  async reservations(
    db: Db,
    restaurantId: string,
    dishIds: string[],
    inventoryItemIds: string[],
  ): Promise<Reservations> {
    const [dishRows, itemRows] = await Promise.all([
      dishIds.length
        ? db.$queryRaw<Array<{ id: string; n: bigint }>>`
            SELECT oi."menuItemId" AS id, SUM(oi.quantity) AS n
            FROM "OrderItem" oi
            JOIN "Order" o ON o.id = oi."orderId"
            JOIN "MenuItem" mi ON mi.id = oi."menuItemId"
            WHERE o."restaurantId" = ${restaurantId}
              AND o.status = 'PLACED'
              AND mi."trackingMode" = 'PORTIONS'
              AND oi."menuItemId" = ANY(${dishIds})
            GROUP BY oi."menuItemId"`
        : Promise.resolve([]),
      inventoryItemIds.length
        ? db.$queryRaw<Array<{ id: string; q: Prisma.Decimal }>>`
            SELECT rl."inventoryItemId" AS id, SUM(oi.quantity * rl."qtyPerPortion") AS q
            FROM "OrderItem" oi
            JOIN "Order" o ON o.id = oi."orderId"
            JOIN "MenuItem" mi ON mi.id = oi."menuItemId"
            JOIN "RecipeLine" rl ON rl."menuItemId" = oi."menuItemId"
            WHERE o."restaurantId" = ${restaurantId}
              AND o.status = 'PLACED'
              AND mi."trackingMode" = 'RECIPE'
              AND rl."inventoryItemId" = ANY(${inventoryItemIds})
            GROUP BY rl."inventoryItemId"`
        : Promise.resolve([]),
    ]);
    return {
      dishes: new Map(dishRows.map((r) => [r.id, Number(r.n)])),
      items: new Map(itemRows.map((r) => [r.id, D(r.q)])),
    };
  }

  /**
   * Portions each tracked dish can still sell right now (each dish on its
   * own — two dishes sharing chicken each report what they could make).
   * Untracked dishes are absent from the result.
   */
  async forDishes(
    db: Db,
    restaurantId: string,
    dishes: TrackedDish[],
  ): Promise<Map<string, number>> {
    const tracked = dishes.filter(
      (d) => d.trackingMode !== MenuTrackingMode.NONE,
    );
    if (!tracked.length) return new Map();
    const recipeIds = tracked
      .filter((d) => d.trackingMode === MenuTrackingMode.RECIPE)
      .map((d) => d.id);
    const lines = recipeIds.length
      ? await db.recipeLine.findMany({
          where: { menuItemId: { in: recipeIds }, restaurantId },
          select: {
            menuItemId: true,
            inventoryItemId: true,
            qtyPerPortion: true,
            inventoryItem: { select: { currentQty: true } },
          },
        })
      : [];
    const itemIds = [...new Set(lines.map((l) => l.inventoryItemId))];
    const portionIds = tracked
      .filter((d) => d.trackingMode === MenuTrackingMode.PORTIONS)
      .map((d) => d.id);
    const reserved = await this.reservations(
      db,
      restaurantId,
      portionIds,
      itemIds,
    );

    const remaining = new Map<string, Dec>();
    for (const l of lines) {
      remaining.set(
        l.inventoryItemId,
        D(l.inventoryItem.currentQty).sub(
          reserved.items.get(l.inventoryItemId) ?? ZERO,
        ),
      );
    }
    const out = new Map<string, number>();
    for (const dish of tracked) {
      if (dish.trackingMode === MenuTrackingMode.PORTIONS) {
        out.set(
          dish.id,
          portionsLeft(
            dish.portionsRemaining,
            reserved.dishes.get(dish.id) ?? 0,
          ),
        );
      } else {
        const own = lines.filter((l) => l.menuItemId === dish.id);
        // A recipe with no lines tracks nothing: treat as untracked.
        if (own.length) out.set(dish.id, recipePortions(own, remaining));
      }
    }
    return out;
  }
}
