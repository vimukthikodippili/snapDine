"use client";

import { EARNINGS_RANGES, PaymentMethod, PaymentSource, type EarningsRange, type WaiterEarnings } from "@snapdine/types";
import { Button, EmptyState, ErrorState, Skeleton, cn } from "@snapdine/ui";
import { Banknote, BarChart3, Coins, CreditCard, Globe, Table2, type LucideIcon } from "lucide-react";
import { useState } from "react";
import { Bar, BarChart, CartesianGrid, ResponsiveContainer, Tooltip, XAxis, YAxis, type TooltipProps } from "recharts";
import { errorMessage } from "@/lib/api-client";
import { formatMinor, toMinor } from "@/lib/money";
import { useEarnings } from "@/lib/waiter/use-waiter";

const RANGE_LABEL: Record<EarningsRange, string> = { today: "Today", week: "7 days", month: "30 days" };

const dayLabel = (date: string, long = false) =>
  new Date(`${date}T12:00:00Z`).toLocaleDateString(
    [],
    long ? { weekday: "short", day: "numeric", month: "short", timeZone: "UTC" } : { day: "numeric", month: "short", timeZone: "UTC" },
  );

function Split({ label, value, icon: Icon, currency }: { label: string; value: string; icon: LucideIcon; currency: string }) {
  return (
    <div className="rounded-xl border bg-card p-3">
      <p className="flex items-center gap-1.5 text-xs font-medium text-muted-foreground">
        <Icon className="size-3.5" aria-hidden /> {label}
      </p>
      <p className="mt-1 text-lg font-bold tabular-nums">{formatMinor(toMinor(value), currency)}</p>
    </div>
  );
}

