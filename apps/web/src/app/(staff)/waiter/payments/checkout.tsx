"use client";

import {
  ErrorCode,
  PaymentMethod,
  SEATED_STATUSES,
  TableStatus,
  type ManualPaymentMethod,
  type ManualPaymentResult,
  type TableBill,
} from "@snapdine/types";
import {
  Button,
  EmptyState,
  ErrorState,
  Input,
  Skeleton,
  TABLE_STATUS_META,
  cn,
  toast,
} from "@snapdine/ui";
import {
  ArrowLeft,
  Banknote,
  CheckCircle2,
  ChevronDown,
  CreditCard,
  HandPlatter,
  ReceiptText,
  Sparkles,
  type LucideIcon,
} from "lucide-react";
import Link from "next/link";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { useEffect, useMemo, useState } from "react";
import { StaffReceiptActions } from "@/components/payments/staff-receipt-actions";
import { useWaiter } from "@/components/waiter/waiter-provider";
import { ApiError, errorMessage } from "@/lib/api-client";
import { formatMinor, fromMinor, toMinor } from "@/lib/money";
import { useTableTransition } from "@/lib/tables/use-table-actions";
import {
  TIP_PERCENTS,
  changeDue,
  newIdempotencyKey,
  quickTenders,
  tipFromPercent,
} from "@/lib/waiter/checkout";
import { useLogTip, usePayTable, useTableBill } from "@/lib/waiter/use-waiter";

type TipChoice = { kind: "none" } | { kind: "percent"; value: number } | { kind: "custom"; text: string };

function Segmented<T extends string>({
  label,
  value,
  onChange,
  options,
}: {
  label: string;
  value: T;
  onChange: (value: T) => void;
  options: Array<{ value: T; label: string; icon: LucideIcon }>;
}) {
  return (
    <div role="radiogroup" aria-label={label} className="grid grid-cols-2 gap-3">
      {options.map(({ value: v, label: l, icon: Icon }) => (
        <button
          key={v}
          type="button"
          role="radio"
          aria-checked={value === v}
          onClick={() => onChange(v)}
          className={cn(
            "flex h-16 items-center justify-center gap-2 rounded-2xl border-2 text-base font-bold transition active:scale-[0.98]",
            value === v ? "border-primary bg-primary/10 text-primary" : "bg-card",
          )}
        >
          <Icon className="size-5" aria-hidden /> {l}
        </button>
      ))}
    </div>
  );
}

function BillSummary({ bill }: { bill: TableBill }) {
  const [open, setOpen] = useState(false);
  const fmt = (v: string) => formatMinor(toMinor(v), bill.currency);
  const pct = (v: string) => `${Number(v)}%`;
  return (
    <section aria-label="Bill" className="overflow-hidden rounded-2xl border bg-card">
      <button
        type="button"
        onClick={() => setOpen((o) => !o)}
        aria-expanded={open}
        className="flex w-full items-center justify-between gap-3 px-4 py-3 text-left"
      >
        <span className="flex items-center gap-2 font-semibold">
          <ReceiptText className="size-4" aria-hidden />
          {bill.orders.length} order{bill.orders.length === 1 ? "" : "s"} ·{" "}
          {bill.orders.reduce((n, o) => n + o.items.reduce((m, i) => m + i.quantity, 0), 0)} items
        </span>
        <ChevronDown className={cn("size-4 transition-transform", open && "rotate-180")} aria-hidden />
      </button>
      {open && (
        <ul className="divide-y border-t px-4 text-sm">
          {bill.orders.flatMap((o) =>
            o.items.map((i, index) => (
              <li key={`${o.id}-${index}`} className="flex justify-between gap-3 py-2">
                <span>
                  <span className="font-semibold tabular-nums">{i.quantity}×</span> {i.name}
                </span>
                <span className="tabular-nums text-muted-foreground">{fmt(i.lineTotal)}</span>
              </li>
            )),
          )}
        </ul>
      )}
      <dl className="space-y-1.5 border-t px-4 py-3 text-sm">
        <div className="flex justify-between">
          <dt className="text-muted-foreground">Food</dt>
          <dd className="tabular-nums">{fmt(bill.subtotal)}</dd>
        </div>
        {toMinor(bill.taxAmount) > 0 && (
          <div className="flex justify-between">
            <dt className="text-muted-foreground">Tax ({pct(bill.taxRatePercent)})</dt>
            <dd className="tabular-nums">{fmt(bill.taxAmount)}</dd>
          </div>
        )}
        {toMinor(bill.serviceCharge) > 0 && (
          <div className="flex justify-between">
            <dt className="text-muted-foreground">Service charge ({pct(bill.serviceChargePercent)})</dt>
            <dd className="tabular-nums">{fmt(bill.serviceCharge)}</dd>
          </div>
        )}
        {toMinor(bill.paidAmount) > 0 && (
          <>
            <div className="flex justify-between font-semibold">
              <dt>Total</dt>
              <dd className="tabular-nums">{fmt(bill.total)}</dd>
            </div>
            <div className="flex justify-between text-tone-success-foreground">
              <dt>Paid by guests’ phones</dt>
              <dd className="tabular-nums">−{fmt(bill.paidAmount)}</dd>
            </div>
          </>
        )}
        <div className="flex items-baseline justify-between border-t pt-2">
          <dt className="font-semibold">{toMinor(bill.paidAmount) > 0 ? "Left to pay" : "Total"}</dt>
          <dd className="text-2xl font-black tabular-nums">{fmt(bill.balance)}</dd>
        </div>
      </dl>
    </section>
  );
}

