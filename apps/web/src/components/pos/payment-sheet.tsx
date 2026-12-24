"use client";

import { PaymentMethod, type PosPayResult } from "@snapdine/types";
import { Button, Dialog, DialogContent, DialogDescription, DialogTitle, Input, cn } from "@snapdine/ui";
import { Banknote, CheckCircle2, CreditCard, Mail, MessageCircle, Plus, Printer, QrCode, Receipt, Wallet, WifiOff, X } from "lucide-react";
import { useEffect, useMemo, useState } from "react";
import { errorMessage } from "@/lib/api-client";
import { formatMinor, toMinor } from "@/lib/money";
import { changeOf, makeTender, paidOf, quickCash, remainingOf, type TenderRow } from "@/lib/pos/tenders";
import { Keypad, typeAmount, type KeypadKey } from "./keypad";

const METHODS: Array<{ method: PaymentMethod; label: string; icon: typeof Banknote }> = [
  { method: PaymentMethod.CASH, label: "Cash", icon: Banknote },
  { method: PaymentMethod.CARD, label: "Card", icon: CreditCard },
  { method: PaymentMethod.UPI, label: "UPI / QR", icon: QrCode },
  { method: PaymentMethod.OTHER, label: "Other", icon: Wallet },
];
const METHOD_LABEL = Object.fromEntries(METHODS.map((m) => [m.method, m.label]));

export interface PaymentSheetProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /** Authoritative total from the API, e.g. "179.55". */
  total: string;
  currency: string;
  itemCount: number;
  /** Takes the payment; throws the API error on failure. */
  onPay: (rows: TenderRow[]) => Promise<PosPayResult>;
  onPrint: (result: PosPayResult) => void;
  onNewSale: () => void;
  /** Offline (Checkpoint B): only cash is allowed. */
  cashOnly?: boolean;
}

