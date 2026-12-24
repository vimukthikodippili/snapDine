"use client";

import { TableStatus, type FloorTable } from "@snapdine/types";
import {
  Button,
  EmptyState,
  ErrorState,
  FloorPlanGrid,
  PageHeader,
  cn,
  formatElapsed,
  useNow,
} from "@snapdine/ui";
import { BellRing, Footprints, HandPlatter, NotebookPen, Play, ReceiptText, SearchX, Wallet } from "lucide-react";
import Link from "next/link";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { useEffect, useState } from "react";
import { FloorSkeleton } from "@/components/tables/floor-skeleton";
import { FloorToolbar, useFloorFilter } from "@/components/tables/floor-toolbar";
import { TableSheet } from "@/components/tables/table-sheet";
import { isCalling, useWaiter } from "@/components/waiter/waiter-provider";
import { errorMessage } from "@/lib/api-client";
import { useTableTransition } from "@/lib/tables/use-table-actions";
import { useAcknowledgeCall } from "@/lib/waiter/use-waiter";

type Scope = "mine" | "all";

function ScopeToggle({
  scope,
  onChange,
  mineCount,
  allCount,
}: {
  scope: Scope;
  onChange: (scope: Scope) => void;
  mineCount: number;
  allCount: number;
}) {
  const options: Array<[Scope, string, number]> = [
    ["mine", "My tables", mineCount],
    ["all", "All tables", allCount],
  ];
  return (
    <div role="radiogroup" aria-label="Which tables to show" className="inline-flex rounded-xl bg-muted p-1">
      {options.map(([value, label, count]) => (
        <button
          key={value}
          type="button"
          role="radio"
          aria-checked={scope === value}
          onClick={() => onChange(value)}
          className={cn(
            "inline-flex h-10 items-center gap-2 rounded-lg px-4 text-sm font-semibold transition-colors",
            scope === value ? "bg-background shadow-sm" : "text-muted-foreground hover:text-foreground",
          )}
        >
          {label}
          <span className="tabular-nums opacity-60">{count}</span>
        </button>
      ))}
    </div>
  );
}

// One card per table that needs the waiter, with the next action one tap away.
function AttentionCard({ table, onOpen }: { table: FloorTable; onOpen: () => void }) {
  const nowMs = useNow();
  const transition = useTableTransition();
  const acknowledge = useAcknowledgeCall();
  const calling = isCalling(table);
  const food = !calling && table.status === TableStatus.READY_TO_SERVE;
  if (calling) {
    return (
      <li className="flex w-64 shrink-0 snap-start flex-col gap-3 rounded-2xl border-2 border-tone-danger bg-card p-4 shadow-sm">
        <button type="button" onClick={onOpen} className="flex items-start justify-between gap-3 text-left">
          <span className="text-3xl font-black leading-none tabular-nums">{table.label}</span>
          <span className="inline-flex items-center gap-1 rounded-full bg-tone-danger px-2.5 py-1 text-xs font-bold text-white motion-safe:animate-pulse">
            <BellRing className="size-3.5" aria-hidden />
            {table.openCall?.reason === "BILL" ? "Wants the bill" : "Calling you"}
          </span>
        </button>
        <p className="text-sm text-muted-foreground">
          Called {formatElapsed(table.openCall!.createdAt, nowMs)} ago
        </p>
        <Button
          size="lg"
          className="h-12 w-full"
          loading={acknowledge.isPending}
          onClick={() => acknowledge.mutate(table.openCall!.id)}
        >
          {!acknowledge.isPending && <Footprints />} On my way
        </Button>
      </li>
    );
  }
  return (
    <li
      className={cn(
        "flex w-64 shrink-0 snap-start flex-col gap-3 rounded-2xl border-2 bg-card p-4 shadow-sm",
        food ? "border-tone-success" : "border-tone-danger",
      )}
    >
      <button type="button" onClick={onOpen} className="flex items-start justify-between gap-3 text-left">
        <span className="text-3xl font-black leading-none tabular-nums">{table.label}</span>
        <span
          className={cn(
            "inline-flex items-center gap-1 rounded-full px-2.5 py-1 text-xs font-bold",
            food ? "bg-tone-success-subtle text-tone-success-foreground" : "bg-tone-danger-subtle text-tone-danger-foreground",
          )}
        >
          {food ? <BellRing className="size-3.5" aria-hidden /> : <ReceiptText className="size-3.5" aria-hidden />}
          {food ? "Food ready" : "Wants the bill"}
        </span>
      </button>
      <p className="text-sm text-muted-foreground">Waiting {formatElapsed(table.statusChangedAt, nowMs)}</p>
      {food ? (
        <Button
          size="lg"
          className="h-12 w-full bg-tone-success text-white hover:bg-tone-success/90"
          loading={transition.isPending}
          onClick={() => transition.mutate({ table, to: TableStatus.OCCUPIED })}
        >
          {!transition.isPending && <HandPlatter />} Mark served
        </Button>
      ) : (
        <Button asChild size="lg" className="h-12 w-full">
          <Link href={`/waiter/payments?table=${table.id}`}>
            <Wallet /> Take payment
          </Link>
        </Button>
      )}
    </li>
  );
}