function LateTip({ orderId, currency }: { orderId: string; currency: string }) {
  const logTip = useLogTip();
  const [text, setText] = useState("");
  const [method, setMethod] = useState<ManualPaymentMethod>(PaymentMethod.CASH);
  const [done, setDone] = useState<number | null>(null);
  const minor = toMinor(text || "0");
  if (done !== null) {
    return <p className="text-sm text-muted-foreground">{formatMinor(done, currency)} tip logged — thanks!</p>;
  }
  return (
    <details className="rounded-2xl border bg-card p-4 text-left">
      <summary className="cursor-pointer text-sm font-semibold">Guest left a tip on the table?</summary>
      <div className="mt-3 flex flex-wrap gap-2">
        <Input
          inputMode="decimal"
          aria-label="Tip left on the table"
          placeholder="Amount"
          value={text}
          onChange={(e) => setText(e.target.value)}
          className="h-12 w-32 text-lg"
        />
        <div className="inline-flex rounded-xl bg-muted p-1" role="radiogroup" aria-label="Tip paid by">
          {[PaymentMethod.CASH, PaymentMethod.CARD].map((m) => (
            <button
              key={m}
              type="button"
              role="radio"
              aria-checked={method === m}
              onClick={() => setMethod(m as ManualPaymentMethod)}
              className={cn("rounded-lg px-3 text-sm font-semibold", method === m && "bg-background shadow-sm")}
            >
              {m === PaymentMethod.CASH ? "Cash" : "Card"}
            </button>
          ))}
        </div>
        <Button
          size="lg"
          className="h-12"
          disabled={!(minor > 0)}
          loading={logTip.isPending}
          onClick={() =>
            logTip.mutate({ orderId, amount: fromMinor(minor), method }, { onSuccess: () => setDone(minor) })
          }
        >
          Log tip
        </Button>
      </div>
    </details>
  );
}

