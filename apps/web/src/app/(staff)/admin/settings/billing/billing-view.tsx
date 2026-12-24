"use client";

import {
  BILLING_SIMULATIONS,
  BillingInterval,
  BillingInvoiceStatus,
  BillingProvider,
  BillingStatus,
  type BillingOverview,
  type BillingSimulation,
  type PlanView,
} from "@snapdine/types";
import {
  Badge,
  Button,
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
  ConfirmDialog,
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  Tabs,
  TabsList,
  TabsTrigger,
  cn,
  toast,
} from "@snapdine/ui";
import { Check, CreditCard, Download, FileText, FlaskConical, Sparkles } from "lucide-react";
import { useRef, useState } from "react";
import { errorMessage } from "@/lib/api-client";
import { useAuth } from "@/lib/auth/auth-context";
import {
  canChangePlan,
  daysUntil,
  formatDate,
  formatPrice,
  planAction,
  planPrice,
  usagePercent,
  usageTone,
  yearlySavingPercent,
  type PlanAction,
} from "@/lib/billing/billing-ui";
import {
  newBillingKey,
  useCancelSubscription,
  useChangePlan,
  useManagePaymentMethod,
  useSimulateBilling,
  useSubscribe,
  type SubscribeStage,
} from "@/lib/billing/use-billing";
import { BillingStatusBadge } from "@/components/billing/billing-status-badge";
import { useMyRestaurant } from "@/components/staff/admin-sidebar";
import { downloadFile } from "@/lib/download";

export function BillingView({ overview }: { overview: BillingOverview }) {
  return (
    <div className="space-y-6">
      <header>
        <h1 className="text-2xl font-bold tracking-tight sm:text-3xl">Billing</h1>
        <p className="mt-1 text-muted-foreground">Your SnapDine plan, usage and invoices.</p>
      </header>
      <div className="grid gap-6 lg:grid-cols-3">
        <CurrentPlanCard overview={overview} className="lg:col-span-2" />
        <UsageCard overview={overview} />
      </div>
      <PlansSection overview={overview} />
      <InvoicesCard overview={overview} />
      {overview.provider === BillingProvider.TEST && <SimulatorCard />}
    </div>
  );
}

// --- Current plan --------------------------------------------------------------------

function keyDate(o: BillingOverview): string {
  switch (o.status) {
    case BillingStatus.TRIALING: {
      const days = daysUntil(o.trialEndsAt);
      const left = days === null ? "" : days === 0 ? " (ends today)" : ` (${days} day${days === 1 ? "" : "s"} left)`;
      return `Free trial until ${formatDate(o.trialEndsAt)}${left}${o.hasSubscription ? " · first charge then" : ""}`;
    }
    case BillingStatus.ACTIVE:
      return o.cancelAtPeriodEnd
        ? `Ends on ${formatDate(o.currentPeriodEnd)} — it won’t renew`
        : `Renews on ${formatDate(o.currentPeriodEnd)}`;
    case BillingStatus.PAST_DUE:
      return `Payment failed — settle by ${formatDate(o.graceEndsAt)} to avoid a pause`;
    case BillingStatus.SUSPENDED:
      return "Paused until the outstanding payment is made";
    case BillingStatus.CANCELLED:
      return "No active subscription";
  }
}

