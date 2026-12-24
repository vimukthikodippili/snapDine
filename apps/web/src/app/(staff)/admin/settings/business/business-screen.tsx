"use client";

import {
  BUSINESS_PRESETS,
  BusinessType,
  OrderType,
  type BusinessFeatures,
  type PosReceipt,
  type BusinessSettings,
  type RegisterView,
  type UpdateBusinessSettingsRequest,
} from "@snapdine/types";
import {
  Badge,
  Button,
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
  ConfirmDialog,
  ErrorState,
  Input,
  Label,
  PageHeader,
  Skeleton,
  Switch,
  Textarea,
  cn,
  toast,
} from "@snapdine/ui";
import { Coffee, Copy, QrCode, KeyRound, MonitorSmartphone, Printer, RefreshCw, ShoppingBag, Store, UtensilsCrossed } from "lucide-react";
import { useEffect, useState } from "react";
import { errorMessage } from "@/lib/api-client";
import { connectPrinter, encodeReceipt, sendBytes, transportSupported } from "@/lib/pos/printer/escpos";
import { loadPrinterSettings, savePrinterSettings, type PrinterSettings } from "@/lib/pos/printer/printer";
import { useBusinessActions, useBusinessSettings, useCounterQr, usePinStatus, useRegisters } from "@/lib/pos/use-pos";

const PRESET_ICON: Record<BusinessType, typeof Store> = {
  [BusinessType.RESTAURANT]: UtensilsCrossed,
  [BusinessType.CAFE]: Coffee,
  [BusinessType.TAKEAWAY]: ShoppingBag,
  [BusinessType.RETAIL]: Store,
};

/** What a change switches off, in the owner's words (for the warning). */
export function lostFeatures(before: BusinessFeatures, after: BusinessFeatures): string[] {
  const lost: string[] = [];
  if (before.tablesEnabled && !after.tablesEnabled) {
    lost.push("Tables & QR codes, the floor plan and the waiter app", "QR ordering at the table");
  } else if (before.qrOrderingEnabled && !after.qrOrderingEnabled) {
    lost.push("QR ordering at the table");
  }
  if (before.kitchenEnabled && !after.kitchenEnabled) {
    lost.push("The kitchen screen — sales are completed at the till");
  }
  return lost;
}

export function BusinessScreen() {
  const settings = useBusinessSettings();
  if (settings.isPending) {
    return (
      <div className="space-y-6" aria-busy aria-label="Loading">
        <Skeleton className="h-9 w-64" />
        <Skeleton className="h-48 rounded-xl" />
        <Skeleton className="h-64 rounded-xl" />
      </div>
    );
  }
  if (settings.isError) {
    return (
      <ErrorState
        title="Couldn’t load business settings"
        description={errorMessage(settings.error)}
        action={<Button onClick={() => void settings.refetch()}>Try again</Button>}
      />
    );
  }
  return <BusinessForm key={settings.dataUpdatedAt} settings={settings.data} />;
}

