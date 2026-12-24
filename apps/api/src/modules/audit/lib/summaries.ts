import { AuditSeverity } from '@snapdine/types';

// One plain sentence per entry, built when it's written (names snapshotted)
// and stored, so the feed reads like a story even after people leave or items
// are deleted. Placeholders: {actor} {entity} {from} {to} {field} {amount}
// {count} {reason} {detail}. Missing values degrade gracefully.

export const AUDIT_TEMPLATES: Record<string, string> = {
  // Auth & security
  'auth.login': '{actor} signed in',
  'auth.login_failed': 'Failed sign-in attempt for {entity}',
  'auth.logout': '{actor} signed out',
  'auth.login_disabled':
    'Sign-in refused: the account of {entity} is switched off',
  'security.session_reuse':
    'A copied sign-in token for {entity} was replayed — every session was signed out',
  'menu.item.restored': '{actor} put {entity} back on the menu',
  'auth.password_changed': '{actor} changed the password of {entity}',
  'auth.password_reset': '{actor} reset their password',
  'auth.pin_changed': '{actor} changed the manager PIN of {entity}',
  'auth.session_revoked': '{actor} signed out every session of {entity}',
  'security.pin_locked':
    'The manager PIN was locked after repeated wrong attempts at {entity}',
  'security.pin_unlocked': '{actor} unlocked the manager PIN of {entity}',
  'security.pin_approved': '{actor} approved {detail} with a manager PIN',
  'security.pin_rejected': 'A wrong manager PIN was entered by {actor}',
  // Staff
  'staff.member.created': '{entity} joined the team',
  'staff.member.invited': '{actor} invited {entity} as {detail}',
  'staff.admin.invited': '{actor} invited {entity} as an admin',
  'staff.admin.added': '{entity} joined as an admin',
  'staff.admin.removed': '{actor} removed the admin {entity}',
  'staff.invite_revoked': '{actor} cancelled the invite of {entity}',
  'staff.invite_resent': '{actor} resent the invite of {entity}',
  'staff.role_changed':
    '{actor} changed the role of {entity} from {from} to {to}',
  'staff.access_changed': '{actor} {detail} {entity}',
  'staff.member.updated': '{actor} updated {entity}',
  'staff.member.deleted': '{actor} removed {entity} from the team',
  // Menu
  'menu.item.created': '{actor} added {entity} to the menu',
  'menu.item.updated': '{actor} edited {entity}',
  'menu.item.deleted': '{actor} deleted {entity} from the menu',
  'menu.item.price_changed':
    '{actor} changed the price of {entity} from {from} to {to}',
  'menu.item.availability_changed': '{actor} marked {entity} as {to}',
  'menu.item.portions_changed': '{actor} set {entity} to {to} portions',
  'menu.item.auto_86':
    '{entity} sold out automatically and was taken off the menu',
  'menu.category.created': '{actor} added the {entity} category',
  'menu.category.updated': '{actor} edited the {entity} category',
  'menu.category.deleted': '{actor} deleted the {entity} category',
  // Tables
  'tables.table.created': '{actor} added {entity}',
  'tables.table.updated': '{actor} edited {entity}',
  'tables.table.deleted': '{actor} removed {entity}',
  'tables.qr_regenerated': '{actor} regenerated the QR code of {entity}',
  'tables.qr_downloaded': '{actor} downloaded the QR code of {entity}',
  'tables.qr_printed': '{actor} downloaded the printable table QR codes',
  'tables.status_changed': '{actor} changed {entity} from {from} to {to}',
  'tables.status_override': '{actor} overrode {entity} from {from} to {to}',
  'tables.waiter_assigned': '{actor} reassigned the waiter of {entity}',
  // Orders
  'orders.order.created': '{actor} placed order {entity}',
  'orders.order.accepted': '{actor} accepted order {entity}',
  'orders.order.rejected': '{actor} rejected order {entity}',
  'orders.order.cancelled': '{actor} cancelled order {entity}',
  'orders.order.expired': 'Unpaid counter order {entity} expired',
  'orders.manual_order': '{actor} entered a manual order for {entity}',
  // Payments
  'payments.manual_recorded':
    '{actor} recorded a {detail} payment of {amount} for {entity}',
  'payments.tip_recorded': '{actor} logged a tip of {amount} for {entity}',
  'payments.refund': '{actor} refunded {amount} on {entity}',
  'payments.webhook': 'The payment provider reported {detail} for {entity}',
  // POS
  'pos.shift_opened':
    '{actor} opened a shift on {entity} with a float of {amount}',
  'pos.shift_closed':
    '{actor} closed the shift on {entity} · variance {amount}',
  'pos.cash_movement': '{actor} {detail} {amount} at {entity}',
  'pos.discount':
    '{actor} gave a {detail} discount on sale {entity}, approved by {by}',
  'pos.void': '{actor} voided sale {entity}',
  'pos.refund': '{actor} refunded {amount} on sale {entity}',
  'pos.reprint': '{actor} reprinted receipt {entity}',
  'pos.price_override':
    '{actor} changed the price of {entity} at the till from {from} to {to}',
  'pos.register.created': '{actor} added the {entity} register',
  'pos.register.updated': '{actor} edited the {entity} register',
  // Inventory
  'inventory.item.created': '{actor} added stock item {entity}',
  'inventory.item.updated': '{actor} edited stock item {entity}',
  'inventory.item.deleted': '{actor} archived stock item {entity}',
  'inventory.item.restored': '{actor} restored stock item {entity}',
  'inventory.supplier.deleted': '{actor} archived supplier {entity}',
  'inventory.received': '{actor} received {amount} of {entity}',
  'inventory.waste': '{actor} logged {amount} of {entity} as waste',
  'inventory.adjusted': '{actor} adjusted {entity} from {from} to {to}',
  'inventory.threshold_changed': '{actor} changed the alert levels of {entity}',
  'inventory.cost_changed':
    '{actor} changed the cost of {entity} from {from} to {to}',
  'inventory.auto_sold_out':
    '{entity} ran out of stock and was marked sold out automatically',
  'inventory.auto_back_on': '{entity} is back in stock and on the menu again',
  'inventory.portions_set': '{actor} set {entity} to {amount} portions',
  'inventory.recipe.updated': '{actor} edited the recipe of {entity}',
  'inventory.supplier.created': '{actor} added supplier {entity}',
  'inventory.supplier.updated': '{actor} edited supplier {entity}',
  // Settings
  'settings.restaurant.updated': '{actor} changed the restaurant settings',
  'settings.tax_changed': '{actor} changed the tax from {from}% to {to}%',
  'settings.service_charge_changed':
    '{actor} changed the service charge from {from} to {to}',
  'settings.business_type_changed':
    '{actor} changed the business type from {from} to {to}',
  'settings.hours.updated': '{actor} changed the opening hours',
  'settings.audit_changed': '{actor} changed the activity log settings',
  'security.audit_viewed': '{actor} opened the activity log',
  // Billing
  'billing.plan_changed': '{actor} changed the plan from {from} to {to}',
  'billing.status_changed': 'The subscription moved from {from} to {to}',
  'billing.payment_method_changed': '{actor} changed the payment method',
  'billing.invoice': 'Invoice {entity} was {detail}',
  'billing.subscription_updated': '{actor} updated the subscription: {detail}',
  // Export & support
  'export.audit_log': '{actor} exported the activity log ({detail})',
  'export.report': '{actor} downloaded the {entity} report',
  'support.audit_access':
    '{actor} (SnapDine support) opened the activity log: {reason}',
  'support.action': '{actor} (SnapDine support) {detail}',
  // System
  'system.audit_verify': 'Activity log integrity check: {detail}',
  'system.audit_retention':
    'Archived and removed {count} old activity log entries ({detail})',
  'system.order_expired': 'Unpaid order {entity} lapsed automatically',
};

