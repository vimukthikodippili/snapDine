// Module 12: audit log & activity trail — shared wire types.

export enum AuditActorType {
  USER = 'USER',
  SUPER_ADMIN = 'SUPER_ADMIN',
  SYSTEM = 'SYSTEM',
  WEBHOOK = 'WEBHOOK',
  CUSTOMER = 'CUSTOMER',
}

export enum AuditCategory {
  AUTH = 'AUTH',
  STAFF = 'STAFF',
  MENU = 'MENU',
  TABLES = 'TABLES',
  ORDERS = 'ORDERS',
  PAYMENTS = 'PAYMENTS',
  POS = 'POS',
  INVENTORY = 'INVENTORY',
  SETTINGS = 'SETTINGS',
  BILLING = 'BILLING',
  SECURITY = 'SECURITY',
  EXPORT = 'EXPORT',
  SUPPORT = 'SUPPORT',
  SYSTEM = 'SYSTEM',
}

export enum AuditSeverity {
  INFO = 'INFO',
  NOTICE = 'NOTICE',
  WARNING = 'WARNING',
  CRITICAL = 'CRITICAL',
}

export enum AuditOutcome {
  SUCCESS = 'SUCCESS',
  DENIED = 'DENIED',
  FAILED = 'FAILED',
}

export const AUDIT_CATEGORIES = Object.values(AuditCategory);

/** Owner-only unless the owner grants them to managers. */
export const OWNER_ONLY_AUDIT_CATEGORIES: readonly AuditCategory[] = [
  AuditCategory.BILLING,
  AuditCategory.SECURITY,
  AuditCategory.SUPPORT,
];

export const DEFAULT_MANAGER_CATEGORIES: readonly AuditCategory[] = AUDIT_CATEGORIES.filter(
  (c) => !OWNER_ONLY_AUDIT_CATEGORIES.includes(c),
);

export const AUDIT_LIMITS = {
  defaultRangeDays: 7,
  pageDefault: 50,
  pageMax: 200,
  exportMaxDays: 90,
  myActivityDays: 30,
  /** Stored request bodies are cut at this size (metadata.truncated). */
  bodyMaxBytes: 8 * 1024,
  reasonMaxLength: 500,
  /** Alerts with the same rule + actor inside this window are merged. */
  alertWindowMinutes: 15,
} as const;

/** Severities ranked, for "at least WARNING" style comparisons. */
export const AUDIT_SEVERITY_RANK: Record<AuditSeverity, number> = {
  [AuditSeverity.INFO]: 0,
  [AuditSeverity.NOTICE]: 1,
  [AuditSeverity.WARNING]: 2,
  [AuditSeverity.CRITICAL]: 3,
};

// --- Entries -------------------------------------------------------------------

export interface AuditChange {
  from: unknown;
  to: unknown;
}

export interface AuditActorView {
  type: AuditActorType;
  id: string | null;
  name: string | null;
  role: string | null;
}

export interface AuditEntityView {
  type: string;
  id: string | null;
  label: string | null;
}

export interface AuditRequestView {
  id: string;
  method: string | null;
  route: string | null;
  statusCode: number | null;
  durationMs: number | null;
  ip: string | null;
  userAgent: string | null;
  deviceId: string | null;
}

export interface AuditEntryView {
  id: string;
  occurredAt: string;
  actor: AuditActorView;
  category: AuditCategory;
  action: string;
  severity: AuditSeverity;
  outcome: AuditOutcome;
  entity: AuditEntityView | null;
  summary: string;
  changes: Record<string, AuditChange> | null;
  reason: string | null;
  metadata: Record<string, unknown> | null;
  request: AuditRequestView;
}

export interface AuditPage {
  items: AuditEntryView[];
  /** Opaque keyset cursor for the next (older) page; null at the end. */
  nextCursor: string | null;
  /** The range actually searched (after defaults and the plan's window). */
  from: string;
  to: string;
  /** Oldest moment this restaurant's plan keeps; older entries are hidden. */
  retentionStart: string;
  retentionDays: number;
}

export interface AuditEntryDetail {
  entry: AuditEntryView;
  /** Other entries written by the same request (request-level + data changes). */
  related: AuditEntryView[];
}

