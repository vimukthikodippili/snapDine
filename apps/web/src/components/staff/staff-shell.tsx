"use client";

import { Button, ErrorState, Logo, Skeleton } from "@snapdine/ui";
import { ShieldAlert } from "lucide-react";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { useEffect } from "react";
import { useAuth } from "@/lib/auth/auth-context";
import { RealtimeProvider, useRealtime } from "@/lib/realtime/realtime-provider";
import { AttentionBell, ShiftPill, WaiterTabBar } from "@/components/waiter/waiter-chrome";
import { WaiterProvider } from "@/components/waiter/waiter-provider";
import { AdminShell } from "./admin-sidebar";
import { BillingGate } from "./billing-gate";
import { StaffHeader } from "./staff-header";
import { canOpen, homeFor, POS_NAV } from "./staff-nav";

function ShellLoading() {
  return (
    <div className="min-h-dvh" aria-busy aria-label="Loading">
      <div className="flex h-16 items-center border-b px-6">
        <Logo />
      </div>
      <div className="mx-auto max-w-7xl space-y-6 px-6 py-8">
        <Skeleton className="h-9 w-64" />
        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
          {Array.from({ length: 4 }).map((_, i) => (
            <Skeleton key={i} className="h-32 rounded-xl" />
          ))}
        </div>
        <Skeleton className="h-72 w-full rounded-xl" />
      </div>
    </div>
  );
}

function Chrome({ children }: { children: React.ReactNode }) {
  const { user, logout } = useAuth();
  const { status } = useRealtime();
  const router = useRouter();
  const pathname = usePathname();
  if (!user) return null;

  const onLogout = async () => {
    await logout();
    router.replace("/login");
  };

  const content = canOpen(user, pathname) ? (
    <BillingGate user={user} onLogout={onLogout}>
      {children}
    </BillingGate>
  ) : (
    <ErrorState
      tone="warning"
      icon={<ShieldAlert />}
      title="This page isn't available for your role"
      description="Your account doesn't have access here. Head back to your own workspace."
      action={
        <Button asChild>
          <Link href={homeFor(user)}>Go to my workspace</Link>
        </Button>
      }
    />
  );

  // The register is full-screen for everyone who works it (cashiers and
  // admins on the till): a slim bar, the rest of the screen for selling.
  if (pathname.startsWith("/pos")) {
    return (
      <div className="flex min-h-dvh flex-col bg-muted/30">
        <StaffHeader user={user} realtime={status} onLogout={onLogout} nav={POS_NAV} />
        <main className="flex-1 px-3 py-3 sm:px-4">{content}</main>
      </div>
    );
  }
  // Admins run the business from a sidebar app; floor staff get a compact
  // top bar that leaves the screen to the tables.
  if (user.role === "RESTAURANT_ADMIN") {
    return (
      <AdminShell user={user} realtime={status} onLogout={onLogout}>
        {content}
      </AdminShell>
    );
  }
  // Waiters work from their phone: shift + alerts in the header, a bottom
  // tab bar in thumb reach, one live floor shared by every waiter screen.
  if (user.role === "WAITER") {
    return (
      <WaiterProvider>
        <div className="min-h-dvh bg-muted/30">
          <StaffHeader
            user={user}
            realtime={status}
            onLogout={onLogout}
            phoneTabBar
            actions={
              <>
                <ShiftPill />
                <AttentionBell />
              </>
            }
          />
          <main className="container pb-28 pt-5 sm:py-8">{content}</main>
          <WaiterTabBar />
        </div>
      </WaiterProvider>
    );
  }
  return (
    <div className="min-h-dvh bg-muted/30">
      <StaffHeader user={user} realtime={status} onLogout={onLogout} />
      <main className="container py-6 sm:py-8">{content}</main>
    </div>
  );
}

// Everything behind staff sign-in: auth guard, one shared realtime
// connection, role-appropriate chrome.
export function StaffShell({ children }: { children: React.ReactNode }) {
  const { status, user, getAccessToken } = useAuth();
  const router = useRouter();
  const pathname = usePathname();

  useEffect(() => {
    if (status === "anonymous") {
      router.replace(`/login?next=${encodeURIComponent(pathname)}`);
    }
  }, [status, router, pathname]);

  if (status !== "authenticated" || !user) return <ShellLoading />;

  return (
    <RealtimeProvider getToken={getAccessToken} enabled={!!user.restaurantId}>
      <Chrome>{children}</Chrome>
    </RealtimeProvider>
  );
}