export function PaymentSheet({
  open,
  onOpenChange,
  total,
  currency,
  itemCount,
  onPay,
  onPrint,
  onNewSale,
  cashOnly,
}: PaymentSheetProps) {
  const due = toMinor(total);
  const [rows, setRows] = useState<TenderRow[]>([]);
  const [method, setMethod] = useState<PaymentMethod>(PaymentMethod.CASH);
  const [entry, setEntry] = useState("");
  const [reference, setReference] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<PosPayResult | null>(null);

  useEffect(() => {
    if (!open) return;
    setRows([]);
    setMethod(PaymentMethod.CASH);
    setEntry("");
    setReference("");
    setError(null);
    setResult(null);
  }, [open]);

  const remaining = remainingOf(due, rows);
  const typed = entry ? toMinor(entry) : remaining;
  const isCash = method === PaymentMethod.CASH;
  const pendingChange = isCash && typed > remaining ? typed - remaining : 0;
  const quick = useMemo(() => quickCash(remaining, currency), [remaining, currency]);
  const fmt = (minor: number) => formatMinor(minor, currency);

  const finish = async (all: TenderRow[]) => {
    setBusy(true);
    setError(null);
    try {
      setResult(await onPay(all));
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setBusy(false);
    }
  };

  /** Adds what's typed (or the rest) as a tender; pays once it covers the bill. */
  const take = async (amount = typed) => {
    const row = makeTender(method, amount, remaining, reference);
    if ("error" in row) return setError(row.error);
    const next = [...rows, row];
    setRows(next);
    setEntry("");
    setReference("");
    setError(null);
    if (remainingOf(due, next) === 0) await finish(next);
  };

  const onKey = (key: KeypadKey) => setEntry((e) => typeAmount(e, key));

  if (result) {
    return (
      <Dialog open={open} onOpenChange={onOpenChange}>
        <DialogContent className="max-w-md" onKeyDown={(e) => e.key === "Enter" && onNewSale()}>
          <div className="flex flex-col items-center gap-3 py-2 text-center">
            <CheckCircle2 className="size-14 text-tone-success" aria-hidden />
            <DialogTitle className="text-2xl">Paid</DialogTitle>
            <DialogDescription>
              {result.order.receiptNo ? "Receipt" : "Offline receipt"}{" "}
              <span className="font-semibold text-foreground">{receiptLabel(result)}</span>
              {result.order.pickupToken !== null && (
                <>
                  {" "}· Token <span className="font-semibold text-foreground">#{result.order.pickupToken}</span>
                </>
              )}
            </DialogDescription>
            {toMinor(result.change) > 0 && (
              <div className="w-full rounded-2xl bg-tone-success-subtle p-5" role="status">
                <p className="text-sm font-semibold uppercase tracking-wide text-tone-success-foreground">Change due</p>
                <p className="text-5xl font-bold tabular-nums text-tone-success-foreground">{fmt(toMinor(result.change))}</p>
              </div>
            )}
            {result.order.pickupToken !== null && (
              <p className="text-sm text-muted-foreground">Sent to the kitchen. Call the token when it’s ready.</p>
            )}
          </div>
          <div className="grid grid-cols-3 gap-2">
            <Button variant="outline" onClick={() => onPrint(result)}>
              <Printer aria-hidden /> Print
            </Button>
            <ShareButton result={result} />
            <Button variant="outline" asChild>
              <a href={`mailto:?subject=${encodeURIComponent(`Receipt ${receiptLabel(result)}`)}&body=${encodeURIComponent(shareText(result))}`}>
                <Mail aria-hidden /> Email
              </a>
            </Button>
          </div>
          <Button size="lg" className="h-14 w-full text-lg" onClick={onNewSale} autoFocus>
            <Receipt aria-hidden /> New sale
          </Button>
        </DialogContent>
      </Dialog>
    );
  }

  return (
    <Dialog open={open} onOpenChange={(o) => !busy && onOpenChange(o)}>
      <DialogContent
        className="max-h-[95dvh] max-w-3xl overflow-y-auto p-0"
        onKeyDown={(e) => {
          if (e.target instanceof HTMLInputElement) return;
          if (/^[\d.]$/.test(e.key)) onKey(e.key as KeypadKey);
          else if (e.key === "Backspace") onKey("back");
          else if (e.key === "Enter") void take();
        }}
      >
        <div className="grid md:grid-cols-[1fr_minmax(0,20rem)]">
          <section className="space-y-4 p-5">
            <div>
              <DialogTitle className="text-sm font-semibold uppercase tracking-wide text-muted-foreground">
                Take payment · {itemCount} item{itemCount === 1 ? "" : "s"}
              </DialogTitle>
              <p className="text-4xl font-bold tabular-nums sm:text-5xl">{fmt(due)}</p>
              <DialogDescription className="sr-only">Choose how the customer pays.</DialogDescription>
            </div>

            {cashOnly && (
              <p className="flex items-center gap-2 rounded-lg bg-tone-warning-subtle px-3 py-2 text-sm text-tone-warning-foreground" role="status">
                <WifiOff className="size-4 shrink-0" aria-hidden />
                You’re offline — only cash can be taken. Card and UPI come back with the connection.
              </p>
            )}
            <div className="grid grid-cols-4 gap-2" role="radiogroup" aria-label="Payment method">
              {METHODS.map(({ method: m, label, icon: Icon }) => {
                const off = cashOnly && m !== PaymentMethod.CASH;
                return (
                  <button
                    key={m}
                    type="button"
                    role="radio"
                    aria-checked={method === m}
                    disabled={off}
                    title={off ? "Offline: only cash can be taken until the connection is back" : undefined}
                    onClick={() => {
                      setMethod(m);
                      setEntry("");
                      setError(null);
                    }}
                    className={cn(
                      "flex flex-col items-center gap-1 rounded-xl border-2 p-3 text-sm font-semibold transition disabled:opacity-40",
                      method === m ? "border-primary bg-primary/10 text-primary" : "border-transparent bg-muted hover:bg-accent",
                    )}
                  >
                    <Icon className="size-5" aria-hidden />
                    {label}
                  </button>
                );
              })}
            </div>

            <div className="rounded-2xl border bg-muted/40 p-4">
              <label htmlFor="pay-entry" className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">
                {isCash ? "Cash received" : `${METHOD_LABEL[method]} amount`}
              </label>
              <p id="pay-entry" className="text-3xl font-bold tabular-nums" aria-live="polite">
                {entry ? fmt(toMinor(entry)) : <span className="text-muted-foreground">{fmt(remaining)}</span>}
              </p>
              {pendingChange > 0 && (
                <p className="mt-1 text-lg font-semibold text-tone-success-foreground">Change {fmt(pendingChange)}</p>
              )}
            </div>

            {isCash ? (
              <div className="flex flex-wrap gap-2">
                <Button variant="secondary" onClick={() => void take(remaining)} disabled={busy}>
                  Exact {fmt(remaining)}
                </Button>
                {quick.map((q) => (
                  <Button key={q} variant="outline" onClick={() => void take(q)} disabled={busy}>
                    {fmt(q)}
                  </Button>
                ))}
              </div>
            ) : (
              <Input
                value={reference}
                onChange={(e) => setReference(e.target.value)}
                placeholder={method === PaymentMethod.CARD ? "Approval code / last 4 (optional)" : "Transaction ID (optional)"}
                maxLength={60}
                aria-label="Payment reference"
              />
            )}

            {rows.length > 0 && (
              <ul className="space-y-1.5" aria-label="Payments so far">
                {rows.map((r) => (
                  <li key={r.id} className="flex items-center justify-between rounded-lg bg-muted px-3 py-2 text-sm">
                    <span className="font-semibold">
                      {METHOD_LABEL[r.method]}
                      {r.reference && <span className="font-normal text-muted-foreground"> · {r.reference}</span>}
                    </span>
                    <span className="flex items-center gap-2 tabular-nums">
                      {fmt(r.amount)}
                      {r.tendered !== null && r.tendered > r.amount && (
                        <span className="text-xs text-muted-foreground">(given {fmt(r.tendered)})</span>
                      )}
                      <button
                        type="button"
                        aria-label={`Remove ${METHOD_LABEL[r.method]} payment`}
                        className="rounded p-1 hover:bg-background"
                        onClick={() => setRows(rows.filter((x) => x.id !== r.id))}
                        disabled={busy}
                      >
                        <X className="size-4" aria-hidden />
                      </button>
                    </span>
                  </li>
                ))}
                <li className="flex justify-between px-3 text-sm font-semibold">
                  <span>Still to pay</span>
                  <span className="tabular-nums">{fmt(remaining)}</span>
                </li>
              </ul>
            )}

            {error && (
              <p className="rounded-lg bg-tone-danger-subtle px-3 py-2 text-sm text-tone-danger-foreground" role="alert">
                {error}
              </p>
            )}
          </section>

          <aside className="space-y-3 border-t bg-muted/30 p-5 md:border-l md:border-t-0">
            <Keypad onKey={onKey} disabled={busy} />
            <Button
              size="lg"
              className="h-14 w-full text-lg"
              onClick={() => void (remaining === 0 ? finish(rows) : take())}
              loading={busy}
            >
              {remaining === 0
                ? "Complete sale"
                : typed >= remaining
                  ? `Charge ${fmt(remaining)}`
                  : (
                    <>
                      <Plus aria-hidden /> Add {fmt(typed)} · split
                    </>
                  )}
            </Button>
            <p className="text-center text-xs text-muted-foreground">
              Paid {fmt(paidOf(rows))}
              {changeOf(rows) > 0 ? ` · change ${fmt(changeOf(rows))}` : ""} · Enter to charge · Esc to go back
            </p>
          </aside>
        </div>
      </DialogContent>
    </Dialog>
  );
}

