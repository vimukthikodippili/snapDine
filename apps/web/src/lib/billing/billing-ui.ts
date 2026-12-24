import {
  BillingInterval,
  BillingStatus,
  type BillingOverview,
  type BillingStatusSummary,
  type PlanView,
  type UsageMeter,
} from "@snapdine/types";
import { formatMinor, toMinor } from "@/lib/money";

// Pure display rules for SaaS billing (Module 9) — the banner, the lock
// screen and the usage bars all decide here, so they can be unit tested.

const DAY_MS = 86_400_000;

export type Tone = "neutral" | "info" | "success" | "warning" | "danger";

export const STATUS_META: Record<BillingStatus, { label: string; tone: Tone; hint: string }> = {
  [BillingStatus.TRIALING]: { label: "Trial", tone: "info", hint: "Free trial" },
  [BillingStatus.ACTIVE]: { label: "Active", tone: "success", hint: "Paid and up to date" },
  [BillingStatus.PAST_DUE]: { label: "Past due", tone: "warning", hint: "Renewal failed — in grace period" },
  [BillingStatus.SUSPENDED]: { label: "Suspended", tone: "danger", hint: "Locked until payment" },
  [BillingStatus.CANCELLED]: { label: "Cancelled", tone: "neutral", hint: "Subscription ended" },
};

/** Whole days from now until `iso` (rounded up; 0 when past). */
export function daysUntil(iso: string | null, now = Date.now()): number | null {
  if (!iso) return null;
  return Math.max(0, Math.ceil((Date.parse(iso) - now) / DAY_MS));
}

export function formatDate(iso: string | null): string {
  if (!iso) return "—";
  return new Date(iso).toLocaleDateString(undefined, { day: "numeric", month: "short", year: "numeric" });
}

/** Usage bar colour: calm, then amber from 80 %, red at/over the limit. */
export function usageTone(meter: UsageMeter): "ok" | "warn" | "full" | "over" {
  if (meter.used > meter.max) return "over";
  if (meter.used === meter.max) return "full";
  return meter.used / Math.max(meter.max, 1) >= 0.8 ? "warn" : "ok";
}

export function usagePercent(meter: UsageMeter): number {
  return Math.min(100, Math.round((meter.used / Math.max(meter.max, 1)) * 100));
}

export interface BillingBanner {
  tone: "info" | "warning" | "danger";
  title: string;
  description: string;
  /** Only owners can act on billing; everyone else is told whom to ask. */
  action: { label: string; href: string } | null;
}

export const BILLING_HREF = "/admin/settings/billing";

/**
 * The strip above every staff screen. Nothing while all is well; a gentle
 * trial reminder in the last 3 days; a clear warning while past due.
 * (Suspended/cancelled get the full lock screen instead.)
 */
export function billingBanner(
  s: BillingStatusSummary,
  isOwner: boolean,
  now = Date.now(),
): BillingBanner | null {
  const ownerAction = (label: string) => (isOwner ? { label, href: BILLING_HREF } : null);
  if (s.status === BillingStatus.PAST_DUE) {
    return {
      tone: "danger",
      title: "Payment failed",
      description: isOwner
        ? `We couldn’t charge your SnapDine renewal. Update your payment method by ${formatDate(s.graceEndsAt)} to keep everything running.`
        : `SnapDine’s renewal for this restaurant didn’t go through. Please let the owner know before ${formatDate(s.graceEndsAt)}.`,
      action: ownerAction("Update payment method"),
    };
  }
  if (s.status === BillingStatus.TRIALING) {
    const days = daysUntil(s.trialEndsAt, now);
    if (days === null || days > 3) return null;
    const when = days === 0 ? "today" : days === 1 ? "tomorrow" : `in ${days} days`;
    return {
      tone: "info",
      title: `Your free trial ends ${when}`,
      description: isOwner
        ? "Choose a plan to keep SnapDine running without interruption."
        : "Ask the owner to choose a plan so SnapDine keeps running.",
      action: ownerAction("Choose a plan"),
    };
  }
  if (s.status === BillingStatus.ACTIVE && s.cancelAtPeriodEnd && isOwner) {
    return {
      tone: "warning",
      title: "Your subscription is ending",
      description: `SnapDine stays active until ${formatDate(s.currentPeriodEnd)}. Resubscribe any time from Billing.`,
      action: ownerAction("Manage billing"),
    };
  }
  return null;
}

