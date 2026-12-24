"use client";

import {
  INVENTORY_REPORT_RANGES,
  WASTE_REASON_LABEL,
  type InventoryReport,
  type InventoryReportRange,
} from "@snapdine/types";
import { Button, ErrorState, Skeleton, StatCard, cn, formatMoney } from "@snapdine/ui";
import { Boxes, CircleAlert, CircleCheck, Coins, Trash2, TriangleAlert } from "lucide-react";
import { useState } from "react";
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
import { foodCostTone, formatQty } from "@/lib/inventory/inventory-ui";
import { useInventoryReport } from "@/lib/inventory/use-inventory";

const RANGE_LABEL: Record<InventoryReportRange, string> = { "7d": "7 days", "30d": "30 days", "90d": "90 days" };

interface BarRow {
  name: string;
  value: number;
  detail: string;
}

/** One series, horizontal bars (names read naturally), value at the tip in text ink. */
function CostBars({ rows, currency, label, empty }: { rows: BarRow[]; currency: string; label: string; empty: string }) {
  if (rows.length === 0) return <p className="py-10 text-center text-sm text-muted-foreground">{empty}</p>;
  const TooltipBody = ({ active, payload }: TooltipProps<number, string>) => {
    if (!active || !payload?.length) return null;
    const row = payload[0].payload as BarRow;
    return (
      <div className="rounded-lg border bg-popover px-3 py-2 text-sm shadow-soft">
        <p className="font-semibold">{row.name}</p>
        <p className="text-muted-foreground">
          {formatMoney(row.value.toFixed(2), currency)} · {row.detail}
        </p>
      </div>
    );
  };
  const height = Math.max(rows.length * 36 + 16, 120);
  return (
    <div className="chart text-chart-1" style={{ height }} role="img" aria-label={label}>
      <ResponsiveContainer width="100%" height="100%">
        <BarChart data={rows} layout="vertical" margin={{ top: 4, right: 72, bottom: 4, left: 0 }}>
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
          <Tooltip content={<TooltipBody />} cursor={{ className: "fill-muted/60" }} />
          <Bar dataKey="value" fill="currentColor" barSize={20} radius={[0, 4, 4, 0]} isAnimationActive={false}>
            <LabelList
              dataKey="value"
              position="right"
              className="fill-foreground text-xs font-semibold"
              formatter={(v: number) => formatMoney(v.toFixed(0), currency)}
            />
          </Bar>
        </BarChart>
      </ResponsiveContainer>
    </div>
  );
}

const TONE_META = {
  success: { icon: CircleCheck, label: "Healthy", className: "bg-tone-success-subtle text-tone-success-foreground" },
  warning: { icon: TriangleAlert, label: "Watch", className: "bg-tone-warning-subtle text-tone-warning-foreground" },
  danger: { icon: CircleAlert, label: "High", className: "bg-tone-danger-subtle text-tone-danger-foreground" },
  neutral: { icon: CircleCheck, label: "—", className: "bg-tone-neutral-subtle text-tone-neutral-foreground" },
} as const;

function Card({ title, description, children }: { title: string; description?: string; children: React.ReactNode }) {
  return (
    <section className="space-y-3 rounded-2xl border bg-card p-5 shadow-soft">
      <div>
        <h3 className="font-semibold">{title}</h3>
        {description && <p className="text-sm text-muted-foreground">{description}</p>}
      </div>
      {children}
    </section>
  );
}