function BusinessForm({ settings }: { settings: BusinessSettings }) {
  const { update } = useBusinessActions();
  const [draft, setDraft] = useState<BusinessSettings>(settings);
  const [confirm, setConfirm] = useState<string[] | null>(null);
  const set = (patch: Partial<BusinessSettings>) => setDraft((d) => ({ ...d, ...patch }));
  const dirty = JSON.stringify(draft) !== JSON.stringify(settings);
  const pctOk = /^\d{1,2}(\.\d{1,2})?$/.test(draft.maxCashierDiscountPct);
  const ttlOk = Number.isInteger(draft.pendingOrderTtlMinutes) && draft.pendingOrderTtlMinutes >= 5 && draft.pendingOrderTtlMinutes <= 240;

  const choosePreset = (type: BusinessType) => {
    const p = BUSINESS_PRESETS[type];
    set({
      businessType: type,
      tablesEnabled: p.tablesEnabled,
      kitchenEnabled: p.kitchenEnabled,
      qrOrderingEnabled: p.qrOrderingEnabled,
    });
  };

  const save = () => {
    const body: UpdateBusinessSettingsRequest = {
      businessType: draft.businessType,
      tablesEnabled: draft.tablesEnabled,
      kitchenEnabled: draft.kitchenEnabled,
      qrOrderingEnabled: draft.tablesEnabled && draft.qrOrderingEnabled,
      taxInclusive: draft.taxInclusive,
      maxCashierDiscountPct: draft.maxCashierDiscountPct,
      receiptHeader: draft.receiptHeader,
      receiptFooter: draft.receiptFooter,
      payAtCounterEnabled: draft.payAtCounterEnabled,
      sendToKitchenBeforePayment: draft.sendToKitchenBeforePayment,
      pendingOrderTtlMinutes: draft.pendingOrderTtlMinutes,
    };
    update.mutate(body, {
      onSuccess: () => toast.success("Business settings saved"),
      onError: (e) => toast.error(errorMessage(e)),
    });
  };
  const onSave = () => {
    const lost = lostFeatures(settings, draft);
    if (lost.length) setConfirm(lost);
    else save();
  };

  return (
    <div className="space-y-6 pb-24">
      <PageHeader
        title="Business & POS"
        description="What kind of business you run decides which screens SnapDine shows. Every switch stays yours to change."
      />

      <Card>
        <CardHeader>
          <CardTitle>Business type</CardTitle>
          <CardDescription>Pick the closest — it sets the switches below.</CardDescription>
        </CardHeader>
        <CardContent className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4" role="radiogroup" aria-label="Business type">
          {Object.values(BusinessType).map((type) => {
            const preset = BUSINESS_PRESETS[type];
            const Icon = PRESET_ICON[type];
            const active = draft.businessType === type;
            return (
              <button
                key={type}
                type="button"
                role="radio"
                aria-checked={active}
                onClick={() => choosePreset(type)}
                className={cn(
                  "flex flex-col gap-2 rounded-xl border-2 p-4 text-left transition",
                  active ? "border-primary bg-primary/5" : "border-border hover:bg-accent",
                )}
              >
                <Icon className={cn("size-6", active ? "text-primary" : "text-muted-foreground")} aria-hidden />
                <span className="font-semibold">{preset.label}</span>
                <span className="text-sm text-muted-foreground">{preset.description}</span>
              </button>
            );
          })}
        </CardContent>
        <CardContent className="grid gap-3 border-t pt-6 md:grid-cols-3">
          <Toggle
            id="tables"
            label="Tables"
            hint="Floor plan, table QR codes and the waiter app"
            checked={draft.tablesEnabled}
            onChange={(v) => set({ tablesEnabled: v, qrOrderingEnabled: v ? draft.qrOrderingEnabled : false })}
          />
          <Toggle
            id="kitchen"
            label="Kitchen"
            hint="Orders with food go to the kitchen screen; takeaways get a token"
            checked={draft.kitchenEnabled}
            onChange={(v) => set({ kitchenEnabled: v })}
          />
          <Toggle
            id="qr"
            label="QR ordering at tables"
            hint={draft.tablesEnabled ? "Guests order from their phone" : "Needs tables"}
            checked={draft.tablesEnabled && draft.qrOrderingEnabled}
            disabled={!draft.tablesEnabled}
            onChange={(v) => set({ qrOrderingEnabled: v })}
          />
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle>Selling at the register</CardTitle>
          <CardDescription>Prices, discounts and what the receipt says.</CardDescription>
        </CardHeader>
        <CardContent className="grid gap-5 md:grid-cols-2">
          <Toggle
            id="inclusive"
            label="Prices include tax"
            hint="Common in shops and cafés: the shelf price is what the customer pays"
            checked={draft.taxInclusive}
            onChange={(v) => set({ taxInclusive: v })}
          />
          <div className="space-y-1.5">
            <Label htmlFor="max-discount">Cashier discount limit (%)</Label>
            <Input
              id="max-discount"
              inputMode="decimal"
              value={draft.maxCashierDiscountPct}
              onChange={(e) => set({ maxCashierDiscountPct: e.target.value.replace(/[^\d.]/g, "") })}
              aria-invalid={!pctOk}
              className="max-w-32"
            />
            <p className="text-xs text-muted-foreground">Above this, a manager approves with their PIN.</p>
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="receipt-header">Receipt header</Label>
            <Textarea id="receipt-header" rows={2} maxLength={200} value={draft.receiptHeader ?? ""} onChange={(e) => set({ receiptHeader: e.target.value })} placeholder="e.g. GSTIN 29ABCDE1234F1Z5" />
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="receipt-footer">Receipt footer</Label>
            <Textarea id="receipt-footer" rows={2} maxLength={200} value={draft.receiptFooter ?? ""} onChange={(e) => set({ receiptFooter: e.target.value })} placeholder="e.g. Exchanges within 7 days with this receipt" />
          </div>
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle className="flex items-center gap-2">
            <QrCode className="size-5" aria-hidden /> Order from a phone, pay at the counter
          </CardTitle>
          <CardDescription>
            Customers scan a QR at the counter, order from their phone, and pay at the till with a short code. No tables needed.
          </CardDescription>
        </CardHeader>
        <CardContent className="grid gap-5 lg:grid-cols-[minmax(0,1fr)_16rem]">
          <div className="space-y-3">
            <Toggle
              id="pay-at-counter"
              label="Take phone orders"
              hint="New orders show in the register’s Pending tab"
              checked={draft.payAtCounterEnabled}
              onChange={(v) => set({ payAtCounterEnabled: v })}
            />
            <Toggle
              id="kitchen-first"
              label="Start cooking before payment"
              hint={draft.kitchenEnabled ? "Orders go to the kitchen at once; customers pay when they collect" : "Needs the kitchen"}
              checked={draft.kitchenEnabled && draft.sendToKitchenBeforePayment}
              disabled={!draft.kitchenEnabled || !draft.payAtCounterEnabled}
              onChange={(v) => set({ sendToKitchenBeforePayment: v })}
            />
            <div className="space-y-1.5">
              <Label htmlFor="ttl">Unpaid orders lapse after (minutes)</Label>
              <Input
                id="ttl"
                inputMode="numeric"
                className="max-w-32"
                value={String(draft.pendingOrderTtlMinutes || "")}
                aria-invalid={!ttlOk}
                onChange={(e) => set({ pendingOrderTtlMinutes: Number(e.target.value.replace(/\D/g, "").slice(0, 3)) })}
              />
              <p className={cn("text-xs", ttlOk ? "text-muted-foreground" : "text-tone-danger-foreground")}>
                {ttlOk ? "Their stock is freed and the code stops working." : "Between 5 and 240 minutes."}
              </p>
            </div>
          </div>
          <CounterQrPanel enabled={settings.payAtCounterEnabled} />
        </CardContent>
      </Card>

      <RegistersCard />
      <div className="grid gap-6 lg:grid-cols-2">
        <PinCard />
        <PrinterCard />
      </div>
      {draft.kitchenEnabled && <BoardCard settings={settings} />}

      <div className="fixed inset-x-0 bottom-0 z-30 border-t bg-background/90 backdrop-blur lg:left-[var(--sidebar-width,16rem)]">
        <div className="mx-auto flex max-w-6xl items-center justify-end gap-3 px-6 py-3">
          {dirty && <span className="text-sm text-muted-foreground">Unsaved changes</span>}
          <Button variant="ghost" disabled={!dirty} onClick={() => setDraft(settings)}>
            Discard
          </Button>
          <Button onClick={onSave} disabled={!dirty || !pctOk || !ttlOk} loading={update.isPending}>
            Save changes
          </Button>
        </div>
      </div>

      <ConfirmDialog
        open={!!confirm}
        onOpenChange={(o) => !o && setConfirm(null)}
        title="Switch these off?"
        description={
          <span className="block space-y-2">
            <span className="block">Staff won’t see these any more (nothing is deleted — switch them back on any time):</span>
            <span className="block">
              {confirm?.map((c) => (
                <span key={c} className="block">
                  • {c}
                </span>
              ))}
            </span>
          </span>
        }
        confirmLabel="Switch off and save"
        destructive
        onConfirm={() => {
          setConfirm(null);
          save();
        }}
      />
    </div>
  );
}