/** Copy for the full-page lock screen (suspended / cancelled). */
export function lockCopy(status: BillingStatus, isOwner: boolean) {
  const cancelled = status === BillingStatus.CANCELLED;
  if (isOwner) {
    return {
      title: cancelled ? "Your subscription has ended" : "Your account is paused",
      description: cancelled
        ? "Pick a plan to switch SnapDine back on. Your menu, tables and history are all still here."
        : "We couldn’t collect payment for SnapDine. Settle it from Billing and everything comes straight back — nothing has been deleted.",
      cta: cancelled ? "Choose a plan" : "Go to billing",
    };
  }
  return {
    title: "SnapDine is paused for this restaurant",
    description: "The account owner needs to sort out the subscription. Everything will be back as soon as they do.",
    cta: null,
  };
}

// --- Plans ---------------------------------------------------------------------------

export function formatPrice(amount: string, currency: string): string {
  const minor = toMinor(amount);
  const text = formatMinor(minor, currency);
  return minor % 100 === 0 ? text.replace(/\.00$/, "") : text;
}

export function planPrice(plan: PlanView, interval: BillingInterval): string {
  return interval === BillingInterval.YEARLY ? plan.priceYearly : plan.priceMonthly;
}

/** Whole-percent saving of paying yearly vs. 12 × monthly (0 when none). */
export function yearlySavingPercent(plan: PlanView): number {
  const monthly = toMinor(plan.priceMonthly) * 12;
  const yearly = toMinor(plan.priceYearly);
  if (!monthly || yearly >= monthly) return 0;
  return Math.round(((monthly - yearly) / monthly) * 100);
}

/** True when a subscription is running that "change plan" can switch (same rule as the API). */
export function canChangePlan(o: BillingOverview): boolean {
  if (!o.hasSubscription) return false;
  if (o.status === BillingStatus.TRIALING) return true;
  return !o.cancelAtPeriodEnd && (o.status === BillingStatus.ACTIVE || o.status === BillingStatus.PAST_DUE);
}

export type PlanAction =
  | { kind: "current"; label: string }
  | { kind: "change"; label: string; downgrade: boolean; overLimit: Array<"tables" | "staff"> }
  | { kind: "subscribe"; label: string; overLimit: Array<"tables" | "staff"> };

/** What the button on a plan card does for this restaurant right now. */
export function planAction(o: BillingOverview, plan: PlanView, interval: BillingInterval): PlanAction {
  const overLimit = (["tables", "staff"] as const).filter((k) =>
    k === "tables" ? o.usage.tables.used > plan.maxTables : o.usage.staff.used > plan.maxStaff,
  );
  if (canChangePlan(o)) {
    if (o.plan.id === plan.id && (o.interval ?? BillingInterval.MONTHLY) === interval) {
      return { kind: "current", label: "Current plan" };
    }
    const downgrade = toMinor(planPrice(plan, interval)) < toMinor(planPrice(o.plan, o.interval ?? interval));
    const verb = o.plan.id === plan.id ? `Switch to ${interval === BillingInterval.YEARLY ? "yearly" : "monthly"}` : downgrade ? `Downgrade to ${plan.name}` : `Upgrade to ${plan.name}`;
    return { kind: "change", label: verb, downgrade, overLimit: [...overLimit] };
  }
  return { kind: "subscribe", label: `Choose ${plan.name}`, overLimit: [...overLimit] };
}
