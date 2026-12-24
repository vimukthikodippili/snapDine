"use client";

import type { TopItem } from "@snapdine/types";
import { cn, formatMoney } from "@snapdine/ui";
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

// Best sellers by quantity: horizontal bars (names read naturally), one
// series, value labelled at each bar's tip in text ink — never the mark color.
export function TopItemsChart({
  items,
  currency,
  loading,
}: {
  items: TopItem[];
  currency: string;
  loading?: boolean;
}) {
  if (!loading && items.length === 0) {
    return <p className="py-12 text-center text-sm text-muted-foreground">No items sold in this period yet.</p>;
  }

  const TooltipBody = ({ active, payload }: TooltipProps<number, string>) => {
    if (!active || !payload?.length) return null;
    const item = payload[0].payload as TopItem;
    return (
      <div className="rounded-lg border bg-popover px-3 py-2 text-sm shadow-soft">
        <p className="font-semibold">{item.name}</p>
        <p className="text-muted-foreground">
          {item.quantity} sold · {formatMoney(item.orderValue, currency)}
        </p>
      </div>
    );
  };

  // ~36px per row keeps bars ≤ 24px thick with air between them.
  const height = Math.max(items.length * 36 + 16, 120);

  return (
    <div
      className={cn("chart text-chart-1", loading && "opacity-60")}
      style={{ height }}
      role="img"
      aria-label={`Top ${items.length} items by quantity sold`}
    >
      <ResponsiveContainer width="100%" height="100%">
        <BarChart data={items} layout="vertical" margin={{ top: 4, right: 40, bottom: 4, left: 0 }}>
          <CartesianGrid horizontal={false} />
          <XAxis type="number" hide allowDecimals={false} />
          <YAxis
            type="category"
            dataKey="name"
            width={128}
            tickLine={false}
            axisLine={false}
            tickFormatter={(name: string) => (name.length > 18 ? `${name.slice(0, 17)}…` : name)}
          />
          <Tooltip content={<TooltipBody />} cursor={{ className: "fill-muted/60" }} />
          <Bar dataKey="quantity" fill="currentColor" barSize={20} radius={[0, 4, 4, 0]} isAnimationActive={false}>
            <LabelList dataKey="quantity" position="right" className="fill-foreground text-xs font-semibold" />
          </Bar>
        </BarChart>
      </ResponsiveContainer>
    </div>
  );
}
