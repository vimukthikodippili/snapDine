"use client";

import { BillingActorType, type SuperAdminRestaurantRow } from "@snapdine/types";
import {
  Badge,
  Button,
  ErrorState,
  Sheet,
  SheetBody,
  SheetContent,
  SheetDescription,
  SheetHeader,
  SheetTitle,
  Skeleton,
  cn,
} from "@snapdine/ui";
import { Bot, CreditCard, Headset, Timer, UserRound } from "lucide-react";
import { errorMessage } from "@/lib/api-client";
import { STATUS_META, formatDate, formatPrice } from "@/lib/billing/billing-ui";
import { ACTION_META, actionsFor, describeAction } from "@/lib/super-admin/console";
import { useRestaurantDetail, type SupportAction } from "@/lib/super-admin/use-super-admin";
import { BillingStatusBadge } from "@/components/billing/billing-status-badge";

const ACTOR_ICON = {
  [BillingActorType.SYSTEM]: Timer,
  [BillingActorType.WEBHOOK]: CreditCard,
  [BillingActorType.OWNER]: UserRound,
  [BillingActorType.SUPER_ADMIN]: Headset,
} as const;

function dateTime(iso: string) {
  return new Date(iso).toLocaleString(undefined, { day: "numeric", month: "short", year: "numeric", hour: "numeric", minute: "2-digit" });
}

export function RestaurantDetailSheet({
  id,
  onOpenChange,
  onAction,
}: {
  id: string | null;
  onOpenChange: (open: boolean) => void;
  onAction: (row: SuperAdminRestaurantRow, action: SupportAction) => void;
}) {
  const detail = useRestaurantDetail(id);
  const d = detail.data;

  return (
    <Sheet open={!!id} onOpenChange={onOpenChange}>
      <SheetContent className="sm:w-[36rem]">
        <SheetHeader>
          <SheetTitle className="flex flex-wrap items-center gap-2 pr-8">
            {d?.name ?? "Restaurant"}
            {d && <BillingStatusBadge status={d.status} />}
          </SheetTitle>
          <SheetDescription>{d ? `${d.city} · ${d.ownerEmail ?? "no owner email"} · /${d.slug}` : "Loading…"}</SheetDescription>
        </SheetHeader>
        <SheetBody className="space-y-6">
          {detail.isPending && id ? (
            <div className="space-y-3" aria-busy aria-label="Loading restaurant">
              <Skeleton className="h-24 w-full rounded-xl" />
              <Skeleton className="h-48 w-full rounded-xl" />
            </div>
          ) : detail.isError ? (
            <ErrorState
              title="Couldn’t load this restaurant"
              description={errorMessage(detail.error)}
              action={<Button onClick={() => detail.refetch()}>Try again</Button>}
            />
          ) : d ? (
            <>
              <dl className="grid grid-cols-2 gap-3 rounded-xl border p-4 text-sm">
                <Fact label="Plan" value={`${d.plan.name}${d.interval ? ` · ${d.interval.toLowerCase()}` : ""}`} />
                <Fact label="MRR" value={formatPrice(d.mrr, "INR")} />
                <Fact label="Trial ends" value={formatDate(d.trialEndsAt)} />
                <Fact label="Period ends" value={formatDate(d.currentPeriodEnd)} />
                <Fact label="Grace ends" value={formatDate(d.graceEndsAt)} />
                <Fact label="Renewal" value={d.billingSubscriptionId ? (d.cancelAtPeriodEnd ? "Cancels at period end" : "Auto-renews") : "No subscription"} />
                <Fact label="Tables" value={`${d.usage.tables.used} of ${d.usage.tables.max}`} warn={d.usage.tables.used > d.usage.tables.max} />
                <Fact label="Team" value={`${d.usage.staff.used} of ${d.usage.staff.max}`} warn={d.usage.staff.used > d.usage.staff.max} />
              </dl>

              <div className="flex flex-wrap gap-2">
                {actionsFor(d.status).map((a) => (
                  <Button
                    key={a}
                    size="sm"
                    variant={ACTION_META[a].destructive ? "destructive" : "outline"}
                    onClick={() => onAction(d, a)}
                  >
                    {ACTION_META[a].label}
                  </Button>
                ))}
              </div>

              <section aria-labelledby="audit-title" className="space-y-3">
                <h3 id="audit-title" className="text-sm font-semibold">
                  Billing history
                </h3>
                {d.events.length === 0 ? (
                  <p className="text-sm text-muted-foreground">No billing events yet.</p>
                ) : (
                  <ol className="relative space-y-4 border-l pl-6">
                    {d.events.map((e) => {
                      const Icon = ACTOR_ICON[e.actorType] ?? Bot;
                      return (
                        <li key={e.id} className="relative">
                          <span className="absolute -left-[35px] flex size-6 items-center justify-center rounded-full border bg-card">
                            <Icon className="size-3.5 text-muted-foreground" aria-hidden />
                          </span>
                          <p className="text-sm font-medium">{describeAction(e.action)}</p>
                          {e.fromStatus !== e.toStatus && e.toStatus && (
                            <p className="text-xs text-muted-foreground">
                              {e.fromStatus ? STATUS_META[e.fromStatus].label : "—"} → {STATUS_META[e.toStatus].label}
                            </p>
                          )}
                          {e.reason && <p className="mt-1 rounded-md bg-muted/60 px-2 py-1 text-sm">“{e.reason}”</p>}
                          <p className="mt-1 text-xs text-muted-foreground">
                            {dateTime(e.createdAt)}
                            {e.actorName ? ` · ${e.actorName}` : ""}
                          </p>
                        </li>
                      );
                    })}
                  </ol>
                )}
              </section>

              <section aria-labelledby="invoices-title" className="space-y-3">
                <h3 id="invoices-title" className="text-sm font-semibold">
                  Invoices
                </h3>
                {d.invoices.length === 0 ? (
                  <p className="text-sm text-muted-foreground">No invoices yet.</p>
                ) : (
                  <ul className="divide-y rounded-xl border">
                    {d.invoices.map((inv) => (
                      <li key={inv.id} className="flex items-center justify-between gap-3 px-4 py-2.5 text-sm">
                        <div>
                          <p className="font-mono text-xs">{inv.number ?? "—"}</p>
                          <p className="text-xs text-muted-foreground">{formatDate(inv.paidAt ?? inv.createdAt)}</p>
                        </div>
                        <div className="flex items-center gap-3">
                          <span className="font-medium tabular-nums">{formatPrice(inv.amount, inv.currency)}</span>
                          <Badge variant={inv.status === "PAID" ? "success" : inv.status === "FAILED" ? "danger" : "warning"}>
                            {inv.status.charAt(0) + inv.status.slice(1).toLowerCase()}
                          </Badge>
                        </div>
                      </li>
                    ))}
                  </ul>
                )}
              </section>
            </>
          ) : null}
        </SheetBody>
      </SheetContent>
    </Sheet>
  );
}

function Fact({ label, value, warn }: { label: string; value: string; warn?: boolean }) {
  return (
    <div>
      <dt className="text-xs text-muted-foreground">{label}</dt>
      <dd className={cn("font-medium", warn && "text-tone-danger")}>{value}</dd>
    </div>
  );
}
