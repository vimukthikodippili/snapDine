import {
  AuditActorType,
  AuditCategory,
  AuditOutcome,
  AuditSeverity,
  type AuditEntryView,
} from "@snapdine/types";
import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import {
  EMPTY_FILTERS,
  activeFilterCount,
  actorName,
  dayLabel,
  fieldLabel,
  filtersFromParams,
  filtersToParams,
  formatValue,
  toApiQuery,
} from "@/lib/audit/audit-ui";
import { CategoryChip, OutcomeChip, SeverityMarker } from "./audit-chips";
import { toRows } from "./audit-timeline";
import { DiffViewer } from "./diff-viewer";

const entry = (id: string, occurredAt: string): AuditEntryView => ({
  id,
  occurredAt,
  actor: { type: AuditActorType.USER, id: "u1", name: "Nimal", role: "MANAGER" },
  category: AuditCategory.MENU,
  action: "menu.item.price_changed",
  severity: AuditSeverity.NOTICE,
  outcome: AuditOutcome.SUCCESS,
  entity: { type: "MenuItem", id: "m1", label: "Fried Rice" },
  summary: "Nimal changed the price of Fried Rice from 850 to 950",
  changes: { price: { from: "850", to: "950" } },
  reason: null,
  metadata: null,
  request: {
    id: "r1",
    method: "PATCH",
    route: "/admin/menu/items/:id",
    statusCode: null,
    durationMs: null,
    ip: null,
    userAgent: null,
    deviceId: null,
  },
});

describe("filters in the URL", () => {
  it("round-trips every filter and leaves defaults out", () => {
    const filters = {
      ...EMPTY_FILTERS,
      range: "30d" as const,
      actorId: "u1",
      categories: [AuditCategory.MENU, AuditCategory.POS],
      severities: [AuditSeverity.CRITICAL],
      outcomes: [AuditOutcome.DENIED],
      q: "fried rice",
      view: "prices" as const,
      entityType: "MenuItem",
      entityId: "m1",
    };
    const params = filtersToParams(filters);
    expect(filtersFromParams(params)).toEqual(filters);
    expect(filtersToParams(EMPTY_FILTERS).toString()).toBe("");
  });

  it("ignores unknown or tampered values in old links", () => {
    const parsed = filtersFromParams(
      new URLSearchParams("range=5y&category=NOPE&category=MENU&severity=LOUD&view=everything"),
    );
    expect(parsed).toEqual({ ...EMPTY_FILTERS, categories: [AuditCategory.MENU] });
  });

  it("builds the API query from the range, anchored at now", () => {
    const now = new Date("2026-12-24T12:00:00.000Z");
    const qs = new URLSearchParams(toApiQuery({ ...EMPTY_FILTERS, actorId: "u1" }, now, "abc"));
    expect(qs.get("from")).toBe("2026-12-17T12:00:00.000Z");
    expect(qs.get("actorId")).toBe("u1");
    expect(qs.get("cursor")).toBe("abc");
  });

  it("counts active filters", () => {
    expect(activeFilterCount(EMPTY_FILTERS)).toBe(0);
    expect(activeFilterCount({ ...EMPTY_FILTERS, categories: [AuditCategory.MENU, AuditCategory.POS], q: "x" })).toBe(3);
  });
});

describe("reading entries", () => {
  it("formats values the way people read them", () => {
    expect(formatValue(null)).toBeNull();
    expect(formatValue(true)).toBe("Yes");
    expect(formatValue("[changed]")).toMatch(/hidden for security/i);
    expect(formatValue("RESTAURANT_ADMIN")).toBe("Manager");
    expect(formatValue(["a", "b"])).toBe("a, b");
  });

  it("labels fields in plain words", () => {
    expect(fieldLabel("taxRatePercent")).toBe("Tax rate (%)");
    expect(fieldLabel("reorderToQty")).toBe("Reorder to qty");
    expect(fieldLabel("supplierId")).toBe("Supplier");
  });

  it("names non-human actors", () => {
    expect(actorName({ type: AuditActorType.CUSTOMER, id: null, name: null, role: null })).toBe("Guest");
    expect(actorName({ type: AuditActorType.SYSTEM, id: null, name: null, role: null })).toBe("SnapDine");
  });

  it("groups the timeline by day", () => {
    const now = new Date(2026, 11, 24, 15, 0);
    const rows = toRows(
      [
        entry("a", new Date(2026, 11, 24, 14, 0).toISOString()),
        entry("b", new Date(2026, 11, 24, 9, 0).toISOString()),
        entry("c", new Date(2026, 11, 23, 20, 0).toISOString()),
      ],
      now,
    );
    expect(rows.map((r) => (r.kind === "day" ? r.label : r.key))).toEqual(["Today", "a", "b", "Yesterday", "c"]);
    expect(dayLabel(new Date(2026, 11, 20).toISOString(), now)).not.toMatch(/Today|Yesterday/);
  });
});

describe("DiffViewer", () => {
  it("marks old and new values with − / + and Before / After, not just colour", () => {
    render(<DiffViewer changes={{ price: { from: "850", to: "950" }, isAvailable: { from: true, to: false } }} />);
    expect(screen.getByText("Price")).toBeInTheDocument();
    const before = screen.getAllByTestId("diff-before");
    const after = screen.getAllByTestId("diff-after");
    expect(before[0]).toHaveTextContent(/Before:.*850/);
    expect(after[0]).toHaveTextContent(/After:.*950/);
    expect(after[1]).toHaveTextContent("No");
    expect(before[0]!.querySelector("svg")).not.toBeNull();
  });

  it("shows an em dash for a value that didn't exist", () => {
    render(<DiffViewer changes={{ name: { from: null, to: "Soup" } }} />);
    expect(screen.getByTestId("diff-before")).toHaveTextContent("—");
  });
});

describe("chips", () => {
  it("pair colour with an icon and a word", () => {
    render(
      <>
        <CategoryChip category={AuditCategory.POS} />
        <SeverityMarker severity={AuditSeverity.CRITICAL} />
        <OutcomeChip outcome={AuditOutcome.DENIED} />
      </>,
    );
    for (const word of ["Register", "Critical", "Blocked"]) {
      const chip = screen.getByText(word);
      expect(chip.querySelector("svg")).not.toBeNull();
    }
  });

  it("stay quiet for ordinary entries", () => {
    const { container } = render(
      <>
        <SeverityMarker severity={AuditSeverity.INFO} />
        <OutcomeChip outcome={AuditOutcome.SUCCESS} />
      </>,
    );
    expect(container).toBeEmptyDOMElement();
  });
});
