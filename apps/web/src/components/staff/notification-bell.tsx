"use client";

import {
  AuditSeverity,
  NotificationKind,
  StockLevel,
  type AuditAlertPayload,
  type NotificationView,
  type StockNotificationPayload,
} from "@snapdine/types";
import { Button, Popover, PopoverContent, PopoverTrigger, Skeleton, cn, formatElapsed, useNow } from "@snapdine/ui";
import { Bell, BellRing, CheckCheck, PackageCheck, ShieldAlert, type LucideIcon } from "lucide-react";
import Link from "next/link";
import { useState } from "react";
import { formatQty, STOCK_LEVEL_META } from "@/lib/inventory/inventory-ui";
import { useNotifications } from "@/lib/notifications/use-notifications";

const isAuditAlert = (n: NotificationView): n is NotificationView & { payload: AuditAlertPayload } =>
  n.kind === NotificationKind.AUDIT_ALERT;

/** Plain-language line for one notification. */
export function notificationText(n: NotificationView): { title: string; body: string } {
  if (isAuditAlert(n)) {
    const critical = n.payload.severity === AuditSeverity.CRITICAL;
    return { title: n.payload.summary, body: critical ? "Security alert · review now" : "Activity alert" };
  }
  const p = n.payload as StockNotificationPayload;
  if (n.kind === NotificationKind.STOCK_RESTOCKED) {
    return { title: `${p.name} is back in stock`, body: `${formatQty(p.currentQty, p.unit)} on hand` };
  }
  const label = p.level === StockLevel.OUT ? "has run out" : p.level === StockLevel.CRITICAL ? "is critically low" : "is running low";
  return { title: `${p.name} ${label}`, body: `${formatQty(p.currentQty, p.unit)} left` };
}

/** Where a notification leads, and how it looks. */
function notificationLook(n: NotificationView): { href: string; icon: LucideIcon; chip: string } {
  if (isAuditAlert(n)) {
    return {
      href: `/admin/audit-log?entry=${encodeURIComponent(n.payload.auditId)}`,
      icon: ShieldAlert,
      chip:
        n.payload.severity === AuditSeverity.CRITICAL
          ? "bg-tone-danger-subtle text-tone-danger-foreground"
          : "bg-tone-warning-subtle text-tone-warning-foreground",
    };
  }
  const p = n.payload as StockNotificationPayload;
  if (n.kind === NotificationKind.STOCK_RESTOCKED) {
    return {
      href: `/admin/inventory?item=${p.itemId}`,
      icon: PackageCheck,
      chip: "bg-tone-success-subtle text-tone-success-foreground",
    };
  }
  const meta = STOCK_LEVEL_META[p.level];
  return { href: `/admin/inventory?item=${p.itemId}`, icon: meta.icon, chip: meta.chip };
}

function Row({ n, onOpen }: { n: NotificationView; onOpen: () => void }) {
  const now = useNow();
  const elapsed = formatElapsed(n.createdAt, now);
  const { title, body } = notificationText(n);
  const { href, icon: Icon, chip } = notificationLook(n);
  return (
    <li>
      <Link
        href={href}
        onClick={onOpen}
        className={cn("flex gap-3 rounded-lg px-2 py-2.5 transition hover:bg-accent", !n.readAt && "bg-primary/5")}
      >
        <span className={cn("mt-0.5 grid size-8 shrink-0 place-items-center rounded-full", chip)} aria-hidden>
          <Icon className="size-4" />
        </span>
        <span className="min-w-0 flex-1">
          <span className="block text-sm font-semibold leading-snug">{title}</span>
          <span className="block text-xs text-muted-foreground">
            {body} · {elapsed === "just now" ? elapsed : `${elapsed} ago`}
          </span>
        </span>
        {!n.readAt && <span className="mt-2 size-2 shrink-0 rounded-full bg-primary" aria-label="Unread" />}
      </Link>
    </li>
  );
}

/** Admin bell: stock and activity alerts as they happen, unread count, one tap to the item. */
export function NotificationBell({ align = "end" }: { align?: "start" | "end" }) {
  const { list, markRead } = useNotifications();
  const [open, setOpen] = useState(false);
  const unread = list.data?.unread ?? 0;
  const items = list.data?.items ?? [];
  const Icon = unread ? BellRing : Bell;

  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <button
          type="button"
          aria-label={unread ? `${unread} unread notification${unread === 1 ? "" : "s"}` : "Notifications"}
          className="relative grid size-10 shrink-0 place-items-center rounded-full transition hover:bg-accent"
        >
          <Icon className={cn("size-5", unread > 0 && "text-primary")} aria-hidden />
          {unread > 0 && (
            <span className="absolute -right-0.5 -top-0.5 grid min-w-5 place-items-center rounded-full bg-destructive px-1 text-[11px] font-bold tabular-nums text-white ring-2 ring-background">
              {unread > 99 ? "99+" : unread}
            </span>
          )}
        </button>
      </PopoverTrigger>
      <PopoverContent align={align} className="w-80 p-2">
        <div className="flex items-center justify-between px-2 pb-2 pt-1">
          <p className="text-sm font-semibold">Notifications</p>
          {unread > 0 && (
            <Button variant="ghost" size="sm" className="h-7 px-2" onClick={() => markRead.mutate(null)}>
              <CheckCheck /> Mark all read
            </Button>
          )}
        </div>
        {list.isPending ? (
          <div className="space-y-2 p-2">
            <Skeleton className="h-10 w-full" />
            <Skeleton className="h-10 w-full" />
          </div>
        ) : items.length === 0 ? (
          <p className="px-2 py-6 text-center text-sm text-muted-foreground">You&apos;re all caught up. Stock and security alerts will show up here.</p>
        ) : (
          <ul className="max-h-96 space-y-1 overflow-y-auto">
            {items.map((n) => (
              <Row
                key={n.id}
                n={n}
                onOpen={() => {
                  setOpen(false);
                  if (!n.readAt) markRead.mutate(n.id);
                }}
              />
            ))}
          </ul>
        )}
      </PopoverContent>
    </Popover>
  );
}
