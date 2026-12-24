"use client";

import { CashMovementType, QUICK_CASH, type ZReport } from "@snapdine/types";
import {
  Button,
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  ErrorState,
  Input,
  Label,
  Sheet,
  SheetBody,
  SheetContent,
  SheetHeader,
  SheetTitle,
  Skeleton,
  toast,
} from "@snapdine/ui";
import { ArrowDownToLine, ArrowUpFromLine, Calculator, Printer } from "lucide-react";
import Link from "next/link";
import { useMemo, useState } from "react";
import { VarianceBadge, ZReportView } from "@/components/pos/z-report";
import { errorMessage } from "@/lib/api-client";
import { formatMinor, fromMinor, toMinor } from "@/lib/money";
import { useCurrentShift, usePosConfig, useShiftActions, useShifts, useZReport } from "@/lib/pos/use-pos";

const COINS: Record<string, number[]> = { INR: [1, 2, 5, 10] };

export function ShiftsScreen() {
  const config = usePosConfig();
  const shift = useCurrentShift();
  const shifts = useShifts();
  const { move, close } = useShiftActions();
  const [cash, setCash] = useState<CashMovementType | null>(null);
  const [closing, setClosing] = useState(false);
  const [report, setReport] = useState<ZReport | null>(null);
  const [viewId, setViewId] = useState<string | null>(null);
  const viewed = useZReport(viewId);
  const currency = config.data?.currency ?? "INR";
  const fmt = (v: string) => formatMinor(toMinor(v), currency);

  if (shift.isPending || config.isPending) return <Skeleton className="mx-auto h-96 max-w-4xl rounded-2xl" />;
  if (shift.isError) return <ErrorState title="Couldn’t load your shift" description={errorMessage(shift.error)} />;
  const s = shift.data;

  return (
    <div className="mx-auto max-w-5xl space-y-6 py-2">
      {report ? (
        <Card>
          <CardContent className="space-y-4 pt-6">
            <ZReportView report={report} />
            <div className="flex flex-wrap gap-2 print:hidden">
              <Button onClick={() => window.print()}>
                <Printer aria-hidden /> Print report
              </Button>
              <Button variant="outline" asChild>
                <Link href="/pos/register">Back to the register</Link>
              </Button>
            </div>
          </CardContent>
        </Card>
      ) : s ? (
        <Card>
          <CardHeader className="flex-row flex-wrap items-start justify-between gap-3 space-y-0">
            <div>
              <CardTitle>
                {s.register.name} · {s.cashier.name}
              </CardTitle>
              <CardDescription>
                Open since {new Date(s.openedAt).toLocaleTimeString("en-IN", { timeStyle: "short" })} · float {fmt(s.openingFloat)}
              </CardDescription>
            </div>
            <div className="flex flex-wrap gap-2">
              <Button variant="outline" onClick={() => setCash(CashMovementType.PAID_IN)}>
                <ArrowDownToLine aria-hidden /> Cash in
              </Button>
              <Button variant="outline" onClick={() => setCash(CashMovementType.PAID_OUT)}>
                <ArrowUpFromLine aria-hidden /> Cash out
              </Button>
              <Button onClick={() => setClosing(true)}>
                <Calculator aria-hidden /> Count & close
              </Button>
            </div>
          </CardHeader>
          <CardContent className="grid gap-4 sm:grid-cols-3">
            <Stat label="Sales" value={String(s.salesCount)} />
            <Stat label="Taken" value={fmt(s.salesTotal)} />
            <Stat label="Cash movements" value={String(s.cashMovements.length)} />
            {s.cashMovements.length > 0 && (
              <ul className="divide-y rounded-xl border sm:col-span-3">
                {s.cashMovements.map((m) => (
                  <li key={m.id} className="flex items-center justify-between gap-3 px-3 py-2 text-sm">
                    <span>
                      <span className="font-semibold">{m.type === CashMovementType.PAID_IN ? "Cash in" : "Cash out"}</span>
                      <span className="text-muted-foreground"> · {m.reason}</span>
                    </span>
                    <span className="tabular-nums">
                      {m.type === CashMovementType.PAID_IN ? "+" : "−"}
                      {fmt(m.amount)}
                    </span>
                  </li>
                ))}
              </ul>
            )}
          </CardContent>
        </Card>
      ) : (
        <Card>
          <CardHeader>
            <CardTitle>No shift open</CardTitle>
            <CardDescription>Open one from the register to start selling.</CardDescription>
          </CardHeader>
          <CardContent>
            <Button asChild>
              <Link href="/pos/register">Go to the register</Link>
            </Button>
          </CardContent>
        </Card>
      )}

      <section className="space-y-2 print:hidden">
        <h2 className="text-lg font-semibold">Recent shifts</h2>
        {shifts.isPending && <Skeleton className="h-40 rounded-xl" />}
        <ul className="divide-y rounded-xl border bg-background">
          {shifts.data?.filter((x) => x.status === "CLOSED").map((x) => (
            <li key={x.id}>
              <button type="button" onClick={() => setViewId(x.id)} className="flex w-full flex-wrap items-center justify-between gap-2 px-4 py-3 text-left hover:bg-accent">
                <span>
                  <span className="block font-semibold">
                    {x.register.name} · {x.cashier.name}
                  </span>
                  <span className="block text-xs text-muted-foreground">
                    {new Date(x.openedAt).toLocaleString("en-IN", { dateStyle: "medium", timeStyle: "short" })} · {x.salesCount} sales · {fmt(x.salesTotal)}
                  </span>
                </span>
                <VarianceBadge variance={x.variance} currency={currency} />
              </button>
            </li>
          ))}
          {shifts.data && !shifts.data.some((x) => x.status === "CLOSED") && (
            <li className="px-4 py-6 text-center text-sm text-muted-foreground">No closed shifts yet.</li>
          )}
        </ul>
      </section>

      <Sheet open={!!viewId} onOpenChange={(o) => !o && setViewId(null)}>
        <SheetContent className="sm:w-[44rem]">
          <SheetHeader>
            <SheetTitle>Shift report</SheetTitle>
          </SheetHeader>
          <SheetBody>{viewed.data ? <ZReportView report={viewed.data} /> : <Skeleton className="h-96" />}</SheetBody>
        </SheetContent>
      </Sheet>

      <CashDialog
        type={cash}
        currency={currency}
        busy={move.isPending}
        onClose={() => setCash(null)}
        onSubmit={(amount, reason) =>
          move.mutate(
            { type: cash!, amount, reason },
            {
              onSuccess: () => {
                toast.success(cash === CashMovementType.PAID_IN ? "Cash added to the drawer" : "Cash taken out");
                setCash(null);
              },
              onError: (e) => toast.error(errorMessage(e)),
            },
          )
        }
      />
      {s && (
        <CloseDialog
          open={closing}
          currency={currency}
          busy={close.isPending}
          onClose={() => setClosing(false)}
          onSubmit={(countedCash, note) =>
            close.mutate(
              { id: s.id, countedCash, note },
              {
                onSuccess: (z) => {
                  setClosing(false);
                  setReport(z);
                  toast.success("Shift closed");
                },
                onError: (e) => toast.error(errorMessage(e)),
              },
            )
          }
        />
      )}
    </div>
  );
}

