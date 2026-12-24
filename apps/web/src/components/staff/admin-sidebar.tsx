"use client";

import type { AuthUserProfile, RestaurantSettings } from "@snapdine/types";
import {
  Button,
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
  Logo,
  Sheet,
  SheetContent,
  SheetTitle,
  cn,
} from "@snapdine/ui";
import { useQuery } from "@tanstack/react-query";
import { ChevronsLeft, ChevronsRight, History, LogOut, Menu as MenuIcon } from "lucide-react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { useEffect, useState } from "react";
import { ThemeToggle } from "@/components/theme-toggle";
import { useAuth } from "@/lib/auth/auth-context";
import type { RealtimeStatus } from "@/lib/realtime/realtime-provider";
import { NotificationBell } from "./notification-bell";
import { ADMIN_NAV, featureOn, isActive, roleLabel } from "./staff-nav";

export const RESTAURANT_KEY = ["my-restaurant"] as const;

export function useMyRestaurant() {
  const { authFetch } = useAuth();
  return useQuery({
    queryKey: RESTAURANT_KEY,
    queryFn: () => authFetch<RestaurantSettings>("/admin/restaurant"),
    staleTime: 5 * 60_000,
  });
}

const COLLAPSE_KEY = "snapdine.sidebar-collapsed";

function LiveDot({ status, collapsed }: { status: RealtimeStatus; collapsed: boolean }) {
  const live = status === "live";
  return (
    <span
      role="status"
      title={live ? "Receiving live updates" : "Reconnecting — data may be out of date"}
      className={cn(
        "inline-flex items-center gap-2 rounded-lg px-2.5 py-1.5 text-xs font-semibold",
        live ? "text-tone-success-foreground" : "text-tone-warning-foreground",
      )}
    >
      <span className={cn("size-2 shrink-0 rounded-full", live ? "bg-tone-success" : "bg-tone-warning animate-pulse")} />
      {!collapsed && (live ? "Live" : status === "connecting" ? "Connecting…" : "Reconnecting…")}
    </span>
  );
}

function RestaurantBadge({ collapsed }: { collapsed: boolean }) {
  const restaurant = useMyRestaurant();
  const data = restaurant.data;
  const initial = data?.name?.[0]?.toUpperCase() ?? "S";
  return (
    <Link href="/admin" className="flex min-w-0 items-center gap-3 rounded-xl p-1.5 hover:bg-accent" aria-label="Dashboard">
      <span className="flex size-9 shrink-0 items-center justify-center overflow-hidden rounded-lg bg-primary text-sm font-bold text-primary-foreground">
        {data?.logoUrl ? (
          // eslint-disable-next-line @next/next/no-img-element -- storage URL
          <img src={data.logoUrl} alt="" className="size-full object-cover" />
        ) : (
          initial
        )}
      </span>
      {!collapsed && (
        <span className="min-w-0">
          <span className="block truncate text-sm font-bold">{data?.name ?? "Your restaurant"}</span>
          <span className="block truncate text-xs text-muted-foreground">SnapDine admin</span>
        </span>
      )}
    </Link>
  );
}

function NavLinks({ collapsed, onNavigate }: { collapsed: boolean; onNavigate?: () => void }) {
  const pathname = usePathname();
  const { user } = useAuth();
  const restaurant = useMyRestaurant();
  return (
    <nav aria-label="Admin" className="flex-1 space-y-6 overflow-y-auto px-3 py-2">
      {ADMIN_NAV.map((group) => (
        <div key={group.label} className="space-y-1">
          {!collapsed && (
            <p className="px-3 pb-1 text-[11px] font-semibold uppercase tracking-wider text-muted-foreground">
              {group.label}
            </p>
          )}
          {group.items
            .filter((item) => (!item.ownerOnly || user?.isOwner) && featureOn(item, restaurant.data))
            .map((item) => {
            const active = isActive(item, pathname);
            const Icon = item.icon;
            return (
              <Link
                key={item.href}
                href={item.href}
                onClick={onNavigate}
                aria-current={active ? "page" : undefined}
                title={collapsed ? item.label : undefined}
                className={cn(
                  "flex items-center gap-3 rounded-lg px-3 py-2.5 text-sm font-semibold transition-colors",
                  collapsed && "justify-center px-0",
                  active
                    ? "bg-primary/10 text-primary"
                    : "text-muted-foreground hover:bg-accent hover:text-foreground",
                )}
              >
                <Icon className="size-[18px] shrink-0" aria-hidden />
                {!collapsed && item.label}
              </Link>
            );
          })}
        </div>
      ))}
    </nav>
  );
}

