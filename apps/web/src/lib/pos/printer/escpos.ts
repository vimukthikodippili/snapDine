import type { PosReceipt } from "@snapdine/types";
import type { PaperWidth, PrinterAdapter, PrintOptions } from "./printer";
import { ORDER_TYPE_LABEL, issuedLabel, methodLabel } from "./receipt-format";

// Raw ESC/POS for thermal receipt printers, sent straight from the browser
// (WebUSB or Web Serial — Chrome/Edge). The encoder is pure, so the bytes are
// testable; the transports are thin.

const ESC = 0x1b;
const GS = 0x1d;
const LF = 0x0a;

export const CMD = {
  init: [ESC, 0x40],
  alignLeft: [ESC, 0x61, 0],
  alignCenter: [ESC, 0x61, 1],
  boldOn: [ESC, 0x45, 1],
  boldOff: [ESC, 0x45, 0],
  /** Double width + height. */
  bigOn: [GS, 0x21, 0x11],
  bigOff: [GS, 0x21, 0x00],
  feed: (lines: number) => [ESC, 0x64, Math.max(0, Math.min(lines, 255))],
  /** Feed past the cutter, then a partial cut. */
  cut: [GS, 0x56, 0x42, 0x00],
  /** Pulse drawer pin 2: ESC p 0 25 250 (50 ms on, 500 ms off). */
  drawer: [ESC, 0x70, 0x00, 0x19, 0xfa],
} as const;

/** Characters per line in Font A. */
export const COLUMNS: Record<PaperWidth, number> = { 58: 32, 80: 48 };

/**
 * Printers speak a code page, not UTF-8. Keep to printable ASCII: spell the
 * rupee sign, fold accents, drop the rest — a receipt must never print garbage.
 */
export function toPrinterText(text: string): string {
  return text
    .replace(/₹/g, "Rs.")
    .replace(/[‘’]/g, "'")
    .replace(/[“”]/g, '"')
    .replace(/[–—]/g, "-")
    .replace(/…/g, "...")
    .replace(/\u00a0/g, " ")
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/[^\x20-\x7e]/g, "");
}

const amount = (v: string | number, currency: string) => {
  const n = typeof v === "number" ? v : Number(v);
  const s = new Intl.NumberFormat("en-IN", { minimumFractionDigits: 2, maximumFractionDigits: 2 }).format(Math.abs(n));
  return `${n < 0 ? "-" : ""}${currency === "INR" ? "" : `${currency} `}${s}`;
};

/** "Label ........ value" on one line; a long label wraps above the value. */
export function columns(left: string, right: string, width: number): string[] {
  const l = toPrinterText(left);
  const r = toPrinterText(right);
  if (l.length + r.length + 1 <= width) return [l + " ".repeat(width - l.length - r.length) + r];
  const wrapped = wrap(l, width);
  const last = wrapped[wrapped.length - 1]!;
  if (last.length + r.length + 1 <= width) {
    wrapped[wrapped.length - 1] = last + " ".repeat(width - last.length - r.length) + r;
    return wrapped;
  }
  return [...wrapped, " ".repeat(Math.max(0, width - r.length)) + r];
}

export function wrap(text: string, width: number): string[] {
  const out: string[] = [];
  for (const para of toPrinterText(text).split("\n")) {
    let line = "";
    for (const word of para.split(/\s+/).filter(Boolean)) {
      if (word.length > width) {
        if (line) out.push(line);
        // Full chunks go out; the remainder carries on as the current line.
        let i = 0;
        for (; i + width < word.length; i += width) out.push(word.slice(i, i + width));
        line = word.slice(i);
        continue;
      }
      if (!line) line = word;
      else if (line.length + 1 + word.length <= width) line += ` ${word}`;
      else {
        out.push(line);
        line = word;
      }
    }
    out.push(line);
  }
  return out;
}

class Bytes {
  private parts: number[] = [];
  raw(bytes: readonly number[]) {
    this.parts.push(...bytes);
    return this;
  }
  text(s: string) {
    for (const ch of toPrinterText(s)) this.parts.push(ch.charCodeAt(0));
    return this.raw([LF]);
  }
  lines(ls: string[]) {
    ls.forEach((l) => this.text(l));
    return this;
  }
  done() {
    return Uint8Array.from(this.parts);
  }
}

