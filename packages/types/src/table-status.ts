import { TableCallReason, TableCallStatus, TableStatus, UserRole } from './enums';

// The table-status state machine, shared by the API (which enforces it) and
// the web app (which uses it to decide which action buttons to offer), so
// the two can never disagree about what is legal.
//
//   AVAILABLE → OCCUPIED → ORDERED → READY_TO_SERVE → OCCUPIED (served) …
//   … → NEEDS_BILL → CLEANING → AVAILABLE
//
// Anything not listed here is only reachable through a logged manual
// override (see TABLE_OVERRIDE_ROLES).

/** Who is allowed to perform a transition through the normal workflow. */
export type TransitionActor = UserRole | 'GUEST' | 'SYSTEM';

export interface TableTransitionRule {
  to: TableStatus;
  /** Who may trigger it. SYSTEM = backend side effect (e.g. order placed). */
  by: readonly TransitionActor[];
  /** Short staff-facing verb for the action button. */
  action: string;
}

const STAFF_FLOOR = [UserRole.RESTAURANT_ADMIN, UserRole.WAITER] as const;

export const TABLE_TRANSITIONS: Record<TableStatus, readonly TableTransitionRule[]> = {
  [TableStatus.AVAILABLE]: [
    { to: TableStatus.OCCUPIED, by: ['GUEST', ...STAFF_FLOOR], action: 'Seat guests' },
  ],
  [TableStatus.OCCUPIED]: [
    { to: TableStatus.ORDERED, by: ['SYSTEM'], action: 'Order placed' },
    { to: TableStatus.NEEDS_BILL, by: ['GUEST', ...STAFF_FLOOR], action: 'Request bill' },
    // Module 6: guests paid from their phones (or never ordered) and left.
    // The API refuses it while anything is unpaid (BILL_UNPAID).
    { to: TableStatus.CLEANING, by: STAFF_FLOOR, action: 'Guests left' },
  ],
  // Module 4: food readiness is now driven by orders on the KDS, so these
  // are SYSTEM steps (an admin can still override with a reason).
  [TableStatus.ORDERED]: [
    { to: TableStatus.READY_TO_SERVE, by: ['SYSTEM'], action: 'Order ready' },
    { to: TableStatus.OCCUPIED, by: ['SYSTEM'], action: 'Order rejected' },
  ],
  // A *new* order never moves READY_TO_SERVE → ORDERED (it must not hide
  // food that is already waiting); serving the table returns it to ORDERED
  // if more food is still cooking. The SYSTEM step below is only used when
  // the kitchen recalls the last ready order.
  [TableStatus.READY_TO_SERVE]: [
    { to: TableStatus.OCCUPIED, by: STAFF_FLOOR, action: 'Mark served' },
    { to: TableStatus.ORDERED, by: ['SYSTEM'], action: 'Order recalled' },
    { to: TableStatus.NEEDS_BILL, by: ['GUEST', ...STAFF_FLOOR], action: 'Request bill' },
  ],
  [TableStatus.NEEDS_BILL]: [
    { to: TableStatus.ORDERED, by: ['SYSTEM'], action: 'Order placed' },
    { to: TableStatus.CLEANING, by: STAFF_FLOOR, action: 'Settle & clear' },
  ],
  [TableStatus.CLEANING]: [
    { to: TableStatus.AVAILABLE, by: STAFF_FLOOR, action: 'Table is clean' },
  ],
};

/** Roles allowed to force any status with a logged reason. */
export const TABLE_OVERRIDE_ROLES: readonly UserRole[] = STAFF_FLOOR;

export const OVERRIDE_REASON_MIN = 3;
export const OVERRIDE_REASON_MAX = 200;

export function findTransition(
  from: TableStatus,
  to: TableStatus,
): TableTransitionRule | undefined {
  return TABLE_TRANSITIONS[from].find((rule) => rule.to === to);
}

/** Workflow actions a given actor may take from `from` (excludes SYSTEM-only ones). */
export function availableTransitions(
  from: TableStatus,
  actor: TransitionActor,
): TableTransitionRule[] {
  return TABLE_TRANSITIONS[from].filter((rule) => rule.by.includes(actor));
}

// Statuses during which a guest party is seated at the table. Leaving this
// set (→ CLEANING / AVAILABLE) ends the seating, invalidating old guest tokens.
export const SEATED_STATUSES: readonly TableStatus[] = [
  TableStatus.OCCUPIED,
  TableStatus.ORDERED,
  TableStatus.READY_TO_SERVE,
  TableStatus.NEEDS_BILL,
];

// --- Floor snapshot DTOs (GET /staff/tables, table.updated event) ----------

export interface FloorTable {
  id: string;
  label: string;
  capacity: number;
  section: string | null;
  sortOrder: number;
  status: TableStatus;
  statusChangedAt: string; // ISO-8601
  qrIssuedAt: string | null;
  assignedWaiter: { id: string; name: string } | null;
  activeOrderCount: number;
  /** Module 6: the seated party has paid everything (table still seated). */
  billSettled: boolean;
  /** Module 6: a guest pressed "Call waiter" and nobody has resolved it. */
  openCall: TableCallSummary | null;
}

export interface TableCallSummary {
  id: string;
  reason: TableCallReason;
  status: TableCallStatus;
  createdAt: string;
}

export type TableActorType = 'STAFF' | 'GUEST' | 'SYSTEM';

export interface TableStatusLogEntry {
  id: string;
  fromStatus: TableStatus;
  toStatus: TableStatus;
  actorType: TableActorType;
  actor: { id: string; name: string } | null;
  reason: string | null;
  isOverride: boolean;
  createdAt: string;
}
