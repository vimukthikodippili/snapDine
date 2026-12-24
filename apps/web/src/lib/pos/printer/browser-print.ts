"use client";

import type { PosReceipt } from "@snapdine/types";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { ReceiptPaper } from "@/components/pos/receipt-paper";
import type { PrinterAdapter, PrintOptions } from "./printer";

// Prints through the browser's own dialog in a hidden iframe, sized for
// thermal paper. Works with any printer the OS knows; the cashier picks it
// once and the browser remembers.

export function receiptDocument(receipt: PosReceipt, paper: 58 | 80, css: string): string {
  const body = renderToStaticMarkup(createElement(ReceiptPaper, { receipt, paper }));
  return `<!doctype html><html><head><meta charset="utf-8"><title>${receipt.receiptNo ?? "Receipt"}</title>
<style>${css}
@page { size: ${paper}mm auto; margin: 0; }
html, body { margin: 0; padding: 0; background: #fff; }
</style></head><body>${body}</body></html>`;
}

/** The app's compiled CSS, so the receipt prints with the same utility classes. */
function collectCss(): string {
  return [...document.styleSheets]
    .map((sheet) => {
      try {
        return [...sheet.cssRules].map((r) => r.cssText).join("\n");
      } catch {
        return ""; // cross-origin sheet
      }
    })
    .join("\n");
}

export const BrowserPrintAdapter: PrinterAdapter = {
  id: "browser",
  label: "This browser’s print dialog",
  available: () => typeof window !== "undefined",
  print(receipt: PosReceipt, { paper }: PrintOptions) {
    return new Promise<void>((resolve) => {
      const frame = document.createElement("iframe");
      frame.setAttribute("aria-hidden", "true");
      frame.style.cssText = "position:fixed;right:0;bottom:0;width:0;height:0;border:0;";
      document.body.appendChild(frame);
      const doc = frame.contentDocument!;
      doc.open();
      doc.write(receiptDocument(receipt, paper, collectCss()));
      doc.close();
      const done = () => {
        setTimeout(() => frame.remove(), 500);
        resolve();
      };
      frame.contentWindow!.onafterprint = done;
      setTimeout(() => {
        frame.contentWindow!.focus();
        frame.contentWindow!.print();
        // Some browsers never fire afterprint for iframes.
        setTimeout(done, 1500);
      }, 50);
    });
  },
};