function CurrentPlanCard({ overview: o, className }: { overview: BillingOverview; className?: string }) {
  const manage = useManagePaymentMethod();
  const cancel = useCancelSubscription();
  const [confirmCancel, setConfirmCancel] = useState(false);
  const trial = o.status === BillingStatus.TRIALING;
  const price = o.interval ? planPrice(o.plan, o.interval) : null;

  return (
    <Card className={className}>
      <CardHeader className="flex-row items-start justify-between gap-4 space-y-0">
        <div className="space-y-1.5">
          <CardDescription>Current plan</CardDescription>
          <CardTitle className="flex flex-wrap items-center gap-2 text-2xl">
            {o.plan.name}
            <BillingStatusBadge status={o.status} />
          </CardTitle>
        </div>
        {price && !trial && (
          <p className="text-right">
            <span className="text-2xl font-bold tabular-nums">{formatPrice(price, o.plan.currency)}</span>
            <span className="block text-xs text-muted-foreground">
              per {o.interval === BillingInterval.YEARLY ? "year" : "month"}
            </span>
          </p>
        )}
      </CardHeader>
      <CardContent className="space-y-5">
        <p
          className={cn(
            "rounded-lg px-3 py-2 text-sm",
            o.status === BillingStatus.PAST_DUE || o.status === BillingStatus.SUSPENDED
              ? "bg-tone-danger-subtle text-tone-danger-foreground"
              : "bg-muted/60 text-muted-foreground",
          )}
        >
          {keyDate(o)}
        </p>
        <ul className="grid gap-2 text-sm sm:grid-cols-3">
          <Feature>Up to {o.plan.maxTables} tables</Feature>
          <Feature>Up to {o.plan.maxStaff} team members</Feature>
          <Feature off={!o.plan.marketplaceListing}>Marketplace listing</Feature>
        </ul>
        {o.hasSubscription && (
          <div className="flex flex-wrap gap-2 border-t pt-4">
            <Button variant="outline" size="sm" loading={manage.isPending} onClick={() => manage.mutate()}>
              <CreditCard aria-hidden /> Update payment method
            </Button>
            {!o.cancelAtPeriodEnd && (
              <Button variant="ghost" size="sm" className="text-muted-foreground" onClick={() => setConfirmCancel(true)}>
                {trial ? "Remove payment method" : "Cancel subscription"}
              </Button>
            )}
          </div>
        )}
      </CardContent>
      <ConfirmDialog
        open={confirmCancel}
        onOpenChange={setConfirmCancel}
        destructive
        loading={cancel.isPending}
        title={trial ? "Remove your payment method?" : "Cancel your subscription?"}
        description={
          trial
            ? "Your trial keeps running, but SnapDine pauses when it ends unless you choose a plan again."
            : o.currentPeriodEnd
              ? `You keep everything until ${formatDate(o.currentPeriodEnd)}. After that, staff screens and QR ordering pause until you resubscribe. Your data stays safe.`
              : "Staff screens and QR ordering pause straight away. Your data stays safe and you can resubscribe at any time."
        }
        confirmLabel={trial ? "Remove" : "Cancel subscription"}
        cancelLabel="Keep it"
        onConfirm={() => cancel.mutate(undefined, { onSuccess: () => setConfirmCancel(false) })}
      />
    </Card>
  );
}

function Feature({ children, off }: { children: React.ReactNode; off?: boolean }) {
  return (
    <li className={cn("flex items-center gap-2", off && "text-muted-foreground line-through decoration-muted-foreground/50")}>
      <Check className={cn("size-4 shrink-0", off ? "opacity-30" : "text-tone-success")} aria-hidden />
      {children}
    </li>
  );
}

// --- Usage ---------------------------------------------------------------------------

const BAR = { ok: "bg-primary", warn: "bg-tone-warning", full: "bg-tone-warning", over: "bg-tone-danger" } as const;

function UsageCard({ overview: o }: { overview: BillingOverview }) {
  const meters = [
    { key: "tables", label: "Tables", meter: o.usage.tables },
    { key: "staff", label: "Team members", meter: o.usage.staff },
  ] as const;
  return (
    <Card>
      <CardHeader>
        <CardTitle className="text-lg">Usage</CardTitle>
        <CardDescription>Against your {o.plan.name} plan limits.</CardDescription>
      </CardHeader>
      <CardContent className="space-y-5">
        {meters.map(({ key, label, meter }) => {
          const tone = usageTone(meter);
          return (
            <div key={key} className="space-y-1.5">
              <div className="flex items-baseline justify-between text-sm">
                <span className="font-medium">{label}</span>
                <span className="tabular-nums text-muted-foreground">
                  <span className={cn("font-semibold text-foreground", tone === "over" && "text-tone-danger")}>{meter.used}</span> / {meter.max}
                </span>
              </div>
              <div
                role="meter"
                aria-label={`${label} used`}
                aria-valuemin={0}
                aria-valuemax={meter.max}
                aria-valuenow={meter.used}
                className="h-2 overflow-hidden rounded-full bg-muted"
              >
                <div className={cn("h-full rounded-full transition-all", BAR[tone])} style={{ width: `${usagePercent(meter)}%` }} />
              </div>
              {tone === "over" && (
                <p className="text-xs text-tone-danger">
                  Over your plan’s limit — existing {key === "tables" ? "tables" : "members"} keep working, but you can’t add more.
                </p>
              )}
              {tone === "full" && <p className="text-xs text-muted-foreground">Limit reached. Upgrade to add more.</p>}
            </div>
          );
        })}
      </CardContent>
    </Card>
  );
}

