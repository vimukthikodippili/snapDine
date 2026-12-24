"use client";

import { BillingStatus, PlanCode, type SuperAdminRestaurantRow } from "@snapdine/types";
import {
  Badge,
  Button,
  DataTable,
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
  ErrorState,
  Input,
  NativeSelect,
  cn,
  type ColumnDef,
} from "@snapdine/ui";
import { IndianRupee, MoreHorizontal, Search, Store } from "lucide-react";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { useEffect, useMemo, useState } from "react";
import { errorMessage } from "@/lib/api-client";
import { STATUS_META, daysUntil, formatDate, formatPrice } from "@/lib/billing/billing-ui";
import { ACTION_META, actionsFor, filtersToSearch, parseFilters } from "@/lib/super-admin/console";
import {
  LIST_LIMIT,
  useRestaurantList,
  type RestaurantFilters,
  type SupportAction,
} from "@/lib/super-admin/use-super-admin";
import { BillingStatusBadge } from "@/components/billing/billing-status-badge";
import { RestaurantDetailSheet } from "./restaurant-detail-sheet";
import { SupportActionDialog } from "./support-action-dialog";

const STATUS_ORDER = [
  BillingStatus.ACTIVE,
  BillingStatus.TRIALING,
  BillingStatus.PAST_DUE,
  BillingStatus.SUSPENDED,
  BillingStatus.CANCELLED,
];
// Sorting by status puts the ones that need attention first.
const STATUS_RANK: Record<BillingStatus, number> = {
  [BillingStatus.PAST_DUE]: 0,
  [BillingStatus.SUSPENDED]: 1,
  [BillingStatus.TRIALING]: 2,
  [BillingStatus.ACTIVE]: 3,
  [BillingStatus.CANCELLED]: 4,
};

function nextDateLabel(row: SuperAdminRestaurantRow): string {
  switch (row.status) {
    case BillingStatus.TRIALING:
      return "Trial ends";
    case BillingStatus.PAST_DUE:
      return "Grace ends";
    case BillingStatus.ACTIVE:
      return "Renews";
    default:
      return "";
  }
}

