"use client";

import {
  ErrorCode,
  PaymentProvider,
  PaymentShareKind,
  SPLIT_PARTS_MAX,
  SPLIT_PARTS_MIN,
  TEST_CARDS,
  type GuestBill,
  type PaymentConfirmResult,
} from "@snapdine/types";
import { Button, EmptyState, ErrorState, Input, Skeleton, cn, toast } from "@snapdine/ui";
import {
  CheckCircle2,
  ChevronDown,
  CreditCard,
  FlaskConical,
  Minus,
  PartyPopper,
  Plus,
  ReceiptText,
  ShieldCheck,
  Undo2,
  Star,
  User,
  Users,
  type LucideIcon,
} from "lucide-react";
import Link from "next/link";
import { useEffect, useMemo, useState } from "react";
import { ApiError, errorMessage } from "@/lib/api-client";
import { useGuest } from "@/lib/guest/guest-context";
import { previewShare } from "@/lib/guest/checkout-math";
import { useGuestBill, usePayBill, type PayStage } from "@/lib/guest/use-guest-api";
import { PaymentCancelledError } from "@/lib/payments/razorpay";
import { ReceiptCard, isEmail } from "./receipt-card";
import { formatMinor, fromMinor, toMinor } from "@/lib/money";
import { newIdempotencyKey } from "@/lib/waiter/checkout";
import { TipSelector, resolveTip, type TipChoice } from "./tip-selector";

function BillLines({ bill }: { bill: GuestBill }) {
  const [open, setOpen] = useState(false);
  const fmt = (v: string) => formatMinor(toMinor(v), bill.currency);
  const items = bill.orders.reduce((n, o) => n + o.items.reduce((m, i) => m + i.quantity, 0), 0);
  return (
    <section aria-label="Your bill" className="overflow-hidden rounded-3xl border bg-card">
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        aria-expanded={open}
        className="flex w-full items-center justify-between px-5 py-4 text-left"
      >
        <span className="flex items-center gap-2 font-semibold">
          <ReceiptText className="size-4" aria-hidden />
          {bill.orders.length} round{bill.orders.length === 1 ? "" : "s"} · {items} items
        </span>
        <ChevronDown className={cn("size-4 transition-transform", open && "rotate-180")} aria-hidden />
      </button>
      {open && (
        <div className="space-y-3 border-t px-5 py-3">
          {bill.orders.map((order, round) => (
            <div key={order.id}>
              <p className="text-xs font-semibold uppercase tracking-wider text-muted-foreground">
                Round {round + 1}
                {order.mine ? " · yours" : ""}
                {order.paid ? " · paid" : ""}
              </p>
              <ul className="text-sm">
                {order.items.map((i, idx) => (
                  <li key={idx} className={cn("flex justify-between gap-3 py-1", order.paid && "text-muted-foreground")}>
                    <span>
                      <span className="font-semibold tabular-nums">{i.quantity}×</span> {i.name}
                    </span>
                    <span className="tabular-nums">{fmt(i.lineTotal)}</span>
                  </li>
                ))}
              </ul>
            </div>
          ))}
        </div>
      )}
      <dl className="space-y-1.5 border-t px-5 py-4 text-sm">
        <div className="flex justify-between">
          <dt className="text-muted-foreground">Food</dt>
          <dd className="tabular-nums">{fmt(bill.subtotal)}</dd>
        </div>
        {toMinor(bill.taxAmount) > 0 && (
          <div className="flex justify-between">
            <dt className="text-muted-foreground">Tax ({Number(bill.taxRatePercent)}%)</dt>
            <dd className="tabular-nums">{fmt(bill.taxAmount)}</dd>
          </div>
        )}
        {toMinor(bill.serviceCharge) > 0 && (
          <div className="flex justify-between">
            <dt className="text-muted-foreground">Service ({Number(bill.serviceChargePercent)}%)</dt>
            <dd className="tabular-nums">{fmt(bill.serviceCharge)}</dd>
          </div>
        )}
        <div className="flex justify-between font-semibold">
          <dt>Table total</dt>
          <dd className="tabular-nums">{fmt(bill.total)}</dd>
        </div>
        {toMinor(bill.paidAmount) > 0 && (
          <div className="flex justify-between text-tone-success-foreground">
            <dt>Already paid</dt>
            <dd className="tabular-nums">−{fmt(bill.paidAmount)}</dd>
          </div>
        )}
        <div className="flex items-baseline justify-between border-t pt-2">
          <dt className="font-semibold">Left to pay</dt>
          <dd className="text-2xl font-black tabular-nums">{fmt(bill.balance)}</dd>
        </div>
      </dl>
    </section>
  );
}