// --- Plans ---------------------------------------------------------------------------

const STAGE_LABEL: Record<SubscribeStage, string> = {
  idle: "",
  opening: "Starting…",
  authorising: "Waiting for authorisation…",
  confirming: "Confirming…",
};

function PlansSection({ overview: o }: { overview: BillingOverview }) {
  const { user } = useAuth();
  const restaurant = useMyRestaurant();
  const [interval, setBillingInterval] = useState<BillingInterval>(o.interval ?? BillingInterval.MONTHLY);
  const [pending, setPending] = useState<{ plan: PlanView; action: PlanAction } | null>(null);
  const [testPrompt, setTestPrompt] = useState(false);
  const testResolver = useRef<((ok: boolean) => void) | null>(null);
  const keyRef = useRef<string>(newBillingKey());
  const [busyPlan, setBusyPlan] = useState<string | null>(null);

  const subscribe = useSubscribe({
    restaurantName: restaurant.data?.name ?? "your restaurant",
    email: user?.email,
    onTestCheckout: () =>
      new Promise<boolean>((resolve) => {
        testResolver.current = resolve;
        setTestPrompt(true);
      }),
  });
  const change = useChangePlan();
  const maxSaving = Math.max(0, ...o.plans.map(yearlySavingPercent));

  const run = (plan: PlanView, action: PlanAction) => {
    setPending(null);
    setBusyPlan(plan.id);
    const done = { onSettled: () => setBusyPlan(null) };
    if (action.kind === "change") {
      change.mutate({ planId: plan.id, interval }, done);
    } else if (action.kind === "subscribe") {
      subscribe.mutate(
        { planId: plan.id, planName: plan.name, interval, key: keyRef.current },
        {
          ...done,
          // A finished (or failed) attempt gets a fresh key; a retry of the same click reuses it.
          onSuccess: () => (keyRef.current = newBillingKey()),
          onError: () => (keyRef.current = newBillingKey()),
        },
      );
    }
  };

  const onChoose = (plan: PlanView, action: PlanAction) => {
    // Anything that lowers limits below what's in use, or a downgrade, gets a second look.
    if ((action.kind !== "current" && action.overLimit.length) || (action.kind === "change" && action.downgrade)) {
      setPending({ plan, action });
    } else {
      run(plan, action);
    }
  };

  const closeTest = (ok: boolean) => {
    setTestPrompt(false);
    testResolver.current?.(ok);
    testResolver.current = null;
  };

  return (
    <section aria-labelledby="plans-title" className="space-y-4">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
        <div>
          <h2 id="plans-title" className="text-lg font-semibold">
            {canChangePlan(o) ? "Change plan" : "Choose a plan"}
          </h2>
          <p className="text-sm text-muted-foreground">
            {o.status === BillingStatus.TRIALING && !o.hasSubscription
              ? "Pick a plan now — you won’t be charged until your trial ends."
              : "Plan changes apply straight away."}
          </p>
        </div>
        <Tabs value={interval} onValueChange={(v) => setBillingInterval(v as BillingInterval)}>
          <TabsList aria-label="Billing period">
            <TabsTrigger value={BillingInterval.MONTHLY}>Monthly</TabsTrigger>
            <TabsTrigger value={BillingInterval.YEARLY}>
              Yearly
              {maxSaving > 0 && (
                <span className="ml-1.5 rounded-full bg-tone-success-subtle px-1.5 py-0.5 text-[10px] font-bold text-tone-success-foreground">
                  −{maxSaving}%
                </span>
              )}
            </TabsTrigger>
          </TabsList>
        </Tabs>
      </div>

      <div className="grid gap-4 md:grid-cols-2">
        {o.plans.map((plan) => {
          const action = planAction(o, plan, interval);
          const current = action.kind === "current";
          const busy = busyPlan === plan.id;
          const recommended = plan.code === "PRO";
          const saving = yearlySavingPercent(plan);
          return (
            <Card
              key={plan.id}
              className={cn("relative flex flex-col", current && "border-primary ring-1 ring-primary", recommended && !current && "border-primary/40")}
            >
              {recommended && (
                <span className="absolute -top-2.5 left-5 inline-flex items-center gap-1 rounded-full bg-primary px-2.5 py-0.5 text-xs font-semibold text-primary-foreground">
                  <Sparkles className="size-3" aria-hidden /> Most popular
                </span>
              )}
              <CardHeader>
                <CardTitle className="text-xl">{plan.name}</CardTitle>
                <p>
                  <span className="text-3xl font-bold tabular-nums">{formatPrice(planPrice(plan, interval), plan.currency)}</span>
                  <span className="text-sm text-muted-foreground"> / {interval === BillingInterval.YEARLY ? "year" : "month"}</span>
                </p>
                {interval === BillingInterval.YEARLY && saving > 0 && (
                  <p className="text-xs font-medium text-tone-success">Save {saving}% vs monthly</p>
                )}
              </CardHeader>
              <CardContent className="flex flex-1 flex-col gap-5">
                <ul className="space-y-2 text-sm">
                  <Feature>Up to {plan.maxTables} tables with QR ordering</Feature>
                  <Feature>Up to {plan.maxStaff} team members</Feature>
                  <Feature>Kitchen display, waiter app & reports</Feature>
                  <Feature off={!plan.marketplaceListing}>Listed on the SnapDine marketplace</Feature>
                </ul>
                {action.kind !== "current" && action.overLimit.length > 0 && (
                  <p className="rounded-lg bg-tone-warning-subtle px-3 py-2 text-xs text-tone-warning-foreground">
                    You’re using more {action.overLimit.join(" and ")} than this plan allows. Nothing is removed, but you won’t be
                    able to add more.
                  </p>
                )}
                <Button
                  className="mt-auto w-full"
                  variant={current ? "outline" : action.kind === "change" && action.downgrade ? "outline" : "default"}
                  disabled={current || (busyPlan !== null && !busy)}
                  loading={busy}
                  onClick={() => onChoose(plan, action)}
                >
                  {busy && subscribe.stage !== "idle" ? STAGE_LABEL[subscribe.stage] : action.label}
                </Button>
              </CardContent>
            </Card>
          );
        })}
      </div>
      <p className="text-xs text-muted-foreground">
        Payments are processed securely by Razorpay. Card and UPI AutoPay mandates renew automatically; cancel any time.
      </p>

      <ConfirmDialog
        open={!!pending}
        onOpenChange={(open) => !open && setPending(null)}
        title={pending ? `Switch to ${pending.plan.name}?` : ""}
        description={
          pending && pending.action.kind !== "current" && pending.action.overLimit.length
            ? `You currently use more ${pending.action.overLimit.join(" and ")} than ${pending.plan.name} includes. Everything you have keeps working, but you won’t be able to add more until you’re under the limit.`
            : `Your limits change to ${pending?.plan.maxTables} tables and ${pending?.plan.maxStaff} team members straight away.`
        }
        confirmLabel={pending?.action.label ?? "Continue"}
        onConfirm={() => pending && run(pending.plan, pending.action)}
      />

      <Dialog open={testPrompt} onOpenChange={(open) => !open && closeTest(false)}>
        <DialogContent className="max-w-sm">
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2">
              <FlaskConical className="size-5 text-primary" aria-hidden /> Test checkout
            </DialogTitle>
            <DialogDescription>
              Billing is in test mode, so no real card is needed. Approve to simulate the owner authorising the subscription.
            </DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button variant="outline" onClick={() => closeTest(false)}>
              Cancel
            </Button>
            <Button onClick={() => closeTest(true)}>Approve</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </section>
  );
}

