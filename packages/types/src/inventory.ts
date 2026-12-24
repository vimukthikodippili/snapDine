// Module 10 — Inventory & low-stock alerts. Shared by the API and the web app.

import type { AuditAlertPayload } from './audit';
import type { ApiErrorDetail } from './errors';

export enum InventoryItemType {
  INGREDIENT = 'INGREDIENT',
  SUPPLY = 'SUPPLY',
}

export enum InventoryUnit {
  KG = 'KG',
  G = 'G',
  L = 'L',
  ML = 'ML',
  PCS = 'PCS',
}

export enum StockMovementType {
  PURCHASE = 'PURCHASE',
  SALE = 'SALE',
  WASTE = 'WASTE',
  ADJUSTMENT = 'ADJUSTMENT',
  REVERSAL = 'REVERSAL',
}

export enum WasteReason {
  SPOILED = 'SPOILED',
  DROPPED = 'DROPPED',
  OVERCOOKED = 'OVERCOOKED',
  STAFF_MEAL = 'STAFF_MEAL',
  OTHER = 'OTHER',
}

/** Ordered from best to worst — the index is the severity. */
export enum StockLevel {
  IN_STOCK = 'IN_STOCK',
  LOW = 'LOW',
  CRITICAL = 'CRITICAL',
  OUT = 'OUT',
}

export const STOCK_LEVEL_SEVERITY: Record<StockLevel, number> = {
  [StockLevel.IN_STOCK]: 0,
  [StockLevel.LOW]: 1,
  [StockLevel.CRITICAL]: 2,
  [StockLevel.OUT]: 3,
};

export enum StockAlertStatus {
  OPEN = 'OPEN',
  RESOLVED = 'RESOLVED',
}

export enum MenuTrackingMode {
  NONE = 'NONE',
  PORTIONS = 'PORTIONS',
  RECIPE = 'RECIPE',
}

export enum UnavailableReason {
  MANUAL = 'MANUAL',
  AUTO_OUT_OF_STOCK = 'AUTO_OUT_OF_STOCK',
}

/** How a dish auto-86'd by inventory appears to guests. */
export enum SoldOutDisplay {
  SHOW = 'SHOW',
  HIDE = 'HIDE',
}

export const UNIT_LABEL: Record<InventoryUnit, string> = {
  [InventoryUnit.KG]: 'kg',
  [InventoryUnit.G]: 'g',
  [InventoryUnit.L]: 'L',
  [InventoryUnit.ML]: 'ml',
  [InventoryUnit.PCS]: 'pcs',
};

export const WASTE_REASON_LABEL: Record<WasteReason, string> = {
  [WasteReason.SPOILED]: 'Spoiled',
  [WasteReason.DROPPED]: 'Dropped',
  [WasteReason.OVERCOOKED]: 'Overcooked',
  [WasteReason.STAFF_MEAL]: 'Staff meal',
  [WasteReason.OTHER]: 'Other',
};

export const INVENTORY_LIMITS = {
  nameMax: 80,
  categoryMax: 40,
  reasonMax: 300,
  /** Quantities are Decimal(12,3). */
  qtyMax: 999_999_999,
  costMax: 10_000_000,
  recipeLinesMax: 30,
  portionsMax: 100_000,
} as const;

// --- Views ---------------------------------------------------------------------------

export interface SupplierView {
  id: string;
  name: string;
  phone: string | null;
  email: string | null;
  notes: string | null;
  itemCount: number;
}

export interface InventoryItemView {
  id: string;
  name: string;
  type: InventoryItemType;
  unit: InventoryUnit;
  category: string | null;
  /** Decimals as strings — never do stock or money math in floats. */
  currentQty: string;
  reorderLevel: string;
  criticalLevel: string;
  reorderToQty: string | null;
  costPerUnit: string;
  level: StockLevel;
  supplier: { id: string; name: string } | null;
  /** Dishes whose recipe uses this item. */
  usedInCount: number;
  updatedAt: string;
}

export interface InventoryOverview {
  items: InventoryItemView[];
  counts: Record<StockLevel, number>;
  /** Σ currentQty × costPerUnit over positive stock. */
  stockValue: string;
  currency: string;
}

export interface StockMovementView {
  id: string;
  type: StockMovementType;
  qtyDelta: string;
  qtyAfter: string;
  wasteReason: WasteReason | null;
  reason: string | null;
  actorName: string | null;
  orderId: string | null;
  createdAt: string;
}

export interface InventoryUsedIn {
  menuItemId: string;
  name: string;
  qtyPerPortion: string;
  isAvailable: boolean;
}

export interface InventoryItemDetail extends InventoryItemView {
  usedIn: InventoryUsedIn[];
  movements: StockMovementView[];
}

export interface RecipeLineView {
  inventoryItemId: string;
  name: string;
  unit: InventoryUnit;
  qtyPerPortion: string;
  costPerUnit: string;
}