function PaidView({
  result,
  currency,
  tableId,
  tippingEnabled,
}: {
  result: ManualPaymentResult;
  currency: string;
  tableId: string;
  tippingEnabled: boolean;
}) {
  const { tables } = useWaiter();
  const table = tables.find((t) => t.id === tableId);
  const transition = useTableTransition();
  const router = useRouter();
  const fmt = (v: string | null) => formatMinor(toMinor(v ?? "0"), currency);
  const change = toMinor(result.changeGiven ?? "0");
  return (
    <div className="mx-auto max-w-md space-y-6 py-4 text-center">
      <CheckCircle2 className="mx-auto size-20 text-tone-success motion-safe:animate-in motion-safe:zoom-in-50" aria-hidden />
      <div className="space-y-1" role="status">
        <h1 className="text-2xl font-bold">Paid {fmt(result.amount)}</h1>
        <p className="text-muted-foreground">
          {result.method === PaymentMethod.CASH ? "Cash" : "Card"}
          {toMinor(result.tipAmount) > 0 && ` · ${fmt(result.tipAmount)} tip added to your earnings`}
        </p>
      </div>
      {result.method === PaymentMethod.CASH && (
        <div className="rounded-2xl bg-tone-success-subtle p-5 text-tone-success-foreground">
          <p className="text-sm font-semibold uppercase tracking-wider">Change to give back</p>
          <p className="text-5xl font-black tabular-nums">{formatMinor(change, currency)}</p>
        </div>
      )}
      {result.receiptNumber && <StaffReceiptActions paymentId={result.paymentId} receiptNumber={result.receiptNumber} />}
      {tippingEnabled && result.paidOrderIds[0] && <LateTip orderId={result.paidOrderIds[0]} currency={currency} />}
      <div className="grid gap-2">
        {table?.status === TableStatus.CLEANING && (
          <Button
            size="lg"
            className="h-14 text-base"
            loading={transition.isPending}
            onClick={() =>
              transition.mutate(
                { table, to: TableStatus.AVAILABLE },
                { onSuccess: () => router.push("/waiter/tables") },
              )
            }
          >
            {!transition.isPending && <Sparkles />} Table is clean — make it available
          </Button>
        )}
        <Button asChild size="lg" variant="outline" className="h-14 text-base">
          <Link href="/waiter/tables">Back to tables</Link>
        </Button>
      </div>
    </div>
  );
}

