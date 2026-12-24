import type { PosReceipt } from "@snapdine/types";
import { cn } from "@snapdine/ui";
import { ORDER_TYPE_LABEL, issuedLabel, methodLabel, money, taxLines } from "@/lib/pos/printer/receipt-format";

// A thermal-paper receipt (58 or 80 mm). Monochrome and high-contrast on
// purpose: this is exactly what prints, and it is also the on-screen preview.

export function ReceiptPaper({ receipt: r, paper = 80, className }: { receipt: PosReceipt; paper?: 58 | 80; className?: string }) {
  const row = "flex justify-between gap-2";
  return (
    <article
      className={cn(
        "receipt-paper mx-auto bg-white px-3 py-4 font-mono text-[12px] leading-snug text-black",
        paper === 58 ? "w-[58mm] text-[11px]" : "w-[80mm]",
        className,
      )}
      aria-label={`Receipt ${r.receiptNo ?? ""}`}
    >
      {r.copy && <p className="mb-2 border-2 border-black py-0.5 text-center font-bold tracking-widest">COPY</p>}
      <header className="text-center">
        <p className="text-[15px] font-bold">{r.restaurant.name}</p>
        <p>{r.restaurant.address}</p>
        {r.restaurant.phone && <p>Tel {r.restaurant.phone}</p>}
        {r.header && <p className="mt-1">{r.header}</p>}
      </header>
      <hr className="my-2 border-dashed border-black" />
      {r.pickupToken !== null && (
        <p className="my-2 text-center">
          <span className="block text-[11px] uppercase">{ORDER_TYPE_LABEL[r.orderType]} token</span>
          <span className="block text-[32px] font-bold leading-none">#{r.pickupToken}</span>
        </p>
      )}
      <div className={row}>
        <span>Receipt</span>
        <span className="font-bold">{r.receiptNo ?? r.offlineRef}</span>
      </div>
      {r.offlineRef && r.receiptNo && (
        <div className={row}>
          <span>Offline ref</span>
          <span>{r.offlineRef}</span>
        </div>
      )}
      <div className={row}>
        <span>{issuedLabel(r)}</span>
        <span>{ORDER_TYPE_LABEL[r.orderType]}</span>
      </div>
      {(r.cashier || r.register) && (
        <div className={row}>
          <span>{r.cashier}</span>
          <span>{r.register}</span>
        </div>
      )}
      <hr className="my-2 border-dashed border-black" />
      <ul className="space-y-1">
        {r.lines.map((l, i) => (
          <li key={i}>
            <div className={row}>
              <span className="min-w-0 break-words">
                {l.quantity} × {l.name}
              </span>
              <span className="shrink-0 tabular-nums">{money(l.total, r.currency)}</span>
            </div>
            {l.quantity > 1 && <p className="pl-3 text-[11px]">@ {money(l.unitPrice, r.currency)}</p>}
            {l.modifiers.length > 0 && <p className="pl-3 text-[11px]">+ {l.modifiers.join(", ")}</p>}
            {Number(l.discount) > 0 && (
              <div className={cn(row, "pl-3 text-[11px]")}>
                <span>Discount</span>
                <span>−{money(l.discount, r.currency)}</span>
              </div>
            )}
          </li>
        ))}
      </ul>
      <hr className="my-2 border-dashed border-black" />
      <div className={row}>
        <span>Subtotal</span>
        <span className="tabular-nums">{money(r.totals.subtotal, r.currency)}</span>
      </div>
      {Number(r.totals.discountTotal) > 0 && (
        <div className={row}>
          <span>Discount{r.discountReason ? ` (${r.discountReason})` : ""}</span>
          <span className="tabular-nums">−{money(r.totals.discountTotal, r.currency)}</span>
        </div>
      )}
      {taxLines(r).map((t) => (
        <div key={t.label} className={row}>
          <span>{t.label}</span>
          <span className="tabular-nums">{money(t.amount, r.currency)}</span>
        </div>
      ))}
      {Number(r.totals.serviceCharge) > 0 && (
        <div className={row}>
          <span>Service charge</span>
          <span className="tabular-nums">{money(r.totals.serviceCharge, r.currency)}</span>
        </div>
      )}
      <div className={cn(row, "mt-1 text-[15px] font-bold")}>
        <span>TOTAL</span>
        <span className="tabular-nums">{money(r.totals.total, r.currency)}</span>
      </div>
      <hr className="my-2 border-dashed border-black" />
      {r.payments.map((p, i) => (
        <div key={i}>
          <div className={row}>
            <span>
              {methodLabel(p.method)}
              {p.reference ? ` · ${p.reference}` : ""}
            </span>
            <span className="tabular-nums">{money(p.tendered ?? p.amount, r.currency)}</span>
          </div>
          {p.change !== null && Number(p.change) > 0 && (
            <div className={cn(row, "font-bold")}>
              <span>Change</span>
              <span className="tabular-nums">{money(p.change, r.currency)}</span>
            </div>
          )}
        </div>
      ))}
      {r.refunds.map((x, i) => (
        <div key={`r${i}`} className={row}>
          <span>Refund ({methodLabel(x.method)})</span>
          <span className="tabular-nums">−{money(x.amount, r.currency)}</span>
        </div>
      ))}
      <footer className="mt-3 text-center">
        {r.footer && <p>{r.footer}</p>}
        <p className="mt-1 text-[10px]">Powered by SnapDine</p>
      </footer>
    </article>
  );
}
