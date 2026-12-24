"use client";

import type { StaffPerformance } from "@snapdine/types";
import {
  Badge,
  Button,
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
  DataTable,
  ErrorState,
  PageHeader,
  Skeleton,
  StatCard,
  formatMoney,
  type ColumnDef,
} from "@snapdine/ui";
import { Banknote, Download, ReceiptText, ShoppingBag } from "lucide-react";
import { useMemo, useState } from "react";
import { DateRangeFilter, presetRange, type PresetId } from "@/components/charts/date-range-filter";
import { SalesChart } from "@/components/charts/sales-chart";
import { TopItemsChart } from "@/components/charts/top-items-chart";
import { useMyRestaurant } from "@/components/staff/admin-sidebar";
import { errorMessage } from "@/lib/api-client";
import {
  daysInRange,
  localToday,
  useSales,
  useStaffPerformance,
  useTopItems,
  type DateRange,
} from "@/lib/reports/use-reports";

const roleLabel = (role: string) => (role === "WAITER" ? "Waiter" : "Manager");

// RFC 4180 CSV: quote every field, double inner quotes.
function toCsv(rows: Array<Array<string | number>>): string {
  return rows.map((r) => r.map((v) => `"${String(v).replace(/"/g, '""')}"`).join(",")).join("\r\n");
}

function download(filename: string, text: string) {
  const url = URL.createObjectURL(new Blob([text], { type: "text/csv;charset=utf-8" }));
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 10_000);
}

