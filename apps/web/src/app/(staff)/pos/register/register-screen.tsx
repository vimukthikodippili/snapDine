"use client";

import {
  PaymentMethod,
  SOCKET_EVENTS,
  type PosOrderView,
  type PosPayResult,
  type PosPendingOrderEvent,
  type PosProduct,
  type PosReceipt,
  type PosBillDiscountInput,
} from "@snapdine/types";
import {
  Badge,
  Button,
  ConfirmDialog,
  ErrorState,
  Sheet,
  SheetBody,
  SheetContent,
  SheetHeader,
  SheetTitle,
  Skeleton,
  toast,
} from "@snapdine/ui";
import { Clock, CloudOff, CloudUpload, PauseCircle, ShoppingCart, Smartphone } from "lucide-react";
import Link from "next/link";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { CartPanel } from "@/components/pos/cart-panel";
import { ManagerPinModal } from "@/components/pos/manager-pin-modal";
import { OfflineQueueSheet } from "@/components/pos/offline-queue-sheet";
import { OpenShiftCard } from "@/components/pos/open-shift-card";
import { PaymentSheet } from "@/components/pos/payment-sheet";
import { PendingOrdersSheet } from "@/components/pos/pending-orders-sheet";
import { ProductGrid } from "@/components/pos/product-grid";
import { AmountDialog, DiscountDialog, HoldDialog, NoteDialog } from "@/components/pos/register-dialogs";
import { ApiError, errorMessage } from "@/lib/api-client";
import { formatMinor, fromMinor } from "@/lib/money";
import {
  addProduct,
  addQuickSale,
  cartFromOrder,
  emptyCart,
  itemCount,
  previewTotals,
  removeLine,
  setQuantity,
  toRequest,
  updateLine,
  type Cart,
  type CartLine,
} from "@/lib/pos/cart";
import { isNetworkError, useOfflineRegister } from "@/lib/pos/offline/use-offline-register";
import { printReceipt } from "@/lib/pos/printer/print-receipt";
import { loadPrinterSettings } from "@/lib/pos/printer/printer";
import { toPayments, type TenderRow } from "@/lib/pos/tenders";
import { beep, isEditable, useBarcodeScanner } from "@/lib/pos/use-barcode-scanner";
import { needsPin, usePosApi, usePosCatalog, usePosConfig, useCurrentShift, usePosOrders } from "@/lib/pos/use-pos";
import { useRealtimeEvent } from "@/lib/realtime/realtime-provider";

type Dialog =
  | { kind: "discount"; line: CartLine | null }
  | { kind: "quick" }
  | { kind: "price"; product: PosProduct | null; line: CartLine | null }
  | { kind: "note"; line: CartLine }
  | { kind: "hold" }
  | { kind: "clear" }
  | null;

const newKey = () =>
  typeof crypto !== "undefined" && "randomUUID" in crypto
    ? crypto.randomUUID()
    : `k${Date.now()}${Math.random().toString(36).slice(2)}`;

function elapsed(since: string) {
  const mins = Math.max(0, Math.round((Date.now() - new Date(since).getTime()) / 60_000));
  return mins < 60 ? `${mins} min` : `${Math.floor(mins / 60)} h ${mins % 60} min`;
}