// --- Invoices ------------------------------------------------------------------------

const INVOICE_BADGE: Record<BillingInvoiceStatus, { label: string; variant: "success" | "danger" | "warning" }> = {
  [BillingInvoiceStatus.PAID]: { label: "Paid", variant: "success" },
  [BillingInvoiceStatus.FAILED]: { label: "Failed", variant: "danger" },
  [BillingInvoiceStatus.PENDING]: { label: "Pending", variant: "warning" },
};

function InvoicesCard({ overview: o }: { overview: BillingOverview }) {
  const { getAccessToken } = useAuth();
  const [downloading, setDownloading] = useState<string | null>(null);

  const download = async (id: string, number: string | null) => {
    setDownloading(id);
    try {
      await downloadFile(`/billing/invoices/${id}/pdf`, await getAccessToken(), `snapdine-${number ?? id}.pdf`);
    } catch (e) {
      toast.error("Couldn’t download the invoice", { description: errorMessage(e) });
    } finally {
      setDownloading(null);
    }
  };

  return (
    <Card>
      <CardHeader>
        <CardTitle className="text-lg">Invoices</CardTitle>
        <CardDescription>Every SnapDine charge, with a PDF for your accounts.</CardDescription>
      </CardHeader>
      <CardContent>
        {o.invoices.length === 0 ? (
          <div className="flex flex-col items-center gap-2 rounded-xl border border-dashed py-10 text-center">
            <FileText className="size-8 text-muted-foreground" aria-hidden />
            <p className="font-medium">No invoices yet</p>
            <p className="text-sm text-muted-foreground">They’ll appear here after your first payment.</p>
          </div>
        ) : (
          <div className="-mx-6 overflow-x-auto">
            <table className="w-full text-sm">
              <thead>
                <tr className="border-b text-left text-xs uppercase tracking-wide text-muted-foreground">
                  <th scope="col" className="px-6 py-2 font-medium">Date</th>
                  <th scope="col" className="px-3 py-2 font-medium">Invoice</th>
                  <th scope="col" className="hidden px-3 py-2 font-medium sm:table-cell">Period</th>
                  <th scope="col" className="px-3 py-2 text-right font-medium">Amount</th>
                  <th scope="col" className="px-3 py-2 font-medium">Status</th>
                  <th scope="col" className="px-6 py-2"><span className="sr-only">Download</span></th>
                </tr>
              </thead>
              <tbody>
                {o.invoices.map((inv) => {
                  const badge = INVOICE_BADGE[inv.status];
                  return (
                    <tr key={inv.id} className="border-b last:border-0">
                      <td className="whitespace-nowrap px-6 py-3">{formatDate(inv.paidAt ?? inv.createdAt)}</td>
                      <td className="px-3 py-3 font-mono text-xs">{inv.number ?? "—"}</td>
                      <td className="hidden whitespace-nowrap px-3 py-3 text-muted-foreground sm:table-cell">
                        {inv.periodStart ? `${formatDate(inv.periodStart)} – ${formatDate(inv.periodEnd)}` : "—"}
                      </td>
                      <td className="whitespace-nowrap px-3 py-3 text-right font-medium tabular-nums">{formatPrice(inv.amount, inv.currency)}</td>
                      <td className="px-3 py-3">
                        <Badge variant={badge.variant}>{badge.label}</Badge>
                      </td>
                      <td className="px-6 py-3 text-right">
                        <Button
                          variant="ghost"
                          size="sm"
                          loading={downloading === inv.id}
                          onClick={() => download(inv.id, inv.number)}
                          aria-label={`Download invoice ${inv.number ?? ""} as PDF`}
                        >
                          <Download aria-hidden /> PDF
                        </Button>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </CardContent>
    </Card>
  );
}

// --- Dev simulator (test provider only) ------------------------------------------------

const SIM_LABEL: Record<BillingSimulation, string> = {
  invoice_paid: "Renewal paid",
  payment_failed: "Renewal fails",
  cancelled: "Subscription cancelled",
  expire_grace: "Skip to end of grace / trial",
};

function SimulatorCard() {
  const simulate = useSimulateBilling();
  return (
    <Card className="border-dashed">
      <CardHeader>
        <CardTitle className="flex items-center gap-2 text-base">
          <FlaskConical className="size-4" aria-hidden /> Test mode
        </CardTitle>
        <CardDescription>Play the bank to try every billing state. Only available while billing runs on the test provider.</CardDescription>
      </CardHeader>
      <CardContent className="flex flex-wrap gap-2">
        {BILLING_SIMULATIONS.map((event) => (
          <Button
            key={event}
            variant="outline"
            size="sm"
            loading={simulate.isPending && simulate.variables === event}
            disabled={simulate.isPending}
            onClick={() => simulate.mutate(event)}
          >
            {SIM_LABEL[event]}
          </Button>
        ))}
      </CardContent>
    </Card>
  );
}