function AccountMenu({ user, collapsed, onLogout }: { user: AuthUserProfile; collapsed: boolean; onLogout: () => void }) {
  const name = [user.firstName, user.lastName].filter(Boolean).join(" ") || user.email;
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button variant="ghost" className={cn("h-auto w-full justify-start gap-3 px-2 py-2", collapsed && "justify-center")} aria-label="Account menu">
          <span className="flex size-8 shrink-0 items-center justify-center rounded-full bg-primary/10 text-sm font-bold text-primary">
            {(user.firstName?.[0] ?? user.email[0]).toUpperCase()}
          </span>
          {!collapsed && (
            <span className="min-w-0 text-left">
              <span className="block truncate text-sm font-semibold">{name}</span>
              <span className="block text-xs font-normal text-muted-foreground">{roleLabel(user)}</span>
            </span>
          )}
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="start" side="top" className="w-56">
        <DropdownMenuLabel className="font-normal">
          <p className="truncate font-semibold">{name}</p>
          <p className="truncate text-xs text-muted-foreground">{user.email}</p>
        </DropdownMenuLabel>
        <DropdownMenuSeparator />
        <DropdownMenuItem asChild>
          <Link href="/me/activity">
            <History /> My activity
          </Link>
        </DropdownMenuItem>
        <DropdownMenuItem onSelect={onLogout}>
          <LogOut /> Sign out
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

export function AdminShell({
  user,
  realtime,
  onLogout,
  children,
}: {
  user: AuthUserProfile;
  realtime: RealtimeStatus;
  onLogout: () => void;
  children: React.ReactNode;
}) {
  const [collapsed, setCollapsed] = useState(false);
  const [mobileOpen, setMobileOpen] = useState(false);

  useEffect(() => {
    try {
      setCollapsed(localStorage.getItem(COLLAPSE_KEY) === "1");
    } catch {
      /* storage unavailable: default expanded */
    }
  }, []);
  const toggle = () =>
    setCollapsed((prev) => {
      try {
        localStorage.setItem(COLLAPSE_KEY, prev ? "0" : "1");
      } catch {
        /* ignore */
      }
      return !prev;
    });

  const footer = (isCollapsed: boolean) => (
    <div className="space-y-1 border-t p-3">
      <div className={cn("flex items-center", isCollapsed ? "flex-col gap-1" : "justify-between")}>
        <LiveDot status={realtime} collapsed={isCollapsed} />
        <ThemeToggle />
      </div>
      <AccountMenu user={user} collapsed={isCollapsed} onLogout={onLogout} />
    </div>
  );

  return (
    <div
      className="min-h-dvh bg-muted/30"
      // Lets fixed page elements (e.g. save bars) clear the sidebar.
      style={{ "--sidebar-width": collapsed ? "76px" : "16rem" } as React.CSSProperties}
    >
      {/* Desktop sidebar */}
      <aside
        className={cn(
          "fixed inset-y-0 left-0 z-40 hidden flex-col border-r bg-card transition-[width] duration-200 lg:flex",
          collapsed ? "w-[76px]" : "w-64",
        )}
      >
        <div className={cn("flex h-16 items-center gap-1 px-3", collapsed && "justify-center")}>
          <div className="min-w-0 flex-1">
            <RestaurantBadge collapsed={collapsed} />
          </div>
          {!collapsed && <NotificationBell align="start" />}
        </div>
        {collapsed && (
          <div className="flex justify-center pb-1">
            <NotificationBell align="start" />
          </div>
        )}
        <NavLinks collapsed={collapsed} />
        <div className="px-3">
          <Button variant="ghost" size="sm" onClick={toggle} className="w-full text-muted-foreground" aria-label={collapsed ? "Expand sidebar" : "Collapse sidebar"}>
            {collapsed ? <ChevronsRight /> : (<><ChevronsLeft /> Collapse</>)}
          </Button>
        </div>
        {footer(collapsed)}
      </aside>

      {/* Mobile top bar + drawer */}
      <header className="sticky top-0 z-30 flex h-14 items-center justify-between border-b bg-background/85 px-4 backdrop-blur lg:hidden">
        <Button variant="ghost" size="icon" onClick={() => setMobileOpen(true)} aria-label="Open menu">
          <MenuIcon />
        </Button>
        <Logo />
        <div className="flex items-center">
          <LiveDot status={realtime} collapsed />
          <NotificationBell />
        </div>
      </header>
      <Sheet open={mobileOpen} onOpenChange={setMobileOpen}>
        <SheetContent side="left" aria-describedby={undefined}>
          <SheetTitle className="sr-only">Navigation</SheetTitle>
          <div className="flex h-16 items-center px-3">
            <RestaurantBadge collapsed={false} />
          </div>
          <NavLinks collapsed={false} onNavigate={() => setMobileOpen(false)} />
          {footer(false)}
        </SheetContent>
      </Sheet>

      <main className={cn("transition-[padding] duration-200", collapsed ? "lg:pl-[76px]" : "lg:pl-64")}>
        <div className="mx-auto max-w-7xl px-4 py-6 sm:px-6 sm:py-8 lg:px-8">{children}</div>
      </main>
    </div>
  );
}