function ModeOption({
  selected,
  disabled,
  onSelect,
  icon: Icon,
  title,
  hint,
  children,
}: {
  selected: boolean;
  disabled?: boolean;
  onSelect: () => void;
  icon: LucideIcon;
  title: string;
  hint: string;
  children?: React.ReactNode;
}) {
  return (
    <div
      className={cn(
        "rounded-2xl border-2 transition",
        selected ? "border-primary bg-primary/5" : "bg-card",
        disabled && "opacity-50",
      )}
    >
      <button
        type="button"
        role="radio"
        aria-checked={selected}
        disabled={disabled}
        onClick={onSelect}
        className="flex w-full items-center gap-3 p-4 text-left"
      >
        <span className={cn("grid size-10 place-items-center rounded-xl", selected ? "bg-primary text-primary-foreground" : "bg-muted")}>
          <Icon className="size-5" aria-hidden />
        </span>
        <span className="flex-1">
          <span className="block font-semibold">{title}</span>
          <span className="block text-sm text-muted-foreground">{hint}</span>
        </span>
      </button>
      {selected && children && <div className="px-4 pb-4">{children}</div>}
    </div>
  );
}

/** "2 of 3 paid · waiting for 1" — who's still to pay, at a glance. */
export function shareProgress(paid: number, total: number): string {
  const left = Math.max(0, total - paid);
  if (!left) return `All ${total} shares paid`;
  return `${paid} of ${total} paid · waiting for ${left}`;
}

/** "Your share ₹225.78 of ₹677.35" with a bar of the shares already paid. */
export function ShareCard({ bill, parts, shareMinor }: { bill: GuestBill; parts: number; shareMinor: number }) {
  const paid = bill.split?.paidShares ?? 0;
  const total = bill.split?.parts ?? parts;
  return (
    <div className="space-y-3 rounded-xl bg-background p-3">
      <p className="text-sm">
        Your share <strong className="text-lg tabular-nums">{formatMinor(shareMinor, bill.currency)}</strong>{" "}
        <span className="text-muted-foreground">of {formatMinor(toMinor(bill.total), bill.currency)}</span>
      </p>
      <div className="flex gap-1" role="img" aria-label={`${paid} of ${total} shares paid`}>
        {Array.from({ length: total }).map((_, i) => (
          <span key={i} className={cn("h-2 flex-1 rounded-full", i < paid ? "bg-tone-success" : "bg-muted")} />
        ))}
      </div>
      <p className="text-xs text-muted-foreground">
        {shareProgress(paid, total)}
      </p>
    </div>
  );
}

function PaidView({ result, currency }: { result: PaymentConfirmResult; currency: string }) {
  const { base } = useGuest();
  const fmt = (v: string) => formatMinor(toMinor(v), currency);
  if (result.refunded) {
    return (
      <div className="mx-auto max-w-md space-y-5 py-6 text-center" role="status">
        <Undo2 className="mx-auto size-16 text-tone-warning" aria-hidden />
        <div className="space-y-2">
          <h1 className="text-2xl font-bold">Someone just paid this</h1>
          <p className="text-muted-foreground">
            Your {formatMinor(toMinor(result.amount) + toMinor(result.tipAmount), currency)} is being refunded to the same account — no action needed. Banks usually take 5–7 days.
          </p>
        </div>
        <Button asChild size="lg" className="h-12 w-full">
          <Link href={`${base}/checkout`}>Check the bill</Link>
        </Button>
      </div>
    );
  }
  return (
    <div className="mx-auto max-w-md space-y-6 py-6 text-center" role="status">
      {result.settled ? (
        <PartyPopper className="mx-auto size-20 text-primary motion-safe:animate-in motion-safe:zoom-in-50" aria-hidden />
      ) : (
        <CheckCircle2 className="mx-auto size-20 text-tone-success motion-safe:animate-in motion-safe:zoom-in-50" aria-hidden />
      )}
      <div className="space-y-1">
        <h1 className="text-2xl font-bold">Paid — thank you!</h1>
        <p className="text-muted-foreground">
          {fmt(result.amount)}
          {toMinor(result.tipAmount) > 0 && ` + ${fmt(result.tipAmount)} tip`}
        </p>
        <p className="font-medium">
          {result.settled ? "Your table is all paid up 🎉" : `${fmt(result.balance)} is still left for your table.`}
        </p>
      </div>
      <ReceiptCard paymentId={result.paymentId} token={result.receiptToken} />
      <div className="grid gap-2">
        <Button asChild size="lg" className="h-12">
          <Link href={`${base}/review`}>
            <Star /> Rate your meal
          </Link>
        </Button>
        <Button asChild size="lg" variant="outline" className="h-12">
          <Link href={`${base}/status`}>Back to my orders</Link>
        </Button>
      </div>
    </div>
  );
}

