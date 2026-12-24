"use client";

import type { AuthUserProfile, BillingStatus } from "@snapdine/types";
import { Button, Logo, cn } from "@snapdine/ui";
import { AlertTriangle, Clock, Info, LogOut, PauseCircle } from "lucide-react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { BILLING_HREF, billingBanner, lockCopy } from "@/lib/billing/billing-ui";
import { useBillingStatus } from "@/lib/billing/use-billing";

const BANNER_STYLE = {
  info: "border-primary/20 bg-primary/5 text-foreground",
  warning: "border-tone-warning/30 bg-tone-warning-subtle text-tone-warning-foreground",
  danger: "border-tone-danger/30 bg-tone-danger-subtle text-tone-danger-foreground",
} as const;
const BANNER_ICON = { info: Clock, warning: Info, danger: AlertTriangle } as const;

/**
 * Module 9: wraps every staff screen of a restaurant. While the subscription
 * is good it adds at most a slim banner; once suspended or cancelled it
 * replaces the screen with a calm lock page (owners can still reach Billing
 * to fix it, everyone else is told whom to ask). The API enforces the same
 * rule — this only keeps people from staring at a wall of errors.
 */
export function BillingGate({
  user,
  onLogout,
  children,
}: {
  user: AuthUserProfile;
  onLogout: () => void;
  children: React.ReactNode;
}) {
  const pathname = usePathname();
  const status = useBillingStatus();
  const isOwner = user.role === "RESTAURANT_ADMIN" && user.isOwner;

  // No status yet (or it failed to load): never block on our own hiccup.
  if (!user.restaurantId || !status.data) return <>{children}</>;
  const summary = status.data;

  if (!summary.hasAccess) {
    if (isOwner && pathname.startsWith(BILLING_HREF)) return <>{children}</>;
    return <BillingLockScreen status={summary.status} isOwner={isOwner} onLogout={onLogout} />;
  }

  const banner = billingBanner(summary, isOwner);
  return (
    <>
      {banner && (
        <div
          role={banner.tone === "danger" ? "alert" : "status"}
          className={cn("mb-5 flex flex-col gap-3 rounded-xl border px-4 py-3 sm:flex-row sm:items-center", BANNER_STYLE[banner.tone])}
        >
          <BannerIcon tone={banner.tone} />
          <div className="min-w-0 flex-1">
            <p className="text-sm font-semibold">{banner.title}</p>
            <p className="text-sm opacity-90">{banner.description}</p>
          </div>
          {banner.action && !pathname.startsWith(banner.action.href) && (
            <Button asChild size="sm" variant={banner.tone === "danger" ? "destructive" : "default"} className="shrink-0">
              <Link href={banner.action.href}>{banner.action.label}</Link>
            </Button>
          )}
        </div>
      )}
      {children}
    </>
  );
}

function BannerIcon({ tone }: { tone: keyof typeof BANNER_ICON }) {
  const Icon = BANNER_ICON[tone];
  return <Icon className="hidden size-5 shrink-0 sm:block" aria-hidden />;
}

export function BillingLockScreen({
  status,
  isOwner,
  onLogout,
}: {
  status: BillingStatus;
  isOwner: boolean;
  onLogout: () => void;
}) {
  const copy = lockCopy(status, isOwner);
  return (
    <div className="fixed inset-0 z-50 flex flex-col bg-background">
      <header className="flex h-16 items-center justify-between border-b px-6">
        <Logo />
        <Button variant="ghost" size="sm" onClick={onLogout}>
          <LogOut aria-hidden /> Sign out
        </Button>
      </header>
      <main className="flex flex-1 items-center justify-center p-6">
        <section aria-labelledby="lock-title" className="w-full max-w-md text-center">
          <div className="mx-auto mb-6 flex size-16 items-center justify-center rounded-2xl bg-muted">
            <PauseCircle className="size-8 text-muted-foreground" aria-hidden />
          </div>
          <h1 id="lock-title" className="text-2xl font-bold tracking-tight">
            {copy.title}
          </h1>
          <p className="mt-3 text-muted-foreground">{copy.description}</p>
          {copy.cta ? (
            <Button asChild size="lg" className="mt-8 w-full sm:w-auto">
              <Link href={BILLING_HREF}>{copy.cta}</Link>
            </Button>
          ) : (
            <p className="mt-8 rounded-xl border bg-muted/40 px-4 py-3 text-sm text-muted-foreground">
              Signed in as staff? There’s nothing you need to do — this page unlocks by itself.
            </p>
          )}
        </section>
      </main>
    </div>
  );
}