export interface MenuItemTracking {
  menuItemId: string;
  trackingMode: MenuTrackingMode;
  portionsRemaining: number | null;
  unavailableReason: UnavailableReason | null;
  lines: RecipeLineView[];
  /** Σ qtyPerPortion × costPerUnit (RECIPE only). */
  recipeCost: string | null;
  /** Portions that can still be sold now (stock minus orders waiting for the kitchen). */
  portionsAvailable: number | null;
}

/** Kitchen stock screen: ingredients/supplies plus PORTIONS dishes. */
export interface KitchenStockView {
  items: InventoryItemView[];
  portionDishes: Array<{ menuItemId: string; name: string; portionsRemaining: number; isAvailable: boolean }>;
}

export interface ShoppingListLine {
  item: InventoryItemView;
  suggestedQty: string;
}

export interface ShoppingList {
  restaurantName: string;
  generatedAt: string;
  groups: Array<{ supplier: SupplierView | null; lines: ShoppingListLine[] }>;
  currency: string;
  estimatedCost: string;
}

// --- Requests ------------------------------------------------------------------------

export interface UpsertInventoryItemRequest {
  name: string;
  type: InventoryItemType;
  unit: InventoryUnit;
  category?: string | null;
  reorderLevel: string;
  criticalLevel: string;
  reorderToQty?: string | null;
  costPerUnit: string;
  supplierId?: string | null;
  /** Create only: opening stock, booked as an ADJUSTMENT movement. */
  openingQty?: string;
}

export interface ReceiveStockRequest {
  qty: string;
  /** New purchase price per unit; stock cost becomes the weighted average. */
  costPerUnit?: string;
  note?: string;
}

export interface LogWasteRequest {
  qty: string;
  reason: WasteReason;
  note?: string;
  /** Optional: the cancelled order this waste came from. */
  orderId?: string;
}

export interface AdjustStockRequest {
  /** The counted quantity (not a delta). */
  countedQty: string;
  reason: string;
}

export interface SetPortionsRequest {
  portions: number;
}

export interface UpdateTrackingRequest {
  trackingMode: MenuTrackingMode;
  portionsRemaining?: number | null;
  lines?: Array<{ inventoryItemId: string; qtyPerPortion: string }>;
}

export interface UpsertSupplierRequest {
  name: string;
  phone?: string | null;
  email?: string | null;
  notes?: string | null;
}

// --- Oversell --------------------------------------------------------------------------

/** details[] of a 409 INSUFFICIENT_STOCK. */
export interface InsufficientStockDetail extends ApiErrorDetail {
  field: 'items';
  menuItemId: string;
  name: string;
  available: number;
  message: string;
}

// --- Reports -------------------------------------------------------------------------

export const INVENTORY_REPORT_RANGES = ['7d', '30d', '90d'] as const;
export type InventoryReportRange = (typeof INVENTORY_REPORT_RANGES)[number];

export interface InventoryReport {
  range: InventoryReportRange;
  currency: string;
  stockValue: string;
  usage: Array<{ itemId: string; name: string; unit: InventoryUnit; qty: string; cost: string }>;
  waste: {
    totalCost: string;
    byReason: Array<{ reason: WasteReason; cost: string; count: number }>;
    byItem: Array<{ itemId: string; name: string; unit: InventoryUnit; qty: string; cost: string }>;
  };
  foodCost: Array<{ menuItemId: string; name: string; price: string; recipeCost: string; percent: number }>;
}

/** AI-phase contract (stubbed today). */
export interface InventoryForecast {
  status: 'COMING_SOON' | 'READY';
  items: Array<{ itemId: string; name: string; projectedOutAt: string | null; confidence: number }>;
}

// --- Notifications -------------------------------------------------------------------

export enum NotificationKind {
  STOCK_LOW = 'STOCK_LOW',
  STOCK_RESTOCKED = 'STOCK_RESTOCKED',
  /** Module 12: a security alert from the activity log (payload: AuditAlertPayload). */
  AUDIT_ALERT = 'AUDIT_ALERT',
}

export interface StockNotificationPayload {
  itemId: string;
  name: string;
  level: StockLevel;
  currentQty: string;
  unit: InventoryUnit;
}

export interface NotificationView {
  id: string;
  kind: NotificationKind;
  payload: StockNotificationPayload | AuditAlertPayload;
  readAt: string | null;
  createdAt: string;
}

export interface NotificationList {
  items: NotificationView[];
  unread: number;
}

export interface NotificationPreferences {
  emailStockAlerts: boolean;
  dailyDigest: boolean;
}

// --- Realtime ------------------------------------------------------------------------

export interface InventoryLowStockEvent extends StockNotificationPayload {
  restaurantId: string;
  previousLevel: StockLevel;
  at: string;
}

export interface InventoryRestockedEvent extends StockNotificationPayload {
  restaurantId: string;
  at: string;
}

/** Any stock change (keeps open stock screens current without refetching everything). */
export interface InventoryItemChangedEvent {
  restaurantId: string;
  itemId: string;
  currentQty: string;
  level: StockLevel;
}

export interface NotificationCreatedEvent {
  userId: string;
  notification: NotificationView;
}
