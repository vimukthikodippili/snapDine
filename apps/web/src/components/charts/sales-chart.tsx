"use client";

import type { SalesPoint } from "@snapdine/types";
import { Button, cn, formatMoney } from "@snapdine/ui";
import { BarChart3, Table2 } from "lucide-react";
import { useState } from "react";
import {
  Area,
  AreaChart,
  CartesianGrid,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
  type TooltipProps,
} from "recharts";

export type SalesMetric = "orderValue" | "orderCount";

const bucketLabel = (bucket: string, granularity: "day" | "hour", long = false) => {
  if (granularity === "hour") return bucket.slice(11, 16);
  const d = new Date(`${bucket}T12:00:00Z`);
  return d.toLocaleDateString([], long
    ? { weekday: "short", day: "numeric", month: "short", timeZone: "UTC" }
    : { day: "numeric", month: "short", timeZone: "UTC" });
};

function compactMoney(value: number, currency: string) {
  return new Intl.NumberFormat("en-IN", { style: "currency", currency, notation: "compact", maximumFractionDigits: 1 }).format(value);
}

// One series at a time (order value OR order count) — never two y-axes.
// The metric toggle swaps what's plotted; the title says which.
export function SalesChart({
  points,
  granularity,
  currency,
  loading,
}: {
  points: SalesPoint[];
  granularity: "day" | "hour";
  currency: string;
  loading?: boolean;
}) {
  const [metric, setMetric] = useState<SalesMetric>("orderValue");
  const [asTable, setAsTable] = useState(false);
  const format = (v: number) => (metric === "orderValue" ? formatMoney(v, currency) : `${v} order${v === 1 ? "" : "s"}`);
  const empty = points.every((p) => p[metric] === 0);

  const TooltipBody = ({ active, payload, label }: TooltipProps<number, string>) => {
    if (!active || !payload?.length) return null;
    return (
      <div className="rounded-lg border bg-popover px-3 py-2 text-sm shadow-soft">
        <p className="text-xs text-muted-foreground">{bucketLabel(String(label), granularity, true)}</p>
        <p className="flex items-center gap-2 font-semibold">
          <span className="size-2 rounded-full bg-chart-1" aria-hidden />
          {format(Number(payload[0].value))}
        </p>
      </div>
    );
  };

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="inline-flex rounded-xl bg-muted p-1" role="radiogroup" aria-label="Metric">
          {(
            [
              ["orderValue", "Order value"],
              ["orderCount", "Orders"],
            ] as const
          ).map(([value, label]) => (
            <button
              key={value}
              type="button"
              role="radio"
              aria-checked={metric === value}
              onClick={() => setMetric(value)}
              className={cn(
                "rounded-lg px-3 py-1.5 text-sm font-semibold transition-colors",
                metric === value ? "bg-background shadow-sm" : "text-muted-foreground hover:text-foreground",
              )}
            >
              {label}
            </button>
          ))}
        </div>
        <Button variant="ghost" size="sm" onClick={() => setAsTable((v) => !v)} aria-pressed={asTable}>
          {asTable ? <BarChart3 /> : <Table2 />} {asTable ? "Chart" : "Table"}
        </Button>
      </div>

      {asTable ? (
        <div className="max-h-80 overflow-y-auto rounded-lg border">
          <table className="w-full text-sm">
            <thead className="sticky top-0 bg-muted text-xs uppercase tracking-wider text-muted-foreground">
              <tr>
                <th scope="col" className="px-3 py-2 text-left">{granularity === "hour" ? "Hour" : "Day"}</th>
                <th scope="col" className="px-3 py-2 text-right">Order value</th>
                <th scope="col" className="px-3 py-2 text-right">Orders</th>
              </tr>
            </thead>
            <tbody className="tabular-nums">
              {points.map((p) => (
                <tr key={p.bucket} className="border-t">
                  <td className="px-3 py-2">{bucketLabel(p.bucket, granularity, true)}</td>
                  <td className="px-3 py-2 text-right">{formatMoney(p.orderValue, currency)}</td>
                  <td className="px-3 py-2 text-right">{p.orderCount}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : (
        <div className={cn("chart relative h-72 text-chart-1", loading && "opacity-60")} aria-label={`${metric === "orderValue" ? "Order value" : "Orders"} over time`} role="img">
          {empty && !loading && (
            <p className="absolute inset-0 z-10 flex items-center justify-center text-sm text-muted-foreground">
              No orders in this period yet.
            </p>
          )}
          <ResponsiveContainer width="100%" height="100%">
            <AreaChart data={points} margin={{ top: 8, right: 8, bottom: 0, left: 0 }}>
              <CartesianGrid vertical={false} />
              <XAxis
                dataKey="bucket"
                tickFormatter={(b: string) => bucketLabel(b, granularity)}
                tickLine={false}
                axisLine={false}
                minTickGap={24}
                tickMargin={8}
              />
              <YAxis
                width={64}
                tickLine={false}
                axisLine={false}
                allowDecimals={metric === "orderValue"}
                tickFormatter={(v: number) => (metric === "orderValue" ? compactMoney(v, currency) : String(v))}
              />
              <Tooltip content={<TooltipBody />} cursor={{ strokeWidth: 1 }} />
              <Area
                type="monotone"
                dataKey={metric}
                stroke="currentColor"
                strokeWidth={2}
                strokeLinecap="round"
                strokeLinejoin="round"
                fill="currentColor"
                fillOpacity={0.1}
                dot={false}
                activeDot={{ r: 5, strokeWidth: 2, className: "fill-current stroke-card" }}
                isAnimationActive={false}
              />
            </AreaChart>
          </ResponsiveContainer>
        </div>
      )}
    </div>
  );
}
