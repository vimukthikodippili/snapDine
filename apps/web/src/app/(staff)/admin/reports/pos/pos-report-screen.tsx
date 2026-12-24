"use client";

import { OrderType, PAYMENT_METHOD_LABEL, POS_REPORT_RANGES, type PosReport, type PosReportRange } from "@snapdine/types";
import {
  Button,
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
  ErrorState,
  NativeSelect,
  PageHeader,
  Skeleton,
  StatCard,
  cn,
  formatMoney,
} from "@snapdine/ui";
import { Banknote, Download, ReceiptText, RotateCcw, ShoppingBag } from "lucide-react";
import { useMemo, useState } from "react";
import {
  Bar,
  BarChart,
  CartesianGrid,
  LabelList,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
  type TooltipProps,
} from "recharts";
import { errorMessage } from "@/lib/api-client";
import { ORDER_TYPE_LABEL } from "@/lib/pos/printer/receipt-format";
import { usePosReport } from "@/lib/pos/use-pos";

const RANGE_LABEL: Record<PosReportRange, string> = { today: "Today", "7d": "Last 7 days", "30d": "Last 30 days" };
const TYPES = ["", OrderType.COUNTER, OrderType.TAKEAWAY] as const;

const hourLabel = (h: number) => `${String(h).padStart(2, "0")}:00`;

/** Every hour from the first to the last sale, so quiet hours show as gaps. */
export function fillHours(rows: PosReport["byHour"]): Array<{ hour: number; label: string; amount: number; count: number }> {
  if (!rows.length) return [];
  const by = new Map(rows.map((r) => [r.hour, r]));
  const first = rows[0]!.hour;
  const last = rows[rows.length - 1]!.hour;
  const out = [];
  for (let h = first; h <= last; h++) {
    const r = by.get(h);
    out.push({ hour: h, label: hourLabel(h), amount: r ? Number(r.amount) : 0, count: r?.count ?? 0 });
  }
  return out;
}

