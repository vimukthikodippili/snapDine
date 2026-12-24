import {
  BillingInterval,
  BillingProvider,
  BillingStatus,
  PlanCode,
  type BillingOverview,
  type BillingStatusSummary,
  type PlanView,
} from "@snapdine/types";
import { describe, expect, it } from "vitest";
import {
  billingBanner,
  canChangePlan,
  daysUntil,
  formatPrice,
  lockCopy,
  planAction,
  usagePercent,
  usageTone,
  yearlySavingPercent,
} from "./billing-ui";

const NOW = Date.parse("2026-12-24T10:00:00Z");
const inDays = (d: number) => new Date(NOW + d * 86_400_000).toISOString();

const summary = (over: Partial<BillingStatusSummary>): BillingStatusSummary => ({
  status: BillingStatus.ACTIVE,
  hasAccess: true,
  planName: "Pro",
  trialEndsAt: null,
  graceEndsAt: null,
  currentPeriodEnd: inDays(20),
  cancelAtPeriodEnd: false,
  ...over,
});

const BASIC: PlanView = {
  id: "plan_basic",
  code: PlanCode.BASIC,
  name: "Basic",
  priceMonthly: "999.00",
  priceYearly: "9990.00",
  currency: "INR",
  maxTables: 10,
  maxStaff: 5,
  marketplaceListing: false,
};
const PRO: PlanView = { ...BASIC, id: "plan_pro", code: PlanCode.PRO, name: "Pro", priceMonthly: "2499.00", priceYearly: "24990.00", maxTables: 50, maxStaff: 25, marketplaceListing: true };

const overview = (over: Partial<BillingOverview>): BillingOverview => ({
  ...summary({}),
  plan: PRO,
  interval: BillingInterval.MONTHLY,
  provider: BillingProvider.TEST,
  hasSubscription: true,
  usage: { tables: { used: 4, max: 50 }, staff: { used: 2, max: 25 } },
  plans: [BASIC, PRO],
  invoices: [],
  ...over,
});

describe("usage bars", () => {
  it("stays calm below 80 %, turns amber from 80 % and at the limit, red when over", () => {
    expect(usageTone({ used: 7, max: 10 })).toBe("ok");
    expect(usageTone({ used: 8, max: 10 })).toBe("warn");
    expect(usageTone({ used: 10, max: 10 })).toBe("full");
    expect(usageTone({ used: 12, max: 10 })).toBe("over");
  });

  it("caps the bar width at 100 % and survives a zero limit", () => {
    expect(usagePercent({ used: 12, max: 10 })).toBe(100);
    expect(usagePercent({ used: 5, max: 10 })).toBe(50);
    expect(usagePercent({ used: 0, max: 0 })).toBe(0);
  });
});

describe("billing banner", () => {
  it("says nothing while everything is fine", () => {
    expect(billingBanner(summary({}), true, NOW)).toBeNull();
    expect(billingBanner(summary({ status: BillingStatus.TRIALING, trialEndsAt: inDays(10) }), true, NOW)).toBeNull();
  });

  it("reminds about a trial in its last 3 days, with an action only for the owner", () => {
    const s = summary({ status: BillingStatus.TRIALING, trialEndsAt: inDays(1) });
    const owner = billingBanner(s, true, NOW)!;
    expect(owner).toMatchObject({ tone: "info", title: "Your free trial ends tomorrow" });
    expect(owner.action?.href).toBe("/admin/settings/billing");
    const staff = billingBanner(s, false, NOW)!;
    expect(staff.action).toBeNull();
    expect(staff.description).toMatch(/ask the owner/i);
  });

  it("warns loudly while past due and tells non-owners whom to tell", () => {
    const s = summary({ status: BillingStatus.PAST_DUE, graceEndsAt: inDays(4) });
    expect(billingBanner(s, true, NOW)).toMatchObject({ tone: "danger", action: { label: "Update payment method" } });
    const staff = billingBanner(s, false, NOW)!;
    expect(staff.action).toBeNull();
    expect(staff.description).toMatch(/let the owner know/i);
  });

  it("tells only the owner that a cancelled subscription is running out", () => {
    const s = summary({ cancelAtPeriodEnd: true });
    expect(billingBanner(s, true, NOW)?.tone).toBe("warning");
    expect(billingBanner(s, false, NOW)).toBeNull();
  });

  it("counts days left rounding up, never negative", () => {
    expect(daysUntil(inDays(0.2), NOW)).toBe(1);
    expect(daysUntil(inDays(-3), NOW)).toBe(0);
    expect(daysUntil(null, NOW)).toBeNull();
  });
});

describe("lock screen copy", () => {
  it("gives the owner a way out and reassures them nothing was deleted", () => {
    const paused = lockCopy(BillingStatus.SUSPENDED, true);
    expect(paused.cta).toBe("Go to billing");
    expect(paused.description).toMatch(/nothing has been deleted/i);
    expect(lockCopy(BillingStatus.CANCELLED, true).cta).toBe("Choose a plan");
  });

  it("gives staff no button, just who can fix it", () => {
    const staff = lockCopy(BillingStatus.SUSPENDED, false);
    expect(staff.cta).toBeNull();
    expect(staff.description).toMatch(/owner/);
  });
});

describe("plan buttons", () => {
  it("marks the current plan and labels moves up or down", () => {
    const o = overview({});
    expect(planAction(o, PRO, BillingInterval.MONTHLY)).toEqual({ kind: "current", label: "Current plan" });
    expect(planAction(o, PRO, BillingInterval.YEARLY)).toMatchObject({ kind: "change", label: "Switch to yearly" });
    expect(planAction(o, BASIC, BillingInterval.MONTHLY)).toMatchObject({ kind: "change", downgrade: true, label: "Downgrade to Basic" });
    expect(planAction(overview({ plan: BASIC }), PRO, BillingInterval.MONTHLY)).toMatchObject({ kind: "change", downgrade: false, label: "Upgrade to Pro" });
  });

  it("flags limits a downgrade would leave the restaurant over", () => {
    const o = overview({ usage: { tables: { used: 14, max: 50 }, staff: { used: 2, max: 25 } } });
    expect(planAction(o, BASIC, BillingInterval.MONTHLY)).toMatchObject({ overLimit: ["tables"] });
  });

  it("subscribes (not changes) without a live subscription, after cancelling, or once suspended", () => {
    for (const o of [
      overview({ status: BillingStatus.TRIALING, hasSubscription: false }),
      overview({ cancelAtPeriodEnd: true }),
      overview({ status: BillingStatus.SUSPENDED, hasAccess: false }),
      overview({ status: BillingStatus.CANCELLED, hasAccess: false }),
    ]) {
      expect(canChangePlan(o)).toBe(false);
      expect(planAction(o, PRO, BillingInterval.MONTHLY)).toMatchObject({ kind: "subscribe", label: "Choose Pro" });
    }
    // A trial with a mandate on file can still switch plans before the first charge.
    expect(canChangePlan(overview({ status: BillingStatus.TRIALING }))).toBe(true);
  });

  it("works out the yearly saving and prints whole-rupee prices without paise", () => {
    expect(yearlySavingPercent(BASIC)).toBe(17);
    expect(yearlySavingPercent({ ...BASIC, priceYearly: "11988.00" })).toBe(0);
    expect(formatPrice("999.00", "INR")).toBe("₹999");
    expect(formatPrice("83.25", "INR")).toBe("₹83.25");
  });
});
