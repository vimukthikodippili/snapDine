"use client";

import {
  OVERRIDE_REASON_MAX,
  OVERRIDE_REASON_MIN,
  SEATED_STATUSES,
  TableStatus,
  availableTransitions,
  type FloorTable,
  type TableStatusLogEntry,
  type UserRole,
} from "@snapdine/types";
import {
  Badge,
  Button,
  ElapsedTime,
  Label,
  Sheet,
  SheetBody,
  SheetContent,
  SheetDescription,
  SheetHeader,
  SheetTitle,
  Skeleton,
  TABLE_STATUS_META,
  TONE_CLASSES,
  TableStatusBadge,
  cn,
  formatElapsed,
  useNow,
} from "@snapdine/ui";
import {
  ArrowRight,
  BellRing,
  CheckCircle2,
  CirclePlus,
  HandPlatter,
  Wallet,
  History,
  QrCode,
  ReceiptText,
  ShieldAlert,
  UserRound,
  Users,
} from "lucide-react";
import Link from "next/link";
import { useEffect, useState } from "react";
import { useAuth } from "@/lib/auth/auth-context";
import { orderStatusMeta } from "@/lib/orders/order-status-meta";
import { assignable, memberName, useStaffOverview } from "@/lib/staff/use-staff";
import {
  useTableHistory,
  useTableOrders,
  useTableTransition,
  useUpdateTable,
} from "@/lib/tables/use-table-actions";
import { useAcknowledgeCall, useResolveCall, useServeOrder } from "@/lib/waiter/use-waiter";

const priceFormat = new Intl.NumberFormat("en-IN", { style: "currency", currency: "INR" });

const ACTION_HINTS: Partial<Record<TableStatus, string>> = {
  [TableStatus.CLEANING]: "Use once the bill has been paid and guests have left.",
  [TableStatus.OCCUPIED]: "Food has reached the table.",
};

function Section({
  title,
  icon: Icon,
  children,
  action,
}: {
  title: string;
  icon: React.ComponentType<{ className?: string }>;
  children: React.ReactNode;
  action?: React.ReactNode;
}) {
  return (
    <section className="space-y-3">
      <div className="flex items-center justify-between gap-2">
        <h3 className="flex items-center gap-2 text-sm font-semibold uppercase tracking-wider text-muted-foreground">
          <Icon className="size-4" />
          {title}
        </h3>
        {action}
      </div>
      {children}
    </section>
  );
}

// --- Guest call (Module 6) -------------------------------------------------------

function GuestCall({ table }: { table: FloorTable }) {
  const acknowledge = useAcknowledgeCall();
  const resolve = useResolveCall();
  const call = table.openCall;
  if (!call) return null;
  const what = call.reason === "BILL" ? "Asked for the bill" : call.reason === "HELP" ? "Needs something" : "Called for a waiter";
  return (
    <div
      role="alert"
      className={cn(
        "flex flex-col gap-3 rounded-xl border-2 p-4",
        call.status === "OPEN" ? "border-tone-danger bg-tone-danger-subtle" : "border-tone-success bg-tone-success-subtle",
      )}
    >
      <p className="flex items-center gap-2 font-semibold">
        <BellRing className="size-4" aria-hidden />
        {what} · <ElapsedTime since={call.createdAt} />
      </p>
      <div className="grid grid-cols-2 gap-2">
        {call.status === "OPEN" ? (
          <Button size="lg" loading={acknowledge.isPending} onClick={() => acknowledge.mutate(call.id)}>
            On my way
          </Button>
        ) : (
          <span className="self-center text-sm font-medium text-tone-success-foreground">Guest knows you’re coming</span>
        )}
        <Button size="lg" variant="outline" className="bg-background" loading={resolve.isPending} onClick={() => resolve.mutate(call.id)}>
          Done
        </Button>
      </div>
    </div>
  );
}

// --- Next steps -------------------------------------------------------------