// Single series (tips per day), one axis; a table view for screen readers
// and exact values.
function DailyTips({ data }: { data: WaiterEarnings }) {
  const [asTable, setAsTable] = useState(false);
  const points = data.days.map((d) => ({ ...d, value: toMinor(d.total) / 100 }));
  const fmt = (v: number) => formatMinor(Math.round(v * 100), data.currency);

  const TooltipBody = ({ active, payload, label }: TooltipProps<number, string>) => {
    if (!active || !payload?.length) return null;
    const point = payload[0].payload as (typeof points)[number];
    return (
      <div className="rounded-lg border bg-popover px-3 py-2 text-sm shadow-soft">
        <p className="text-xs text-muted-foreground">{dayLabel(String(label), true)}</p>
        <p className="flex items-center gap-2 font-semibold">
          <span className="size-2 rounded-full bg-chart-1" aria-hidden />
          {fmt(point.value)} · {point.count} tip{point.count === 1 ? "" : "s"}
        </p>
      </div>
    );
  };

  return (
    <section className="space-y-3 rounded-2xl border bg-card p-4">
      <div className="flex items-center justify-between">
        <h2 className="font-semibold">Tips per day</h2>
        <Button variant="ghost" size="sm" onClick={() => setAsTable((v) => !v)} aria-pressed={asTable}>
          {asTable ? <BarChart3 /> : <Table2 />} {asTable ? "Chart" : "Table"}
        </Button>
      </div>
      {asTable ? (
        <table className="w-full text-sm">
          <thead className="text-xs uppercase tracking-wider text-muted-foreground">
            <tr>
              <th scope="col" className="py-2 text-left">Day</th>
              <th scope="col" className="py-2 text-right">Tips</th>
              <th scope="col" className="py-2 text-right">Amount</th>
            </tr>
          </thead>
          <tbody className="tabular-nums">
            {data.days.map((d) => (
              <tr key={d.date} className="border-t">
                <td className="py-2">{dayLabel(d.date, true)}</td>
                <td className="py-2 text-right">{d.count}</td>
                <td className="py-2 text-right">{formatMinor(toMinor(d.total), data.currency)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      ) : (
        <div className="chart h-48 text-chart-1" role="img" aria-label="Tips per day">
          <ResponsiveContainer width="100%" height="100%">
            <BarChart data={points} margin={{ top: 8, right: 4, bottom: 0, left: 0 }}>
              <CartesianGrid vertical={false} />
              <XAxis dataKey="date" tickFormatter={(d: string) => dayLabel(d)} tickLine={false} axisLine={false} minTickGap={16} tickMargin={8} />
              <YAxis width={56} tickLine={false} axisLine={false} tickFormatter={(v: number) => fmt(v)} />
              <Tooltip content={<TooltipBody />} cursor={{ fill: "hsl(var(--muted))" }} />
              <Bar dataKey="value" fill="currentColor" radius={[4, 4, 0, 0]} maxBarSize={32} />
            </BarChart>
          </ResponsiveContainer>
        </div>
      )}
    </section>
  );
}

export function Earnings() {
  const [range, setRange] = useState<EarningsRange>("today");
  const earnings = useEarnings(range);
  const data = earnings.data;

  return (
    <div className="mx-auto max-w-xl space-y-5">
      <header className="space-y-3">
        <h1 className="text-2xl font-bold tracking-tight">My earnings</h1>
        <div role="radiogroup" aria-label="Period" className="grid grid-cols-3 rounded-xl bg-muted p-1">
          {EARNINGS_RANGES.map((r) => (
            <button
              key={r}
              type="button"
              role="radio"
              aria-checked={range === r}
              onClick={() => setRange(r)}
              className={cn(
                "h-10 rounded-lg text-sm font-semibold transition-colors",
                range === r ? "bg-background shadow-sm" : "text-muted-foreground",
              )}
            >
              {RANGE_LABEL[r]}
            </button>
          ))}
        </div>
      </header>

      {earnings.isPending && (
        <div className="space-y-3">
          <Skeleton className="h-32 rounded-2xl" />
          <Skeleton className="h-20 rounded-xl" />
        </div>
      )}
      {earnings.isError && (
        <ErrorState
          title="Couldn't load your earnings"
          description={errorMessage(earnings.error)}
          action={<Button onClick={() => earnings.refetch()}>Try again</Button>}
        />
      )}

      {data && (
        <>
          <section className={cn("rounded-2xl bg-primary p-5 text-primary-foreground shadow-soft", earnings.isFetching && "opacity-80")}>
            <p className="text-sm font-medium opacity-90">Tips · {RANGE_LABEL[range].toLowerCase()}</p>
            <p className="text-5xl font-black tracking-tight">{formatMinor(toMinor(data.total), data.currency)}</p>
            <p className="mt-1 text-sm opacity-90">
              {data.tipCount} tip{data.tipCount === 1 ? "" : "s"}
            </p>
          </section>

          <div className="grid grid-cols-3 gap-2">
            <Split label="Cash" value={data.cash} icon={Banknote} currency={data.currency} />
            <Split label="Card" value={data.card} icon={CreditCard} currency={data.currency} />
            <Split label="Online" value={data.online} icon={Globe} currency={data.currency} />
          </div>

          {range !== "today" && <DailyTips data={data} />}

          <section className="space-y-2">
            <h2 className="font-semibold">Recent tips</h2>
            {data.recent.length === 0 ? (
              <EmptyState
                icon={<Coins />}
                title="No tips yet"
                description="Tips guests add when paying on their phones, and the ones you log at the table, show up here."
                className="rounded-xl border bg-card"
              />
            ) : (
              <ul className="divide-y rounded-xl border bg-card">
                {data.recent.map((tip) => (
                  <li key={tip.id} className="flex items-center justify-between gap-3 px-4 py-3">
                    <span className="flex items-center gap-3">
                      {/* Same buckets as the Cash / Card / Online totals above. */}
                      {tip.source === PaymentSource.ONLINE ? (
                        <Globe className="size-4 text-muted-foreground" aria-label="Online" />
                      ) : tip.method === PaymentMethod.CASH ? (
                        <Banknote className="size-4 text-muted-foreground" aria-label="Cash" />
                      ) : (
                        <CreditCard className="size-4 text-muted-foreground" aria-label="Card" />
                      )}
                      <span>
                        <span className="block font-medium">{tip.tableLabel ? `Table ${tip.tableLabel}` : "Tip"}</span>
                        <span className="block text-xs text-muted-foreground">
                          {new Date(tip.createdAt).toLocaleString([], { day: "numeric", month: "short", hour: "numeric", minute: "2-digit" })}
                        </span>
                      </span>
                    </span>
                    <span className="font-semibold tabular-nums">{formatMinor(toMinor(tip.amount), data.currency)}</span>
                  </li>
                ))}
              </ul>
            )}
          </section>
        </>
      )}
    </div>
  );
}
