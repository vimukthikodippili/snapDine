"use client";

import { OrderStatus } from "@snapdine/types";
import { Button, Logo, Skeleton, cn } from "@snapdine/ui";
import { ReceiptText, ScanLine, ShoppingBag, UtensilsCrossed, WifiOff } from "lucide-react";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { useEffect, useState } from "react";
import { loadGuestSession, type StoredGuestSession } from "@/lib/guest-session";
import { GuestProvider, useGuest } from "@/lib/guest/guest-context";
import { useGuestOrders } from "@/lib/guest/use-guest-api";
import { RealtimeProvider, useRealtime } from "@/lib/realtime/realtime-provider";
import { CallWaiterButton } from "./call-waiter";
import { InstallPrompt } from "./install-prompt";
import { RestaurantUnavailable } from "./restaurant-unavailable";
import { ServiceWorkerRegister } from "./sw-register";

function ShellSkeleton() {
  return (
    <div className="mx-auto max-w-2xl space-y-4 p-4" aria-busy aria-label="Loading">
      <Skeleton className="h-14 w-full rounded-2xl" />
      <Skeleton className="h-10 w-2/3" />
      {Array.from({ length: 4 }).map((_, i) => (
        <Skeleton key={i} className="h-28 w-full rounded-2xl" />
      ))}
    </div>
  );
}

/** Online/offline from the browser and the live connection. */
function useOnline() {
  const [online, setOnline] = useState(true);
  useEffect(() => {
    const sync = () => setOnline(navigator.onLine);
    sync();
    window.addEventListener("online", sync);
    window.addEventListener("offline", sync);
    return () => {
      window.removeEventListener("online", sync);
      window.removeEventListener("offline", sync);
    };
  }, []);
  return online;
}

export function OfflineBanner() {
  const online = useOnline();
  const { status } = useRealtime();
  if (online && status !== "offline") return null;
  return (
    <div
      role="status"
      className="sticky top-14 z-30 flex items-center justify-center gap-2 bg-foreground px-4 py-2 text-sm font-medium text-background"
    >
      <WifiOff className="size-4" aria-hidden />
      {online ? "Reconnecting — live updates are paused." : "You’re offline — you can browse; ordering resumes when you reconnect."}
    </div>
  );
}

function SessionEnded({ qrToken }: { qrToken: string }) {
  return (
    <div className="mx-auto flex min-h-dvh max-w-sm flex-col items-center justify-center gap-6 px-6 text-center">
      <div className="grid size-16 place-items-center rounded-2xl bg-primary/10 text-primary">
        <ScanLine className="size-8" aria-hidden />
      </div>
      <div className="space-y-2">
        <h1 className="text-2xl font-bold">Thanks for visiting!</h1>
        <p className="text-muted-foreground">
          Your table session has ended. Ask staff to rescan your table — or scan the QR code again to start a new order.
        </p>
      </div>
      <Button asChild size="lg" className="w-full">
        <Link href={`/order/${encodeURIComponent(qrToken)}`}>Scan again</Link>
      </Button>
    </div>
  );
}

const ACTIVE: OrderStatus[] = [OrderStatus.PLACED, OrderStatus.ACCEPTED, OrderStatus.PREPARING, OrderStatus.READY];

function BottomNav() {
  const { base } = useGuest();
  const pathname = usePathname();
  const orders = useGuestOrders();
  const active = orders.data?.orders.filter((o) => ACTIVE.includes(o.status)).length ?? 0;
  const tabs = [
    { href: `${base}/menu`, label: "Menu", icon: UtensilsCrossed, badge: 0 },
    { href: `${base}/status`, label: "Orders", icon: ShoppingBag, badge: active },
    { href: `${base}/checkout`, label: "Bill", icon: ReceiptText, badge: 0 },
  ];
  return (
    <nav
      aria-label="Guest"
      className="fixed inset-x-0 bottom-0 z-40 border-t bg-background/95 pb-[env(safe-area-inset-bottom)] backdrop-blur"
    >
      <ul className="mx-auto grid max-w-2xl grid-cols-3">
        {tabs.map(({ href, label, icon: Icon, badge }) => {
          const current = pathname.startsWith(href);
          return (
            <li key={href}>
              <Link
                href={href}
                aria-current={current ? "page" : undefined}
                className={cn(
                  "relative flex h-16 flex-col items-center justify-center gap-1 text-xs font-semibold transition-colors",
                  current ? "text-primary" : "text-muted-foreground",
                )}
              >
                <Icon className="size-6" aria-hidden />
                {label}
                {badge > 0 && (
                  <span className="absolute right-[calc(50%-1.6rem)] top-2 grid min-w-5 place-items-center rounded-full bg-primary px-1 text-[11px] font-bold text-primary-foreground tabular-nums">
                    {badge}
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

function Frame({ children }: { children: React.ReactNode }) {
  const { session, sessionEnded, unavailable } = useGuest();
  if (sessionEnded) return <SessionEnded qrToken={session.qrToken} />;
  if (unavailable) {
    return (
      <main className="mx-auto flex min-h-dvh max-w-md items-center px-5">
        <RestaurantUnavailable restaurantName={session.restaurant.name} />
      </main>
    );
  }
  return (
    <div className="min-h-dvh bg-background">
      <header className="sticky top-0 z-30 border-b bg-background/90 backdrop-blur">
        <div className="mx-auto flex h-14 max-w-2xl items-center justify-between gap-3 px-4">
          <div className="flex min-w-0 items-center gap-2.5">
            {session.restaurant.logoUrl ? (
              // eslint-disable-next-line @next/next/no-img-element -- restaurant-hosted logo
              <img src={session.restaurant.logoUrl} alt="" className="size-8 shrink-0 rounded-lg object-cover" />
            ) : (
              <Logo showText={false} />
            )}
            <p className="truncate font-bold">{session.restaurant.name}</p>
          </div>
          <span className="inline-flex shrink-0 items-center gap-1.5 rounded-full bg-primary/10 px-3 py-1 text-sm font-semibold text-primary">
            <UtensilsCrossed className="size-3.5" aria-hidden />
            Table {session.table.label}
          </span>
        </div>
      </header>
      <OfflineBanner />
      <main className="mx-auto max-w-2xl px-4 pb-44 pt-4">{children}</main>
      <InstallPrompt />
      <ServiceWorkerRegister />
      <CallWaiterButton />
      <BottomNav />
    </div>
  );
}

/**
 * Everything behind a table QR scan: the guest session (rescanning
 * automatically when it's missing), one live socket for the table, and the
 * app chrome — header, bottom tabs, call-waiter button.
 */
export function GuestShell({ qrToken, children }: { qrToken: string; children: React.ReactNode }) {
  const router = useRouter();
  const [session, setSession] = useState<StoredGuestSession | null | undefined>();

  useEffect(() => {
    const stored = loadGuestSession();
    setSession(stored && stored.qrToken === qrToken ? stored : null);
  }, [qrToken]);

  useEffect(() => {
    // No session for this table (new phone, expired, other table): the QR
    // in the URL is all we need to scan again.
    if (session === null) router.replace(`/order/${encodeURIComponent(qrToken)}`);
  }, [session, qrToken, router]);

  if (!session) return <ShellSkeleton />;
  return (
    <RealtimeProvider getToken={async () => session.accessToken} enabled>
      <GuestProvider session={session}>
        <Frame>{children}</Frame>
      </GuestProvider>
    </RealtimeProvider>
  );
}