export default function ReportsPage() {
  const restaurant = useMyRestaurant();
  const currency = restaurant.data?.currency ?? "INR";
  const today = localToday(restaurant.data?.timezone ?? "Asia/Kolkata");
  const [preset, setPreset] = useState<PresetId>("7d");
  const [range, setRange] = useState<DateRange>(() => presetRange("7d", today));
  // Short ranges read better hour by hour.
  const granularity = daysInRange(range) <= 2 ? "hour" : "day";

  const sales = useSales(range, granularity);
  const top = useTopItems(range, 10);
  const staff = useStaffPerformance(range);

  const totals = useMemo(() => {
    const points = sales.data ?? [];
    const value = points.reduce((s, p) => s + p.orderValue, 0);
    const count = points.reduce((s, p) => s + p.orderCount, 0);
    return { value, count, average: count ? value / count : 0 };
  }, [sales.data]);

  const staffColumns = useMemo<ColumnDef<StaffPerformance, unknown>[]>(
    () => [
      {
        id: "name",
        header: "Staff member",
        accessorFn: (s) => s.name,
        cell: ({ row }) => (
          <div className="flex items-center gap-2">
            <span className="font-semibold">{row.original.name}</span>
            <Badge variant="secondary">{roleLabel(row.original.role)}</Badge>
          </div>
        ),
      },
      { id: "served", header: "Tables served", accessorFn: (s) => s.tablesServed, cell: ({ getValue }) => <span className="tabular-nums">{String(getValue())}</span> },
      { id: "cleared", header: "Tables cleared", accessorFn: (s) => s.tablesCleared, cell: ({ getValue }) => <span className="tabular-nums">{String(getValue())}</span> },
      {
        id: "turn",
        header: "Avg table time",
        accessorFn: (s) => s.averageTurnMinutes ?? -1,
        cell: ({ row }) =>
          row.original.averageTurnMinutes === null ? (
            <span className="text-muted-foreground">—</span>
          ) : (
            <span className="tabular-nums">{Math.round(row.original.averageTurnMinutes)} min</span>
          ),
      },
      {
        id: "overrides",
        header: "Overrides",
        accessorFn: (s) => s.overrides,
        cell: ({ row }) =>
          row.original.overrides > 0 ? (
            <Badge variant="warning">{row.original.overrides}</Badge>
          ) : (
            <span className="tabular-nums text-muted-foreground">0</span>
          ),
      },
    ],
    [],
  );

  const exportCsv = () => {
    const rows: Array<Array<string | number>> = [
      ["SnapDine report", restaurant.data?.name ?? "", `${range.from} to ${range.to}`, currency],
      [],
      [granularity === "hour" ? "Hour" : "Day", "Order value", "Orders"],
      ...(sales.data ?? []).map((p) => [p.bucket, p.orderValue.toFixed(2), p.orderCount]),
      [],
      ["Top items", "Quantity", "Order value"],
      ...(top.data ?? []).map((i) => [i.name, i.quantity, i.orderValue.toFixed(2)]),
      [],
      ["Staff", "Role", "Tables served", "Tables cleared", "Avg table minutes", "Overrides"],
      ...(staff.data ?? []).map((s) => [
        s.name,
        roleLabel(s.role),
        s.tablesServed,
        s.tablesCleared,
        s.averageTurnMinutes ?? "",
        s.overrides,
      ]),
    ];
    download(`snapdine-report-${range.from}-to-${range.to}.csv`, toCsv(rows));
  };

  const failed = sales.error ?? top.error ?? staff.error;

  return (
    <div className="space-y-6">
      <PageHeader
        title="Reports"
        description="Order value, best sellers and team performance. Times are in your restaurant's time zone."
        actions={
          <Button variant="outline" onClick={exportCsv} disabled={!sales.data}>
            <Download /> Export CSV
          </Button>
        }
      />

      <DateRangeFilter
        preset={preset}
        range={range}
        today={today}
        onChange={(nextPreset, nextRange) => {
          setPreset(nextPreset);
          setRange(nextRange);
        }}
      />

      {failed ? (
        <ErrorState
          title="Couldn't load this report"
          description={errorMessage(failed)}
          action={
            <Button
              onClick={() => {
                void sales.refetch();
                void top.refetch();
                void staff.refetch();
              }}
            >
              Try again
            </Button>
          }
        />
      ) : (
        <>
          <section aria-label="Totals for the period" className="grid gap-4 sm:grid-cols-3">
            <StatCard label="Order value" icon={Banknote} loading={!sales.data} value={formatMoney(totals.value, currency)} />
            <StatCard label="Orders" icon={ReceiptText} loading={!sales.data} value={totals.count} />
            <StatCard label="Average order" icon={ShoppingBag} loading={!sales.data} value={formatMoney(totals.average, currency)} />
          </section>

          <Card>
            <CardHeader>
              <CardTitle>{granularity === "hour" ? "By hour" : "By day"}</CardTitle>
              <CardDescription>Excludes cancelled orders. Order value is the total of orders placed.</CardDescription>
            </CardHeader>
            <CardContent>
              {sales.data ? (
                <SalesChart points={sales.data} granularity={granularity} currency={currency} loading={sales.isFetching} />
              ) : (
                <Skeleton className="h-72 w-full" />
              )}
            </CardContent>
          </Card>

          <div className="grid gap-6 xl:grid-cols-2">
            <Card>
              <CardHeader>
                <CardTitle>Top items</CardTitle>
                <CardDescription>By quantity sold · hover a bar for its order value</CardDescription>
              </CardHeader>
              <CardContent>
                {top.data ? <TopItemsChart items={top.data} currency={currency} loading={top.isFetching} /> : <Skeleton className="h-64 w-full" />}
              </CardContent>
            </Card>
            <Card>
              <CardHeader>
                <CardTitle>Team performance</CardTitle>
                <CardDescription>From the live floor: tables served, cleared and overrides.</CardDescription>
              </CardHeader>
              <CardContent>
                <DataTable
                  columns={staffColumns}
                  data={staff.data ?? []}
                  getRowId={(s) => s.userId}
                  loading={!staff.data}
                  initialSorting={[{ id: "served", desc: true }]}
                  empty="No floor staff yet."
                />
              </CardContent>
            </Card>
          </div>
        </>
      )}
    </div>
  );
}
