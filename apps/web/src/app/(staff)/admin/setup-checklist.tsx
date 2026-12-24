"use client";

import { Button, Card, cn } from "@snapdine/ui";
import { CheckCircle2, Circle, X } from "lucide-react";
import Link from "next/link";
import { useEffect, useState } from "react";
import { useMyRestaurant } from "@/components/staff/admin-sidebar";
import { allItems, useAdminMenu } from "@/lib/menu/use-admin-menu";
import { useStaffOverview } from "@/lib/staff/use-staff";
import { useLiveFloor } from "@/lib/tables/use-live-floor";

const DISMISS_KEY = "snapdine.setup-dismissed";

// First-run guidance: the things a restaurant needs before guests can
// order. Each step completes itself from real data; it disappears when all
// are done (or the owner dismisses it).
export function SetupChecklist() {
  const restaurant = useMyRestaurant();
  const menu = useAdminMenu();
  const { tables, floor } = useLiveFloor();
  const staff = useStaffOverview();
  const [dismissed, setDismissed] = useState(true);

  useEffect(() => {
    try {
      setDismissed(localStorage.getItem(DISMISS_KEY) === "1");
    } catch {
      setDismissed(false);
    }
  }, []);

  const loading = restaurant.isPending || menu.isPending || floor.isPending || staff.isPending;
  if (loading || dismissed) return null;

  const steps = [
    {
      done: !!menu.data && allItems(menu.data).length > 0,
      title: "Build your menu",
      description: "Add dishes with photos and prices.",
      href: "/admin/menu",
      cta: "Open menu",
    },
    {
      done: tables.length > 0,
      title: "Add tables & print QR codes",
      description: "Each table gets a code guests scan to order.",
      href: "/admin/tables?view=manage",
      cta: "Add tables",
    },
    {
      done: (staff.data?.members.length ?? 0) + (staff.data?.invites.length ?? 0) > 1,
      title: "Invite your team",
      description: "Waiters and kitchen staff get their own views.",
      href: "/admin/staff",
      cta: "Invite staff",
    },
    {
      done: !!restaurant.data?.logoKey || !!restaurant.data?.description,
      title: "Complete your profile",
      description: "Logo, description and opening hours for guests.",
      href: "/admin/settings",
      cta: "Open settings",
    },
    {
      done: !!restaurant.data?.marketplaceReadiness?.hasLocation && !!restaurant.data?.coverKey,
      title: "Get found on the marketplace",
      description: "Drop a map pin and add a cover photo for your public page.",
      href: "/admin/settings",
      cta: "Set up",
    },
  ];
  const completed = steps.filter((s) => s.done).length;
  if (completed === steps.length) return null;

  return (
    <Card className="overflow-hidden">
      <div className="flex items-start justify-between gap-4 p-5 pb-3">
        <div>
          <h2 className="text-lg font-semibold">Get ready for your first guests</h2>
          <p className="text-sm text-muted-foreground">
            {completed} of {steps.length} done
          </p>
        </div>
        <Button
          variant="ghost"
          size="icon"
          aria-label="Hide setup guide"
          onClick={() => {
            setDismissed(true);
            try {
              localStorage.setItem(DISMISS_KEY, "1");
            } catch {
              /* ignore */
            }
          }}
        >
          <X />
        </Button>
      </div>
      <div className="mx-5 h-1.5 overflow-hidden rounded-full bg-muted" role="progressbar" aria-valuenow={completed} aria-valuemin={0} aria-valuemax={steps.length} aria-label="Setup progress">
        <div className="h-full rounded-full bg-tone-success transition-[width]" style={{ width: `${(completed / steps.length) * 100}%` }} />
      </div>
      <ol className="grid gap-px bg-border sm:grid-cols-2 xl:grid-cols-4 mt-4 border-t">
        {steps.map((step) => (
          <li key={step.title} className="flex flex-col gap-2 bg-card p-5">
            <span className="flex items-center gap-2 font-semibold">
              {step.done ? (
                <CheckCircle2 className="size-5 shrink-0 text-tone-success" aria-label="Done" />
              ) : (
                <Circle className="size-5 shrink-0 text-muted-foreground" aria-label="To do" />
              )}
              <span className={cn(step.done && "text-muted-foreground line-through")}>{step.title}</span>
            </span>
            <p className="text-sm text-muted-foreground">{step.description}</p>
            {!step.done && (
              <Button asChild variant="outline" size="sm" className="mt-auto self-start">
                <Link href={step.href}>{step.cta}</Link>
              </Button>
            )}
          </li>
        ))}
      </ol>
    </Card>
  );
}
