import type { MenuItemRating } from "@snapdine/types";

// Shape of GET /public/restaurants/:ref/menu — the menu guests and waiters
// order from. Only available, non-archived dishes are included.

export interface PublicMenuItem {
  id: string;
  name: string;
  description: string | null;
  price: string; // Decimal string — use lib/money for math
  photoUrl: string | null;
  isVegetarian: boolean;
  allergens: string[];
  /** Guest ratings (Module 6); null until enough people have rated it. */
  rating?: MenuItemRating | null;
  /** Module 10: ran out of stock — shown greyed out, can't be added. */
  soldOut?: boolean;
  /** Module 10: set only when few are left ("Only 3 left"). */
  portionsLeft?: number | null;
}

export interface PublicMenuCategory {
  id: string | null; // null = not in any category
  name: string;
  items: PublicMenuItem[];
}

export interface PublicMenu {
  restaurant: { id: string; slug?: string; name: string; logoUrl: string | null; currency?: string };
  categories: PublicMenuCategory[];
}

export const publicMenuKey = (restaurantId: string | undefined) => ["public-menu", restaurantId] as const;

/** The menu without one dish (it was just marked sold out); drops emptied categories. */
export function withoutItem<T extends { categories: Array<{ items: Array<{ id: string }> }> }>(
  menu: T,
  itemId: string,
): T {
  return {
    ...menu,
    categories: menu.categories
      .map((c) => ({ ...c, items: c.items.filter((i) => i.id !== itemId) }))
      .filter((c) => c.items.length > 0),
  };
}

/** Applies a live stock change (sold out / "only N left") to one dish in place. */
export function patchStock<T extends { categories: Array<{ items: PublicMenuItem[] }> }>(
  menu: T,
  itemId: string,
  patch: Pick<PublicMenuItem, "soldOut" | "portionsLeft">,
): T {
  return {
    ...menu,
    categories: menu.categories.map((c) => ({
      ...c,
      items: c.items.map((i) => (i.id === itemId ? { ...i, ...patch } : i)),
    })),
  };
}

/** Most a guest can add of a dish right now (Infinity when not limited). */
export function orderableMax(item: Pick<PublicMenuItem, "soldOut" | "portionsLeft">): number {
  if (item.soldOut) return 0;
  return typeof item.portionsLeft === "number" ? Math.max(0, item.portionsLeft) : Number.POSITIVE_INFINITY;
}

export function findMenuItem(menu: PublicMenu | undefined, itemId: string): PublicMenuItem | undefined {
  for (const category of menu?.categories ?? []) {
    const item = category.items.find((i) => i.id === itemId);
    if (item) return item;
  }
  return undefined;
}
