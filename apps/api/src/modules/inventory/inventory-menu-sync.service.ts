import { Injectable } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import {
  AuditActorType,
  AuditCategory,
  MenuItemUpdatedEvent,
  MenuTrackingMode,
  SoldOutDisplay,
  UnavailableReason,
} from '@snapdine/types';
import { PrismaService } from '../../prisma/prisma.service';
import { AuditService } from '../audit/audit.service';
import { EventsService } from '../realtime/events.service';
import { InventoryAvailabilityService } from './inventory-availability.service';
import { D } from './stock-math';
import { StockOutbox } from './stock-outbox';

export interface DishState {
  isAvailable: boolean;
  unavailableReason: UnavailableReason | string | null;
  archivedAt: Date | null;
}

export interface MenuDisplaySettings {
  soldOutDisplay: SoldOutDisplay | string;
  lowPortionsThreshold: number;
}

/**
 * How one dish looks on the guest menu (public menu + live events):
 *  - switched off by a person → hidden;
 *  - auto-86'd by inventory → greyed "Sold out" (or hidden, per setting);
 *  - "Only N left" only at or below the restaurant's threshold — exact stock
 *    counts are never published otherwise.
 */
export function publicDishState(
  dish: DishState,
  available: number | undefined,
  settings: MenuDisplaySettings,
): { visible: boolean; soldOut: boolean; portionsLeft: number | null } {
  const onMenu = !dish.archivedAt;
  const soldOut =
    onMenu &&
    !dish.isAvailable &&
    dish.unavailableReason === UnavailableReason.AUTO_OUT_OF_STOCK;
  const visible =
    onMenu &&
    (dish.isAvailable ||
      (soldOut && settings.soldOutDisplay === SoldOutDisplay.SHOW));
  const portionsLeft =
    dish.isAvailable &&
    available !== undefined &&
    settings.lowPortionsThreshold > 0 &&
    available <= settings.lowPortionsThreshold
      ? available
      : null;
  return { visible, soldOut, portionsLeft };
}

/**
 * Auto-86: a dish that can't make a single portion is switched off with
 * reason AUTO_OUT_OF_STOCK, and switched back on when it can again. A dish a
 * person switched off (MANUAL) is never touched.
 */
@Injectable()
export class InventoryMenuSyncService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly availability: InventoryAvailabilityService,
    private readonly events: EventsService,
    private readonly audit: AuditService,
  ) {}

  /** RECIPE dishes that use any of these ingredients/supplies. */
  async syncRecipeDishes(
    tx: Prisma.TransactionClient,
    restaurantId: string,
    inventoryItemIds: string[],
    outbox: StockOutbox,
  ): Promise<void> {
    if (!inventoryItemIds.length) return;
    const dishes = await tx.menuItem.findMany({
      where: {
        restaurantId,
        archivedAt: null,
        trackingMode: MenuTrackingMode.RECIPE,
        recipeLines: { some: { inventoryItemId: { in: inventoryItemIds } } },
      },
      select: {
        id: true,
        isAvailable: true,
        unavailableReason: true,
        recipeLines: {
          select: {
            qtyPerPortion: true,
            inventoryItem: { select: { currentQty: true } },
          },
        },
      },
      orderBy: { id: 'asc' },
    });
    for (const dish of dishes) {
      const canMakeOne = dish.recipeLines.every((l) =>
        D(l.inventoryItem.currentQty).gte(l.qtyPerPortion),
      );
      await this.apply(tx, restaurantId, dish, canMakeOne, outbox);
    }
  }

  /** A PORTIONS dish after its count changed. */
  async syncPortionDish(
    tx: Prisma.TransactionClient,
    restaurantId: string,
    dish: {
      id: string;
      isAvailable: boolean;
      unavailableReason: string | null;
      portionsRemaining: number | null;
    },
    outbox: StockOutbox,
  ): Promise<void> {
    await this.apply(
      tx,
      restaurantId,
      dish,
      (dish.portionsRemaining ?? 0) > 0,
      outbox,
    );
  }

  private async apply(
    tx: Prisma.TransactionClient,
    restaurantId: string,
    dish: {
      id: string;
      isAvailable: boolean;
      unavailableReason: string | null;
    },
    canMakeOne: boolean,
    outbox: StockOutbox,
  ) {
    outbox.touchDish(restaurantId, dish.id);
    if (!canMakeOne && dish.isAvailable) {
      const row = await tx.menuItem.update({
        where: { id: dish.id },
        data: {
          isAvailable: false,
          unavailableReason: UnavailableReason.AUTO_OUT_OF_STOCK,
        },
      });
      await this.recordAuto(tx, restaurantId, row, false);
    } else if (
      canMakeOne &&
      !dish.isAvailable &&
      dish.unavailableReason === UnavailableReason.AUTO_OUT_OF_STOCK
    ) {
      const row = await tx.menuItem.update({
        where: { id: dish.id },
        data: { isAvailable: true, unavailableReason: null },
      });
      await this.recordAuto(tx, restaurantId, row, true);
    }
  }

  // The stock system decided this, whoever's action triggered it — so the
  // entry is SYSTEM's, sharing the request id of the action that caused it.
  private async recordAuto(
    tx: Prisma.TransactionClient,
    restaurantId: string,
    dish: { id: string; name: string },
    backOn: boolean,
  ): Promise<void> {
    await this.audit.record(
      {
        category: AuditCategory.INVENTORY,
        action: backOn ? 'inventory.auto_back_on' : 'inventory.auto_sold_out',
        restaurantId,
        actor: {
          type: AuditActorType.SYSTEM,
          id: null,
          role: 'SYSTEM',
          name: 'Stock tracking',
        },
        entity: { type: 'MenuItem', id: dish.id, label: dish.name },
        changes: { isAvailable: { from: !backOn, to: backOn } },
      },
      { db: tx },
    );
  }

  /**
   * After commit: tell every open menu how the touched dishes look now
   * (availability, "Sold out", "Only N left"). Reads committed state, so the
   * event always matches what a refetch would show.
   */
  async announce(byRestaurant: Map<string, string[]>): Promise<void> {
    for (const [restaurantId, ids] of byRestaurant) {
      await this.announceDishes(restaurantId, ids);
    }
  }

  async announceDishes(
    restaurantId: string,
    dishIds: string[],
    opts: { onlyTracked?: boolean } = {},
  ): Promise<void> {
    if (!dishIds.length) return;
    const [settings, dishes] = await Promise.all([
      this.prisma.restaurant.findUnique({
        where: { id: restaurantId },
        select: { soldOutDisplay: true, lowPortionsThreshold: true },
      }),
      this.prisma.menuItem.findMany({
        where: {
          id: { in: [...new Set(dishIds)] },
          restaurantId,
          ...(opts.onlyTracked
            ? { trackingMode: { not: MenuTrackingMode.NONE } }
            : {}),
        },
        select: {
          id: true,
          isAvailable: true,
          unavailableReason: true,
          archivedAt: true,
          trackingMode: true,
          portionsRemaining: true,
        },
      }),
    ]);
    if (!settings) return;
    const available = await this.availability.forDishes(
      this.prisma,
      restaurantId,
      dishes,
    );
    for (const dish of dishes) {
      const state = publicDishState(dish, available.get(dish.id), settings);
      const event: MenuItemUpdatedEvent = {
        restaurantId,
        menuItemId: dish.id,
        isAvailable: dish.isAvailable && !dish.archivedAt,
        visible: state.visible,
        soldOut: state.soldOut,
        portionsLeft: state.portionsLeft,
      };
      this.events.emitMenuItemUpdated(event);
    }
  }
}