export interface EncodeOptions {
  paper: PaperWidth;
  openDrawer?: boolean;
}

/** One receipt → printer bytes. Same content as the HTML receipt. */
export function encodeReceipt(r: PosReceipt, { paper, openDrawer }: EncodeOptions): Uint8Array {
  const w = COLUMNS[paper];
  const rule = "-".repeat(w);
  const c = r.currency;
  const b = new Bytes().raw(CMD.init);
  // The drawer opens first, while the paper is still printing.
  if (openDrawer) b.raw(CMD.drawer);

  b.raw(CMD.alignCenter);
  if (r.copy) b.raw(CMD.boldOn).text("*** COPY ***").raw(CMD.boldOff);
  b.raw(CMD.boldOn).raw(CMD.bigOn).lines(wrap(r.restaurant.name, Math.floor(w / 2))).raw(CMD.bigOff).raw(CMD.boldOff);
  b.lines(wrap(r.restaurant.address, w));
  if (r.restaurant.phone) b.text(r.restaurant.phone);
  if (r.restaurant.taxId) b.text(`Tax ID ${r.restaurant.taxId}`);
  if (r.header) b.lines(wrap(r.header, w));
  if (r.pickupToken !== null) {
    b.raw(CMD.feed(1)).text("TOKEN").raw(CMD.boldOn).raw(CMD.bigOn).text(`#${r.pickupToken}`).raw(CMD.bigOff).raw(CMD.boldOff);
  }

  b.raw(CMD.alignLeft).text(rule);
  b.lines(columns(r.receiptNo ? `Receipt ${r.receiptNo}` : "Receipt", ORDER_TYPE_LABEL[r.orderType] ?? "", w));
  if (r.offlineRef) b.text(`Offline ref ${r.offlineRef}`);
  b.text(issuedLabel(r));
  const who = [r.cashier && `Cashier ${r.cashier}`, r.register].filter(Boolean).join(" / ");
  if (who) b.lines(wrap(who, w));
  b.text(rule);

  for (const l of r.lines) {
    b.lines(columns(`${l.quantity} x ${l.name}`, amount(l.total, c), w));
    if (l.quantity > 1) b.text(`    @ ${amount(l.unitPrice, c)}`);
    for (const m of l.modifiers) b.lines(wrap(`  + ${m}`, w));
    if (l.notes) b.lines(wrap(`  "${l.notes}"`, w));
    if (Number(l.discount) > 0) b.lines(columns("  Discount", amount(-Number(l.discount), c), w));
  }
  b.text(rule);

  const t = r.totals;
  b.lines(columns("Subtotal", amount(t.subtotal, c), w));
  if (Number(t.discountTotal) > 0) {
    b.lines(columns(r.discountReason ? `Discount (${r.discountReason})` : "Discount", amount(-Number(t.discountTotal), c), w));
  }
  for (const tax of t.taxBreakdown.filter((x) => Number(x.tax) > 0)) {
    b.lines(columns(`${t.taxInclusive ? "Incl. tax" : "Tax"} ${Number(tax.ratePercent)}%`, amount(tax.tax, c), w));
  }
  if (Number(t.serviceCharge) > 0) b.lines(columns("Service charge", amount(t.serviceCharge, c), w));
  b.raw(CMD.boldOn).raw(CMD.bigOn);
  b.lines(columns("TOTAL", amount(t.total, c), Math.floor(w / 2)));
  b.raw(CMD.bigOff).raw(CMD.boldOff);

  for (const p of r.payments) {
    b.lines(columns(`${methodLabel(p.method)}${p.reference ? ` (${p.reference})` : ""}`, amount(p.tendered ?? p.amount, c), w));
    if (p.change && Number(p.change) > 0) b.lines(columns("Change", amount(p.change, c), w));
  }
  for (const rf of r.refunds) b.lines(columns(`Refund ${methodLabel(rf.method)}`, amount(-Number(rf.amount), c), w));

  b.text(rule).raw(CMD.alignCenter);
  if (r.footer) b.lines(wrap(r.footer, w));
  b.text("Thank you!");
  return b.raw(CMD.feed(4)).raw(CMD.cut).done();
}

/** Just the drawer (the "No sale" button), no paper. */
export const drawerKick = () => Uint8Array.from([...CMD.init, ...CMD.drawer]);

