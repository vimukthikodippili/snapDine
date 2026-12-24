import type { ReceiptView } from "@snapdine/types";
import { cn } from "@snapdine/ui";
import { formatMinor, toMinor } from "@/lib/money";

/**
 * A receipt, laid out like a till slip — shared by the guest's success
 * screen, the public /receipts/[token] page and the waiter app. Prints
 * cleanly (see the print styles on the public page).
 */
export function ReceiptDocument({ receipt, className }: { receipt: ReceiptView; className?: string }) {
  const fmt = (v: string) => formatMinor(toMinor(v), receipt.currency);
  const refunded = toMinor(receipt.refundedAmount) > 0;
  return (
    <article
      aria-label={`Receipt ${receipt.receiptNumber}`}
      className={cn("mx-auto w-full max-w-sm rounded-2xl border bg-card p-5 font-mono text-sm shadow-sm print:border-0 print:shadow-none", className)}
    >
      <header className="space-y-0.5 text-center font-sans">
        <h2 className="text-lg font-bold">{receipt.restaurant.name}</h2>
        <p className="text-xs text-muted-foreground">{receipt.restaurant.address}</p>
        {receipt.restaurant.phone && <p className="text-xs text-muted-foreground">{receipt.restaurant.phone}</p>}
        <p className="pt-2 text-xs">
          Receipt <strong>{receipt.receiptNumber}</strong> · {receipt.issuedAtLocal}
          {receipt.table && ` · Table ${receipt.table}`}
        </p>
      </header>

      <hr className="my-3 border-dashed" />
      <table className="w-full">
        <tbody>
          {receipt.lines.map((line, i) => (
            <tr key={i}>
              <td className="py-0.5 pr-2">
                {line.quantity}× {line.name}
              </td>
              <td className="py-0.5 text-right tabular-nums">{fmt(line.total)}</td>
            </tr>
          ))}
        </tbody>
      </table>
      <hr className="my-3 border-dashed" />

      <dl className="space-y-1">
        <div className="flex justify-between">
          <dt>Subtotal</dt>
          <dd className="tabular-nums">{fmt(receipt.subtotal)}</dd>
        </div>
        {receipt.taxLabel && (
          <div className="flex justify-between">
            <dt>{receipt.taxLabel}</dt>
            <dd className="tabular-nums">{fmt(receipt.taxAmount)}</dd>
          </div>
        )}
        {receipt.serviceLabel && (
          <div className="flex justify-between">
            <dt>{receipt.serviceLabel}</dt>
            <dd className="tabular-nums">{fmt(receipt.serviceCharge)}</dd>
          </div>
        )}
        {receipt.kind === "EQUAL_SHARE" && (
          <>
            <div className="flex justify-between text-muted-foreground">
              <dt>Table total</dt>
              <dd className="tabular-nums">{fmt(receipt.billTotal)}</dd>
            </div>
            <div className="flex justify-between font-semibold">
              <dt>{receipt.shareLabel}</dt>
              <dd className="tabular-nums">{fmt(receipt.amount)}</dd>
            </div>
          </>
        )}
        {toMinor(receipt.tipAmount) > 0 && (
          <div className="flex justify-between">
            <dt>Tip</dt>
            <dd className="tabular-nums">{fmt(receipt.tipAmount)}</dd>
          </div>
        )}
      </dl>
      <hr className="my-3 border-dashed" />
      <div className="flex items-baseline justify-between font-sans">
        <span className="font-semibold">Paid</span>
        <span className="text-xl font-black tabular-nums">{fmt(receipt.charged)}</span>
      </div>
      <p className="mt-1 text-right text-xs text-muted-foreground">
        {receipt.method}
        {receipt.providerReference && ` · ${receipt.providerReference}`}
      </p>
      {refunded && (
        <p className="mt-2 rounded-lg bg-tone-warning-subtle px-3 py-2 font-sans text-xs text-tone-warning-foreground">
          {fmt(receipt.refundedAmount)} refunded
        </p>
      )}
      <p className="mt-4 text-center font-sans text-xs text-muted-foreground">Thank you for dining with us!</p>
    </article>
  );
}
