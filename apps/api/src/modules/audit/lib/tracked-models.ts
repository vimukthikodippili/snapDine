import { AuditCategory, AuditSeverity } from '@snapdine/types';

// Which models the trail diffs field by field, and how. Services call
// AuditService.change(tx, { model, before, after }) inside their own
// transaction; this registry decides the category, the label snapshot, the
// fields that never count as a change, and the ones whose values are hidden.

export interface TrackedModel {
  entityType: string;
  category: AuditCategory;
  /** Lower-case noun for sentences: "menu item", "table". */
  noun: string;
  /** Dot-prefix of the actions: "menu.item" → "menu.item.updated". */
  actionPrefix: string;
  /** Name snapshot, so entries still read well after the row is gone. */
  label: (row: Record<string, unknown>) => string | null;
  /** Never reported as a change. */
  ignore: readonly string[];
  /** Reported as "[changed]" without values. */
  mask?: readonly string[];
  /**
   * A semantic action when one field moved, checked in order:
   * price → "menu.item.price_changed". Severity defaults to the action's.
   */
  fieldActions?: ReadonlyArray<{
    field: string;
    action: string;
    severity?: AuditSeverity;
  }>;
}

const ALWAYS_IGNORED = [
  'id',
  'restaurantId',
  'createdAt',
  'updatedAt',
] as const;

const str = (v: unknown) =>
  v === null || v === undefined || v === '' ? null : String(v);
const person = (r: Record<string, unknown>) =>
  str([r.firstName, r.lastName].filter(Boolean).join(' ')) ?? str(r.email);

export const TRACKED_MODELS = {
  Restaurant: {
    entityType: 'Restaurant',
    category: AuditCategory.SETTINGS,
    noun: 'restaurant settings',
    actionPrefix: 'settings.restaurant',
    label: (r) => str(r.name),
    ignore: [
      ...ALWAYS_IGNORED,
      'slug',
      'receiptCounter',
      'billingEventAt',
      'lastStockDigestAt',
      'billingCustomerId',
      'billingSubscriptionId',
    ],
    mask: ['displayToken'],
    fieldActions: [
      {
        field: 'taxRatePercent',
        action: 'settings.tax_changed',
        severity: AuditSeverity.CRITICAL,
      },
      {
        field: 'taxInclusive',
        action: 'settings.tax_changed',
        severity: AuditSeverity.CRITICAL,
      },
      {
        field: 'serviceChargePercent',
        action: 'settings.service_charge_changed',
        severity: AuditSeverity.CRITICAL,
      },
      {
        field: 'businessType',
        action: 'settings.business_type_changed',
        severity: AuditSeverity.NOTICE,
      },
      {
        field: 'subscriptionPlanId',
        action: 'billing.plan_changed',
        severity: AuditSeverity.CRITICAL,
      },
      {
        field: 'billingStatus',
        action: 'billing.status_changed',
        severity: AuditSeverity.CRITICAL,
      },
    ],
  },
  OpeningHours: {
    entityType: 'OpeningHours',
    category: AuditCategory.SETTINGS,
    noun: 'opening hours',
    actionPrefix: 'settings.hours',
    label: () => 'Opening hours',
    ignore: ['id', 'restaurantId'],
  },
  MenuItem: {
    entityType: 'MenuItem',
    category: AuditCategory.MENU,
    noun: 'menu item',
    actionPrefix: 'menu.item',
    label: (r) => str(r.name),
    ignore: [...ALWAYS_IGNORED, 'sortOrder', 'photoKey', 'unavailableReason'],
    fieldActions: [
      {
        field: 'price',
        action: 'menu.item.price_changed',
        severity: AuditSeverity.NOTICE,
      },
      { field: 'isAvailable', action: 'menu.item.availability_changed' },
      { field: 'portionsRemaining', action: 'menu.item.portions_changed' },
    ],
  },
  MenuCategory: {
    entityType: 'MenuCategory',
    category: AuditCategory.MENU,
    noun: 'menu category',
    actionPrefix: 'menu.category',
    label: (r) => str(r.name),
    ignore: [...ALWAYS_IGNORED, 'sortOrder'],
  },
  RestaurantTable: {
    entityType: 'RestaurantTable',
    category: AuditCategory.TABLES,
    noun: 'table',
    actionPrefix: 'tables.table',
    label: (r) => (r.label ? `Table ${String(r.label)}` : null),
    ignore: [
      ...ALWAYS_IGNORED,
      'sortOrder',
      'statusChangedAt',
      'seatingId',
      'qrIssuedAt',
    ],
    mask: ['qrToken'],
    fieldActions: [
      {
        field: 'qrToken',
        action: 'tables.qr_regenerated',
        severity: AuditSeverity.NOTICE,
      },
      { field: 'status', action: 'tables.status_changed' },
      { field: 'assignedWaiterId', action: 'tables.waiter_assigned' },
    ],
  },
  User: {
    entityType: 'User',
    category: AuditCategory.STAFF,
    noun: 'staff member',
    actionPrefix: 'staff.member',
    label: person,
    ignore: [...ALWAYS_IGNORED, 'pinFailedAttempts', 'notificationPrefs'],
    mask: ['passwordHash', 'pinHash'],
    fieldActions: [
      {
        field: 'role',
        action: 'staff.role_changed',
        severity: AuditSeverity.CRITICAL,
      },
      {
        field: 'isOwner',
        action: 'staff.role_changed',
        severity: AuditSeverity.CRITICAL,
      },
      {
        field: 'isActive',
        action: 'staff.access_changed',
        severity: AuditSeverity.NOTICE,
      },
      {
        field: 'passwordHash',
        action: 'auth.password_changed',
        severity: AuditSeverity.NOTICE,
      },
      {
        field: 'pinHash',
        action: 'auth.pin_changed',
        severity: AuditSeverity.NOTICE,
      },
      {
        field: 'pinLockedUntil',
        action: 'security.pin_locked',
        severity: AuditSeverity.CRITICAL,
      },
    ],
  },
  InventoryItem: {
    entityType: 'InventoryItem',
    category: AuditCategory.INVENTORY,
    noun: 'stock item',
    actionPrefix: 'inventory.item',
    label: (r) => str(r.name),
    ignore: [...ALWAYS_IGNORED, 'currentQty', 'level'],
    fieldActions: [
      { field: 'reorderLevel', action: 'inventory.threshold_changed' },
      { field: 'criticalLevel', action: 'inventory.threshold_changed' },
      { field: 'costPerUnit', action: 'inventory.cost_changed' },
    ],
  },
  RecipeLine: {
    entityType: 'RecipeLine',
    category: AuditCategory.INVENTORY,
    noun: 'recipe line',
    actionPrefix: 'inventory.recipe',
    label: () => 'Recipe',
    ignore: ['id', 'restaurantId'],
  },
  Supplier: {
    entityType: 'Supplier',
    category: AuditCategory.INVENTORY,
    noun: 'supplier',
    actionPrefix: 'inventory.supplier',
    label: (r) => str(r.name),
    ignore: [...ALWAYS_IGNORED],
  },
  Register: {
    entityType: 'Register',
    category: AuditCategory.POS,
    noun: 'register',
    actionPrefix: 'pos.register',
    label: (r) => str(r.name),
    ignore: [...ALWAYS_IGNORED],
  },
} satisfies Record<string, TrackedModel>;

export type TrackedModelName = keyof typeof TRACKED_MODELS;