const EMAIL_KEY = "snapdine.receipt-email";

/** What the Pay button says at each step. */
export function payLabel(stage: PayStage, slow: boolean, amount: string): string {
  switch (stage) {
    case "opening":
      return "Preparing your payment…";
    case "paying":
      return "Complete the payment in the window…";
    case "confirming":
      return slow ? "Still confirming with your bank…" : "Confirming…";
    default:
      return `Pay ${amount}`;
  }
}

/** This phone's receipts for the visit (each opens the shareable page). */
function MyReceipts({ bill }: { bill: GuestBill }) {
  if (!bill.myReceipts.length) return null;
  const fmt = (v: string) => formatMinor(toMinor(v), bill.currency);
  return (
    <section aria-label="Your receipts" className="space-y-2">
      <h2 className="text-sm font-semibold">Your receipts</h2>
      <ul className="divide-y rounded-2xl border bg-card">
        {bill.myReceipts.map((r) => (
          <li key={r.paymentId}>
            <a
              href={`/receipts/${r.token}`}
              target="_blank"
              rel="noopener noreferrer"
              className="flex items-center justify-between gap-3 px-4 py-3 text-sm hover:bg-accent"
            >
              <span className="flex items-center gap-2">
                <ReceiptText className="size-4 text-muted-foreground" aria-hidden />
                {r.receiptNumber}
              </span>
              <span className="font-semibold tabular-nums">{fmt(r.charged)}</span>
            </a>
          </li>
        ))}
      </ul>
    </section>
  );
}

