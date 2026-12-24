import type { PosReceipt } from "@snapdine/types";
import { BrowserPrintAdapter } from "./browser-print";
import { escPosAdapter } from "./escpos";
import { loadPrinterSettings, type PrinterSettings } from "./printer";

/** Prints with whatever this till is set up for; ESC/POS falls back to the browser dialog. */
export async function printReceipt(
  receipt: PosReceipt,
  { cashSale = false, settings = loadPrinterSettings() }: { cashSale?: boolean; settings?: PrinterSettings } = {},
): Promise<{ fellBack: boolean }> {
  if (settings.adapter === "escpos") {
    const adapter = escPosAdapter(settings.transport);
    if (adapter.available()) {
      try {
        await adapter.print(receipt, { paper: settings.paper, openDrawer: cashSale && settings.autoDrawer && !receipt.copy });
        return { fellBack: false };
      } catch {
        // Unplugged / busy: still give the customer a receipt.
      }
    }
    await BrowserPrintAdapter.print(receipt, { paper: settings.paper });
    return { fellBack: true };
  }
  await BrowserPrintAdapter.print(receipt, { paper: settings.paper });
  return { fellBack: false };
}
