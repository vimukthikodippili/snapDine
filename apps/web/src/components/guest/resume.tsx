"use client";

import { Logo, Skeleton } from "@snapdine/ui";
import { useQuery } from "@tanstack/react-query";
import { ScanLine } from "lucide-react";
import { useRouter } from "next/navigation";
import { useEffect, useState } from "react";
import { MenuBrowser } from "@/components/menu/menu-browser";
import { ServiceWorkerRegister } from "./sw-register";
import { apiFetch } from "@/lib/api-client";
import { loadGuestSession, loadLastRestaurant, type LastRestaurant } from "@/lib/guest-session";
import { publicMenuKey, type PublicMenu } from "@/lib/menu/public-menu";

// The installed app's start page (and the old /menu route). Mid-meal it
// jumps straight back into the table's session; otherwise it explains that
// ordering needs a table scan — and lets returning guests browse the last
// restaurant's menu while they wait.
export function Resume() {
  const router = useRouter();
  const [last, setLast] = useState<LastRestaurant | null | undefined>();

  useEffect(() => {
    const session = loadGuestSession();
    if (session) {
      router.replace(`/order/${encodeURIComponent(session.qrToken)}/menu`);
      return;
    }
    setLast(loadLastRestaurant());
  }, [router]);

  const menu = useQuery({
    queryKey: publicMenuKey(last?.id),
    queryFn: () => apiFetch<PublicMenu>(`/public/restaurants/${last!.id}/menu`),
    enabled: !!last,
  });

  if (last === undefined) {
    return (
      <div className="mx-auto max-w-2xl space-y-4 p-4" aria-busy aria-label="Loading">
        <Skeleton className="h-40 w-full rounded-3xl" />
      </div>
    );
  }

  return (
    <div className="min-h-dvh bg-background">
      <header className="flex h-14 items-center justify-center border-b">
        <Logo />
      </header>
      <ServiceWorkerRegister />
      <main className="mx-auto max-w-2xl space-y-6 px-4 py-6">
        <section className="flex items-center gap-4 rounded-3xl bg-primary/10 p-5">
          <span className="grid size-14 shrink-0 place-items-center rounded-2xl bg-primary text-primary-foreground">
            <ScanLine className="size-7" aria-hidden />
          </span>
          <div>
            <h1 className="text-lg font-bold">Scan the QR on your table to order</h1>
            <p className="text-sm text-muted-foreground">
              Each table has its own code — it connects your order to the right table and waiter.
            </p>
          </div>
        </section>

        {last && (
          <section className="space-y-3">
            <h2 className="text-xl font-bold">{last.name} · menu</h2>
            {menu.isPending && <Skeleton className="h-64 w-full rounded-2xl" />}
            {menu.data && menu.data.categories.length > 0 && (
              <MenuBrowser menu={menu.data} variant="guest" stickyClassName="top-0" stickyOffset={0} />
            )}
          </section>
        )}
      </main>
    </div>
  );
}