/** Offline sales have only their provisional number until they sync. */
const receiptLabel = (result: PosPayResult) => result.order.receiptNo ?? result.order.offlineRef ?? "";

function shareText(result: PosPayResult) {
  const o = result.order;
  return [
    `Receipt ${receiptLabel(result)}`,
    ...o.lines.map((l) => `${l.quantity} × ${l.name}  ${l.lineTotal}`),
    `Total ${o.totals.total}`,
    o.pickupToken !== null ? `Your token: #${o.pickupToken}` : null,
  ]
    .filter(Boolean)
    .join("\n");
}

function ShareButton({ result }: { result: PosPayResult }) {
  const text = shareText(result);
  const share = async () => {
    if (navigator.share) {
      try {
        await navigator.share({ title: `Receipt ${receiptLabel(result)}`, text });
        return;
      } catch (e) {
        // The cashier closed the share sheet: leave it there.
        if (e instanceof DOMException && e.name === "AbortError") return;
        // Share failed (unsupported content, permissions) — fall back to WhatsApp.
      }
    }
    window.open(`https://wa.me/?text=${encodeURIComponent(text)}`, "_blank", "noopener");
  };
  return (
    <Button variant="outline" onClick={() => void share()}>
      <MessageCircle aria-hidden /> Share
    </Button>
  );
}