function NextSteps({ table, role, mode }: { table: FloorTable; role: UserRole; mode: "admin" | "waiter" }) {
  const transition = useTableTransition();
  // Waiters settle a bill through Take payment, which clears the table once
  // the money is recorded — never "clear" an unpaid table by hand.
  const actions = availableTransitions(table.status, role).filter(
    (a) =>
      !(mode === "waiter" && table.status === TableStatus.NEEDS_BILL && a.to === TableStatus.CLEANING) &&
      // Module 6: guests paid from their phones (or never ordered) and left.
      !(
        table.status === TableStatus.OCCUPIED &&
        a.to === TableStatus.CLEANING &&
        !table.billSettled &&
        table.activeOrderCount > 0
      ),
  );

  if (!actions.length) {
    return (
      <p className="rounded-lg bg-muted px-4 py-3 text-sm text-muted-foreground">
        {table.status === TableStatus.ORDERED
          ? "Waiting for the kitchen to mark this order ready."
          : table.status === TableStatus.OCCUPIED
            ? "Guests are seated. The table moves on automatically when they order."
            : "Nothing to do for this table right now."}
      </p>
    );
  }

  return (
    <div className="grid gap-2">
      {actions.map((action, index) => {
        const target = TABLE_STATUS_META[action.to];
        const Icon = target.icon;
        const pending =
          transition.isPending && transition.variables?.to === action.to && !transition.variables.override;
        return (
          <div key={action.to}>
            <Button
              size="lg"
              variant={index === 0 ? "default" : "outline"}
              className="w-full justify-between"
              loading={pending}
              disabled={transition.isPending}
              onClick={() => transition.mutate({ table, to: action.to })}
            >
              <span className="inline-flex items-center gap-2">
                {!pending && <Icon />}
                {action.action}
              </span>
              <span className="inline-flex items-center gap-1 text-xs font-medium opacity-80">
                → {target.label} <ArrowRight className="size-3.5" />
              </span>
            </Button>
            {ACTION_HINTS[action.to] && (
              <p className="mt-1.5 px-1 text-xs text-muted-foreground">{ACTION_HINTS[action.to]}</p>
            )}
          </div>
        );
      })}
    </div>
  );
}

// --- Order --------------------------------------------------------------------

