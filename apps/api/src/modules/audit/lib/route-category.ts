import { AuditCategory } from '@snapdine/types';

// Category of a request-level entry when the route has no @Audit(): by URL
// prefix, longest first.
const PREFIXES: Array<[string, AuditCategory]> = [
  ['/admin/audit-log', AuditCategory.SECURITY],
  ['/admin/reports/pos', AuditCategory.POS],
  ['/admin/reports', AuditCategory.EXPORT],
  ['/admin/menu', AuditCategory.MENU],
  ['/admin/tables', AuditCategory.TABLES],
  ['/staff/tables', AuditCategory.TABLES],
  ['/admin/staff', AuditCategory.STAFF],
  ['/admin/inventory', AuditCategory.INVENTORY],
  ['/kitchen/stock', AuditCategory.INVENTORY],
  ['/admin/orders', AuditCategory.ORDERS],
  ['/kitchen/orders', AuditCategory.ORDERS],
  ['/customer/orders', AuditCategory.ORDERS],
  ['/customer/reviews', AuditCategory.ORDERS],
  ['/admin/reviews', AuditCategory.ORDERS],
  ['/waiter/payments', AuditCategory.PAYMENTS],
  ['/payments', AuditCategory.PAYMENTS],
  ['/customer', AuditCategory.ORDERS],
  ['/waiter', AuditCategory.ORDERS],
  ['/admin/pos', AuditCategory.SETTINGS],
  ['/pos', AuditCategory.POS],
  ['/me/pin', AuditCategory.SECURITY],
  ['/me', AuditCategory.AUTH],
  ['/admin/restaurant', AuditCategory.SETTINGS],
  ['/admin/settings', AuditCategory.SETTINGS],
  ['/billing', AuditCategory.BILLING],
  ['/super-admin', AuditCategory.SUPPORT],
  ['/platform', AuditCategory.SUPPORT],
  ['/auth', AuditCategory.AUTH],
  ['/notifications', AuditCategory.SYSTEM],
];

export function categoryForRoute(route: string): AuditCategory {
  return (
    PREFIXES.find(([p]) => route === p || route.startsWith(`${p}/`))?.[1] ??
    AuditCategory.SYSTEM
  );
}

/** "PosOrdersController" + "refund" → "pos_orders.refund" (valid action format). */
export function fallbackAction(controller: string, handler: string): string {
  const snake = (s: string) =>
    s
      .replace(/Controller$/, '')
      .replace(/([a-z0-9])([A-Z])/g, '$1_$2')
      .replace(/[^A-Za-z0-9]+/g, '_')
      .replace(/^_+|_+$/g, '')
      .toLowerCase() || 'unknown';
  return `${snake(controller)}.${snake(handler)}`;
}

/** Never logged as requests: probes, sockets, static, customer browsing. */
export function isIgnoredRoute(route: string): boolean {
  return (
    route.startsWith('/health') ||
    route.startsWith('/socket.io') ||
    route.startsWith('/public/') ||
    route === '/public' ||
    route.startsWith('/docs')
  );
}
