import { ORDER_LINE_QTY_MAX, ORDER_NOTE_MAX } from "@snapdine/types";
import { toMinor } from "@/lib/money";
import type { PublicMenuItem } from "./public-menu";

// The order being built — by a waiter (Module 5) or a guest (Module 6).
// Pure functions over an immutable list, so React state and drafts are easy.
//
// Lines are keyed: the plain line for a dish is keyed by its id, and a dish
// added with notes from the detail sheet gets its own line, so "1× Pizza"
// and "1× Pizza — no olives" can sit side by side.

export interface CartLine {
  key: string;
  menuItemId: string;
  name: string;
  /** Decimal string snapshot for display; the API re-prices from the DB. */
  price: string;
  quantity: number;
  notes: string;
}

export type Cart = readonly CartLine[];
type Dish = Pick<PublicMenuItem, "id" | "name" | "price">;

const clamp = (qty: number) => Math.max(0, Math.min(ORDER_LINE_QTY_MAX, Math.floor(qty)));

/** Total quantity of a dish across all its lines. */
export function quantityOf(cart: Cart, menuItemId: string): number {
  return cart.filter((l) => l.menuItemId === menuItemId).reduce((n, l) => n + l.quantity, 0);
}

/** Sets the quantity of a dish's plain (no-notes) line; 0 removes it. */
export function setQuantity(cart: Cart, item: Dish, quantity: number): Cart {
  const qty = clamp(quantity);
  const existing = cart.find((l) => l.key === item.id);
  if (!qty) {
    // Stepping a dish down to zero from the menu clears every line of it.
    return existing ? cart.filter((l) => l.key !== item.id) : cart.filter((l) => l.menuItemId !== item.id);
  }
  if (existing) return cart.map((l) => (l.key === item.id ? { ...l, quantity: qty } : l));
  return [...cart, { key: item.id, menuItemId: item.id, name: item.name, price: item.price, quantity: qty, notes: "" }];
}

/** Adds from the dish detail sheet: same dish + same notes stack on one line. */
export function addToCart(cart: Cart, item: Dish, quantity: number, notes = ""): Cart {
  const note = notes.trim().slice(0, ORDER_NOTE_MAX);
  const twin = cart.find((l) => l.menuItemId === item.id && l.notes.trim() === note);
  if (twin) return setLineQuantity(cart, twin.key, twin.quantity + quantity);
  const key = note ? `${item.id}:${Date.now().toString(36)}${cart.length}` : item.id;
  const qty = clamp(quantity);
  if (!qty) return cart;
  return [...cart, { key, menuItemId: item.id, name: item.name, price: item.price, quantity: qty, notes: note }];
}

export function setLineQuantity(cart: Cart, key: string, quantity: number): Cart {
  const qty = clamp(quantity);
  if (!qty) return removeLine(cart, key);
  return cart.map((l) => (l.key === key ? { ...l, quantity: qty } : l));
}

export function setNotes(cart: Cart, key: string, notes: string): Cart {
  return cart.map((l) => (l.key === key ? { ...l, notes: notes.slice(0, ORDER_NOTE_MAX) } : l));
}

export function removeLine(cart: Cart, key: string): Cart {
  return cart.filter((l) => l.key !== key);
}

/**
 * Trims a dish to at most `max` across all its lines (newest lines give way
 * first), e.g. after "Sorry, only 2 left". 0 removes the dish entirely.
 */
export function capDishQuantity(cart: Cart, menuItemId: string, max: number): Cart {
  let remaining = Math.max(0, Math.floor(max));
  const keep = new Map<string, number>();
  for (const line of cart) {
    if (line.menuItemId !== menuItemId) continue;
    const qty = Math.min(line.quantity, remaining);
    keep.set(line.key, qty);
    remaining -= qty;
  }
  return cart
    .map((l) => (keep.has(l.key) ? { ...l, quantity: keep.get(l.key)! } : l))
    .filter((l) => l.quantity > 0);
}

export function cartTotals(cart: Cart): { items: number; totalMinor: number } {
  return cart.reduce(
    (acc, l) => ({ items: acc.items + l.quantity, totalMinor: acc.totalMinor + toMinor(l.price) * l.quantity }),
    { items: 0, totalMinor: 0 },
  );
}

/** Request body lines (notes trimmed, empty notes omitted). */
export function toOrderItems(cart: Cart) {
  return cart.map((l) => ({
    menuItemId: l.menuItemId,
    quantity: l.quantity,
    ...(l.notes.trim() ? { notes: l.notes.trim() } : {}),
  }));
}

// --- Drafts: an interrupted order survives a page change or reload. -------------

const draftKey = (scope: string) => `snapdine.cart.${scope}`;

function store(persistent: boolean): Storage {
  return persistent ? localStorage : sessionStorage;
}

export function loadDraft(scope: string, persistent = false): Cart {
  try {
    const raw = store(persistent).getItem(draftKey(scope));
    const parsed: unknown = raw ? JSON.parse(raw) : [];
    if (!Array.isArray(parsed)) return [];
    return (parsed as Array<Partial<CartLine>>)
      .filter((l): l is CartLine => !!l && !!l.menuItemId && (l.quantity ?? 0) > 0)
      .map((l) => ({ ...l, key: l.key ?? l.menuItemId, notes: l.notes ?? "" }));
  } catch {
    return [];
  }
}

export function saveDraft(scope: string, cart: Cart, persistent = false) {
  try {
    if (cart.length) store(persistent).setItem(draftKey(scope), JSON.stringify(cart));
    else store(persistent).removeItem(draftKey(scope));
  } catch {
    // Storage blocked: the draft just isn't kept.
  }
}
