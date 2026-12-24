import type { PosReceipt } from "@snapdine/types";

// How the register gets a receipt onto paper. One receipt model (from the
// API), several ways to print it:
//  - BrowserPrintAdapter: the browser's print dialog, 58/80 mm @page (any printer).
//  - EscPosAdapter (Checkpoint B): raw ESC/POS over WebUSB / Web Serial, with cash-drawer kick.
//  - LocalAgentAdapter: interface only — a small local service for shops whose
//    printers can't be reached from the browser.

export type PaperWidth = 58 | 80;

export interface PrintOptions {
  paper: PaperWidth;
  /** Pop the cash drawer (ESC/POS printers only). */
  openDrawer?: boolean;
}

export interface PrinterAdapter {
  readonly id: "browser" | "escpos" | "agent";
  readonly label: string;
  available(): boolean;
  print(receipt: PosReceipt, options: PrintOptions): Promise<void>;
}

/** Placeholder for a local print agent (e.g. http://localhost:9100). Not built yet. */
export interface LocalAgentAdapter extends PrinterAdapter {
  readonly id: "agent";
  readonly endpoint: string;
}

const SETTINGS_KEY = "snapdine.pos.printer";

export interface PrinterSettings {
  adapter: PrinterAdapter["id"];
  /** For ESC/POS: how the printer is plugged in. */
  transport: "usb" | "serial";
  paper: PaperWidth;
  autoPrint: boolean;
  /** Pop the drawer on cash sales (ESC/POS printers with a drawer port). */
  autoDrawer: boolean;
}

export const DEFAULT_PRINTER: PrinterSettings = {
  adapter: "browser",
  transport: "usb",
  paper: 80,
  autoPrint: false,
  autoDrawer: false,
};

/** Per device (the printer is wired to this till), so it lives in localStorage. */
export function loadPrinterSettings(): PrinterSettings {
  if (typeof window === "undefined") return DEFAULT_PRINTER;
  try {
    return { ...DEFAULT_PRINTER, ...(JSON.parse(localStorage.getItem(SETTINGS_KEY) ?? "{}") as Partial<PrinterSettings>) };
  } catch {
    return DEFAULT_PRINTER;
  }
}

export function savePrinterSettings(settings: PrinterSettings) {
  localStorage.setItem(SETTINGS_KEY, JSON.stringify(settings));
}