function Stat({ label, value }: { label: string; value: string }) {
  return (
    <div className="rounded-xl bg-muted/50 p-4">
      <p className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">{label}</p>
      <p className="text-2xl font-bold tabular-nums">{value}</p>
    </div>
  );
}

const amountOk = (v: string) => /^\d{1,7}(\.\d{1,2})?$/.test(v);

function CashDialog({
  type,
  currency,
  busy,
  onClose,
  onSubmit,
}: {
  type: CashMovementType | null;
  currency: string;
  busy: boolean;
  onClose: () => void;
  onSubmit: (amount: string, reason: string) => void;
}) {
  const [amount, setAmount] = useState("");
  const [reason, setReason] = useState("");
  const valid = amountOk(amount) && Number(amount) > 0 && reason.trim().length > 0;
  return (
    <Dialog
      open={!!type}
      onOpenChange={(o) => {
        if (!o) {
          onClose();
          setAmount("");
          setReason("");
        }
      }}
    >
      <DialogContent className="max-w-sm">
        <DialogHeader>
          <DialogTitle>{type === CashMovementType.PAID_IN ? "Put cash in the drawer" : "Take cash out"}</DialogTitle>
        </DialogHeader>
        <form
          className="space-y-3"
          onSubmit={(e) => {
            e.preventDefault();
            if (valid) onSubmit(amount, reason.trim());
          }}
        >
          <div className="space-y-1.5">
            <Label htmlFor="cash-amount">Amount</Label>
            <Input id="cash-amount" autoFocus inputMode="decimal" value={amount} onChange={(e) => setAmount(e.target.value.replace(/[^\d.]/g, ""))} className="text-xl font-bold" />
            {amountOk(amount) && <p className="text-xs text-muted-foreground">{formatMinor(toMinor(amount), currency)}</p>}
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="cash-reason">Reason</Label>
            <Input id="cash-reason" value={reason} onChange={(e) => setReason(e.target.value)} maxLength={200} placeholder={type === CashMovementType.PAID_IN ? "Change from the bank" : "Supplier paid in cash"} />
          </div>
          <Button type="submit" className="w-full" disabled={!valid} loading={busy}>
            Save
          </Button>
        </form>
      </DialogContent>
    </Dialog>
  );
}

