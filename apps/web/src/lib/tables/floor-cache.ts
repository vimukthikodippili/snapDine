import {
  KITCHEN_ACTIVE_STATUSES,
  TableCallStatus,
  type TableCallEvent,
  type FloorTable,
  type OrderCreatedEvent,
  type OrderStatusChangedEvent,
  type TableStatusChangedEvent,
  type WaiterAssignedEvent,
} from "@snapdine/types";

// Pure cache reducers for the live floor. Each returns the SAME array when
// nothing changed, so React Query skips re-rendering and callers can tell
// whether an event actually applied.

export const FLOOR_KEY = ["floor"] as const;

/**
 * Applies a status event. Events can arrive out of order (or after a
 * refetch already returned newer data), so anything older than what the
 * tile shows is ignored.
 */
export function applyStatusEvent(
  tables: FloorTable[] | undefined,
  event: TableStatusChangedEvent,
): FloorTable[] | undefined {
  if (!tables) return tables;
  const index = tables.findIndex((t) => t.id === event.tableId);
  if (index === -1) return tables;
  const current = tables[index];
  if (Date.parse(event.changedAt) < Date.parse(current.statusChangedAt)) return tables;
  if (current.status === event.status && current.statusChangedAt === event.changedAt) {
    return tables;
  }
  const next = [...tables];
  next[index] = { ...current, status: event.status, statusChangedAt: event.changedAt };
  return next;
}

/** Inserts or replaces a table from a full snapshot (table.updated, API responses). */
export function upsertTable(
  tables: FloorTable[] | undefined,
  table: FloorTable,
): FloorTable[] | undefined {
  if (!tables) return tables;
  const index = tables.findIndex((t) => t.id === table.id);
  if (index === -1) return [...tables, table];
  // Never let a snapshot roll a status back past a newer event.
  const current = tables[index];
  const merged =
    Date.parse(table.statusChangedAt) < Date.parse(current.statusChangedAt)
      ? { ...table, status: current.status, statusChangedAt: current.statusChangedAt }
      : table;
  const next = [...tables];
  next[index] = merged;
  return next;
}

export function applyOrderCreated(
  tables: FloorTable[] | undefined,
  event: OrderCreatedEvent,
): FloorTable[] | undefined {
  if (!tables || !event.tableId) return tables;
  return tables.map((t) =>
    t.id === event.tableId ? { ...t, activeOrderCount: t.activeOrderCount + 1 } : t,
  );
}

/** An order left the open set (served, cancelled): one fewer to show. */
export function applyOrderStatusChanged(
  tables: FloorTable[] | undefined,
  event: OrderStatusChangedEvent,
): FloorTable[] | undefined {
  const wasOpen = KITCHEN_ACTIVE_STATUSES.includes(event.previousStatus);
  const isOpen = KITCHEN_ACTIVE_STATUSES.includes(event.status);
  if (!tables || !event.tableId || wasOpen === isOpen) return tables;
  return tables.map((t) =>
    t.id === event.tableId
      ? { ...t, activeOrderCount: Math.max(0, t.activeOrderCount + (isOpen ? 1 : -1)) }
      : t,
  );
}

/** Auto-balancing / shift hand-over gave the table a new waiter. */
export function applyWaiterAssigned(
  tables: FloorTable[] | undefined,
  event: WaiterAssignedEvent,
): FloorTable[] | undefined {
  if (!tables) return tables;
  const index = tables.findIndex((t) => t.id === event.tableId);
  if (index === -1 || tables[index].assignedWaiter?.id === event.waiterId) return tables;
  const next = [...tables];
  next[index] = { ...tables[index], assignedWaiter: { id: event.waiterId, name: event.waiterName } };
  return next;
}

/** "Call waiter" raised / acknowledged / resolved: update the tile's bell. */
export function applyTableCall(
  tables: FloorTable[] | undefined,
  event: TableCallEvent,
): FloorTable[] | undefined {
  if (!tables) return tables;
  const index = tables.findIndex((t) => t.id === event.tableId);
  if (index === -1) return tables;
  const { call } = event;
  const next = [...tables];
  next[index] = {
    ...tables[index],
    openCall:
      call.status === TableCallStatus.RESOLVED
        ? null
        : { id: call.id, reason: call.reason, status: call.status, createdAt: call.createdAt },
  };
  return next;
}