export function RestaurantsConsole() {
  const router = useRouter();
  const pathname = usePathname();
  const searchParams = useSearchParams();
  const filters = useMemo(() => parseFilters(searchParams), [searchParams]);
  const [search, setSearch] = useState(filters.q);
  const [detailId, setDetailId] = useState<string | null>(null);
  const [action, setAction] = useState<{ row: SuperAdminRestaurantRow; action: SupportAction } | null>(null);
  const list = useRestaurantList(filters);

  const setFilters = (next: Partial<RestaurantFilters>) =>
    router.replace(`${pathname}${filtersToSearch({ ...filters, ...next })}`, { scroll: false });

  // Debounced search → URL (and so → query).
  useEffect(() => {
    if (search.trim() === filters.q.trim()) return;
    const t = setTimeout(() => setFilters({ q: search }), 300);
    return () => clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [search]);

  const columns = useMemo<ColumnDef<SuperAdminRestaurantRow, unknown>[]>(
    () => [
      {
        id: "name",
        header: "Restaurant",
        accessorFn: (r) => r.name.toLowerCase(),
        cell: ({ row: { original: r } }) => (
          <div className="min-w-[12rem]">
            <p className="font-semibold">{r.name}</p>
            <p className="truncate text-xs text-muted-foreground">
              {r.city}
              {r.ownerEmail ? ` · ${r.ownerEmail}` : ""}
            </p>
          </div>
        ),
      },
      {
        id: "plan",
        header: "Plan",
        accessorFn: (r) => r.plan.name,
        cell: ({ row: { original: r } }) => (
          <span className="whitespace-nowrap">
            {r.plan.name}
            {r.interval && <span className="text-xs text-muted-foreground"> · {r.interval === "YEARLY" ? "yearly" : "monthly"}</span>}
          </span>
        ),
      },
      {
        id: "status",
        header: "Status",
        accessorFn: (r) => STATUS_RANK[r.status],
        cell: ({ row: { original: r } }) => <BillingStatusBadge status={r.status} />,
      },
      {
        id: "nextBillingDate",
        header: "Next date",
        accessorFn: (r) => (r.nextBillingDate ? Date.parse(r.nextBillingDate) : Number.MAX_SAFE_INTEGER),
        cell: ({ row: { original: r } }) => {
          if (!r.nextBillingDate) return <span className="text-muted-foreground">—</span>;
          const days = daysUntil(r.nextBillingDate);
          const soon = days !== null && days <= 3 && r.status !== BillingStatus.ACTIVE;
          return (
            <div className="whitespace-nowrap">
              <p className={cn("tabular-nums", soon && "font-semibold text-tone-warning-foreground")}>{formatDate(r.nextBillingDate)}</p>
              <p className="text-xs text-muted-foreground">{nextDateLabel(r)}</p>
            </div>
          );
        },
      },
      {
        id: "usage",
        header: "Tables · Staff",
        enableSorting: false,
        cell: ({ row: { original: r } }) => (
          <span className="whitespace-nowrap tabular-nums text-muted-foreground">
            <Usage used={r.usage.tables.used} max={r.usage.tables.max} /> · <Usage used={r.usage.staff.used} max={r.usage.staff.max} />
          </span>
        ),
      },
      {
        id: "mrr",
        header: () => <span className="block text-right">MRR</span>,
        accessorFn: (r) => Number(r.mrr),
        cell: ({ row: { original: r } }) => (
          <span className={cn("block text-right font-medium tabular-nums", Number(r.mrr) === 0 && "text-muted-foreground")}>
            {formatPrice(r.mrr, "INR")}
          </span>
        ),
      },
      {
        id: "actions",
        enableSorting: false,
        header: () => <span className="sr-only">Actions</span>,
        cell: ({ row: { original: r } }) => (
          // Keep row clicks (open detail) from firing when using the menu.
          <div className="flex justify-end" onClick={(e) => e.stopPropagation()}>
            <DropdownMenu>
              <DropdownMenuTrigger asChild>
                <Button variant="ghost" size="icon" aria-label={`Actions for ${r.name}`}>
                  <MoreHorizontal />
                </Button>
              </DropdownMenuTrigger>
              <DropdownMenuContent align="end" className="w-48">
                <DropdownMenuItem onSelect={() => setDetailId(r.id)}>View details & audit log</DropdownMenuItem>
                <DropdownMenuSeparator />
                {actionsFor(r.status).map((a) => (
                  <DropdownMenuItem
                    key={a}
                    onSelect={() => setAction({ row: r, action: a })}
                    className={cn(ACTION_META[a].destructive && "text-destructive focus:text-destructive")}
                  >
                    {ACTION_META[a].label}
                  </DropdownMenuItem>
                ))}
              </DropdownMenuContent>
            </DropdownMenu>
          </div>
        ),
      },
    ],
    [],
  );

  if (list.isError && !list.data) {
    return (
      <ErrorState
        title="Couldn’t load restaurants"
        description={errorMessage(list.error)}
        action={<Button onClick={() => list.refetch()}>Try again</Button>}
      />
    );
  }

  const totals = list.data?.totals;
  const allCount = totals ? Object.values(totals.byStatus).reduce((a, b) => a + b, 0) : null;

  return (
    <div className="space-y-6">
      <header className="flex flex-col gap-4 sm:flex-row sm:items-end sm:justify-between">
        <div>
          <h1 className="text-2xl font-bold tracking-tight sm:text-3xl">Restaurants</h1>
          <p className="mt-1 text-muted-foreground">Plans, billing status and revenue across SnapDine.</p>
        </div>
        <div className="flex items-center gap-3 rounded-xl border bg-card px-4 py-3">
          <span className="flex size-9 items-center justify-center rounded-lg bg-primary/10 text-primary">
            <IndianRupee className="size-4" aria-hidden />
          </span>
          <div>
            <p className="text-xs font-medium text-muted-foreground">Monthly recurring revenue</p>
            <p className="text-xl font-bold tabular-nums">{totals ? formatPrice(totals.mrr, totals.currency) : "—"}</p>
          </div>
        </div>
      </header>

      <div role="group" aria-label="Filter by status" className="flex flex-wrap gap-2">
        <StatusChip active={!filters.status} onClick={() => setFilters({ status: null })} label="All" count={allCount} />
        {STATUS_ORDER.map((s) => (
          <StatusChip
            key={s}
            active={filters.status === s}
            onClick={() => setFilters({ status: filters.status === s ? null : s })}
            label={STATUS_META[s].label}
            count={totals?.byStatus[s] ?? null}
            tone={STATUS_META[s].tone}
          />
        ))}
      </div>

      <DataTable
        columns={columns}
        data={list.data?.items ?? []}
        getRowId={(r) => r.id}
        loading={list.isPending}
        onRowClick={(r) => setDetailId(r.id)}
        initialSorting={[{ id: "name", desc: false }]}
        pageSize={25}
        toolbar={
          <div className="flex w-full flex-col gap-2 sm:flex-row sm:items-center">
            <div className="relative flex-1 sm:max-w-sm">
              <Search className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" aria-hidden />
              <Input
                type="search"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="Search name, city or owner email"
                aria-label="Search restaurants"
                className="pl-9"
                maxLength={100}
              />
            </div>
            <NativeSelect
              aria-label="Filter by plan"
              value={filters.plan ?? ""}
              onChange={(e) => setFilters({ plan: (e.target.value || null) as PlanCode | null })}
              className="sm:w-40"
            >
              <option value="">All plans</option>
              {Object.values(PlanCode).map((code) => (
                <option key={code} value={code}>
                  {code.charAt(0) + code.slice(1).toLowerCase()}
                </option>
              ))}
            </NativeSelect>
            {list.isFetching && !list.isPending && <span className="text-xs text-muted-foreground">Updating…</span>}
          </div>
        }
        empty={
          <div className="flex flex-col items-center gap-2 py-10 text-center">
            <Store className="size-8 text-muted-foreground" aria-hidden />
            <p className="font-medium">No restaurants match</p>
            <p className="text-sm text-muted-foreground">Try another search or clear the filters.</p>
            {(filters.status || filters.plan || filters.q) && (
              <Button
                variant="outline"
                size="sm"
                onClick={() => {
                  setSearch("");
                  setFilters({ status: null, plan: null, q: "" });
                }}
              >
                Clear filters
              </Button>
            )}
          </div>
        }
      />
      {list.data && list.data.total > LIST_LIMIT && (
        <p className="text-sm text-muted-foreground">
          Showing the first {LIST_LIMIT} of {list.data.total}. Search or filter to narrow it down.
        </p>
      )}

      <RestaurantDetailSheet
        id={detailId}
        onOpenChange={(open) => !open && setDetailId(null)}
        onAction={(row, a) => setAction({ row, action: a })}
      />
      <SupportActionDialog target={action} onClose={() => setAction(null)} />
    </div>
  );
}

function Usage({ used, max }: { used: number; max: number }) {
  return <span className={cn(used > max && "font-semibold text-tone-danger")}>{`${used}/${max}`}</span>;
}

const CHIP_DOT = {
  neutral: "bg-tone-neutral",
  info: "bg-primary",
  success: "bg-tone-success",
  warning: "bg-tone-warning",
  danger: "bg-tone-danger",
} as const;

function StatusChip({
  active,
  onClick,
  label,
  count,
  tone,
}: {
  active: boolean;
  onClick: () => void;
  label: string;
  count: number | null;
  tone?: keyof typeof CHIP_DOT;
}) {
  return (
    <button
      type="button"
      aria-pressed={active}
      onClick={onClick}
      className={cn(
        "inline-flex items-center gap-2 rounded-full border px-3 py-1.5 text-sm font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
        active ? "border-foreground bg-foreground text-background" : "bg-card hover:bg-accent",
      )}
    >
      {tone && <span className={cn("size-2 rounded-full", CHIP_DOT[tone])} aria-hidden />}
      {label}
      {count !== null && (
        <Badge variant={active ? "secondary" : "neutral"} className="px-1.5 py-0 text-[11px] tabular-nums">
          {count}
        </Badge>
      )}
    </button>
  );
}