export function WaiterFloor() {
  const { floor, tables, mine, attention, recentlyChanged, shift } = useWaiter();
  const router = useRouter();
  const pathname = usePathname();
  const params = useSearchParams();

  // Default to "my tables", unless nothing is assigned yet.
  const [scope, setScope] = useState<Scope>("mine");
  const [scopeChosen, setScopeChosen] = useState(false);
  useEffect(() => {
    if (!scopeChosen && floor.isSuccess && mine.length === 0) setScope("all");
  }, [scopeChosen, floor.isSuccess, mine.length]);

  const visible = scope === "mine" ? mine : tables;
  const filter = useFloorFilter(visible);

  // ?table=… (from the bell or a toast) opens that table's sheet.
  const selectedId = params.get("table");
  const selected = tables.find((t) => t.id === selectedId) ?? null;
  const select = (id: string | null) =>
    router.replace(id ? `${pathname}?table=${id}` : pathname, { scroll: false });

  return (
    <div className="space-y-6">
      <PageHeader
        title="My tables"
        description={
          attention.length
            ? `${attention.length} table${attention.length === 1 ? " needs" : "s need"} you now.`
            : "Tap a table for its order and next step."
        }
        actions={
          <ScopeToggle
            scope={scope}
            onChange={(next) => {
              setScopeChosen(true);
              setScope(next);
            }}
            mineCount={mine.length}
            allCount={tables.length}
          />
        }
      />

      {shift.shift.isSuccess && !shift.onShift && (
        <div className="flex flex-col gap-3 rounded-2xl border-2 border-dashed border-primary/40 bg-primary/5 p-4 sm:flex-row sm:items-center">
          <div className="flex-1">
            <p className="font-semibold">You&apos;re off shift</p>
            <p className="text-sm text-muted-foreground">
              Start your shift to have newly seated tables shared with you.
            </p>
          </div>
          <Button size="lg" className="h-12" loading={shift.toggle.isPending} onClick={() => shift.toggle.mutate(true)}>
            {!shift.toggle.isPending && <Play />} Start shift
          </Button>
        </div>
      )}

      {attention.length > 0 && (
        <section aria-label="Tables that need you" className="space-y-3">
          <h2 className="flex items-center gap-2 text-sm font-bold uppercase tracking-wider text-muted-foreground">
            <span className="relative flex size-2.5">
              <span className="absolute inline-flex size-full animate-ping rounded-full bg-destructive opacity-60 motion-reduce:hidden" />
              <span className="relative inline-flex size-2.5 rounded-full bg-destructive" />
            </span>
            Needs you
          </h2>
          <ul className="scrollbar-none -mx-4 flex snap-x gap-3 overflow-x-auto px-4 pb-1">
            {attention.map((table) => (
              <AttentionCard key={table.id} table={table} onOpen={() => select(table.id)} />
            ))}
          </ul>
        </section>
      )}

      {floor.isPending && <FloorSkeleton />}
      {floor.isError && (
        <ErrorState
          title="Couldn't load the tables"
          description={errorMessage(floor.error)}
          action={<Button onClick={() => floor.refetch()}>Try again</Button>}
        />
      )}

      {floor.isSuccess && scope === "mine" && mine.length === 0 && (
        <EmptyState
          icon={<NotebookPen />}
          title="No tables assigned to you"
          description={
            shift.onShift
              ? "Tables are shared out as guests are seated. Until then, you can work from all tables."
              : "Start your shift to receive tables, or work from all tables."
          }
          action={<Button onClick={() => setScope("all")}>Show all tables</Button>}
          className="rounded-xl border bg-card"
        />
      )}

      {floor.isSuccess && visible.length > 0 && (
        <>
          <FloorToolbar scope={visible} filter={filter} />
          {filter.filtered.length ? (
            <FloorPlanGrid
              tables={filter.filtered}
              highlightIds={recentlyChanged}
              selectedId={selectedId}
              onTableClick={(table) => select(table.id)}
            />
          ) : (
            <EmptyState
              icon={<SearchX />}
              title="No tables match"
              description="Try a different status or search."
              action={
                <Button variant="outline" onClick={filter.clear}>
                  Clear filters
                </Button>
              }
            />
          )}
        </>
      )}

      <TableSheet table={selected} mode="waiter" onClose={() => select(null)} />
    </div>
  );
}
