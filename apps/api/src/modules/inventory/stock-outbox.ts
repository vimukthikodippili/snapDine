import type {
  InventoryItemChangedEvent,
  InventoryLowStockEvent,
  InventoryRestockedEvent,
  MenuItemUpdatedEvent,
  NotificationCreatedEvent,
} from '@snapdine/types';

/**
 * Everything a stock change wants to announce, collected inside the
 * transaction and sent only after it commits — a rolled-back deduction must
 * never ping the kitchen or flip a guest's menu.
 */
export class StockOutbox {
  readonly lowStock: InventoryLowStockEvent[] = [];
  readonly restocked: InventoryRestockedEvent[] = [];
  readonly changed = new Map<string, InventoryItemChangedEvent>();
  readonly notifications: NotificationCreatedEvent[] = [];
  /** Dishes whose availability may have changed (re-announced after commit). */
  readonly dishes = new Map<
    string,
    { restaurantId: string; forced?: MenuItemUpdatedEvent }
  >();

  touchDish(restaurantId: string, menuItemId: string) {
    if (!this.dishes.has(menuItemId))
      this.dishes.set(menuItemId, { restaurantId });
  }

  get isEmpty(): boolean {
    return (
      !this.lowStock.length &&
      !this.restocked.length &&
      !this.changed.size &&
      !this.notifications.length &&
      !this.dishes.size
    );
  }
}