function Toggle({
  id,
  label,
  hint,
  checked,
  disabled,
  onChange,
}: {
  id: string;
  label: string;
  hint: string;
  checked: boolean;
  disabled?: boolean;
  onChange: (v: boolean) => void;
}) {
  return (
    <div className={cn("flex items-start justify-between gap-4 rounded-xl border p-4", disabled && "opacity-60")}>
      <div>
        <Label htmlFor={id} className="text-sm font-semibold">
          {label}
        </Label>
        <p className="text-xs text-muted-foreground">{hint}</p>
      </div>
      <Switch id={id} checked={checked} disabled={disabled} onCheckedChange={onChange} />
    </div>
  );
}

function RegistersCard() {
  const registers = useRegisters();
  const { saveRegister } = useBusinessActions();
  const [name, setName] = useState("");
  const [code, setCode] = useState("");
  const add = () =>
    saveRegister.mutate(
      { name: name.trim(), code: code.trim().toUpperCase() },
      {
        onSuccess: () => {
          setName("");
          setCode("");
          toast.success("Register added");
        },
        onError: (e) => toast.error(errorMessage(e)),
      },
    );
  const toggle = (r: RegisterView) =>
    saveRegister.mutate(
      { id: r.id, name: r.name, code: r.code, isActive: !r.isActive },
      { onError: (e) => toast.error(errorMessage(e)) },
    );
  const codeOk = /^[A-Za-z0-9-]{1,8}$/.test(code.trim());

  return (
    <Card>
      <CardHeader>
        <CardTitle>Registers</CardTitle>
        <CardDescription>Each till has its own cash drawer and shift. Add cashiers from Staff (role “Cashier”).</CardDescription>
      </CardHeader>
      <CardContent className="space-y-3">
        {registers.isPending && <Skeleton className="h-16" />}
        <ul className="divide-y rounded-xl border">
          {registers.data?.map((r) => (
            <li key={r.id} className="flex flex-wrap items-center justify-between gap-2 px-4 py-3">
              <span>
                <span className="font-semibold">{r.name}</span>{" "}
                <span className="text-sm text-muted-foreground">· {r.code}</span>
                {r.openShift && (
                  <Badge variant="success" className="ml-2">
                    {r.openShift.cashierName} selling
                  </Badge>
                )}
                {!r.isActive && (
                  <Badge variant="neutral" className="ml-2">
                    Off
                  </Badge>
                )}
              </span>
              <Button size="sm" variant="outline" onClick={() => toggle(r)} disabled={!!r.openShift && r.isActive}>
                {r.isActive ? "Switch off" : "Switch on"}
              </Button>
            </li>
          ))}
          {registers.data && !registers.data.length && (
            <li className="px-4 py-6 text-center text-sm text-muted-foreground">No registers yet — add your first till below.</li>
          )}
        </ul>
        <form
          className="flex flex-wrap items-end gap-2"
          onSubmit={(e) => {
            e.preventDefault();
            if (name.trim() && codeOk) add();
          }}
        >
          <div className="min-w-48 flex-1 space-y-1.5">
            <Label htmlFor="reg-name">Name</Label>
            <Input id="reg-name" value={name} onChange={(e) => setName(e.target.value)} maxLength={40} placeholder="Front counter" />
          </div>
          <div className="w-28 space-y-1.5">
            <Label htmlFor="reg-code">Code</Label>
            <Input id="reg-code" value={code} onChange={(e) => setCode(e.target.value)} maxLength={8} placeholder="R1" />
          </div>
          <Button type="submit" disabled={!name.trim() || !codeOk} loading={saveRegister.isPending}>
            Add register
          </Button>
        </form>
      </CardContent>
    </Card>
  );
}

