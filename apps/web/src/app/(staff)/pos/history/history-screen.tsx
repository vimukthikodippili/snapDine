"use client";

import { OrderStatus, type PosOrderView, type PosReceipt } from "@snapdine/types";
import {
  Badge,
  Button,
  Checkbox,
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
  EmptyState,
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
import { Minus, PackageCheck, Plus, Printer, ReceiptText, RotateCcw, Search } from "lucide-react";
import { useEffect, useState } from "react";
import { ManagerPinModal } from "@/components/pos/manager-pin-modal";
import { ReceiptPaper } from "@/components/pos/receipt-paper";
import { errorMessage } from "@/lib/api-client";
import { formatMinor, toMinor } from "@/lib/money";
import { orderStatusMeta } from "@/lib/orders/order-status-meta";
import { printReceipt } from "@/lib/pos/printer/print-receipt";
import { ORDER_TYPE_LABEL } from "@/lib/pos/printer/receipt-format";
import { needsPin, usePosApi, usePosConfig, usePosOrders } from "@/lib/pos/use-pos";

export function HistoryScreen() {
  const config = usePosConfig();
  const [q, setQ] = useState("");
  const [query, setQuery] = useState("");
  useEffect(() => {
    const t = setTimeout(() => setQuery(q.trim()), 300);
    return () => clearTimeout(t);
  }, [q]);
  const orders = usePosOrders("today", query);
  const [openId, setOpenId] = useState<string | null>(null);
  const currency = config.data?.currency ?? "INR";
  const fmt = (v: string) => formatMinor(toMinor(v), currency);
  const open = orders.data?.find((o) => o.id === openId) ?? null;

  return (
    <div className="mx-auto max-w-4xl space-y-4 py-2">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h1 className="text-2xl font-bold">Today’s sales</h1>
        <div className="relative w-full sm:w-72">
          <Search className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" aria-hidden />
          <Input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Receipt no. or token" className="pl-9" aria-label="Search sales" />
        </div>
      </div>
      {orders.isPending && <Skeleton className="h-72 rounded-xl" />}
      {orders.isError && <ErrorState title="Couldn’t load sales" description={errorMessage(orders.error)} />}
      {orders.data && !orders.data.length && (
        <EmptyState icon={<ReceiptText />} title={query ? "No sale matches" : "No sales yet today"} description={query ? "Check the receipt number." : "Paid and voided sales appear here."} />
      )}
      {!!orders.data?.length && (
        <ul className="divide-y overflow-hidden rounded-xl border bg-background">
          {orders.data.map((o) => {
            const meta = orderStatusMeta(o.status);
            const refunded = o.refunds.reduce((s, r) => s + toMinor(r.amount), 0);
            return (
              <li key={o.id}>
                <button type="button" onClick={() => setOpenId(o.id)} className="flex w-full items-center gap-3 px-4 py-3 text-left hover:bg-accent">
                  <span className="min-w-0 flex-1">
                    <span className="flex flex-wrap items-center gap-2 font-semibold">
                      {o.receiptNo ?? "Voided"}
                      {o.pickupToken !== null && <Badge variant="secondary">#{o.pickupToken}</Badge>}
                      <Badge variant={meta.variant}>{meta.label}</Badge>
                      {refunded > 0 && <Badge variant="warning">Refunded {formatMinor(refunded, currency)}</Badge>}
                      {o.offlineRef && (
                        <Badge variant="outline" title={`Sold offline as ${o.offlineRef}, synced later`}>
                          Synced · {o.offlineRef}
                        </Badge>
                      )}
                    </span>
                    <span className="block truncate text-xs text-muted-foreground">
                      {new Date(o.paidAt ?? o.createdAt).toLocaleTimeString("en-IN", { timeStyle: "short" })} · {ORDER_TYPE_LABEL[o.orderType]} ·{" "}
                      {o.lines.map((l) => `${l.quantity}× ${l.name}`).join(", ")}
                    </span>
                  </span>
                  <span className="font-semibold tabular-nums">{fmt(o.totals.total)}</span>
                </button>
              </li>
            );
          })}
        </ul>
      )}
      <SaleSheet order={open} canApprove={!!config.data?.canApprove} currency={currency} onClose={() => setOpenId(null)} />
    </div>
  );
}

function SaleSheet({
  order,
  canApprove,
  currency,
  onClose,
}: {
  order: PosOrderView | null;
  canApprove: boolean;
  currency: string;
  onClose: () => void;
}) {
  const api = usePosApi();
  const [receipt, setReceipt] = useState<PosReceipt | null>(null);
  const [refunding, setRefunding] = useState(false);
  const [collecting, setCollecting] = useState(false);
  useEffect(() => {
    setReceipt(null);
    if (order?.paidAt) void api.receipt(order.id, true).then(setReceipt).catch(() => undefined);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- refetch when the sale (or its refunds) change
  }, [order?.id, order?.refunds.length]);

  const reprint = async () => {
    if (!order) return;
    try {
      // A reprint is marked COPY and never opens the drawer.
      const { fellBack } = await printReceipt(await api.receipt(order.id, true));
      if (fellBack) toast("Receipt printer not reachable — used the print dialog instead.");
    } catch (e) {
      toast.error(errorMessage(e));
    }
  };
  const collect = async () => {
    if (!order) return;
    setCollecting(true);
    try {
      await api.collect(order.id);
      toast.success(`Token #${order.pickupToken} collected`);
    } catch (e) {
      toast.error(errorMessage(e));
    } finally {
      setCollecting(false);
    }
  };
  const refundable = order ? order.lines.some((l) => l.quantity > l.refundedQty) && order.status !== OrderStatus.PLACED : false;

  return (
    <Sheet open={!!order} onOpenChange={(o) => !o && onClose()}>
      <SheetContent>
        <SheetHeader>
          <SheetTitle>{order?.receiptNo ?? "Voided sale"}</SheetTitle>
        </SheetHeader>
        <SheetBody className="space-y-4">
          {order && (
            <div className="flex flex-wrap gap-2">
              {order.paidAt && (
                <Button variant="outline" onClick={() => void reprint()}>
                  <Printer aria-hidden /> Reprint (copy)
                </Button>
              )}
              {order.status === OrderStatus.READY && (
                <Button onClick={() => void collect()} loading={collecting}>
                  <PackageCheck aria-hidden /> Collected
                </Button>
              )}
              {order.paidAt && refundable && (
                <Button variant="outline" onClick={() => setRefunding(true)}>
                  <RotateCcw aria-hidden /> Refund
                </Button>
              )}
            </div>
          )}
          {receipt ? (
            <div className="overflow-x-auto rounded-xl bg-muted p-3">
              <ReceiptPaper receipt={receipt} className="shadow" />
            </div>
          ) : order?.paidAt ? (
            <Skeleton className="h-96" />
          ) : (
            <p className="text-sm text-muted-foreground">This sale was voided before payment — nothing was charged.</p>
          )}
        </SheetBody>
      </SheetContent>
      {order && (
        <RefundDialog
          order={order}
          open={refunding}
          canApprove={canApprove}
          currency={currency}
          onClose={() => setRefunding(false)}
        />
      )}
    </Sheet>
  );
}

function RefundDialog({
  order,
  open,
  canApprove,
  currency,
  onClose,
}: {
  order: PosOrderView;
  open: boolean;
  canApprove: boolean;
  currency: string;
  onClose: () => void;
}) {
  const api = usePosApi();
  const [qty, setQty] = useState<Record<string, number>>({});
  const [restock, setRestock] = useState(true);
  const [reason, setReason] = useState("");
  const [busy, setBusy] = useState(false);
  const [pinOpen, setPinOpen] = useState(false);
  useEffect(() => {
    if (open) {
      setQty({});
      setReason("");
      setRestock(true);
    }
  }, [open]);

  const lines = Object.entries(qty)
    .filter(([, n]) => n > 0)
    .map(([lineId, quantity]) => ({ lineId, quantity }));
  // Display estimate (line's share of what was paid); the API decides.
  const paid = toMinor(order.totals.total);
  const netSum = order.lines.reduce((s, l) => s + toMinor(l.lineTotal), 0);
  const estimate = lines.reduce((s, { lineId, quantity }) => {
    const l = order.lines.find((x) => x.id === lineId)!;
    return s + (netSum ? Math.round((paid * toMinor(l.lineTotal) * quantity) / (netSum * l.quantity)) : 0);
  }, 0);

  const send = async (managerPin?: string) => {
    await api.refund(order.id, { lines, reason: reason.trim(), restock, managerPin });
    toast.success("Refund recorded — give the money back the way it was paid");
    onClose();
  };
  const submit = async () => {
    setBusy(true);
    try {
      if (canApprove) await send();
      else setPinOpen(true);
    } catch (e) {
      if (needsPin(e)) setPinOpen(true);
      else toast.error(errorMessage(e));
    } finally {
      setBusy(false);
    }
  };

  return (
    <>
      <Dialog open={open && !pinOpen} onOpenChange={(o) => !o && onClose()}>
        <DialogContent className="max-w-md">
          <DialogHeader>
            <DialogTitle>Refund items</DialogTitle>
            <DialogDescription>Choose what’s coming back. Cash goes back first from your drawer.</DialogDescription>
          </DialogHeader>
          <ul className="divide-y rounded-xl border">
            {order.lines.map((l) => {
              const left = l.quantity - l.refundedQty;
              const n = qty[l.id] ?? 0;
              return (
                <li key={l.id} className="flex items-center justify-between gap-2 px-3 py-2">
                  <span className="min-w-0">
                    <span className="block truncate font-semibold">{l.name}</span>
                    <span className="text-xs text-muted-foreground">
                      {left} of {l.quantity} refundable
                    </span>
                  </span>
                  <span className="flex items-center gap-1">
                    <Button size="icon" variant="outline" className="size-8" aria-label={`Fewer ${l.name}`} disabled={n === 0} onClick={() => setQty((q) => ({ ...q, [l.id]: n - 1 }))}>
                      <Minus aria-hidden />
                    </Button>
                    <span className="w-6 text-center font-bold tabular-nums">{n}</span>
                    <Button size="icon" variant="outline" className="size-8" aria-label={`More ${l.name}`} disabled={n >= left} onClick={() => setQty((q) => ({ ...q, [l.id]: n + 1 }))}>
                      <Plus aria-hidden />
                    </Button>
                  </span>
                </li>
              );
            })}
          </ul>
          <label className="flex items-center gap-2 text-sm">
            <Checkbox checked={restock} onCheckedChange={(v) => setRestock(v === true)} />
            Put these items back in stock
          </label>
          <div className="space-y-1.5">
            <Label htmlFor="refund-reason">Reason</Label>
            <Input id="refund-reason" value={reason} onChange={(e) => setReason(e.target.value)} maxLength={200} placeholder="e.g. damaged, wrong item" />
          </div>
          <div className="flex items-center justify-between rounded-xl bg-muted px-4 py-3">
            <span className="font-semibold">Refund about</span>
            <span className="text-xl font-bold tabular-nums">{formatMinor(estimate, currency)}</span>
          </div>
          <Button className="w-full" size="lg" disabled={!lines.length || !reason.trim()} loading={busy} onClick={() => void submit()}>
            {canApprove ? "Refund" : "Ask a manager to approve"}
          </Button>
        </DialogContent>
      </Dialog>
      <ManagerPinModal
        open={pinOpen}
        onOpenChange={setPinOpen}
        title="Approve refund"
        description={`Refund ${formatMinor(estimate, currency)} on ${order.receiptNo}.`}
        onSubmit={(p) => send(p)}
      />
    </>
  );
}