function OpenOrders({ table, mode }: { table: FloorTable; mode: "admin" | "waiter" }) {
  const relevant = table.activeOrderCount > 0 || SEATED_STATUSES.includes(table.status);
  const orders = useTableOrders(table.id, relevant);
  const serve = useServeOrder();
  if (!relevant) return null;

  return (
    <Section title="Order" icon={ReceiptText}>
      {orders.isPending && <Skeleton className="h-20 w-full" />}
      {orders.isError && (
        <p className="text-sm text-destructive">Couldn&apos;t load the order. Close and reopen the table to try again.</p>
      )}
      {orders.data?.length === 0 && (
        <p className="rounded-lg bg-muted px-4 py-3 text-sm text-muted-foreground">
          No order yet — guests can order from the QR menu.
        </p>
      )}
      {!!orders.data?.length && (
        <ul className="divide-y rounded-xl border">
          {orders.data.map((order) => (
            <li key={order.id} className="space-y-2 p-3.5">
              <div className="flex items-center justify-between text-xs text-muted-foreground">
                <span>
                  Placed {new Date(order.createdAt).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" })}
                </span>
                <span className="flex items-center gap-1.5">
                  {order.source === "WAITER_MANUAL" && <Badge variant="neutral">Waiter</Badge>}
                  <Badge variant={orderStatusMeta(order.status).variant}>
                    {orderStatusMeta(order.status).label}
                  </Badge>
                </span>
              </div>
              <ul className="space-y-1 text-sm">
                {order.items.map((item) => (
                  <li key={item.id} className="flex justify-between gap-3">
                    <span>
                      <span className="font-semibold tabular-nums">{item.quantity}×</span> {item.menuItem.name}
                      {item.notes && <span className="block text-xs text-muted-foreground">“{item.notes}”</span>}
                    </span>
                  </li>
                ))}
              </ul>
              <div className="flex items-center justify-between gap-3">
                {mode === "waiter" && order.status === "READY" ? (
                  <Button
                    size="lg"
                    className="h-12 flex-1 bg-tone-success text-white hover:bg-tone-success/90"
                    loading={serve.isPending && serve.variables?.orderId === order.id}
                    disabled={serve.isPending}
                    onClick={() => serve.mutate({ orderId: order.id, tableId: table.id, tableLabel: table.label })}
                  >
                    <HandPlatter /> Mark served
                  </Button>
                ) : (
                  <span />
                )}
                <p className="text-sm font-semibold tabular-nums">
                  {priceFormat.format(Number(order.totalAmount))}
                </p>
              </div>
            </li>
          ))}
        </ul>
      )}
    </Section>
  );
}

// --- Assignment (admin) ---------------------------------------------------------

function Assignment({ table }: { table: FloorTable }) {
  const update = useUpdateTable();
  const staff = useStaffOverview();
  const people = assignable(staff.data?.members);

  return (
    <Section title="Assigned waiter" icon={UserRound}>
      <Label htmlFor="assign-waiter" className="sr-only">
        Assigned waiter
      </Label>
      <select
        id="assign-waiter"
        value={table.assignedWaiter?.id ?? ""}
        disabled={staff.isPending || update.isPending}
        onChange={(e) => update.mutate({ id: table.id, assignedWaiterId: e.target.value || null })}
        className="h-11 w-full rounded-lg border border-input bg-background px-3 text-sm shadow-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:opacity-60"
      >
        <option value="">Unassigned</option>
        {people.map((u) => (
          <option key={u.id} value={u.id}>
            {memberName(u)}
            {u.role === "RESTAURANT_ADMIN" ? " (admin)" : ""}
          </option>
        ))}
      </select>
      {!staff.isPending && people.filter((u) => u.role === "WAITER").length === 0 && (
        <p className="text-xs text-muted-foreground">No waiters yet — add staff accounts to assign tables.</p>
      )}
    </Section>
  );
}

// --- Override -------------------------------------------------------------------

function Override({ table }: { table: FloorTable }) {
  const transition = useTableTransition();
  const [open, setOpen] = useState(false);
  const [to, setTo] = useState<TableStatus | null>(null);
  const [reason, setReason] = useState("");
  const [touched, setTouched] = useState(false);

  // Reset when switching tables or after the status changes underneath us.
  useEffect(() => {
    setOpen(false);
    setTo(null);
    setReason("");
    setTouched(false);
  }, [table.id, table.status]);

  const trimmed = reason.trim();
  const reasonError =
    trimmed.length < OVERRIDE_REASON_MIN ? `Give a short reason (at least ${OVERRIDE_REASON_MIN} characters).` : null;

  if (!open) {
    return (
      <Button variant="ghost" className="w-full text-muted-foreground" onClick={() => setOpen(true)}>
        <ShieldAlert /> Fix status manually…
      </Button>
    );
  }

  return (
    <Section title="Manual override" icon={ShieldAlert}>
      <form
        className="space-y-4 rounded-xl border border-tone-warning/40 bg-tone-warning-subtle/40 p-4"
        onSubmit={(e) => {
          e.preventDefault();
          setTouched(true);
          if (!to || reasonError) return;
          transition.mutate({ table, to, override: true, reason: trimmed });
        }}
      >
        <p className="text-sm text-muted-foreground">
          For when reality and the screen disagree — e.g. a walk-out. Overrides skip the normal flow and are
          recorded with your name and reason.
        </p>
        <fieldset className="space-y-2">
          <legend className="mb-2 text-sm font-medium">Set table to</legend>
          <div className="grid grid-cols-2 gap-2">
            {Object.values(TableStatus)
              .filter((s) => s !== table.status)
              .map((status) => {
                const meta = TABLE_STATUS_META[status];
                const Icon = meta.icon;
                const checked = to === status;
                return (
                  <label
                    key={status}
                    className={cn(
                      "flex cursor-pointer items-center gap-2 rounded-lg border-2 bg-background px-3 py-2.5 text-sm font-medium transition-colors",
                      checked ? "border-primary" : "border-transparent hover:border-border",
                    )}
                  >
                    <input
                      type="radio"
                      name="override-status"
                      value={status}
                      checked={checked}
                      onChange={() => setTo(status)}
                      className="sr-only"
                    />
                    <span
                      className={cn(
                        "flex size-6 items-center justify-center rounded-full",
                        TONE_CLASSES[meta.tone].badge,
                      )}
                    >
                      <Icon className="size-3.5" aria-hidden />
                    </span>
                    {meta.label}
                  </label>
                );
              })}
          </div>
          {touched && !to && <p className="text-sm text-destructive">Choose the status to set.</p>}
        </fieldset>
        <div className="grid gap-2">
          <Label htmlFor="override-reason">Reason</Label>
          <textarea
            id="override-reason"
            value={reason}
            maxLength={OVERRIDE_REASON_MAX}
            onChange={(e) => setReason(e.target.value)}
            onBlur={() => setTouched(true)}
            rows={2}
            placeholder="e.g. Guests left without paying"
            aria-invalid={touched && !!reasonError}
            aria-describedby="override-reason-message"
            className="w-full resize-none rounded-lg border border-input bg-background px-3.5 py-2.5 text-sm shadow-sm placeholder:text-muted-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring aria-[invalid=true]:border-destructive"
          />
          <p
            id="override-reason-message"
            className={cn("flex justify-between text-xs", touched && reasonError ? "text-destructive" : "text-muted-foreground")}
          >
            <span>{touched && reasonError ? reasonError : "Visible to your team in the table history."}</span>
            <span className="tabular-nums">
              {reason.length}/{OVERRIDE_REASON_MAX}
            </span>
          </p>
        </div>
        <div className="flex gap-2">
          <Button type="button" variant="outline" onClick={() => setOpen(false)} disabled={transition.isPending}>
            Cancel
          </Button>
          <Button type="submit" className="flex-1" loading={transition.isPending && !!transition.variables?.override}>
            {to ? `Set to ${TABLE_STATUS_META[to].label}` : "Override status"}
          </Button>
        </div>
      </form>
    </Section>
  );
}

// --- History ----------------------------------------------------------------------

function HistoryEntry({ entry, nowMs }: { entry: TableStatusLogEntry; nowMs: number }) {
  const meta = TABLE_STATUS_META[entry.toStatus];
  const who = entry.actor?.name ?? (entry.actorType === "GUEST" ? "Guest" : "SnapDine");
  return (
    <li className="relative flex gap-3 pb-5 last:pb-0">
      <span className="absolute left-[11px] top-7 h-[calc(100%-1.75rem)] w-px bg-border last:hidden" aria-hidden />
      <span
        className={cn(
          "relative z-10 flex size-6 shrink-0 items-center justify-center rounded-full",
          TONE_CLASSES[meta.tone].badge,
        )}
        aria-hidden
      >
        <meta.icon className="size-3.5" />
      </span>
      <div className="min-w-0 flex-1 space-y-1">
        <p className="text-sm">
          <span className="font-semibold">{meta.label}</span>
          <span className="text-muted-foreground"> · {who}</span>
          {entry.isOverride && (
            <Badge variant="warning" className="ml-2 align-middle">
              Override
            </Badge>
          )}
        </p>
        {entry.reason && (
          <p className="rounded-md bg-muted px-2.5 py-1.5 text-sm italic text-muted-foreground">“{entry.reason}”</p>
        )}
        <p className="text-xs text-muted-foreground">
          <time dateTime={entry.createdAt} title={new Date(entry.createdAt).toLocaleString()}>
            {formatElapsed(entry.createdAt, nowMs) === "just now"
              ? "just now"
              : `${formatElapsed(entry.createdAt, nowMs)} ago`}
          </time>
        </p>
      </div>
    </li>
  );
}

function StatusHistory({ table }: { table: FloorTable }) {
  const history = useTableHistory(table.id);
  const nowMs = useNow();
  // Refetch when the status changes so the timeline stays in step with the tile.
  const { refetch } = history;
  useEffect(() => {
    void refetch();
  }, [table.statusChangedAt, refetch]);

  return (
    <Section title="History" icon={History}>
      {history.isPending && <Skeleton className="h-24 w-full" />}
      {history.data?.length === 0 && <p className="text-sm text-muted-foreground">No status changes yet.</p>}
      {!!history.data?.length && (
        <ol>
          {history.data.map((entry) => (
            <HistoryEntry key={entry.id} entry={entry} nowMs={nowMs} />
          ))}
        </ol>
      )}
    </Section>
  );
}

// --- Sheet ----------------------------------------------------------------------

export function TableSheet({
  table,
  mode,
  onClose,
  onShowQr,
}: {
  /** Live table from the floor cache; null closes the sheet. */
  table: FloorTable | null;
  mode: "admin" | "waiter";
  onClose: () => void;
  onShowQr?: (table: FloorTable) => void;
}) {
  const { user } = useAuth();
  if (!user) return null;

  return (
    <Sheet open={!!table} onOpenChange={(open) => !open && onClose()}>
      <SheetContent aria-describedby={undefined}>
        {table && (
          <>
            <SheetHeader>
              <div className="flex items-center gap-3">
                <SheetTitle className="text-2xl">Table {table.label}</SheetTitle>
                <TableStatusBadge status={table.status} />
              </div>
              <SheetDescription className="flex flex-wrap items-center gap-x-3 gap-y-1">
                <span>
                  {TABLE_STATUS_META[table.status].description} for{" "}
                  <ElapsedTime since={table.statusChangedAt} className="font-medium text-foreground" />
                </span>
                <span className="inline-flex items-center gap-1">
                  <Users className="size-3.5" aria-hidden /> {table.capacity} seats
                </span>
                {table.section && <span>{table.section}</span>}
                {mode === "waiter" && table.assignedWaiter && (
                  <span className="inline-flex items-center gap-1">
                    <UserRound className="size-3.5" aria-hidden /> {table.assignedWaiter.name}
                  </span>
                )}
              </SheetDescription>
            </SheetHeader>
            <SheetBody>
              <GuestCall table={table} />
              {table.billSettled && (
                <p className="flex items-center gap-2 rounded-xl bg-tone-success-subtle px-4 py-3 text-sm font-semibold text-tone-success-foreground">
                  <CheckCircle2 className="size-4" aria-hidden /> Paid in full from the guests’ phones
                </p>
              )}
              <Section title="Next step" icon={ArrowRight}>
                <NextSteps table={table} role={user.role} mode={mode} />
              </Section>
              <OpenOrders table={table} mode={mode} />
              {mode === "admin" && (
                <>
                  <Assignment table={table} />
                  <Button variant="outline" className="w-full" onClick={() => onShowQr?.(table)}>
                    <QrCode /> {table.qrIssuedAt ? "QR code" : "Create QR code"}
                  </Button>
                </>
              )}
              <Override table={table} />
              <StatusHistory table={table} />
            </SheetBody>
            {mode === "waiter" && table.status !== TableStatus.CLEANING && (
              <div className="grid grid-cols-2 gap-2 border-t bg-card p-3 pb-[max(0.75rem,env(safe-area-inset-bottom))]">
                <Button asChild size="lg" variant="outline" className="h-14 text-base">
                  <Link href={`/waiter/order/new?table=${table.id}`}>
                    <CirclePlus /> {table.status === TableStatus.AVAILABLE ? "Seat & order" : "Add order"}
                  </Link>
                </Button>
                <Button
                  asChild={SEATED_STATUSES.includes(table.status)}
                  size="lg"
                  className="h-14 text-base"
                  disabled={!SEATED_STATUSES.includes(table.status)}
                >
                  {SEATED_STATUSES.includes(table.status) ? (
                    <Link href={`/waiter/payments?table=${table.id}`}>
                      <Wallet /> Take payment
                    </Link>
                  ) : (
                    <span>
                      <Wallet /> Take payment
                    </span>
                  )}
                </Button>
              </div>
            )}
          </>
        )}
      </SheetContent>
    </Sheet>
  );
}