/** Counting the drawer by denomination — typed totals are easy to get wrong. */
export function denominationTotal(counts: Record<string, string>): number {
  return Object.entries(counts).reduce((sum, [face, n]) => sum + Math.round(Number(face) * 100) * (Number(n) || 0), 0);
}

function CloseDialog({
  open,
  currency,
  busy,
  onClose,
  onSubmit,
}: {
  open: boolean;
  currency: string;
  busy: boolean;
  onClose: () => void;
  onSubmit: (counted: string, note: string | null) => void;
}) {
  const faces = useMemo(
    () => [...(QUICK_CASH[currency] ?? QUICK_CASH.INR!), ...(COINS[currency] ?? [])].sort((a, b) => b - a).filter((v, i, a) => a.indexOf(v) === i),
    [currency],
  );
  const [counts, setCounts] = useState<Record<string, string>>({});
  const [note, setNote] = useState("");
  const total = denominationTotal(counts);
  return (
    <Dialog open={open} onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="max-h-[92dvh] max-w-md overflow-y-auto">
        <DialogHeader>
          <DialogTitle>Count the drawer</DialogTitle>
        </DialogHeader>
        <p className="text-sm text-muted-foreground">How many of each note and coin? The expected amount is shown after you close, so the count stays honest.</p>
        <div className="grid grid-cols-2 gap-2">
          {faces.map((f) => (
            <label key={f} className="flex items-center gap-2 rounded-lg border px-3 py-2">
              <span className="w-16 text-sm font-semibold tabular-nums">{formatMinor(f * 100, currency).replace(/\.00$/, "")}</span>
              <span aria-hidden>×</span>
              <Input
                inputMode="numeric"
                value={counts[f] ?? ""}
                onChange={(e) => setCounts((c) => ({ ...c, [f]: e.target.value.replace(/\D/g, "").slice(0, 5) }))}
                className="h-9"
                aria-label={`Number of ${f}`}
              />
            </label>
          ))}
        </div>
        <Input value={note} onChange={(e) => setNote(e.target.value)} maxLength={200} placeholder="Note (optional)" aria-label="Note" />
        <div className="flex items-center justify-between rounded-xl bg-muted px-4 py-3">
          <span className="font-semibold">Counted</span>
          <span className="text-2xl font-bold tabular-nums">{formatMinor(total, currency)}</span>
        </div>
        <Button size="lg" className="w-full" loading={busy} onClick={() => onSubmit(fromMinor(total), note.trim() || null)}>
          Close shift
        </Button>
      </DialogContent>
    </Dialog>
  );
}
