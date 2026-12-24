import { BillingStatus, PlanCode } from "@snapdine/types";
import { describe, expect, it } from "vitest";
import { actionsFor, describeAction, filtersToSearch, parseFilters, validateReason } from "./console";
import { listQueryString } from "./use-super-admin";

describe("console filters", () => {
  it("reads filters from the URL and ignores anything it doesn't recognise", () => {
    expect(parseFilters(new URLSearchParams("status=PAST_DUE&plan=PRO&q=bistro"))).toEqual({
      status: BillingStatus.PAST_DUE,
      plan: PlanCode.PRO,
      q: "bistro",
    });
    expect(parseFilters(new URLSearchParams("status=HACKED&plan=gold"))).toEqual({ status: null, plan: null, q: "" });
  });

  it("round-trips filters through the URL, dropping empty ones", () => {
    const f = { status: BillingStatus.SUSPENDED, plan: null, q: "  pune " };
    expect(filtersToSearch(f)).toBe("?status=SUSPENDED&q=pune");
    expect(parseFilters(new URLSearchParams(filtersToSearch(f).slice(1)))).toMatchObject({ status: "SUSPENDED", q: "pune" });
    expect(filtersToSearch({ status: null, plan: null, q: " " })).toBe("");
  });

  it("asks the API for the filtered list in one page the table can sort", () => {
    const qs = new URLSearchParams(listQueryString({ status: BillingStatus.TRIALING, plan: PlanCode.BASIC, q: "x" }));
    expect(qs.get("status")).toBe("TRIALING");
    expect(qs.get("plan")).toBe("BASIC");
    expect(qs.get("pageSize")).toBe("200");
  });
});

describe("support actions", () => {
  it("only offers actions that make sense for the restaurant's state", () => {
    expect(actionsFor(BillingStatus.ACTIVE)).toEqual(["suspend", "change-plan"]);
    expect(actionsFor(BillingStatus.TRIALING)).toEqual(["suspend", "extend-trial", "change-plan"]);
    expect(actionsFor(BillingStatus.PAST_DUE)).toEqual(["suspend", "reactivate", "change-plan"]);
    expect(actionsFor(BillingStatus.SUSPENDED)).toEqual(["reactivate", "extend-trial", "change-plan"]);
    expect(actionsFor(BillingStatus.CANCELLED)).toEqual(["reactivate", "extend-trial", "change-plan"]);
  });

  it("requires a real reason for the audit log", () => {
    expect(validateReason("  ")).toMatch(/reason/);
    expect(validateReason("ok")).toMatch(/reason/);
    expect(validateReason("x".repeat(501))).toMatch(/500/);
    expect(validateReason("Paid by bank transfer")).toBeNull();
  });

  it("turns audit actions into plain English, flagging ignored out-of-order events", () => {
    expect(describeAction("SUPPORT_SUSPEND")).toBe("Suspended by support");
    expect(describeAction("WEBHOOK_INVOICE_PAID_STALE")).toBe("Payment received (out of order — ignored)");
    expect(describeAction("SYSTEM_SOMETHING_NEW")).toBe("System something new");
  });
});