/** Defaults when the caller doesn't say. Unknown actions are INFO. */
export const ACTION_SEVERITY: Record<string, AuditSeverity> = {
  'auth.login_failed': AuditSeverity.NOTICE,
  'auth.login_disabled': AuditSeverity.NOTICE,
  'security.session_reuse': AuditSeverity.CRITICAL,
  'auth.password_changed': AuditSeverity.NOTICE,
  'auth.pin_changed': AuditSeverity.NOTICE,
  'auth.session_revoked': AuditSeverity.NOTICE,
  'security.pin_locked': AuditSeverity.CRITICAL,
  'security.pin_rejected': AuditSeverity.NOTICE,
  'staff.admin.invited': AuditSeverity.CRITICAL,
  'staff.admin.added': AuditSeverity.CRITICAL,
  'staff.admin.removed': AuditSeverity.CRITICAL,
  'staff.role_changed': AuditSeverity.CRITICAL,
  'staff.member.deleted': AuditSeverity.NOTICE,
  'menu.item.price_changed': AuditSeverity.NOTICE,
  'menu.item.deleted': AuditSeverity.NOTICE,
  'tables.status_override': AuditSeverity.WARNING,
  'tables.qr_regenerated': AuditSeverity.NOTICE,
  'orders.order.rejected': AuditSeverity.NOTICE,
  'orders.order.cancelled': AuditSeverity.WARNING,
  'payments.refund': AuditSeverity.WARNING,
  'pos.discount': AuditSeverity.WARNING,
  'pos.void': AuditSeverity.WARNING,
  'pos.refund': AuditSeverity.WARNING,
  'pos.price_override': AuditSeverity.WARNING,
  'pos.shift_closed': AuditSeverity.NOTICE,
  'inventory.adjusted': AuditSeverity.WARNING,
  'inventory.waste': AuditSeverity.NOTICE,
  'settings.tax_changed': AuditSeverity.CRITICAL,
  'settings.service_charge_changed': AuditSeverity.CRITICAL,
  'settings.audit_changed': AuditSeverity.NOTICE,
  'billing.plan_changed': AuditSeverity.CRITICAL,
  'billing.status_changed': AuditSeverity.CRITICAL,
  'billing.payment_method_changed': AuditSeverity.CRITICAL,
  'export.audit_log': AuditSeverity.CRITICAL,
  'export.report': AuditSeverity.NOTICE,
  'support.audit_access': AuditSeverity.CRITICAL,
  'support.action': AuditSeverity.NOTICE,
  'system.audit_verify': AuditSeverity.INFO,
};

