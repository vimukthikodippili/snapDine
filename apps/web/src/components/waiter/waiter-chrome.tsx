"use client";

import { Popover, PopoverContent, PopoverTrigger, TABLE_STATUS_META, cn, formatElapsed, useNow } from "@snapdine/ui";
import { Bell, BellRing, CirclePlus, Coins, LayoutGrid, Play, Square, type LucideIcon } from "lucide-react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { isCalling, useWaiter } from "./waiter-provider";

/** Start / end shift — the waiter's "I'm working" switch. */
export function ShiftPill() {
  const { shift } = useWaiter();
  const { onShift, startedAt, toggle } = shift;
  const nowMs = useNow();
  if (shift.shift.isPending) return null;
  return (
    <button
      type="button"
      onClick={() => toggle.mutate(!onShift)}
      disabled={toggle.isPending}
      aria-pressed={onShift}
      title={onShift ? "End your shift" : "Start your shift to receive tables"}
      className={cn(
        "inline-flex h-9 items-center gap-1.5 rounded-full px-3 text-xs font-bold transition active:scale-95 disabled:opacity-60",
        onShift
          ? "bg-tone-success-subtle text-tone-success-foreground"
          : "bg-primary text-primary-foreground shadow-sm",
      )}
    >
      {onShift ? <Square className="size-3.5 fill-current" aria-hidden /> : <Play className="size-3.5 fill-current" aria-hidden />}
      {onShift ? (
        <span>
          On shift<span className="hidden sm:inline"> · {startedAt ? formatElapsed(startedAt, nowMs) : ""}</span>
        </span>
      ) : (
        "Start shift"
      )}
    </button>
  );
}

/** Bell with a count of my tables that need me; opens the list. */
export function AttentionBell() {
  const { attention } = useWaiter();
  const count = attention.length;
  const Icon = count ? BellRing : Bell;
  return (
    <Popover>
      <PopoverTrigger asChild>
        <button
          type="button"
          aria-label={count ? `${count} table${count === 1 ? " needs" : "s need"} you` : "No tables need you"}
          className="relative grid size-10 place-items-center rounded-full transition hover:bg-accent"
        >
          <Icon className={cn("size-5", count > 0 && "text-primary")} aria-hidden />
          {count > 0 && (
            <span className="absolute -right-0.5 -top-0.5 grid min-w-5 place-items-center rounded-full bg-destructive px-1 text-[11px] font-bold text-white tabular-nums ring-2 ring-background">
              {count}
            </span>
          )}
        </button>
      </PopoverTrigger>
      <PopoverContent align="end" className="w-72 p-2">
        {count === 0 ? (
          <p className="px-2 py-3 text-sm text-muted-foreground">All caught up — nothing needs you right now.</p>
        ) : (
          <ul className="space-y-1">
            {attention.map((table) => (
              <li key={table.id}>
                <Link
                  href={`/waiter/tables?table=${table.id}`}
                  className="flex items-center justify-between gap-3 rounded-lg px-2 py-2.5 hover:bg-accent"
                >
                  <span className="font-semibold">{table.label}</span>
                  <span className="text-sm text-muted-foreground">
                    {isCalling(table) ? "Calling you" : TABLE_STATUS_META[table.status].label}
                  </span>
                </Link>
              </li>
            ))}
          </ul>
        )}
      </PopoverContent>
    </Popover>
  );
}

const TABS: Array<{ href: string; label: string; icon: LucideIcon }> = [
  { href: "/waiter/tables", label: "Tables", icon: LayoutGrid },
  { href: "/waiter/order/new", label: "New order", icon: CirclePlus },
  { href: "/waiter/earnings", label: "Earnings", icon: Coins },
];

/** Phone bottom bar: every waiter action within thumb reach. */
export function WaiterTabBar() {
  const pathname = usePathname();
  const { attention } = useWaiter();
  return (
    <nav
      aria-label="Waiter"
      className="fixed inset-x-0 bottom-0 z-40 border-t bg-background/95 pb-[env(safe-area-inset-bottom)] backdrop-blur sm:hidden"
    >
      <ul className="grid grid-cols-3">
        {TABS.map(({ href, label, icon: Icon }) => {
          const active = pathname.startsWith(href);
          return (
            <li key={href}>
              <Link
                href={href}
                aria-current={active ? "page" : undefined}
                className={cn(
                  "relative flex h-16 flex-col items-center justify-center gap-1 text-xs font-semibold",
                  active ? "text-primary" : "text-muted-foreground",
                )}
              >
                <Icon className="size-6" aria-hidden />
                {label}
                {href === "/waiter/tables" && attention.length > 0 && (
                  <span className="absolute right-[calc(50%-1.6rem)] top-2 grid min-w-5 place-items-center rounded-full bg-destructive px-1 text-[11px] font-bold text-white tabular-nums">
                    {attention.length}
                  </span>
                )}
              </Link>
            </li>
          );
        })}
      </ul>
    </nav>
  );
}
