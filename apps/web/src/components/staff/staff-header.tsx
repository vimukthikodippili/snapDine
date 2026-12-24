"use client";

import type { AuthUserProfile } from "@snapdine/types";
import {
  Button,
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
  Logo,
  cn,
} from "@snapdine/ui";
import { History, LogOut } from "lucide-react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { ThemeToggle } from "@/components/theme-toggle";
import type { RealtimeStatus } from "@/lib/realtime/realtime-provider";
import { homeFor, isActive, navFor, roleLabel, type NavItem } from "./staff-nav";

function LiveIndicator({ status }: { status: RealtimeStatus }) {
  const live = status === "live";
  return (
    <span
      role="status"
      className={cn(
        "inline-flex items-center gap-1.5 rounded-full px-2.5 py-1 text-xs font-semibold",
        live
          ? "bg-tone-success-subtle text-tone-success-foreground"
          : "bg-tone-warning-subtle text-tone-warning-foreground",
      )}
      title={live ? "Receiving live updates" : "Reconnecting — the floor may be out of date"}
    >
      <span className="relative flex size-2">
        {live && (
          <span className="absolute inline-flex size-full animate-ping rounded-full bg-tone-success opacity-60 motion-reduce:hidden" />
        )}
        <span
          className={cn(
            "relative inline-flex size-2 rounded-full",
            live ? "bg-tone-success" : "bg-tone-warning",
          )}
        />
      </span>
      <span className="hidden sm:inline">
        {live ? "Live" : status === "connecting" ? "Connecting…" : "Reconnecting…"}
      </span>
    </span>
  );
}

export function StaffHeader({
  user,
  realtime,
  onLogout,
  actions,
  phoneTabBar,
  nav: navOverride,
}: {
  user: AuthUserProfile;
  realtime: RealtimeStatus;
  onLogout: () => void;
  /** Role-specific controls beside the live indicator (waiter: shift, alerts). */
  actions?: React.ReactNode;
  /** True when a bottom tab bar carries the navigation on phones. */
  phoneTabBar?: boolean;
  /** Replaces the role's default links (the register's own bar). */
  nav?: NavItem[];
}) {
  const pathname = usePathname();
  const nav = navOverride ?? navFor(user);
  const name = [user.firstName, user.lastName].filter(Boolean).join(" ") || user.email;
  const initials = (user.firstName?.[0] ?? user.email[0]).toUpperCase();

  return (
    <header className="sticky top-0 z-40 border-b bg-background/85 backdrop-blur supports-[backdrop-filter]:bg-background/70">
      <div className="container flex h-16 items-center gap-4">
        <Link href={homeFor(user)} aria-label="SnapDine home" className="shrink-0">
          <Logo showText={false} className="sm:hidden" />
          <Logo className="hidden sm:inline-flex" />
        </Link>

        <nav
          aria-label="Main"
          className={cn(
            "scrollbar-none flex flex-1 items-center gap-1 overflow-x-auto",
            phoneTabBar && "invisible sm:visible",
          )}
        >
          {nav.map((item) => {
            const { href, label, icon: Icon } = item;
            const active = isActive(item, pathname);
            return (
              <Link
                key={href}
                href={href}
                aria-current={active ? "page" : undefined}
                className={cn(
                  "inline-flex shrink-0 items-center gap-2 rounded-lg px-3 py-2 text-sm font-semibold transition-colors",
                  active
                    ? "bg-primary/10 text-primary"
                    : "text-muted-foreground hover:bg-accent hover:text-foreground",
                )}
              >
                <Icon className="size-4" aria-hidden />
                {label}
              </Link>
            );
          })}
        </nav>

        <div className="flex shrink-0 items-center gap-1.5">
          {actions}
          <LiveIndicator status={realtime} />
          <ThemeToggle />
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <Button variant="ghost" className="gap-2 px-1.5" aria-label="Account menu">
                <span className="flex size-8 items-center justify-center rounded-full bg-primary/10 text-sm font-bold text-primary">
                  {initials}
                </span>
                <span className="hidden text-left lg:block">
                  <span className="block text-sm font-semibold leading-tight">{name}</span>
                  <span className="block text-xs font-normal text-muted-foreground">
                    {roleLabel(user)}
                  </span>
                </span>
              </Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end" className="w-56">
              <DropdownMenuLabel className="font-normal">
                <p className="truncate font-semibold">{name}</p>
                <p className="truncate text-xs text-muted-foreground">
                  {roleLabel(user)} · {user.email}
                </p>
              </DropdownMenuLabel>
              <DropdownMenuSeparator />
              {user.role !== "SUPER_ADMIN" && (
                <DropdownMenuItem asChild>
                  <Link href="/me/activity">
                    <History /> My activity
                  </Link>
                </DropdownMenuItem>
              )}
              <DropdownMenuItem onSelect={onLogout}>
                <LogOut /> Sign out
              </DropdownMenuItem>
            </DropdownMenuContent>
          </DropdownMenu>
        </div>
      </div>
    </header>
  );
}