export interface SummaryVars {
  actor?: string | null;
  entity?: string | null;
  from?: unknown;
  to?: unknown;
  field?: string | null;
  amount?: unknown;
  count?: unknown;
  reason?: string | null;
  detail?: string | null;
  /** Who approved it, when someone else did (manager PIN). */
  by?: string | null;
}

// Stored values are enums; sentences use words. Others: "BUSINESS_TYPE" →
// "business type".
const WORDS: Record<string, string> = {
  RESTAURANT_ADMIN: 'admin',
  SUPER_ADMIN: 'SnapDine support',
  KITCHEN: 'kitchen staff',
  QR_GUEST: 'guest',
};
const ENUM_LIKE = /^[A-Z]{2,}(?:_[A-Z]+)*$/;

function word(v: unknown): unknown {
  if (typeof v !== 'string' || !ENUM_LIKE.test(v)) return v;
  return WORDS[v] ?? v.toLowerCase().replace(/_/g, ' ');
}

function show(v: unknown): string | null {
  if (v === null || v === undefined || v === '') return null;
  if (typeof v === 'boolean') return v ? 'on' : 'off';
  if (typeof v === 'object') return JSON.stringify(v);
  return String(v);
}

const capitalise = (s: string) => (s ? s[0]!.toUpperCase() + s.slice(1) : s);

/** "{actor} changed …" → "Nimal changed the price of Fried Rice from 850 to 950". */
export function summarize(
  action: string,
  vars: SummaryVars,
  fallbackTemplate?: string,
): string {
  const template =
    AUDIT_TEMPLATES[action] ?? fallbackTemplate ?? fallbackFor(action);
  const filled = template
    .replace(/\{(\w+)\}/g, (_, key: keyof SummaryVars) => {
      const raw = vars[key];
      const value = show(key === 'from' || key === 'to' ? word(raw) : raw);
      if (value !== null) return value;
      if (key === 'actor') return 'Someone';
      if (key === 'entity') return 'an item';
      return '';
    })
    // Tidy what an empty placeholder leaves behind.
    .replace(/, approved by\s*(?=$|\.)/g, '')
    .replace(/ from {2}to /g, ' ')
    .replace(/ from  ?$/g, '')
    .replace(/\s+·\s+\w+\s*$/g, '')
    .replace(/\(\s*\)/g, '')
    .replace(/\s{2,}/g, ' ')
    .replace(/\s+([.,:])/g, '$1')
    .trim();
  const sentence = capitalise(filled);
  return vars.reason && !template.includes('{reason}')
    ? `${sentence}. Reason: ${vars.reason}`
    : sentence;
}

/** "menu.item.updated" with no template → "{actor} updated menu item {entity}". */
function fallbackFor(action: string): string {
  const parts = action.split('.');
  const verb = (parts.pop() ?? 'changed').replace(/_/g, ' ');
  const noun = parts.slice(1).join(' ').replace(/_/g, ' ');
  return `{actor} ${verb} ${noun ? `${noun} ` : ''}{entity}`;
}

export function defaultSeverity(action: string): AuditSeverity {
  return ACTION_SEVERITY[action] ?? AuditSeverity.INFO;
}