function PinCard() {
  const status = usePinStatus();
  const { setPin } = useBusinessActions();
  const [password, setPassword] = useState("");
  const [pin, setPinValue] = useState("");
  const ok = /^\d{4,6}$/.test(pin) && password.length > 0;
  return (
    <Card>
      <CardHeader>
        <CardTitle className="flex items-center gap-2">
          <KeyRound className="size-5" aria-hidden /> My approval PIN
        </CardTitle>
        <CardDescription>
          {status.data?.hasPin
            ? "Set. Type it on the till to approve big discounts and refunds."
            : "Not set yet. Cashiers can’t get discounts above their limit or refunds approved until a manager has one."}
        </CardDescription>
      </CardHeader>
      <CardContent>
        <form
          className="space-y-3"
          onSubmit={(e) => {
            e.preventDefault();
            if (!ok) return;
            setPin.mutate(
              { password, pin },
              {
                onSuccess: () => {
                  setPassword("");
                  setPinValue("");
                  toast.success("PIN saved");
                },
                onError: (err) => toast.error(errorMessage(err)),
              },
            );
          }}
        >
          <div className="grid gap-3 sm:grid-cols-2">
            <div className="space-y-1.5">
              <Label htmlFor="pin-new">{status.data?.hasPin ? "New PIN" : "PIN"} (4–6 digits)</Label>
              <Input id="pin-new" type="password" inputMode="numeric" autoComplete="off" value={pin} onChange={(e) => setPinValue(e.target.value.replace(/\D/g, "").slice(0, 6))} />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="pin-password">Your password</Label>
              <Input id="pin-password" type="password" autoComplete="current-password" value={password} onChange={(e) => setPassword(e.target.value)} />
            </div>
          </div>
          <Button type="submit" disabled={!ok} loading={setPin.isPending}>
            {status.data?.hasPin ? "Change PIN" : "Set PIN"}
          </Button>
        </form>
      </CardContent>
    </Card>
  );
}

