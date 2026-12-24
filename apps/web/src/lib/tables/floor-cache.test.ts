import { OrderSource, TableStatus, type FloorTable, type TableStatusChangedEvent } from "@snapdine/types";
import { describe, expect, it } from "vitest";
import { applyOrderCreated, applyStatusEvent, upsertTable } from "./floor-cache";

const table = (overrides: Partial<FloorTable> = {}): FloorTable => ({
  id: "t1",
  label: "T1",
  capacity: 4,
  section: null,
  sortOrder: 0,
  status: TableStatus.OCCUPIED,
  statusChangedAt: "2026-10-19T10:00:00.000Z",
  qrIssuedAt: null,
  assignedWaiter: null,
  activeOrderCount: 0,
  billSettled: false,
  openCall: null,
  ...overrides,
});

const event = (overrides: Partial<TableStatusChangedEvent> = {}): TableStatusChangedEvent => ({
  restaurantId: "r1",
  tableId: "t1",
  status: TableStatus.ORDERED,
  previousStatus: TableStatus.OCCUPIED,
  changedAt: "2026-10-19T10:05:00.000Z",
  isOverride: false,
  actor: { type: "SYSTEM" },
  ...overrides,
});

describe("applyStatusEvent", () => {
  it("applies a newer event", () => {
    const [updated] = applyStatusEvent([table()], event())!;
    expect(updated).toMatchObject({
      status: "ORDERED",
      statusChangedAt: "2026-10-19T10:05:00.000Z",
    });
  });

  it("ignores an event older than what the tile shows (out-of-order delivery)", () => {
    const tables = [table({ status: TableStatus.READY_TO_SERVE, statusChangedAt: "2026-10-19T10:10:00.000Z" })];
    expect(applyStatusEvent(tables, event())).toBe(tables);
  });

  it("returns the same array for unknown tables and duplicates", () => {
    const tables = [table()];
    expect(applyStatusEvent(tables, event({ tableId: "other" }))).toBe(tables);
    const applied = applyStatusEvent(tables, event())!;
    expect(applyStatusEvent(applied, event())).toBe(applied);
  });

  it("applies an event on top of an optimistic update (same status, newer time)", () => {
    const optimistic = [table({ status: TableStatus.ORDERED })];
    const [updated] = applyStatusEvent(optimistic, event())!;
    expect(updated.statusChangedAt).toBe("2026-10-19T10:05:00.000Z");
  });
});

describe("upsertTable", () => {
  it("adds new tables and replaces known ones", () => {
    expect(upsertTable([table()], table({ id: "t2", label: "T2" }))).toHaveLength(2);
    const [renamed] = upsertTable([table()], table({ label: "Window" }))!;
    expect(renamed.label).toBe("Window");
  });

  it("never rolls a status back past a newer event", () => {
    const live = [table({ status: TableStatus.NEEDS_BILL, statusChangedAt: "2026-10-19T10:20:00.000Z" })];
    const [merged] = upsertTable(live, table({ section: "Patio" }))!;
    expect(merged).toMatchObject({ section: "Patio", status: "NEEDS_BILL" });
  });
});

describe("applyOrderCreated", () => {
  it("bumps the table's open-order count", () => {
    const [updated] = applyOrderCreated([table()], {
      restaurantId: "r1",
      orderId: "o1",
      source: OrderSource.QR_GUEST,
      tableId: "t1",
      status: "PLACED" as never,
    })!;
    expect(updated.activeOrderCount).toBe(1);
  });
});