function PickTable({ onPick }: { onPick: (id: string) => void }) {
  const { mine, tables } = useWaiter();
  const seated = (mine.length ? mine : tables).filter((t) => SEATED_STATUSES.includes(t.status));
  return (
    <div className="space-y-6">
      <header>
        <h1 className="text-2xl font-bold tracking-tight">Take payment</h1>
        <p className="text-muted-foreground">Which table is paying?</p>
      </header>
      {seated.length === 0 ? (
        <EmptyState icon={<ReceiptText />} title="No seated tables" description="Tables with guests appear here." />
      ) : (
        <ul className="grid grid-cols-2 gap-3 sm:grid-cols-4">
          {seated.map((t) => (
            <li key={t.id}>
              <button
                type="button"
                onClick={() => onPick(t.id)}
                className="flex h-24 w-full flex-col items-start justify-between rounded-2xl border-2 bg-card p-3 text-left active:scale-[0.98]"
              >
                <span className="text-2xl font-black tabular-nums">{t.label}</span>
                <span className="text-xs font-semibold text-muted-foreground">{TABLE_STATUS_META[t.status].label}</span>
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

export function Checkout() {
  const params = useSearchParams();
  const router = useRouter();
  const pathname = usePathname();
  const tableId = params.get("table");
  const bill = useTableBill(tableId);
  const pay = usePayTable();
  const [paid, setPaid] = useState<ManualPaymentResult | null>(null);

  const [method, setMethod] = useState<ManualPaymentMethod>(PaymentMethod.CASH);
  const [tip, setTip] = useState<TipChoice>({ kind: "none" });
  const [tenderedText, setTenderedText] = useState("");

  const data = bill.data;
  const currency = data?.currency ?? "INR";
  const totalMinor = data ? toMinor(data.balance) : 0;
  const tipMinor =
    tip.kind === "percent"
      ? tipFromPercent(totalMinor, tip.value)
      : tip.kind === "custom"
        ? Math.max(0, toMinor(tip.text || "0") || 0)
        : 0;
  const dueMinor = totalMinor + tipMinor;
  const tenderedMinor = tenderedText ? toMinor(tenderedText) : dueMinor;
  const change = changeDue(Number.isNaN(tenderedMinor) ? 0 : tenderedMinor, dueMinor);

  // One key per distinct attempt: retrying the same attempt reuses it (no
  // double charge); changing what's being paid starts a new attempt.
  const attemptKey = useMemo(
    () => newIdempotencyKey(),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [tableId, data?.total, method, tipMinor, tenderedMinor],
  );
  useEffect(() => setPaid(null), [tableId]);

  if (!tableId) return <PickTable onPick={(id) => router.replace(`${pathname}?table=${id}`)} />;
  if (paid) {
    return <PaidView result={paid} currency={currency} tableId={tableId} tippingEnabled={data?.tippingEnabled ?? false} />;
  }

  if (bill.isPending) {
    return (
      <div className="mx-auto max-w-xl space-y-4">
        <Skeleton className="h-9 w-48" />
        <Skeleton className="h-48 rounded-2xl" />
        <Skeleton className="h-16 rounded-2xl" />
      </div>
    );
  }
  if (bill.isError || !data) {
    return (
      <ErrorState
        title="Couldn't load the bill"
        description={errorMessage(bill.error)}
        action={<Button onClick={() => bill.refetch()}>Try again</Button>}
      />
    );
  }

  const blocked = data.blockingOrderIds.length > 0;
  const cashShort = method === PaymentMethod.CASH && (Number.isNaN(tenderedMinor) || change < 0);
  const invalidTip = tip.kind === "custom" && tip.text !== "" && Number.isNaN(toMinor(tip.text));

  const submit = () =>
    pay.mutate(
      {
        tableId,
        method,
        amount: data.balance,
        ...(tipMinor > 0 ? { tipAmount: fromMinor(tipMinor) } : {}),
        ...(method === PaymentMethod.CASH ? { tenderedAmount: fromMinor(tenderedMinor) } : {}),
        idempotencyKey: attemptKey,
      },
      {
        onSuccess: setPaid,
        onError: (error) => {
          if (error instanceof ApiError && error.code === ErrorCode.PAYMENT_AMOUNT_MISMATCH) {
            void bill.refetch();
            toast.warning("The bill changed", { description: "Check the new total with the guest, then confirm again." });
            return;
          }
          if (error instanceof ApiError && error.code === ErrorCode.BILL_NOTHING_TO_PAY) {
            void bill.refetch();
            toast.info("This table has already been paid");
            return;
          }
          toast.error("Payment not recorded", { description: errorMessage(error) });
        },
      },
    );

  return (
    <div className="mx-auto max-w-xl space-y-5 pb-24 sm:pb-0">
      <header className="flex items-center gap-3">
        <Button asChild variant="outline" size="icon" className="size-11 shrink-0">
          <Link href={`/waiter/tables?table=${tableId}`} aria-label="Back to the table">
            <ArrowLeft />
          </Link>
        </Button>
        <div>
          <h1 className="text-2xl font-bold tracking-tight">Payment · {data.table.label}</h1>
          <p className="text-sm text-muted-foreground">Settles the whole table and frees it for cleaning.</p>
        </div>
      </header>

      {data.orders.length === 0 || toMinor(data.balance) === 0 ? (
        <EmptyState
          icon={<ReceiptText />}
          title="Nothing to pay"
          description={data.orders.length ? "Everything has been paid — from the guests’ phones or at the table." : "This table has no unpaid orders."}
          action={
            <Button asChild variant="outline">
              <Link href="/waiter/tables">Back to tables</Link>
            </Button>
          }
        />
      ) : (
        <>
          <BillSummary bill={data} />

          {blocked && (
            <div role="alert" className="flex gap-3 rounded-2xl border-2 border-tone-warning bg-tone-warning-subtle p-4 text-tone-warning-foreground">
              <HandPlatter className="mt-0.5 size-5 shrink-0" aria-hidden />
              <div className="space-y-2">
                <p className="font-semibold">
                  {data.blockingOrderIds.length} order{data.blockingOrderIds.length === 1 ? " hasn't" : "s haven't"} been served yet
                </p>
                <p className="text-sm">Serve everything before taking payment.</p>
                <Button asChild size="sm" variant="outline" className="bg-background">
                  <Link href={`/waiter/tables?table=${tableId}`}>Open the table</Link>
                </Button>
              </div>
            </div>
          )}

          <Segmented
            label="Payment method"
            value={method}
            onChange={(m) => setMethod(m)}
            options={[
              { value: PaymentMethod.CASH, label: "Cash", icon: Banknote },
              { value: PaymentMethod.CARD, label: "Card", icon: CreditCard },
            ]}
          />

          {data.tippingEnabled && (
            <fieldset className="space-y-2">
              <legend className="mb-2 text-sm font-semibold">Tip for you</legend>
              <div className="grid grid-cols-5 gap-2">
                {([{ kind: "none" }, ...TIP_PERCENTS.map((value) => ({ kind: "percent", value })), { kind: "custom", text: "" }] as TipChoice[]).map(
                  (choice) => {
                    const active =
                      choice.kind === tip.kind && (choice.kind !== "percent" || (tip.kind === "percent" && tip.value === choice.value));
                    return (
                      <button
                        key={choice.kind === "percent" ? choice.value : choice.kind}
                        type="button"
                        aria-pressed={active}
                        onClick={() => setTip(choice.kind === "custom" && tip.kind === "custom" ? tip : choice)}
                        className={cn(
                          "h-12 rounded-xl border-2 text-sm font-bold transition active:scale-95",
                          active ? "border-primary bg-primary text-primary-foreground" : "bg-card",
                        )}
                      >
                        {choice.kind === "none" ? "None" : choice.kind === "percent" ? `${choice.value}%` : "Other"}
                      </button>
                    );
                  },
                )}
              </div>
              {tip.kind === "custom" && (
                <Input
                  autoFocus
                  inputMode="decimal"
                  aria-label="Tip amount"
                  placeholder="Tip amount"
                  value={tip.text}
                  onChange={(e) => setTip({ kind: "custom", text: e.target.value })}
                  className="h-12 text-lg"
                  aria-invalid={invalidTip}
                />
              )}
              {tipMinor > 0 && (
                <p className="text-sm text-muted-foreground">
                  Tip {formatMinor(tipMinor, currency)} · goes to your earnings
                </p>
              )}
            </fieldset>
          )}

          {method === PaymentMethod.CASH ? (
            <section className="space-y-3 rounded-2xl border bg-card p-4">
              <label htmlFor="tendered" className="text-sm font-semibold">
                Cash received
              </label>
              <Input
                id="tendered"
                inputMode="decimal"
                placeholder={fromMinor(dueMinor)}
                value={tenderedText}
                onChange={(e) => setTenderedText(e.target.value)}
                className="h-14 text-2xl font-bold tabular-nums"
              />
              <div className="flex flex-wrap gap-2">
                {quickTenders(dueMinor).map((amount) => (
                  <button
                    key={amount}
                    type="button"
                    onClick={() => setTenderedText(amount === dueMinor ? "" : fromMinor(amount))}
                    className="h-11 rounded-xl border-2 px-4 text-sm font-bold tabular-nums active:scale-95"
                  >
                    {amount === dueMinor ? "Exact" : formatMinor(amount, currency)}
                  </button>
                ))}
              </div>
              <div
                aria-live="polite"
                className={cn(
                  "flex items-baseline justify-between rounded-xl px-4 py-3",
                  cashShort ? "bg-tone-danger-subtle text-tone-danger-foreground" : "bg-tone-success-subtle text-tone-success-foreground",
                )}
              >
                <span className="text-sm font-semibold">{cashShort ? "Short by" : "Change"}</span>
                <span className="text-3xl font-black tabular-nums">
                  {formatMinor(Number.isNaN(change) ? 0 : Math.abs(change), currency)}
                </span>
              </div>
            </section>
          ) : (
            <p className="flex gap-3 rounded-2xl border bg-card p-4 text-sm">
              <CreditCard className="size-5 shrink-0 text-muted-foreground" aria-hidden />
              Charge <strong className="tabular-nums">{formatMinor(dueMinor, currency)}</strong> on the card
              terminal, then confirm here once it&apos;s approved.
            </p>
          )}

          <div className="fixed inset-x-0 bottom-[calc(4rem+env(safe-area-inset-bottom))] z-30 border-t bg-background/95 p-3 backdrop-blur sm:static sm:border-0 sm:bg-transparent sm:p-0">
            <Button
              size="lg"
              className="mx-auto flex h-14 w-full max-w-xl text-base"
              disabled={blocked || cashShort || invalidTip}
              loading={pay.isPending}
              onClick={submit}
            >
              Confirm {formatMinor(dueMinor, currency)} {method === PaymentMethod.CASH ? "cash" : "card"}
            </Button>
          </div>
        </>
      )}
    </div>
  );
}