function PrinterCard() {
  const [p, setP] = useState<PrinterSettings | null>(null);
  const [connecting, setConnecting] = useState(false);
  useEffect(() => setP(loadPrinterSettings()), []);
  if (!p) return null;
  const save = (patch: Partial<PrinterSettings>) => {
    const next = { ...p, ...patch };
    setP(next);
    savePrinterSettings(next);
  };
  const direct = p.adapter === "escpos";
  const supported = transportSupported(p.transport);
  const connect = async () => {
    setConnecting(true);
    try {
      await connectPrinter(p.transport);
      await sendBytes(p.transport, encodeReceipt(TEST_RECEIPT, { paper: p.paper }));
      toast.success("Printer connected — a test slip is printing");
    } catch (e) {
      // Closing the browser's picker isn't an error worth shouting about.
      if (!(e instanceof DOMException && e.name === "NotFoundError")) toast.error(errorMessage(e));
    } finally {
      setConnecting(false);
    }
  };
  const segmented = <T extends string | number>(label: string, value: T, options: Array<[T, string]>, onPick: (v: T) => void) => (
    <div className="inline-flex rounded-lg bg-muted p-1" role="radiogroup" aria-label={label}>
      {options.map(([v, text]) => (
        <button
          key={String(v)}
          type="button"
          role="radio"
          aria-checked={value === v}
          onClick={() => onPick(v)}
          className={cn("rounded-md px-3 py-1.5 text-sm font-semibold", value === v ? "bg-background shadow-sm" : "text-muted-foreground")}
        >
          {text}
        </button>
      ))}
    </div>
  );
  return (
    <Card>
      <CardHeader>
        <CardTitle className="flex items-center gap-2">
          <Printer className="size-5" aria-hidden /> Receipt printer (this device)
        </CardTitle>
        <CardDescription>Saved on this browser, so each till can have its own printer.</CardDescription>
      </CardHeader>
      <CardContent className="space-y-3">
        <div className="flex flex-wrap gap-2">
          {segmented("How to print", p.adapter, [["browser", "Print dialog"], ["escpos", "Direct (ESC/POS)"]], (v) => save({ adapter: v }))}
          {segmented("Paper width", p.paper, [[58, "58 mm"], [80, "80 mm"]], (v) => save({ paper: v }))}
        </div>
        {direct && (
          <div className="space-y-3 rounded-xl border p-3">
            <div className="flex flex-wrap items-center gap-2">
              {segmented("Connection", p.transport, [["usb", "USB"], ["serial", "Serial / Bluetooth"]], (v) => save({ transport: v }))}
              <Button size="sm" variant="outline" onClick={() => void connect()} loading={connecting} disabled={!supported}>
                Connect & test
              </Button>
            </div>
            {!supported && (
              <p className="text-xs text-tone-warning-foreground">This browser can’t talk to printers directly. Use Chrome or Edge — or the print dialog.</p>
            )}
            <Toggle id="auto-drawer" label="Open the cash drawer on cash sales" hint="Drawer plugged into the printer’s RJ11 port" checked={p.autoDrawer} onChange={(v) => save({ autoDrawer: v })} />
          </div>
        )}
        <Toggle id="auto-print" label="Print every receipt automatically" hint="Otherwise tap Print after a sale" checked={p.autoPrint} onChange={(v) => save({ autoPrint: v })} />
      </CardContent>
    </Card>
  );
}