/** Query string of GET /admin/audit-log (all optional). */
export interface AuditQuery {
  from?: string;
  to?: string;
  actorId?: string;
  category?: AuditCategory[];
  severity?: AuditSeverity[];
  outcome?: AuditOutcome[];
  entityType?: string;
  entityId?: string;
  q?: string;
  view?: AuditSavedViewKey;
  cursor?: string;
  limit?: number;
}

/** GET /admin/audit-log/people: the "Person" filter. */
export interface AuditPerson {
  id: string;
  name: string;
  /** OWNER, MANAGER, WAITER, KITCHEN, CASHIER. */
  role: string;
  isActive: boolean;
}

// --- Saved views ---------------------------------------------------------------

export type AuditSavedViewKey = 'prices' | 'refunds' | 'logins' | 'staff' | 'attention';

export interface AuditSavedView {
  label: string;
  categories?: AuditCategory[];
  actions?: string[];
  severities?: AuditSeverity[];
}

export const AUDIT_SAVED_VIEWS: Record<AuditSavedViewKey, AuditSavedView> = {
  prices: {
    label: 'Price changes',
    actions: ['menu.item.price_changed', 'pos.price_override'],
  },
  refunds: {
    label: 'Refunds & voids',
    actions: ['pos.refund', 'pos.void', 'payments.refund', 'orders.order.cancelled'],
  },
  logins: {
    label: 'Logins',
    actions: [
      'auth.login',
      'auth.login_failed',
      'auth.login_disabled',
      'auth.logout',
      'auth.session_revoked',
      'security.session_reuse',
    ],
  },
  staff: {
    label: 'Staff & permissions',
    categories: [AuditCategory.STAFF],
  },
  attention: {
    label: 'Needs attention',
    severities: [AuditSeverity.WARNING, AuditSeverity.CRITICAL],
  },
};

// --- Settings & alerts ---------------------------------------------------------

export interface AuditThresholds {
  /** Refund or void above this amount (restaurant currency). */
  refundAmount: number;
  /** Discounted sales per day. */
  discountsPerDay: number;
  /** Price change above this percentage. */
  priceChangePct: number;
  /** Cash shift variance above this amount, either way. */
  shiftVariance: number;
  /** Failed logins for one account within 10 minutes. */
  failedLogins: number;
  /** Menu items deleted within 5 minutes. */
  bulkDeleteCount: number;
  /** DENIED results from one user within 10 minutes. */
  deniedAttempts: number;
}

export const DEFAULT_AUDIT_THRESHOLDS: AuditThresholds = {
  refundAmount: 2000,
  discountsPerDay: 20,
  priceChangePct: 25,
  shiftVariance: 500,
  failedLogins: 5,
  bulkDeleteCount: 5,
  deniedAttempts: 5,
};

export type AuditAlertChannel = 'IN_APP' | 'EMAIL' | 'PUSH';

export interface AuditSettingsView {
  managerCategories: AuditCategory[];
  alertsEnabled: boolean;
  alertEmail: string | null;
  alertChannels: AuditAlertChannel[];
  thresholds: AuditThresholds;
  extraLoggedReads: string[];
  plan: {
    retentionDays: number;
    exportEnabled: boolean;
    alertsEnabled: boolean;
  };
  lastVerify: AuditVerifyResult | null;
}

export type UpdateAuditSettingsRequest = Partial<
  Pick<
    AuditSettingsView,
    'managerCategories' | 'alertsEnabled' | 'alertEmail' | 'alertChannels' | 'extraLoggedReads'
  > & { thresholds: Partial<AuditThresholds> }
>;

export interface AuditVerifyResult {
  ok: boolean;
  checkedAt: string;
  from: string;
  to: string;
  sealsChecked: number;
  /** The first hour whose rows no longer match their seal. */
  mismatch: { periodStart: string; expectedHash: string; actualHash: string; rowCount: number } | null;
}

/** `audit.alert` socket payload and the bell notification's payload. */
export interface AuditAlertPayload {
  alertId: string;
  rule: string;
  auditId: string;
  severity: AuditSeverity;
  summary: string;
  occurredAt: string;
}

/**
 * `audit.created` socket payload (owners and managers). Deliberately carries
 * no content: the live view refetches through the API, which applies the
 * viewer's category scope.
 */
export interface AuditCreatedEvent {
  restaurantId: string;
  ids: string[];
  categories: AuditCategory[];
  newest: string;
}

/** POST /super-admin/restaurants/:id/audit-access */
export interface AuditAccessGrant {
  token: string;
  expiresAt: string;
}