// --- Transports (Chrome / Edge) ---------------------------------------------------------

// Minimal shapes for WebUSB / Web Serial (not in TypeScript's DOM lib yet).
interface UsbEndpoint { direction: "in" | "out"; type: string; endpointNumber: number }
interface UsbInterface { interfaceNumber: number; alternate: { interfaceClass: number; endpoints: UsbEndpoint[] } }
interface UsbDevice {
  opened: boolean;
  configuration: { interfaces: UsbInterface[] } | null;
  open(): Promise<void>;
  selectConfiguration(n: number): Promise<void>;
  claimInterface(n: number): Promise<void>;
  transferOut(endpoint: number, data: Uint8Array): Promise<unknown>;
}
interface UsbApi { getDevices(): Promise<UsbDevice[]>; requestDevice(o: { filters: object[] }): Promise<UsbDevice> }
interface SerialPortLike {
  writable: WritableStream<Uint8Array> | null;
  open(o: { baudRate: number }): Promise<void>;
}
interface SerialApi { getPorts(): Promise<SerialPortLike[]>; requestPort(): Promise<SerialPortLike> }

const usb = () => (typeof navigator !== "undefined" ? (navigator as unknown as { usb?: UsbApi }).usb : undefined);
const serial = () => (typeof navigator !== "undefined" ? (navigator as unknown as { serial?: SerialApi }).serial : undefined);

export type EscPosTransport = "usb" | "serial";

export const transportSupported = (t: EscPosTransport) => (t === "usb" ? !!usb() : !!serial());

/** USB printer class 7; many cheap printers report vendor class 255 instead. */
const PRINTER_CLASSES = [7, 255];

async function usbWriter(ask: boolean): Promise<(data: Uint8Array) => Promise<void>> {
  const api = usb();
  if (!api) throw new Error("This browser can’t reach USB printers. Use Chrome or Edge, or browser printing.");
  const device = (await api.getDevices())[0] ?? (ask ? await api.requestDevice({ filters: PRINTER_CLASSES.map((classCode) => ({ classCode })) }) : null);
  if (!device) throw new Error("No USB printer connected yet. Connect it in Business & POS → Receipt printer.");
  if (!device.opened) await device.open();
  if (!device.configuration) await device.selectConfiguration(1);
  const iface = device.configuration!.interfaces.find((i) => i.alternate.endpoints.some((e) => e.direction === "out" && e.type === "bulk"));
  if (!iface) throw new Error("That USB device isn’t a receipt printer.");
  await device.claimInterface(iface.interfaceNumber).catch(() => undefined); // already claimed by us
  const out = iface.alternate.endpoints.find((e) => e.direction === "out" && e.type === "bulk")!;
  return async (data) => {
    await device.transferOut(out.endpointNumber, data);
  };
}

async function serialWriter(ask: boolean): Promise<(data: Uint8Array) => Promise<void>> {
  const api = serial();
  if (!api) throw new Error("This browser can’t reach serial printers. Use Chrome or Edge, or browser printing.");
  const port = (await api.getPorts())[0] ?? (ask ? await api.requestPort() : null);
  if (!port) throw new Error("No serial printer connected yet. Connect it in Business & POS → Receipt printer.");
  if (!port.writable) await port.open({ baudRate: 9600 });
  return async (data) => {
    const writer = port.writable!.getWriter();
    try {
      await writer.write(data);
    } finally {
      writer.releaseLock();
    }
  };
}

/** Asks the browser for the printer once (needs a tap); later prints reuse it silently. */
export async function connectPrinter(t: EscPosTransport): Promise<void> {
  await (t === "usb" ? usbWriter(true) : serialWriter(true));
}

export async function sendBytes(t: EscPosTransport, data: Uint8Array): Promise<void> {
  const write = await (t === "usb" ? usbWriter(false) : serialWriter(false));
  await write(data);
}

export function escPosAdapter(transport: EscPosTransport): PrinterAdapter {
  return {
    id: "escpos",
    label: transport === "usb" ? "USB receipt printer" : "Serial receipt printer",
    available: () => transportSupported(transport),
    print: (receipt: PosReceipt, options: PrintOptions) => sendBytes(transport, encodeReceipt(receipt, options)),
  };
}