/** A short slip to prove the printer works (never a real receipt number). */
const TEST_RECEIPT: PosReceipt = {
  copy: false,
  restaurant: { name: "Printer test", address: "SnapDine", phone: null, taxId: null },
  header: "If you can read this, your printer is set up.",
  footer: null,
  receiptNo: null,
  offlineRef: null,
  issuedAt: new Date(0).toISOString(),
  cashier: null,
  register: null,
  orderType: OrderType.COUNTER,
  pickupToken: null,
  table: null,
  lines: [{ name: "Test line", quantity: 1, unitPrice: "1.00", total: "1.00", discount: "0", modifiers: [], notes: null }],
  totals: {
    subtotal: "1.00",
    lineDiscounts: "0.00",
    billDiscount: "0.00",
    discountTotal: "0.00",
    taxableAmount: "1.00",
    taxAmount: "0.00",
    serviceCharge: "0.00",
    total: "1.00",
    taxInclusive: false,
    taxBreakdown: [],
  },
  discountReason: null,
  payments: [],
  refunds: [],
  currency: "INR",
  publicUrl: null,
};

function BoardCard({ settings }: { settings: BusinessSettings }) {
  const { rotateBoard } = useBusinessActions();
  const url = settings.boardPath && typeof window !== "undefined" ? `${window.location.origin}${settings.boardPath}` : null;
  return (
    <Card>
      <CardHeader>
        <CardTitle className="flex items-center gap-2">
          <MonitorSmartphone className="size-5" aria-hidden /> Pickup token screen
        </CardTitle>
        <CardDescription>Show “Preparing” and “Ready” token numbers on a TV or tablet facing customers.</CardDescription>
      </CardHeader>
      <CardContent className="flex flex-wrap items-center gap-2">
        {url ? (
          <>
            <code className="min-w-0 flex-1 truncate rounded-lg bg-muted px-3 py-2 text-sm">{url}</code>
            <Button variant="outline" onClick={() => void navigator.clipboard.writeText(url).then(() => toast.success("Link copied"))}>
              <Copy aria-hidden /> Copy
            </Button>
          </>
        ) : (
          <p className="flex-1 text-sm text-muted-foreground">No screen link yet.</p>
        )}
        <Button
          variant={url ? "ghost" : "default"}
          loading={rotateBoard.isPending}
          onClick={() => rotateBoard.mutate(undefined, { onError: (e) => toast.error(errorMessage(e)) })}
        >
          <RefreshCw aria-hidden /> {url ? "New link" : "Create link"}
        </Button>
      </CardContent>
    </Card>
  );
}

/** The QR to print and tape to the counter. Shown once phone orders are saved as on. */
function CounterQrPanel({ enabled }: { enabled: boolean }) {
  const qr = useCounterQr(enabled);
  if (!enabled) {
    return (
      <div className="flex flex-col items-center justify-center gap-2 rounded-xl border border-dashed p-4 text-center text-sm text-muted-foreground">
        <QrCode className="size-8" aria-hidden />
        Switch on and save to get your counter QR.
      </div>
    );
  }
  if (qr.isPending) return <Skeleton className="aspect-square w-full rounded-xl" />;
  if (qr.isError) return <p className="text-sm text-tone-danger-foreground">{errorMessage(qr.error)}</p>;
  const printQr = () => {
    const w = window.open("", "_blank", "width=480,height=640");
    if (!w) return toast.error("Allow pop-ups to print the QR.");
    w.document.write(
      `<!doctype html><title>Counter QR</title><body style="font-family:system-ui;text-align:center;padding:24px">` +
        `<h1 style="font-size:28px;margin:0 0 8px">Order from your phone</h1>` +
        `<p style="font-size:18px;margin:0 0 16px">Scan, order, then pay at the counter</p>` +
        `<img src="${qr.data.imageDataUrl}" style="width:320px;height:320px" alt="">` +
        `<script>onload=()=>{print();}</script></body>`,
    );
    w.document.close();
  };
  return (
    <div className="flex flex-col items-center gap-2 rounded-xl border p-3">
      {/* eslint-disable-next-line @next/next/no-img-element -- data URL from the API */}
      <img src={qr.data.imageDataUrl} alt="Counter QR code" className="aspect-square w-full max-w-56 rounded-lg" />
      <div className="flex w-full gap-2">
        <Button variant="outline" size="sm" className="flex-1" onClick={printQr}>
          <Printer aria-hidden /> Print
        </Button>
        <Button
          variant="outline"
          size="sm"
          className="flex-1"
          onClick={() => void navigator.clipboard.writeText(qr.data.url).then(() => toast.success("Link copied"))}
        >
          <Copy aria-hidden /> Link
        </Button>
      </div>
    </div>
  );
}