export function RegisterScreen() {
  const config = usePosConfig();
  const shift = useCurrentShift();
  const catalog = usePosCatalog();
  const held = usePosOrders("held", "", !!shift.data);
  // Module 11 (B2): orders customers placed from the counter QR.
  const pending = usePosOrders("pending", "", !!shift.data && !!config.data?.payAtCounterEnabled);
  const api = usePosApi();

  const [cart, setCart] = useState<Cart>(() => emptyCart());
  const [dialog, setDialog] = useState<Dialog>(null);
  const [paying, setPaying] = useState<PosOrderView | null>(null);
  const [busy, setBusy] = useState(false);
  const [heldOpen, setHeldOpen] = useState(false);
  const [pendingOpen, setPendingOpen] = useState(false);
  // Paying a phone order leaves the cashier's own cart alone.
  const [payingPending, setPayingPending] = useState(false);
  const [cartOpen, setCartOpen] = useState(false);
  // Module 11 (B3): a cash sale taken with no connection (no server draft).
  const [payingOffline, setPayingOffline] = useState(false);
  const [queueOpen, setQueueOpen] = useState(false);
  const localReceipts = useRef(new Map<string, PosReceipt>());
  const [flash, setFlash] = useState<string | null>(null);
  const [pin, setPin] = useState<{
    description: string;
    run: (pin: string) => Promise<unknown>;
    cancel: () => void;
  } | null>(null);
  const searchRef = useRef<HTMLInputElement>(null);
  const payKey = useRef<string>(newKey());

  const cfg = config.data;
  const offline = useOfflineRegister({ cfg, shift: shift.data });
  const totals = useMemo(
    () =>
      previewTotals(cart, {
        taxRatePercent: cfg?.taxRatePercent ?? "0",
        serviceChargePercent: cfg?.serviceChargePercent ?? "0",
        taxInclusive: cfg?.taxInclusive ?? false,
      }),
    [cart, cfg],
  );

  const flashProduct = (id: string) => {
    setFlash(id);
    setTimeout(() => setFlash((f) => (f === id ? null : f)), 600);
  };

  const pick = useCallback((product: PosProduct) => {
    if (product.openPrice) return setDialog({ kind: "price", product, line: null });
    setCart((c) => addProduct(c, product));
    flashProduct(product.id);
  }, []);

  // --- Barcode scanner -------------------------------------------------------------
  const onScan = useCallback(
    async (code: string) => {
      const local = catalog.data?.products.find((p) => p.barcode === code);
      try {
        const product = local ?? (await api.lookupBarcode(code));
        if (!product.isAvailable || product.stockLeft === 0) {
          beep(false);
          toast.error(`${product.name} is sold out.`);
          return;
        }
        beep(true);
        pick(product);
      } catch (e) {
        beep(false);
        if (e instanceof ApiError && e.status === 404) {
          toast.error(`No product has the barcode ${code}.`, {
            action: cfg?.canApprove ? { label: "Add product", onClick: () => window.open("/admin/menu", "_blank") } : undefined,
          });
        } else toast.error(errorMessage(e));
      }
    },
    [api, catalog.data, cfg?.canApprove, pick],
  );
  useBarcodeScanner({ onScan: (c) => void onScan(c), enabled: !!shift.data && !paying && !payingOffline && !dialog });

  // --- Server sync (the API reprices and checks approvals) ---------------------
  /** Saves the cart as a draft; asks for a manager PIN when the discount needs one. */
  const sync = useCallback(
    async (next: Cart, managerPin?: string): Promise<PosOrderView | null> => {
      setBusy(true);
      try {
        const order = await api.saveOrder(toRequest(next, managerPin), next.orderId);
        setCart((c) => ({ ...c, orderId: order.id }));
        return order;
      } catch (e) {
        if (needsPin(e) && !managerPin) {
          return await new Promise<PosOrderView | null>((resolve) => {
            setPin({
              description: errorMessage(e),
              // A wrong PIN throws back into the pad; it stays open.
              run: async (p) => resolve(await syncStrict(next, p)),
              // Closing the pad gives up on this change (settles once).
              cancel: () => resolve(null),
            });
          });
        }
        throw e;
      } finally {
        setBusy(false);
      }
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps -- syncStrict is defined below and stable
    [api],
  );
  // With a PIN: errors go back to the PIN pad (wrong PIN / locked).
  const syncStrict = async (next: Cart, managerPin: string) => {
    const order = await api.saveOrder(toRequest(next, managerPin), next.orderId);
    setCart((c) => ({ ...c, orderId: order.id }));
    return order;
  };

  const applyDiscount = async (line: CartLine | null, discount: PosBillDiscountInput | null, reason: string) => {
    const next = line
      ? { ...updateLine(cart, line.key, { discount }), discountReason: reason || cart.discountReason }
      : { ...cart, discount, discountReason: discount ? reason : cart.lines.some((l) => l.discount) ? cart.discountReason : null };
    setDialog(null);
    try {
      const order = await sync(next);
      if (order) {
        setCart({ ...next, orderId: order.id });
        toast.success(discount ? `Discount applied${order.discount?.approvedBy ? ` · approved by ${order.discount.approvedBy}` : ""}` : "Discount removed");
      }
    } catch (e) {
      toast.error(errorMessage(e));
    } finally {
      setPin(null);
    }
  };

  /** Offline there's no server to ask, so the cashier's own discount limit is enforced here. */
  const offlineDiscountBlocked = () => {
    if (cfg?.canApprove || !totals.subtotal || !totals.discountTotal) return false;
    return (totals.discountTotal / totals.subtotal) * 100 > Number(cfg?.maxCashierDiscountPct ?? 0) + 1e-9;
  };

  const startOfflinePay = () => {
    if (!offline.available) {
      toast.error("This browser can’t store sales offline. Reconnect to keep selling.");
      return;
    }
    if (offlineDiscountBlocked()) {
      toast.error(`Discounts above ${Number(cfg?.maxCashierDiscountPct ?? 0)}% need a manager’s PIN, which needs the connection.`, {
        description: "Lower the discount, or wait until you’re back online.",
      });
      return;
    }
    setPayingOffline(true);
  };

  const startPay = async () => {
    if (!cart.lines.length || busy) return;
    if (!offline.online) return startOfflinePay();
    try {
      const order = await sync(cart);
      if (!order) return;
      payKey.current = newKey();
      setPaying(order);
    } catch (e) {
      if (isNetworkError(e)) {
        offline.markOffline();
        toast("Connection lost — switched to offline mode.", { description: "Cash sales keep working and sync later." });
        startOfflinePay();
        return;
      }
      toast.error(errorMessage(e));
    }
  };

  const payPending = (order: PosOrderView) => {
    payKey.current = newKey();
    setPayingPending(true);
    setPendingOpen(false);
    setPaying(order);
  };

  const cancelPending = async (order: PosOrderView) => {
    try {
      await api.void(order.id, "Cancelled at the counter");
      toast.success(`Order ${order.counterCode} cancelled`);
    } catch (e) {
      toast.error(errorMessage(e));
    }
  };

  const onPendingOrder = useCallback((e: PosPendingOrderEvent) => {
    beep(true);
    toast(`New phone order · ${e.counterCode}`, {
      description: e.pickupToken !== null ? `Token #${e.pickupToken}` : undefined,
      action: { label: "Show", onClick: () => setPendingOpen(true) },
    });
  }, []);
  useRealtimeEvent(SOCKET_EVENTS.POS_PENDING_ORDER, onPendingOrder);

  const pay = async (rows: TenderRow[]): Promise<PosPayResult> => {
    let result: PosPayResult;
    try {
      result = await api.pay(paying!.id, { idempotencyKey: payKey.current, payments: toPayments(rows) });
    } catch (e) {
      // Same key on retry, so trying again can never charge twice.
      if (isNetworkError(e)) offline.markOffline();
      throw e;
    }
    const printer = loadPrinterSettings();
    if (printer.autoPrint) void print(result);
    return result;
  };

  const payOffline = async (rows: TenderRow[]): Promise<PosPayResult> => {
    const local = await offline.recordSale(cart, rows);
    localReceipts.current.set(local.result.order.id, local.receipt);
    if (loadPrinterSettings().autoPrint) void print(local.result);
    return local.result;
  };

  const printLocal = async (receipt: PosReceipt, cashSale = true) => {
    const { fellBack } = await printReceipt(receipt, { cashSale });
    if (fellBack) toast("Receipt printer not reachable — used the print dialog instead.");
  };

  const print = async (result: PosPayResult, copy = false) => {
    try {
      const local = localReceipts.current.get(result.order.id);
      if (local) return await printLocal(copy ? { ...local, copy: true } : local);
      const receipt = await api.receipt(result.order.id, copy);
      const cashSale = result.order.payments.some((p) => p.method === PaymentMethod.CASH);
      const { fellBack } = await printReceipt(receipt, { cashSale });
      if (fellBack) toast("Receipt printer not reachable — used the print dialog instead.");
    } catch (e) {
      toast.error(errorMessage(e));
    }
  };

  const newSale = () => {
    setPaying(null);
    setPayingOffline(false);
    if (payingPending) {
      setPayingPending(false);
      return;
    }
    setCart(emptyCart(cart.orderType));
    setCartOpen(false);
    setTimeout(() => searchRef.current?.focus(), 50);
  };

  const hold = async (label: string | null) => {
    try {
      const order = await sync(cart);
      if (!order) return;
      await api.hold(order.id, label);
      toast.success(`Sale on hold${label ? ` · ${label}` : ""}`);
      setDialog(null);
      newSale();
    } catch (e) {
      toast.error(errorMessage(e));
    }
  };

  const recall = async (order: PosOrderView) => {
    if (cart.lines.length) {
      toast.error("Finish or hold the current sale first.");
      return;
    }
    try {
      const recalled = await api.recall(order.id);
      setCart(cartFromOrder(recalled, catalog.data?.products));
      setHeldOpen(false);
      void api.invalidate();
    } catch (e) {
      toast.error(errorMessage(e));
    }
  };

  const clear = async () => {
    // An open draft on the server is voided, so it never lingers.
    if (cart.orderId) {
      try {
        await api.void(cart.orderId, "Cleared at the register");
      } catch {
        // Already gone or paid elsewhere — nothing to clean up.
      }
    }
    setDialog(null);
    newSale();
  };

  // --- Keyboard shortcuts ----------------------------------------------------------
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (paying || payingOffline || dialog || pin || queueOpen || e.ctrlKey || e.metaKey || e.altKey) return;
      if (isEditable(e.target)) return;
      const k = e.key.toLowerCase();
      if (e.key === "/") {
        e.preventDefault();
        searchRef.current?.focus();
      } else if (e.key === "F2" || k === "p") {
        e.preventDefault();
        void startPay();
      } else if (k === "h" && cart.lines.length) {
        e.preventDefault();
        setDialog({ kind: "hold" });
      } else if (k === "n") {
        e.preventDefault();
        if (cart.lines.length) setDialog({ kind: "clear" });
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  });

  // --- Render ----------------------------------------------------------------------
  if (config.isPending || shift.isPending) {
    return (
      <div className="grid gap-3 lg:grid-cols-[1fr_26rem]" aria-busy aria-label="Loading the register">
        <Skeleton className="h-[70dvh] rounded-2xl" />
        <Skeleton className="hidden h-[70dvh] rounded-2xl lg:block" />
      </div>
    );
  }
  // A failed background refetch keeps the last data: stay on the till (offline mode).
  if ((config.isError && !config.data) || (shift.isError && shift.data === undefined) || !cfg) {
    return <ErrorState title="The register couldn’t load" description={errorMessage(config.error ?? shift.error)} action={<Button onClick={() => void config.refetch()}>Try again</Button>} />;
  }
  if (!shift.data) return <OpenShiftCard config={cfg} />;

  const s = shift.data;
  const heldCount = held.data?.length ?? 0;
  const cartPanel = (
    <CartPanel
      cart={cart}
      totals={totals}
      currency={cfg.currency}
      taxInclusive={cfg.taxInclusive}
      showTakeaway={cfg.features.kitchenEnabled || cfg.businessType !== "RETAIL"}
      busy={busy}
      onType={(orderType) => setCart((c) => ({ ...c, orderType }))}
      onQty={(key, qty) => setCart((c) => setQuantity(c, key, qty))}
      onLineAction={(line, action) => {
        if (action === "remove") setCart((c) => removeLine(c, line.key));
        else if (action === "note") setDialog({ kind: "note", line });
        else if (action === "discount") setDialog({ kind: "discount", line });
        else setDialog({ kind: "price", product: null, line });
      }}
      onDiscount={() => setDialog({ kind: "discount", line: null })}
      onQuickSale={() => setDialog({ kind: "quick" })}
      onHold={() => setDialog({ kind: "hold" })}
      onClear={() => setDialog({ kind: "clear" })}
      onPay={() => void startPay()}
      className="h-full"
    />
  );

  return (
    <div className="flex h-[calc(100dvh-5.5rem)] flex-col gap-3">
      <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl bg-background px-3 py-2 text-sm shadow-sm">
        <p className="flex items-center gap-2">
          <span className="font-semibold">{s.register.name}</span>
          <span className="text-muted-foreground">· {s.cashier.name}</span>
          <span className="hidden items-center gap-1 text-muted-foreground sm:inline-flex">
            <Clock className="size-3.5" aria-hidden /> {elapsed(s.openedAt)}
          </span>
          <Badge variant="neutral" className="tabular-nums">
            {s.salesCount} sale{s.salesCount === 1 ? "" : "s"} · {formatMinor(Math.round(Number(s.salesTotal) * 100), cfg.currency)}
          </Badge>
        </p>
        <div className="flex items-center gap-2">
          {(!offline.online || offline.queue.length > 0) && (
            <Button variant="outline" size="sm" onClick={() => setQueueOpen(true)} aria-label="Offline sales">
              {offline.online ? <CloudUpload aria-hidden /> : <CloudOff aria-hidden />}
              {offline.queue.length > 0 ? `${offline.queue.length} to sync` : "Offline"}
              {offline.rejected.length > 0 && (
                <Badge variant="danger" className="ml-1 h-5 px-1.5" aria-label={`${offline.rejected.length} need attention`}>
                  !
                </Badge>
              )}
            </Button>
          )}
          {cfg.payAtCounterEnabled && (
            <Button variant="outline" size="sm" onClick={() => setPendingOpen(true)} className="relative">
              <Smartphone aria-hidden /> Phone orders
              {!!pending.data?.length && (
                <Badge variant="danger" className="ml-1 h-5 px-1.5" aria-label={`${pending.data.length} waiting`}>
                  {pending.data.length}
                </Badge>
              )}
            </Button>
          )}
          <Button variant="outline" size="sm" onClick={() => setHeldOpen(true)}>
            <PauseCircle aria-hidden /> Held
            {heldCount > 0 && <Badge className="ml-1 h-5 px-1.5">{heldCount}</Badge>}
          </Button>
          <Button variant="ghost" size="sm" asChild>
            <Link href="/pos/shifts">Shift & cash</Link>
          </Button>
        </div>
      </div>

      {!offline.online && (
        <div className="flex flex-wrap items-center gap-x-3 gap-y-1 rounded-xl bg-tone-warning-subtle px-4 py-2 text-sm text-tone-warning-foreground" role="status">
          <CloudOff className="size-4 shrink-0" aria-hidden />
          <span className="font-semibold">Offline</span>
          <span>
            Cash sales still work and sync when the connection is back
            {offline.waiting > 0 ? ` · ${offline.waiting} sale${offline.waiting === 1 ? "" : "s"} waiting` : ""}.
          </span>
        </div>
      )}

      <div className="grid min-h-0 flex-1 gap-3 lg:grid-cols-[minmax(0,1fr)_26rem]">
        <ProductGrid
          ref={searchRef}
          catalog={catalog.data}
          loading={catalog.isPending}
          currency={cfg.currency}
          onPick={pick}
          flash={flash}
        />
        <div className="hidden min-h-0 lg:block">{cartPanel}</div>
      </div>

      {/* Phones / small tablets: the cart is a drawer behind a sticky total bar. */}
      <div className="fixed inset-x-3 bottom-3 z-30 lg:hidden">
        <Button size="lg" className="h-14 w-full justify-between px-5 text-base shadow-lg" onClick={() => setCartOpen(true)}>
          <span className="flex items-center gap-2">
            <ShoppingCart aria-hidden /> {itemCount(cart)} item{itemCount(cart) === 1 ? "" : "s"}
          </span>
          <span className="tabular-nums">{formatMinor(totals.total, cfg.currency)}</span>
        </Button>
      </div>
      <Sheet open={cartOpen} onOpenChange={setCartOpen}>
        <SheetContent className="h-[90dvh] p-0 lg:hidden">
          <SheetTitle className="sr-only">Current sale</SheetTitle>
          {cartPanel}
        </SheetContent>
      </Sheet>

      <Sheet open={heldOpen} onOpenChange={setHeldOpen}>
        <SheetContent>
          <SheetHeader>
            <SheetTitle>Held sales</SheetTitle>
          </SheetHeader>
          <SheetBody className="space-y-2">
            {!held.data?.length && <p className="py-8 text-center text-sm text-muted-foreground">Nothing on hold.</p>}
            {held.data?.map((o) => (
              <button
                key={o.id}
                type="button"
                onClick={() => void recall(o)}
                className="flex w-full items-center justify-between rounded-xl border p-3 text-left hover:bg-accent"
              >
                <span>
                  <span className="block font-semibold">{o.heldLabel ?? `${o.lines.length} item${o.lines.length === 1 ? "" : "s"}`}</span>
                  <span className="block text-xs text-muted-foreground">
                    {o.cashier} · {new Date(o.createdAt).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })}
                  </span>
                </span>
                <span className="font-semibold tabular-nums">{formatMinor(Math.round(Number(o.totals.total) * 100), cfg.currency)}</span>
              </button>
            ))}
          </SheetBody>
        </SheetContent>
      </Sheet>

      <PendingOrdersSheet
        open={pendingOpen}
        onOpenChange={setPendingOpen}
        orders={pending.data ?? []}
        currency={cfg.currency}
        onPay={payPending}
        onCancel={cancelPending}
      />

      {payingOffline && (
        <PaymentSheet
          open
          cashOnly
          onOpenChange={(o) => !o && setPayingOffline(false)}
          total={fromMinor(totals.total)}
          currency={cfg.currency}
          itemCount={itemCount(cart)}
          onPay={payOffline}
          onPrint={(r) => void print(r)}
          onNewSale={newSale}
        />
      )}

      <OfflineQueueSheet
        open={queueOpen}
        onOpenChange={setQueueOpen}
        queue={offline.queue}
        online={offline.online}
        syncing={offline.syncing}
        currency={cfg.currency}
        onSyncNow={() => void offline.syncNow()}
        onRetry={(id) => void offline.retry(id)}
        onDiscard={(id) => void offline.discard(id)}
        onReprint={(r) => void printLocal({ ...r, copy: true }).catch((e) => toast.error(errorMessage(e)))}
      />

      {paying && (
        <PaymentSheet
          open
          onOpenChange={(o) => {
            if (o) return;
            setPaying(null);
            setPayingPending(false);
          }}
          total={paying.totals.total}
          currency={cfg.currency}
          itemCount={payingPending ? paying.lines.reduce((n, l) => n + l.quantity, 0) : itemCount(cart)}
          onPay={pay}
          onPrint={(r) => void print(r)}
          onNewSale={newSale}
        />
      )}

      <DiscountDialog
        open={dialog?.kind === "discount"}
        onOpenChange={(o) => !o && setDialog(null)}
        title={dialog?.kind === "discount" && dialog.line ? `Discount · ${dialog.line.name}` : "Discount the whole sale"}
        initial={dialog?.kind === "discount" ? (dialog.line ? dialog.line.discount : cart.discount) : null}
        initialReason={cart.discountReason}
        limitPercent={Number(cfg.maxCashierDiscountPct)}
        canApprove={cfg.canApprove}
        onApply={(d, reason) => void applyDiscount(dialog?.kind === "discount" ? dialog.line : null, d, reason)}
      />
      <AmountDialog
        open={dialog?.kind === "quick"}
        onOpenChange={(o) => !o && setDialog(null)}
        title="Quick sale"
        description="Something that isn’t in the catalogue."
        currency={cfg.currency}
        withName
        onSubmit={(price, name) => {
          setCart((c) => addQuickSale(c, name, price));
          setDialog(null);
        }}
      />
      <AmountDialog
        open={dialog?.kind === "price"}
        onOpenChange={(o) => !o && setDialog(null)}
        title={dialog?.kind === "price" ? `Price · ${dialog.product?.name ?? dialog.line?.name ?? ""}` : "Price"}
        currency={cfg.currency}
        initialPrice={dialog?.kind === "price" && dialog.line ? dialog.line.unitPrice : ""}
        onSubmit={(price) => {
          if (dialog?.kind !== "price") return;
          if (dialog.line) setCart((c) => updateLine(c, dialog.line!.key, { unitPrice: price }));
          else if (dialog.product) {
            setCart((c) => addProduct(c, dialog.product!, price));
            flashProduct(dialog.product.id);
          }
          setDialog(null);
        }}
      />
      {dialog?.kind === "note" && (
        <NoteDialog
          open
          onOpenChange={(o) => !o && setDialog(null)}
          name={dialog.line.name}
          notes={dialog.line.notes}
          modifiers={dialog.line.modifiers}
          onSave={(notes, modifiers) => {
            setCart((c) => updateLine(c, dialog.line.key, { notes, modifiers }));
            setDialog(null);
          }}
        />
      )}
      <HoldDialog open={dialog?.kind === "hold"} onOpenChange={(o) => !o && setDialog(null)} busy={busy} onHold={(l) => void hold(l)} />
      <ConfirmDialog
        open={dialog?.kind === "clear"}
        onOpenChange={(o) => !o && setDialog(null)}
        title="Clear this sale?"
        description="All items are removed. Nothing has been charged."
        confirmLabel="Clear sale"
        destructive
        onConfirm={() => void clear()}
      />
      <ManagerPinModal
        open={!!pin}
        onOpenChange={(o) => {
          if (o) return;
          pin?.cancel();
          setPin(null);
        }}
        title="Manager approval needed"
        description={pin?.description}
        onSubmit={(p) => pin!.run(p)}
      />
    </div>
  );
}
