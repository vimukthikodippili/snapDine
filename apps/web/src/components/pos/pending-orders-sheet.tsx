"use client";

import { OrderStatus, type PosOrderView } from "@snapdine/types";
import { Badge, Button, ConfirmDialog, Input, Sheet, SheetBody, SheetContent, SheetDescription, SheetHeader, SheetTitle, cn } from "@snapdine/ui";
import { ChefHat, Clock, Search, Smartphone } from "lucide-react";
import { useEffect, useMemo, useState } from "react";
import { formatMinor, toMinor } from "@/lib/money";

/** "4 min left" / "lapsing" — the wait before an unpaid phone order lapses. */
export function timeLeft(expiresAt: string | null, now: number): { label: string; urgent: boolean } | null {
  if (!expiresAt) return null;
  const ms = new Date(expiresAt).getTime() - now;
  if (ms <= 0) return { label: "Lapsing…", urgent: true };
  const min = Math.ceil(ms / 60_000);
  return { label: `${min} min left`, urgent: min <= 3 };
}

/** Code first (what the customer reads out), then token / name. */
export function matchesPending(o: PosOrderView, q: string): boolean {
  const s = q.trim().toUpperCase();
  if (!s) return true;
  return (
    (o.counterCode ?? "").startsWith(s) ||
    String(o.pickupToken ?? "") === s ||
    (o.customerName ?? "").toUpperCase().includes(s)
  );
}

export function PendingOrdersSheet({
  open,
  onOpenChange,
  orders,
  currency,
  onPay,
  onCancel,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  orders: PosOrderView[];
  currency: string;
  onPay: (order: PosOrderView) => void;
  onCancel: (order: PosOrderView) => Promise<void>;
}) {
  const [q, setQ] = useState("");
  const [now, setNow] = useState(() => Date.now());
  const [cancelling, setCancelling] = useState<PosOrderView | null>(null);
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    if (!open) return;
    setQ("");
    const t = setInterval(() => setNow(Date.now()), 15_000);
    return () => clearInterval(t);
  }, [open]);
  const shown = useMemo(() => orders.filter((o) => matchesPending(o, q)), [orders, q]);

  return (
    <Sheet open={open} onOpenChange={onOpenChange}>
      <SheetContent>
        <SheetHeader>
          <SheetTitle className="flex items-center gap-2">
            <Smartphone className="size-5" aria-hidden /> Phone orders
          </SheetTitle>
          <SheetDescription>Ask for the customer’s 4-letter code, then take payment.</SheetDescription>
        </SheetHeader>
        <SheetBody className="space-y-3">
          <div className="relative">
            <Search className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" aria-hidden />
            <Input
              autoFocus
              value={q}
              onChange={(e) => setQ(e.target.value.slice(0, 40))}
              placeholder="Code (K7QD), token or name"
              className="pl-9 text-lg"
              aria-label="Find by code"
              onKeyDown={(e) => {
                if (e.key === "Enter" && shown.length === 1) onPay(shown[0]!);
              }}
            />
          </div>
          {!shown.length && (
            <p className="py-8 text-center text-sm text-muted-foreground">
              {orders.length ? "No order with that code." : "No phone orders waiting."}
            </p>
          )}
          <ul className="space-y-2">
            {shown.map((o) => {
              const left = timeLeft(o.expiresAt, now);
              const cooking = o.status !== OrderStatus.PENDING_PAYMENT;
              return (
                <li key={o.id} className="rounded-xl border p-3">
                  <div className="flex items-start justify-between gap-3">
                    <div className="min-w-0">
                      <p className="flex flex-wrap items-center gap-2">
                        <span className="font-mono text-2xl font-black tracking-widest">{o.counterCode}</span>
                        {o.pickupToken !== null && <Badge variant="secondary">#{o.pickupToken}</Badge>}
                        {cooking && (
                          <Badge variant="warning">
                            <ChefHat className="mr-1 size-3" aria-hidden /> {o.status === OrderStatus.READY ? "Ready" : "Cooking"}
                          </Badge>
                        )}
                      </p>
                      <p className="truncate text-sm text-muted-foreground">
                        {o.customerName ? `${o.customerName} · ` : ""}
                        {o.lines.map((l) => `${l.quantity}× ${l.name}`).join(", ")}
                      </p>
                      {left && (
                        <p className={cn("mt-1 flex items-center gap-1 text-xs", left.urgent ? "font-semibold text-tone-warning-foreground" : "text-muted-foreground")}>
                          <Clock className="size-3" aria-hidden /> {left.label}
                        </p>
                      )}
                    </div>
                    <span className="text-lg font-bold tabular-nums">{formatMinor(toMinor(o.totals.total), currency)}</span>
                  </div>
                  <div className="mt-3 flex gap-2">
                    <Button className="flex-1" onClick={() => onPay(o)}>
                      Take payment
                    </Button>
                    {!cooking && (
                      <Button variant="ghost" onClick={() => setCancelling(o)}>
                        Cancel
                      </Button>
                    )}
                  </div>
                </li>
              );
            })}
          </ul>
        </SheetBody>
      </SheetContent>
      <ConfirmDialog
        open={!!cancelling}
        onOpenChange={(o) => !o && setCancelling(null)}
        title={`Cancel order ${cancelling?.counterCode ?? ""}?`}
        description="The customer’s phone will show it as cancelled. Nothing was charged."
        confirmLabel="Cancel order"
        destructive
        loading={busy}
        onConfirm={async () => {
          if (!cancelling) return;
          setBusy(true);
          try {
            await onCancel(cancelling);
            setCancelling(null);
          } finally {
            setBusy(false);
          }
        }}
      />
    </Sheet>
  );
}
