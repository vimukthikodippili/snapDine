import { BillingStatus, PlanCode } from "@snapdine/types";
import type { RestaurantFilters, SupportAction } from "./use-super-admin";

// Pure rules for the super admin restaurants console, unit tested.

const STATUSES = new Set<string>(Object.values(BillingStatus));
const PLANS = new Set<string>(Object.values(PlanCode));

/** Filters live in the URL so a view can be bookmarked or shared with a colleague. */
export function parseFilters(params: { get(name: string): string | null }): RestaurantFilters {
  const status = params.get("status");
  const plan = params.get("plan");
  return {
    status: status && STATUSES.has(status) ? (status as BillingStatus) : null,
    plan: plan && PLANS.has(plan) ? (plan as PlanCode) : null,
    q: (params.get("q") ?? "").slice(0, 100),
  };
}

export function filtersToSearch(f: RestaurantFilters): string {
  const params = new URLSearchParams();
  if (f.status) params.set("status", f.status);
  if (f.plan) params.set("plan", f.plan);
  if (f.q.trim()) params.set("q", f.q.trim());
  const s = params.toString();
  return s ? `?${s}` : "";
}

export interface ActionMeta {
  label: string;
  title: (name: string) => string;
  description: string;
  confirm: string;
  destructive?: boolean;
}

export const ACTION_META: Record<SupportAction, ActionMeta> = {
  suspend: {
    label: "Suspend",
    title: (name) => `Suspend ${name}?`,
    description:
      "Staff screens lock and guests see “not taking orders” straight away. Nothing is deleted, and reactivating restores everything.",
    confirm: "Suspend restaurant",
    destructive: true,
  },
  reactivate: {
    label: "Reactivate",
    title: (name) => `Reactivate ${name}?`,
    description:
      "Restores access now. With a subscription on file it becomes Active; otherwise it gets a 7-day trial to subscribe.",
    confirm: "Reactivate",
  },
  "extend-trial": {
    label: "Extend trial",
    title: (name) => `Extend ${name}’s trial`,
    description: "Adds days to the current trial end (or from today if it already ended). Access returns immediately.",
    confirm: "Extend trial",
  },
  "change-plan": {
    label: "Change plan",
    title: (name) => `Change ${name}’s plan`,
    description:
      "A support override of limits and features. Nothing is charged; a paying restaurant’s renewal still follows its own subscription.",
    confirm: "Change plan",
  },
};

/** Which support actions make sense for a restaurant in this state (the API re-checks). */
export function actionsFor(status: BillingStatus): SupportAction[] {
  const actions: SupportAction[] = [];
  if (status !== BillingStatus.SUSPENDED && status !== BillingStatus.CANCELLED) actions.push("suspend");
  if (status !== BillingStatus.ACTIVE && status !== BillingStatus.TRIALING) actions.push("reactivate");
  if (status !== BillingStatus.ACTIVE && status !== BillingStatus.PAST_DUE) actions.push("extend-trial");
  actions.push("change-plan");
  return actions;
}

export const REASON_MIN = 3;
export const REASON_MAX = 500;

export function validateReason(reason: string): string | null {
  const text = reason.trim();
  if (text.length < REASON_MIN) return "Add a short reason — it’s kept in the audit log.";
  if (text.length > REASON_MAX) return `Keep it under ${REASON_MAX} characters.`;
  return null;
}

/** Audit actions (e.g. "SUPPORT_EXTEND_TRIAL", "WEBHOOK_INVOICE_PAID") as readable text. */
export function describeAction(action: string): string {
  const stale = action.endsWith("_STALE");
  const base = stale ? action.slice(0, -"_STALE".length) : action;
  const KNOWN: Record<string, string> = {
    SUPPORT_SUSPEND: "Suspended by support",
    SUPPORT_REACTIVATE: "Reactivated by support",
    SUPPORT_EXTEND_TRIAL: "Trial extended by support",
    SUPPORT_CHANGE_PLAN: "Plan changed by support",
    WEBHOOK_INVOICE_PAID: "Payment received",
    WEBHOOK_PAYMENT_FAILED: "Payment failed",
    WEBHOOK_CANCELLED: "Subscription cancelled at provider",
    WEBHOOK_ACTIVATED: "Subscription activated",
    WEBHOOK_AUTHENTICATED: "Payment method authorised",
    OWNER_AUTHENTICATED: "Owner authorised payment method",
    OWNER_CHANGE_PLAN: "Owner changed plan",
    OWNER_CANCEL_AT_PERIOD_END: "Owner cancelled (at period end)",
    OWNER_CANCEL_NOW: "Owner cancelled",
    OWNER_CANCEL_MANDATE: "Owner removed payment method",
    CRON_ACCESS_EXPIRED: "Access expired (grace or trial ended)",
    CRON_PERIOD_ENDED: "Paid period ended",
  };
  const text =
    KNOWN[base] ??
    base
      .toLowerCase()
      .split("_")
      .map((w, i) => (i === 0 ? w.charAt(0).toUpperCase() + w.slice(1) : w))
      .join(" ");
  return stale ? `${text} (out of order — ignored)` : text;
}