function csvCell(v: string | number) {
  const s = String(v);
  return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

export function PosReportScreen() {
  const [range, setRange] = useState<PosReportRange>("today");
  const [orderType, setOrderType] = useState<string>("");
  const [cashierId, setCashierId] = useState("");
  const report = usePosReport(range, orderType, cashierId);
  const r = report.data;
  const currency = r?.currency ?? "INR";
  const fmt = (v: string | number) => formatMoney(Number(v), currency);
  const hours = useMemo(() => fillHours(r?.byHour ?? []), [r]);
  // Keep every cashier pickable even after filtering down to one.
  const [knownCashiers, setKnownCashiers] = useState<Array<{ id: string; name: string }>>([]);
  if (r && !cashierId) {
    const ids = r.byCashier.filter((c) => c.userId).map((c) => ({ id: c.userId!, name: c.name }));
    if (ids.length !== knownCashiers.length || ids.some((c, i) => c.id !== knownCashiers[i]?.id)) setKnownCashiers(ids);
  }

  const exportCsv = () => {
    if (!r) return;
    const rows: Array<Array<string | number>> = [
      ["SnapDine counter sales", RANGE_LABEL[range], currency],
      [],
      ["Sales", "Gross", "Discounts", "Tax", "Total", "Refunds"],
      [r.totals.count, r.totals.gross, r.totals.discounts, r.totals.tax, r.totals.total, r.totals.refunds],
      [],
      ["Product", "Quantity", "Amount"],
      ...r.byProduct.map((p) => [p.name, p.quantity, p.amount]),
      [],
      ["Cashier", "Sales", "Amount"],
      ...r.byCashier.map((c) => [c.name, c.count, c.amount]),
      [],
      ["Payment method", "Payments", "Amount"],
      ...r.byMethod.map((m) => [PAYMENT_METHOD_LABEL[m.method], m.count, m.amount]),
      [],
      ["Tax", "Taxable", "Tax"],
      ...r.tax.map((t) => [t.taxClass === "EXEMPT" ? "Exempt" : `${Number(t.ratePercent)}%`, t.taxable, t.tax]),
    ];
    const blob = new Blob([rows.map((row) => row.map(csvCell).join(",")).join("\n")], { type: "text/csv" });
    const a = document.createElement("a");
    a.href = URL.createObjectURL(blob);
    a.download = `snapdine-counter-sales-${range}.csv`;
    a.click();
    URL.revokeObjectURL(a.href);
  };

  return (
    <div className="space-y-6">
      <PageHeader
        title="Counter sales"
        description="Everything rung up at your registers. Times are in your restaurant’s time zone."
        actions={
          <Button variant="outline" onClick={exportCsv} disabled={!r}>
            <Download /> Export CSV
          </Button>
        }
      />

      <div className="flex flex-wrap items-center gap-3">
        <div className="inline-flex rounded-lg bg-muted p-1" role="radiogroup" aria-label="Period">
          {POS_REPORT_RANGES.map((id) => (
            <button
              key={id}
              type="button"
              role="radio"
              aria-checked={range === id}
              onClick={() => setRange(id)}
              className={cn(
                "rounded-md px-3 py-1.5 text-sm font-semibold transition",
                range === id ? "bg-background shadow-sm" : "text-muted-foreground hover:text-foreground",
              )}
            >
              {RANGE_LABEL[id]}
            </button>
          ))}
        </div>
        <div className="inline-flex rounded-lg bg-muted p-1" role="radiogroup" aria-label="Order type">
          {TYPES.map((t) => (
            <button
              key={t || "all"}
              type="button"
              role="radio"
              aria-checked={orderType === t}
              onClick={() => setOrderType(t)}
              className={cn(
                "rounded-md px-3 py-1.5 text-sm font-semibold transition",
                orderType === t ? "bg-background shadow-sm" : "text-muted-foreground hover:text-foreground",
              )}
            >
              {t ? ORDER_TYPE_LABEL[t] : "All types"}
            </button>
          ))}
        </div>
        {knownCashiers.length > 1 && (
          <NativeSelect value={cashierId} onChange={(e) => setCashierId(e.target.value)} aria-label="Cashier" className="w-48">
            <option value="">All cashiers</option>
            {knownCashiers.map((c) => (
              <option key={c.id} value={c.id}>
                {c.name}
              </option>
            ))}
          </NativeSelect>
        )}
      </div>

      {report.isError ? (
        <ErrorState
          title="Couldn’t load counter sales"
          description={errorMessage(report.error)}
          action={<Button onClick={() => void report.refetch()}>Try again</Button>}
        />
      ) : (
        <>
          <section aria-label="Totals" className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
            <StatCard label="Taken" icon={Banknote} loading={!r} value={r ? fmt(r.totals.total) : ""} />
            <StatCard label="Sales" icon={ReceiptText} loading={!r} value={r?.totals.count ?? 0} />
            <StatCard label="Average sale" icon={ShoppingBag} loading={!r} value={r ? fmt(r.totals.average) : ""} />
            <StatCard label="Refunded" icon={RotateCcw} loading={!r} value={r ? fmt(r.totals.refunds) : ""} />
          </section>

          <div className="grid gap-6 xl:grid-cols-2">
            <Card>
              <CardHeader>
                <CardTitle>By hour</CardTitle>
                <CardDescription>Amount taken in each hour · hover for the number of sales</CardDescription>
              </CardHeader>
              <CardContent>
                {!r ? <Skeleton className="h-64" /> : <HourChart data={hours} currency={currency} loading={report.isFetching} />}
              </CardContent>
            </Card>
            <Card>
              <CardHeader>
                <CardTitle>Top products</CardTitle>
                <CardDescription>By amount, after line discounts</CardDescription>
              </CardHeader>
              <CardContent>
                {!r ? <Skeleton className="h-64" /> : <ProductChart rows={r.byProduct.slice(0, 10)} currency={currency} loading={report.isFetching} />}
              </CardContent>
            </Card>
          </div>

          {r && (
            <>
              <div className="grid gap-6 lg:grid-cols-3">
                <SimpleTable
                  title="Payment methods"
                  head={["Method", "Payments", "Amount"]}
                  rows={r.byMethod.map((m) => [PAYMENT_METHOD_LABEL[m.method], m.count, fmt(m.amount)])}
                />
                <SimpleTable title="Cashiers" head={["Cashier", "Sales", "Amount"]} rows={r.byCashier.map((c) => [c.name, c.count, fmt(c.amount)])} />
                <SimpleTable
                  title="Order types"
                  head={["Type", "Sales", "Amount"]}
                  rows={r.byOrderType.map((t) => [ORDER_TYPE_LABEL[t.orderType], t.count, fmt(t.amount)])}
                />
              </div>
              <div className="grid gap-6 lg:grid-cols-2">
                <SimpleTable
                  title="Categories"
                  head={["Category", "Qty", "Amount"]}
                  rows={r.byCategory.map((c) => [c.name, c.quantity, fmt(c.amount)])}
                />
                <SimpleTable
                  title="Tax summary"
                  head={["Rate", "Taxable", "Tax"]}
                  rows={r.tax.map((t) => [t.taxClass === "EXEMPT" ? "Exempt" : `${Number(t.ratePercent)}%`, fmt(t.taxable), fmt(t.tax)])}
                />
              </div>
              <SimpleTable
                title="Discounts"
                description="Every discounted sale, with who approved it"
                head={["Receipt", "Reason", "Approved by", "Amount"]}
                rows={r.discounts.map((d) => [d.receiptNo ?? "—", d.reason || "—", d.approvedBy ?? "Within limit", fmt(d.amount)])}
              />
              <div className="grid gap-6 lg:grid-cols-2">
                <SimpleTable
                  title="Refunds"
                  head={["Receipt", "Reason", "Approved by", "Amount"]}
                  rows={r.refunds.map((x) => [x.receiptNo ?? "—", x.reason, x.approvedBy ?? "—", fmt(x.amount)])}
                />
                <SimpleTable
                  title="Voided before payment"
                  head={["When", "Reason", "By", "Value"]}
                  rows={r.voids.map((v) => [
                    new Date(v.at).toLocaleTimeString("en-IN", { timeStyle: "short" }),
                    v.reason ?? "—",
                    v.by ?? "—",
                    fmt(v.amount),
                  ])}
                />
              </div>
              <SimpleTable
                title="Shifts"
                head={["Register", "Cashier", "Opened", "Taken", "Drawer"]}
                rows={r.shifts.map((s) => [
                  s.register,
                  s.cashier,
                  new Date(s.openedAt).toLocaleString("en-IN", { dateStyle: "short", timeStyle: "short" }),
                  fmt(s.total),
                  s.closedAt ? (s.variance === null ? "—" : Number(s.variance) === 0 ? "Exact" : `${Number(s.variance) > 0 ? "Over" : "Short"} ${fmt(Math.abs(Number(s.variance)))}`) : "Open",
                ])}
              />
            </>
          )}
        </>
      )}
    </div>
  );
}

function SimpleTable({
  title,
  description,
  head,
  rows,
}: {
  title: string;
  description?: string;
  head: string[];
  rows: Array<Array<string | number>>;
}) {
  return (
    <Card>
      <CardHeader>
        <CardTitle className="text-base">{title}</CardTitle>
        {description && <CardDescription>{description}</CardDescription>}
      </CardHeader>
      <CardContent>
        {rows.length ? (
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead>
                <tr className="border-b text-left text-xs uppercase tracking-wide text-muted-foreground">
                  {head.map((h, i) => (
                    <th key={h} scope="col" className={cn("pb-2 font-semibold", i === head.length - 1 && "text-right")}>
                      {h}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody className="divide-y">
                {rows.map((row, ri) => (
                  <tr key={ri}>
                    {row.map((cell, i) => (
                      <td key={i} className={cn("py-2 pr-3", i === row.length - 1 && "pr-0 text-right font-semibold tabular-nums", typeof cell === "number" && "tabular-nums")}>
                        {cell}
                      </td>
                    ))}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : (
          <p className="py-4 text-center text-sm text-muted-foreground">Nothing in this period.</p>
        )}
      </CardContent>
    </Card>
  );
}

function HourChart({
  data,
  currency,
  loading,
}: {
  data: ReturnType<typeof fillHours>;
  currency: string;
  loading: boolean;
}) {
  if (!data.length) return <p className="py-12 text-center text-sm text-muted-foreground">No sales in this period yet.</p>;
  const Body = ({ active, payload }: TooltipProps<number, string>) => {
    if (!active || !payload?.length) return null;
    const p = payload[0]!.payload as (typeof data)[number];
    return (
      <div className="rounded-lg border bg-popover px-3 py-2 text-sm shadow-soft">
        <p className="font-semibold">
          {p.label}–{hourLabel(p.hour + 1)}
        </p>
        <p className="text-muted-foreground">
          {formatMoney(p.amount, currency)} · {p.count} {p.count === 1 ? "sale" : "sales"}
        </p>
      </div>
    );
  };
  return (
    <div className={cn("chart h-64 text-chart-1", loading && "opacity-60")} role="img" aria-label="Amount taken by hour">
      <ResponsiveContainer width="100%" height="100%">
        <BarChart data={data} margin={{ top: 8, right: 8, bottom: 0, left: 0 }}>
          <CartesianGrid vertical={false} />
          <XAxis dataKey="label" tickLine={false} axisLine={false} interval="preserveStartEnd" />
          <YAxis
            tickLine={false}
            axisLine={false}
            width={56}
            tickFormatter={(v: number) => new Intl.NumberFormat("en-IN", { notation: "compact" }).format(v)}
          />
          <Tooltip content={<Body />} cursor={{ className: "fill-muted/60" }} />
          <Bar dataKey="amount" fill="currentColor" maxBarSize={28} radius={[4, 4, 0, 0]} isAnimationActive={false} />
        </BarChart>
      </ResponsiveContainer>
    </div>
  );
}

function ProductChart({
  rows,
  currency,
  loading,
}: {
  rows: PosReport["byProduct"];
  currency: string;
  loading: boolean;
}) {
  if (!rows.length) return <p className="py-12 text-center text-sm text-muted-foreground">No products sold yet.</p>;
  const data = rows.map((p) => ({ ...p, value: Number(p.amount) }));
  const Body = ({ active, payload }: TooltipProps<number, string>) => {
    if (!active || !payload?.length) return null;
    const p = payload[0]!.payload as (typeof data)[number];
    return (
      <div className="rounded-lg border bg-popover px-3 py-2 text-sm shadow-soft">
        <p className="font-semibold">{p.name}</p>
        <p className="text-muted-foreground">
          {p.quantity} sold · {formatMoney(p.value, currency)}
        </p>
      </div>
    );
  };
  return (
    <div
      className={cn("chart text-chart-1", loading && "opacity-60")}
      style={{ height: Math.max(data.length * 36 + 16, 120) }}
      role="img"
      aria-label={`Top ${data.length} products by amount`}
    >
      <ResponsiveContainer width="100%" height="100%">
        <BarChart data={data} layout="vertical" margin={{ top: 4, right: 72, bottom: 4, left: 0 }}>
          <CartesianGrid horizontal={false} />
          <XAxis type="number" hide />
          <YAxis
            type="category"
            dataKey="name"
            width={128}
            tickLine={false}
            axisLine={false}
            tickFormatter={(n: string) => (n.length > 18 ? `${n.slice(0, 17)}…` : n)}
          />
          <Tooltip content={<Body />} cursor={{ className: "fill-muted/60" }} />
          <Bar dataKey="value" fill="currentColor" barSize={20} radius={[0, 4, 4, 0]} isAnimationActive={false}>
            <LabelList
              dataKey="value"
              position="right"
              className="fill-foreground text-xs font-semibold"
              formatter={(v: number) => formatMoney(v, currency)}
            />
          </Bar>
        </BarChart>
      </ResponsiveContainer>
    </div>
  );
}
