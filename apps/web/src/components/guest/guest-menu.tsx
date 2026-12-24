"use client";

import { Button, EmptyState, ErrorState, Skeleton } from "@snapdine/ui";
import { ShoppingBag, Soup, WifiOff } from "lucide-react";
import Link from "next/link";
import { useEffect } from "react";
import { isRestaurantUnavailable } from "./restaurant-unavailable";
import { MenuBrowser } from "@/components/menu/menu-browser";
import { ApiError } from "@/lib/api-client";
import { useGuest } from "@/lib/guest/guest-context";
import { cartTotals } from "@/lib/menu/cart";
import { useLiveMenu } from "@/lib/menu/use-staff-menu";
import { formatMinor } from "@/lib/money";

function MenuSkeleton() {
  return (
    <div className="space-y-4" aria-busy aria-label="Loading menu">
      <Skeleton className="h-11 w-full rounded-full" />
      <Skeleton className="h-8 w-40" />
      {Array.from({ length: 4 }).map((_, i) => (
        <Skeleton key={i} className="h-32 w-full rounded-2xl" />
      ))}
    </div>
  );
}

/** Sticky "View cart" bar — above the tabs, always in thumb reach. */
export function CartBar() {
  const { cart, base } = useGuest();
  const { items, totalMinor } = cartTotals(cart);
  if (!items) return null;
  return (
    <div className="fixed inset-x-0 bottom-[calc(4rem+env(safe-area-inset-bottom))] z-30 px-4 pb-3">
      <Link
        href={`${base}/cart`}
        className="mx-auto flex h-14 max-w-xl items-center justify-between gap-3 rounded-2xl bg-primary px-5 text-primary-foreground shadow-lg transition active:scale-[0.99] motion-safe:animate-fade-in-up"
      >
        <span className="flex items-center gap-2 font-semibold">
          <span className="grid size-7 place-items-center rounded-full bg-white/20 text-sm font-bold tabular-nums">
            {items}
          </span>
          View cart
        </span>
        <span className="flex items-center gap-2 font-bold tabular-nums">
          {formatMinor(totalMinor)}
          <ShoppingBag className="size-5" aria-hidden />
        </span>
      </Link>
    </div>
  );
}

export function GuestMenu() {
  const { session, cart, setCart, markUnavailable } = useGuest();
  const menu = useLiveMenu(session.restaurant.id);
  const menuUnavailable = menu.error instanceof ApiError && isRestaurantUnavailable(menu.error.code);
  useEffect(() => {
    if (menuUnavailable) markUnavailable();
  }, [menuUnavailable, markUnavailable]);

  return (
    <div className="space-y-4">
      <div>
        <h1 className="text-2xl font-bold tracking-tight">What would you like?</h1>
        <p className="text-sm text-muted-foreground">Tap a dish for details, or + to add it straight away.</p>
      </div>

      {menu.isPending && <MenuSkeleton />}
      {menu.isError && !menu.data && (
        <ErrorState
          icon={<WifiOff />}
          title="We couldn’t load the menu"
          description="Check your connection and try again."
          action={<Button onClick={() => menu.refetch()}>Try again</Button>}
        />
      )}
      {menu.data?.categories.length === 0 && (
        <EmptyState
          icon={<Soup />}
          title="The menu is being prepared"
          description="Nothing is available to order just yet — please check back in a moment or ask a member of staff."
        />
      )}
      {menu.data && menu.data.categories.length > 0 && (
        <MenuBrowser
          menu={menu.data}
          variant="guest"
          cart={cart}
          onCartChange={setCart}
          stickyClassName="top-14"
          stickyOffset={56}
        />
      )}
      <CartBar />
    </div>
  );
}