export function GuestCheckout() {
  const { base } = useGuest();
  const bill = useGuestBill();
  const pay = usePayBill();
  const [mode, setMode] = useState<PaymentShareKind>(PaymentShareKind.FULL);
  const [parts, setParts] = useState(2);
  const [tip, setTip] = useState<TipChoice>({ kind: "none" });
  const [card, setCard] = useState<string>(TEST_CARDS.success);
  const [done, setDone] = useState<PaymentConfirmResult | null>(null);
  const [receiptEmail, setReceiptEmail] = useState("");
  useEffect(() => {
    try {
      setReceiptEmail(sessionStorage.getItem(EMAIL_KEY) ?? "");
    } catch {
      // storage blocked
    }
  }, []);
  const [slow, setSlow] = useState(false);
  useEffect(() => {
    if (pay.stage !== "confirming") return setSlow(false);
    const timer = setTimeout(() => setSlow(true), 8000);
    return () => clearTimeout(timer);
  }, [pay.stage]);

  const data = bill.data;
  // Follow the table's chosen way of splitting once someone has paid.
  useEffect(() => {
    if (data?.lockedMode) setMode(data.lockedMode);
    if (data?.split) setParts(data.split.parts);
  }, [data?.lockedMode, data?.split]);

  const shareMinor = data ? previewShare(data, mode, parts) : 0;
  const { minor: tipMinor, error: tipError } = resolveTip(tip, shareMinor);
  const chargeMinor = shareMinor + tipMinor;
  // Bumped when an attempt definitely failed (declined / failed in the
  // gateway window): the next tap must open a NEW attempt, not replay the
  // failed one (which the API would refuse as already final).
  const [failedAttempts, setFailedAttempts] = useState(0);
  // One key per distinct attempt (retries of the same attempt reuse it).
  const attemptKey = useMemo(
    () => newIdempotencyKey(),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [mode, parts, tipMinor, data?.balance, done, failedAttempts],
  );

  if (done && data) return <PaidView result={done} currency={data.currency} />;
  if (bill.isPending) {
    return (
      <div className="space-y-4">
        <Skeleton className="h-8 w-40" />
        <Skeleton className="h-56 rounded-3xl" />
        <Skeleton className="h-20 rounded-2xl" />
      </div>
    );
  }
  if (bill.isError || !data) {
    return (
      <ErrorState
        title="Couldn’t load your bill"
        description={errorMessage(bill.error)}
        action={<Button onClick={() => bill.refetch()}>Try again</Button>}
      />
    );
  }
  if (!data.orders.length) {
    return (
      <EmptyState
        icon={<ReceiptText />}
        title="Nothing to pay yet"
        description="Your bill appears here once you’ve ordered."
        action={
          <Button asChild>
            <Link href={`${base}/menu`}>Browse the menu</Link>
          </Button>
        }
      />
    );
  }
  if (data.settled) {
    return (
      <div className="space-y-5">
        <h1 className="text-2xl font-bold tracking-tight">Your bill</h1>
        <div className="flex items-center gap-3 rounded-3xl bg-tone-success-subtle p-5 text-tone-success-foreground" role="status">
          <PartyPopper className="size-8 shrink-0" aria-hidden />
          <p className="font-semibold">All paid — thank you! Enjoy the rest of your visit.</p>
        </div>
        <MyReceipts bill={data} />
        <BillLines bill={data} />
      </div>
    );
  }

  const submit = () =>
    pay.mutate(
      {
        request: {
          mode,
          ...(mode === PaymentShareKind.EQUAL_SHARE && !data.split ? { parts } : {}),
          ...(tipMinor > 0 ? { tipAmount: fromMinor(tipMinor) } : {}),
          ...(receiptEmail && isEmail(receiptEmail) ? { receiptEmail: receiptEmail.trim() } : {}),
          idempotencyKey: attemptKey,
        },
        cardNumber: card,
      },
      {
        onSuccess: ({ result }) => {
          navigator.vibrate?.([40, 60, 40]);
          setDone(result);
        },
        onError: (error) => {
          if (error instanceof PaymentCancelledError) {
            if (error.lastFailure) setFailedAttempts((n) => n + 1);
            if (error.lastFailure) toast.error("Payment didn’t go through", { description: `${error.lastFailure} Nothing was charged.` });
            else toast.info("Payment cancelled — nothing was charged");
            return;
          }
          if (error instanceof ApiError && error.code === ErrorCode.PAYMENT_DECLINED) {
            setFailedAttempts((n) => n + 1);
            toast.error("Card declined", { description: "No money was taken — try another card." });
            return;
          }
          if (error instanceof ApiError && error.code === ErrorCode.PAYMENT_AMOUNT_MISMATCH) {
            toast.info("Someone at your table just paid", { description: "Your bill has been updated — please check it." });
            return;
          }
          toast.error("Payment didn’t go through", { description: errorMessage(error) });
        },
      },
    );

  const lockedEqual = data.lockedMode === PaymentShareKind.EQUAL_SHARE;
  const lockedMine = data.lockedMode === PaymentShareKind.MY_ITEMS;

  return (
    <div className="space-y-5 pb-20">
      <h1 className="text-2xl font-bold tracking-tight">Pay your bill</h1>
      <BillLines bill={data} />

      <fieldset className="space-y-3" role="radiogroup" aria-label="Who’s paying?">
        <legend className="mb-2 font-semibold">Who’s paying?</legend>
        <ModeOption
          selected={mode === PaymentShareKind.FULL}
          onSelect={() => setMode(PaymentShareKind.FULL)}
          icon={ReceiptText}
          title="The whole table"
          hint={`Pay ${formatMinor(toMinor(data.balance), data.currency)}`}
        />
        <ModeOption
          selected={mode === PaymentShareKind.EQUAL_SHARE}
          disabled={lockedMine}
          onSelect={() => setMode(PaymentShareKind.EQUAL_SHARE)}
          icon={Users}
          title="Split evenly"
          hint={lockedMine ? "Your table is paying item by item" : "Everyone pays the same"}
        >
          {!data.split && (
            <div className="mb-3 flex items-center justify-between">
              <span className="text-sm font-medium">People</span>
              <div className="inline-flex h-11 items-center rounded-full border-2 bg-background" role="group" aria-label="Number of people">
                <button
                  type="button"
                  className="grid size-10 place-items-center disabled:opacity-40"
                  aria-label="One fewer person"
                  disabled={parts <= SPLIT_PARTS_MIN}
                  onClick={() => setParts((p) => Math.max(SPLIT_PARTS_MIN, p - 1))}
                >
                  <Minus className="size-4" />
                </button>
                <output className="min-w-[2rem] text-center font-bold tabular-nums">{parts}</output>
                <button
                  type="button"
                  className="grid size-10 place-items-center disabled:opacity-40"
                  aria-label="One more person"
                  disabled={parts >= SPLIT_PARTS_MAX}
                  onClick={() => setParts((p) => Math.min(SPLIT_PARTS_MAX, p + 1))}
                >
                  <Plus className="size-4" />
                </button>
              </div>
            </div>
          )}
          <ShareCard bill={data} parts={parts} shareMinor={shareMinor} />
        </ModeOption>
        <ModeOption
          selected={mode === PaymentShareKind.MY_ITEMS}
          disabled={lockedEqual || !data.myItems}
          onSelect={() => setMode(PaymentShareKind.MY_ITEMS)}
          icon={User}
          title="Just my items"
          hint={
            lockedEqual
              ? "Your table is splitting evenly"
              : data.myItems
                ? `Pay ${formatMinor(toMinor(data.myItems.amount), data.currency)} incl. tax`
                : "Nothing from this phone left to pay"
          }
        />
      </fieldset>

      {data.tippingEnabled && (
        <TipSelector
          value={tip}
          onChange={setTip}
          billMinor={shareMinor}
          currency={data.currency}
          waiterName={data.waiterName}
        />
      )}

      <MyReceipts bill={data} />

      <div className="space-y-1.5">
        <label htmlFor="receipt-email" className="text-sm font-semibold">
          Email me a receipt <span className="font-normal text-muted-foreground">(optional)</span>
        </label>
        <Input
          id="receipt-email"
          type="email"
          inputMode="email"
          autoComplete="email"
          placeholder="you@example.com"
          value={receiptEmail}
          onChange={(e) => {
            setReceiptEmail(e.target.value);
            try {
              sessionStorage.setItem(EMAIL_KEY, e.target.value);
            } catch {
              // storage blocked
            }
          }}
          aria-invalid={!!receiptEmail && !isEmail(receiptEmail)}
          className="h-12"
        />
        {!!receiptEmail && !isEmail(receiptEmail) && (
          <p className="text-xs text-destructive">That doesn’t look like an email address.</p>
        )}
      </div>

      {data.paymentProvider === PaymentProvider.RAZORPAY ? (
        <p className="flex items-center gap-3 rounded-2xl border bg-card p-4 text-sm">
          <ShieldCheck className="size-5 shrink-0 text-tone-success" aria-hidden />
          <span>
            Pay securely with <strong>UPI, cards, netbanking or wallets</strong> via Razorpay. SnapDine never sees your
            card details.
          </span>
        </p>
      ) : (
      <section className="space-y-2 rounded-2xl border bg-card p-4" aria-label="Card">
        <div className="flex items-center justify-between">
          <span className="flex items-center gap-2 font-semibold">
            <CreditCard className="size-4" aria-hidden /> Card
          </span>
          <span className="inline-flex items-center gap-1 rounded-full bg-tone-warning-subtle px-2 py-0.5 text-xs font-bold text-tone-warning-foreground">
            <FlaskConical className="size-3" aria-hidden /> Test mode
          </span>
        </div>
        <Input
          inputMode="numeric"
          autoComplete="cc-number"
          aria-label="Card number"
          value={card}
          onChange={(e) => setCard(e.target.value)}
          className="h-12 font-mono text-lg tracking-wider"
        />
        <p className="text-xs text-muted-foreground">
          No real money moves. 4242 4242 4242 4242 succeeds · 4000 0000 0000 0002 is declined.
        </p>
      </section>
      )}

      <div className="fixed inset-x-0 bottom-[calc(4rem+env(safe-area-inset-bottom))] z-30 px-4 pb-3">
        {tipMinor > 0 && !tipError && pay.stage === "idle" && (
          <p className="mx-auto mb-1.5 w-fit rounded-full bg-background/95 px-3 py-0.5 text-xs text-muted-foreground shadow-sm backdrop-blur tabular-nums">
            {formatMinor(shareMinor, data.currency)} + {formatMinor(tipMinor, data.currency)} tip
          </p>
        )}
        <Button
          size="lg"
          className="mx-auto flex h-14 w-full max-w-xl text-base shadow-lg"
          disabled={chargeMinor <= 0 || !!tipError || (!!receiptEmail && !isEmail(receiptEmail))}
          loading={pay.isPending}
          onClick={submit}
        >
          {payLabel(pay.stage, slow, formatMinor(chargeMinor, data.currency))}
        </Button>
      </div>
    </div>
  );
}