/** Where the money goes: usage, waste and food cost for the chosen period. */
export function ReportsTab() {
  const [range, setRange] = useState<InventoryReportRange>("30d");
  const report = useInventoryReport(range);
  const data: InventoryReport | undefined = report.data;
  const currency = data?.currency ?? "INR";

  if (report.isError) {
    return (
      <ErrorState
        title="Couldn't load inventory reports"
        description={errorMessage(report.error)}
        action={<Button onClick={() => report.refetch()}>Try again</Button>}
      />
    );
  }

  const usage: BarRow[] = (data?.usage ?? [])
    .map((u) => ({ name: u.name, value: Number(u.cost), detail: `${formatQty(u.qty, u.unit)} used` }))
    .filter((r) => r.value > 0)
    .sort((a, b) => b.value - a.value)
    .slice(0, 10);
  const waste: BarRow[] = (data?.waste.byReason ?? [])
    .map((w) => ({ name: WASTE_REASON_LABEL[w.reason], value: Number(w.cost), detail: `${w.count} time${w.count === 1 ? "" : "s"}` }))
    .sort((a, b) => b.value - a.value);
  const usageCost = (data?.usage ?? []).reduce((s, u) => s + Number(u.cost), 0);
  const foodCost = (data?.foodCost ?? []).slice().sort((a, b) => b.percent - a.percent);

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center gap-2" role="group" aria-label="Report period">
        {INVENTORY_REPORT_RANGES.map((r) => (
          <button
            key={r}
            type="button"
            aria-pressed={range === r}
            onClick={() => setRange(r)}
            className={cn(
              "h-9 rounded-full border px-4 text-sm font-semibold transition",
              range === r ? "border-primary bg-primary text-primary-foreground" : "bg-background hover:bg-accent",
            )}
          >
            Last {RANGE_LABEL[r]}
          </button>
        ))}
      </div>

      <div className="grid gap-4 sm:grid-cols-3">
        <StatCard label="Stock value now" icon={Boxes} value={data ? formatMoney(data.stockValue, currency) : "—"} loading={report.isPending} />
        <StatCard label="Used in dishes" icon={Coins} value={data ? formatMoney(usageCost.toFixed(2), currency) : "—"} loading={report.isPending} />
        <StatCard label="Wasted" icon={Trash2} value={data ? formatMoney(data.waste.totalCost, currency) : "—"} loading={report.isPending} />
      </div>

      {report.isPending ? (
        <div className="grid gap-4 lg:grid-cols-2">
          <Skeleton className="h-72 rounded-2xl" />
          <Skeleton className="h-72 rounded-2xl" />
        </div>
      ) : (
        <>
          <div className="grid gap-4 lg:grid-cols-2">
            <Card title="Biggest costs" description="What sales used up, by cost (top 10)">
              <CostBars rows={usage} currency={currency} label="Ingredient cost used by sales, top 10" empty="No sales used tracked stock in this period." />
            </Card>
            <Card title="Waste by reason" description="Cost of what was thrown away">
              <CostBars rows={waste} currency={currency} label="Waste cost by reason" empty="No waste logged in this period. 🎉" />
            </Card>
          </div>

          <Card title="Food cost by dish" description="Recipe cost as a share of the menu price. Aim for 35% or less.">
            {foodCost.length === 0 ? (
              <p className="py-6 text-center text-sm text-muted-foreground">
                Add recipes to dishes (Menu → Stock tracking) to see their food cost.
              </p>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-sm">
                  <thead>
                    <tr className="border-b text-left text-muted-foreground">
                      <th className="py-2 pr-4 font-medium">Dish</th>
                      <th className="py-2 pr-4 text-right font-medium">Price</th>
                      <th className="py-2 pr-4 text-right font-medium">Recipe cost</th>
                      <th className="py-2 text-right font-medium">Food cost</th>
                    </tr>
                  </thead>
                  <tbody>
                    {foodCost.map((f) => {
                      const meta = TONE_META[foodCostTone(f.percent)];
                      const Icon = meta.icon;
                      return (
                        <tr key={f.menuItemId} className="border-b last:border-0">
                          <td className="py-2.5 pr-4 font-medium">{f.name}</td>
                          <td className="py-2.5 pr-4 text-right tabular-nums">{formatMoney(f.price, currency)}</td>
                          <td className="py-2.5 pr-4 text-right tabular-nums">{formatMoney(f.recipeCost, currency)}</td>
                          <td className="py-2.5 text-right">
                            <span className={cn("inline-flex items-center gap-1 rounded-full px-2.5 py-0.5 text-xs font-semibold tabular-nums", meta.className)}>
                              <Icon className="size-3.5" aria-hidden />
                              {f.percent}% · {meta.label}
                            </span>
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            )}
          </Card>

          {data && data.waste.byItem.length > 0 && (
            <Card title="Most wasted items">
              <ul className="divide-y text-sm">
                {data.waste.byItem.slice(0, 8).map((w) => (
                  <li key={w.itemId} className="flex justify-between gap-3 py-2">
                    <span className="font-medium">{w.name}</span>
                    <span className="tabular-nums text-muted-foreground">
                      {formatQty(w.qty, w.unit)} · <span className="font-semibold text-foreground">{formatMoney(w.cost, currency)}</span>
                    </span>
                  </li>
                ))}
              </ul>
            </Card>
          )}
        </>
      )}
    </div>
  );
}
