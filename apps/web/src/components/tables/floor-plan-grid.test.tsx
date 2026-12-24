import { TableStatus, type FloorTable } from "@snapdine/types";
import { FloorPlanGrid, groupBySection } from "@snapdine/ui";
import { fireEvent, render, screen, within } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";

let n = 0;
const table = (overrides: Partial<FloorTable>): FloorTable => ({
  id: `t${++n}`,
  label: "T",
  capacity: 2,
  section: null,
  sortOrder: 0,
  status: TableStatus.AVAILABLE,
  statusChangedAt: new Date(Date.now() - 12 * 60_000).toISOString(),
  qrIssuedAt: null,
  assignedWaiter: null,
  activeOrderCount: 0,
  billSettled: false,
  openCall: null,
  ...overrides,
});

describe("groupBySection", () => {
  it("puts unsectioned tables first and sorts labels naturally (T2 before T10)", () => {
    const groups = groupBySection([
      table({ label: "T10" }),
      table({ label: "P1", section: "Patio" }),
      table({ label: "T2" }),
      table({ label: "B1", section: "Bar" }),
    ]);
    expect(groups.map((g) => g.section)).toEqual(["Main floor", "Bar", "Patio"]);
    expect(groups[0].tables.map((t) => t.label)).toEqual(["T2", "T10"]);
  });

  it("respects sortOrder before label", () => {
    const [group] = groupBySection([table({ label: "A", sortOrder: 2 }), table({ label: "B", sortOrder: 1 })]);
    expect(group.tables.map((t) => t.label)).toEqual(["B", "A"]);
  });
});

describe("FloorPlanGrid", () => {
  it("renders each table as an accessible, colorblind-safe tile", () => {
    render(
      <FloorPlanGrid
        tables={[
          table({
            label: "T4",
            status: TableStatus.NEEDS_BILL,
            assignedWaiter: { id: "w1", name: "Wendy Waiter" },
          }),
        ]}
      />,
    );
    const tile = screen.getByRole("button", {
      name: "Table T4, Needs bill, for 12 minutes, assigned to Wendy Waiter",
    });
    // Status is carried by text + icon, not color alone.
    expect(within(tile).getByText("Needs bill")).toBeInTheDocument();
    expect(within(tile).getByText("12m")).toBeInTheDocument();
  });

  it("shows section headings only when there is more than one section", () => {
    const { rerender } = render(<FloorPlanGrid tables={[table({ label: "T1" })]} />);
    expect(screen.queryByRole("heading")).not.toBeInTheDocument();
    rerender(<FloorPlanGrid tables={[table({ label: "T1" }), table({ label: "P1", section: "Patio" })]} />);
    expect(screen.getByRole("heading", { name: /Patio/ })).toBeInTheDocument();
  });

  it("reports clicks with the table", () => {
    const onTableClick = vi.fn();
    const t1 = table({ label: "T1" });
    render(<FloorPlanGrid tables={[t1]} onTableClick={onTableClick} />);
    fireEvent.click(screen.getByRole("button", { name: /Table T1/ }));
    expect(onTableClick).toHaveBeenCalledWith(t1);
  });
});
