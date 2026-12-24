import { PAYMENT_METHOD_LABEL, type ZReport } from "@snapdine/types";
import { cn } from "@snapdine/ui";
import { AlertTriangle, CheckCircle2, MinusCircle } from "lucide-react";
import { ORDER_TYPE_LABEL } from "@/lib/pos/printer/receipt-format";

const money = (v: string, currency: string) =>
  new Intl.NumberFormat("en-IN", { style: "currency", currency }).format(Number(v));

/** Over / short / exact — always an icon and a word, never colour alone. */
export function VarianceBadge({ variance, currency }: { variance: string | null; currency: string }) {
  if (variance === null) return <span className="text-muted-foreground">Not counted yet</span>;
  const v = Number(variance);
  const [Icon, label, tone] =
    v === 0
      ? [CheckCircle2, "Exact", "bg-tone-success-subtle text-tone-success-foreground"]
      : v > 0
        ? [AlertTriangle, `Over by ${money(String(v), currency)}`, "bg-tone-warning-subtle text-tone-warning-foreground"]
        : [MinusCircle, `Short by ${money(String(-v), currency)}`, "bg-tone-danger-subtle text-tone-danger-foreground"];
  return (
    <span className={cn("inline-flex items-center gap-1.5 rounded-full px-2.5 py-1 text-sm font-semibold", tone)}>
      <Icon className="size-4" aria-hidden /> {label}
    </span>
  );
}

function Row({ label, value, strong }: { label: string; value: string; strong?: boolean }) {
  return (
    <div className={cn("flex justify-between gap-4 py-1", strong && "font-bold")}>
      <dt className={strong ? undefined : "text-muted-foreground"}>{label}</dt>
      <dd className="tabular-nums">{value}</dd>
    </div>
  );
}

/** The end-of-shift (Z) report — on screen and printed (print CSS hides the app). */
export function ZReportView({ report: z }: { report: ZReport }) {
  const c = z.currency;
  return (
    <article className="z-report space-y-5" aria-label="Shift report">
      <header className="flex flex-wrap items-end justify-between gap-2">
        <div>
          <p className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">Z-report · {z.restaurantName}</p>
          <h2 className="text-xl font-bold">
            {z.shift.register.name} · {z.shift.cashier.name}
          </h2>
          <p className="text-sm text-muted-foreground">
            {new Date(z.shift.openedAt).toLocaleString("en-IN", { dateStyle: "medium", timeStyle: "short" })} –{" "}
            {z.shift.closedAt
              ? new Date(z.shift.closedAt).toLocaleTimeString("en-IN", { timeStyle: "short" })
              : "still open"}
          </p>
        </div>
        <VarianceBadge variance={z.cash.variance} currency={c} />
      </header>

      <div className="grid gap-4 md:grid-cols-2">
        <section className="rounded-xl border p-4">
          <h3 className="mb-2 font-semibold">Sales</h3>
          <dl className="text-sm">
            <Row label={`Sales (${z.sales.count})`} value={money(z.sales.gross, c)} />
            <Row label={`Discounts (${z.discounts.count}, ${z.discounts.approved} approved)`} value={`−${money(z.discounts.amount, c)}`} />
            <Row label="Tax" value={money(z.sales.tax, c)} />
            {Number(z.sales.serviceCharge) > 0 && <Row label="Service charge" value={money(z.sales.serviceCharge, c)} />}
            <Row label="Total taken" value={money(z.sales.total, c)} strong />
            <Row label={`Refunds (${z.refunds.count})`} value={`−${money(z.refunds.amount, c)}`} />
            <Row label={`Voided before payment (${z.voids.count})`} value={money(z.voids.amount, c)} />
          </dl>
        </section>
        <section className="rounded-xl border p-4">
          <h3 className="mb-2 font-semibold">Cash drawer</h3>
          <dl className="text-sm">
            <Row label="Opening float" value={money(z.cash.openingFloat, c)} />
            <Row label="+ Cash sales" value={money(z.cash.cashSales, c)} />
            <Row label="− Cash refunds" value={money(z.cash.cashRefunds, c)} />
            <Row label="+ Paid in" value={money(z.cash.paidIn, c)} />
            <Row label="− Paid out" value={money(z.cash.paidOut, c)} />
            <Row label="Expected in drawer" value={money(z.cash.expected, c)} strong />
            <Row label="Counted" value={z.cash.counted ? money(z.cash.counted, c) : "—"} />
          </dl>
        </section>
        <section className="rounded-xl border p-4">
          <h3 className="mb-2 font-semibold">By payment method</h3>
          <dl className="text-sm">
            {z.byMethod.length ? (
              z.byMethod.map((m) => <Row key={m.method} label={`${PAYMENT_METHOD_LABEL[m.method]} (${m.count})`} value={money(m.amount, c)} />)
            ) : (
              <p className="text-muted-foreground">No payments.</p>
            )}
          </dl>
        </section>
        <section className="rounded-xl border p-4">
          <h3 className="mb-2 font-semibold">By order type</h3>
          <dl className="text-sm">
            {z.byOrderType.length ? (
              z.byOrderType.map((t) => <Row key={t.orderType} label={`${ORDER_TYPE_LABEL[t.orderType]} (${t.count})`} value={money(t.amount, c)} />)
            ) : (
              <p className="text-muted-foreground">No sales.</p>
            )}
          </dl>
        </section>
      </div>
      {z.tax.length > 0 && (
        <section className="rounded-xl border p-4">
          <h3 className="mb-2 font-semibold">Tax summary</h3>
          <dl className="text-sm">
            {z.tax.map((t) => (
              <Row
                key={`${t.taxClass}${t.ratePercent}`}
                label={`${t.taxClass === "EXEMPT" ? "Exempt" : `${Number(t.ratePercent)}%`} on ${money(t.taxable, c)}`}
                value={money(t.tax, c)}
              />
            ))}
          </dl>
        </section>
      )}
      <p className="text-xs text-muted-foreground">
        Receipts {z.receipts.first ?? "—"} to {z.receipts.last ?? "—"} · generated{" "}
        {new Date(z.generatedAt).toLocaleString("en-IN", { dateStyle: "medium", timeStyle: "short" })}
        {z.shift.note ? ` · Note: ${z.shift.note}` : ""}
      </p>
    </article>
  );
}
