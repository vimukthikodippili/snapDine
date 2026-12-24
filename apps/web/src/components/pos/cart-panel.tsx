"use client";

import { OrderType } from "@snapdine/types";
import {
  Button,
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
  cn,
} from "@snapdine/ui";
import { MoreHorizontal, Minus, PauseCircle, Percent, Plus, ShoppingBag, Store, Trash2, Zap } from "lucide-react";
import { formatMinor, toMinor } from "@/lib/money";
import { itemCount, type Cart, type CartLine, type PreviewTotals } from "@/lib/pos/cart";

export function CartPanel({
  cart,
  totals,
  currency,
  taxInclusive,
  showTakeaway,
  busy,
  onType,
  onQty,
  onLineAction,
  onDiscount,
  onQuickSale,
  onHold,
  onClear,
  onPay,
  className,
}: {
  cart: Cart;
  totals: PreviewTotals;
  currency: string;
  taxInclusive: boolean;
  showTakeaway: boolean;
  busy: boolean;
  onType: (type: OrderType) => void;
  onQty: (key: string, qty: number) => void;
  onLineAction: (line: CartLine, action: "note" | "discount" | "price" | "remove") => void;
  onDiscount: () => void;
  onQuickSale: () => void;
  onHold: () => void;
  onClear: () => void;
  onPay: () => void;
  className?: string;
}) {
  const fmt = (m: number) => formatMinor(m, currency);
  const count = itemCount(cart);
  const empty = !cart.lines.length;

  return (
    <section className={cn("flex min-h-0 flex-col rounded-2xl border bg-background shadow-sm", className)} aria-label="Current sale">
      <header className="flex items-center justify-between gap-2 border-b p-3">
        <div className="inline-flex rounded-lg bg-muted p-1" role="radiogroup" aria-label="Order type">
          {[
            { type: OrderType.COUNTER, label: "Counter", icon: Store },
            ...(showTakeaway ? [{ type: OrderType.TAKEAWAY, label: "Takeaway", icon: ShoppingBag }] : []),
          ].map(({ type, label, icon: Icon }) => (
            <button
              key={type}
              type="button"
              role="radio"
              aria-checked={cart.orderType === type}
              onClick={() => onType(type)}
              className={cn(
                "flex items-center gap-1.5 rounded-md px-3 py-1.5 text-sm font-semibold transition",
                cart.orderType === type ? "bg-background shadow-sm" : "text-muted-foreground",
              )}
            >
              <Icon className="size-4" aria-hidden />
              {label}
            </button>
          ))}
        </div>
        <Button variant="ghost" size="sm" onClick={onClear} disabled={empty || busy}>
          <Trash2 aria-hidden /> Clear
        </Button>
      </header>

      <ul className="min-h-0 flex-1 divide-y overflow-y-auto" aria-label="Items">
        {empty && (
          <li className="flex h-full min-h-40 flex-col items-center justify-center gap-1 p-6 text-center text-sm text-muted-foreground">
            <ShoppingBag className="mb-1 size-8 opacity-40" aria-hidden />
            Tap a product or scan a barcode to start.
          </li>
        )}
        {cart.lines.map((line, i) => {
          const gross = toMinor(line.unitPrice) * line.quantity;
          const net = totals.lineTotals[i] ?? gross;
          return (
            <li key={line.key} className="flex items-start gap-2 p-3">
              <div className="min-w-0 flex-1">
                <p className="truncate font-semibold leading-tight">{line.name}</p>
                <p className="text-xs text-muted-foreground tabular-nums">
                  {fmt(toMinor(line.unitPrice))} each
                  {line.modifiers.length > 0 && ` · ${line.modifiers.join(", ")}`}
                </p>
                {line.notes && <p className="truncate text-xs italic text-muted-foreground">“{line.notes}”</p>}
                {line.stockLeft !== null && line.quantity >= line.stockLeft && (
                  <p className="text-xs font-semibold text-tone-warning-foreground">That’s all we have ({line.stockLeft})</p>
                )}
              </div>
              <div className="flex items-center gap-1">
                <Button
                  size="icon"
                  variant="outline"
                  className="size-9"
                  aria-label={`One less ${line.name}`}
                  onClick={() => onQty(line.key, line.quantity - 1)}
                >
                  <Minus aria-hidden />
                </Button>
                <span className="w-7 text-center font-bold tabular-nums" aria-label={`Quantity ${line.quantity}`}>
                  {line.quantity}
                </span>
                <Button
                  size="icon"
                  variant="outline"
                  className="size-9"
                  aria-label={`One more ${line.name}`}
                  disabled={line.stockLeft !== null && line.quantity >= line.stockLeft}
                  onClick={() => onQty(line.key, line.quantity + 1)}
                >
                  <Plus aria-hidden />
                </Button>
              </div>
              <div className="w-20 text-right tabular-nums">
                <p className="font-semibold">{fmt(net)}</p>
                {net < gross && <p className="text-xs text-muted-foreground line-through">{fmt(gross)}</p>}
              </div>
              <DropdownMenu>
                <DropdownMenuTrigger asChild>
                  <Button size="icon" variant="ghost" className="size-9" aria-label={`More for ${line.name}`}>
                    <MoreHorizontal aria-hidden />
                  </Button>
                </DropdownMenuTrigger>
                <DropdownMenuContent align="end">
                  <DropdownMenuItem onSelect={() => onLineAction(line, "note")}>Note & options</DropdownMenuItem>
                  <DropdownMenuItem onSelect={() => onLineAction(line, "discount")}>Discount this item</DropdownMenuItem>
                  {line.openPrice && <DropdownMenuItem onSelect={() => onLineAction(line, "price")}>Change price</DropdownMenuItem>}
                  <DropdownMenuSeparator />
                  <DropdownMenuItem className="text-tone-danger-foreground" onSelect={() => onLineAction(line, "remove")}>
                    Remove
                  </DropdownMenuItem>
                </DropdownMenuContent>
              </DropdownMenu>
            </li>
          );
        })}
      </ul>

      <footer className="space-y-3 border-t p-3">
        <div className="flex gap-2">
          <Button variant="outline" className="flex-1" onClick={onQuickSale} disabled={busy}>
            <Zap aria-hidden /> Quick sale
          </Button>
          <Button variant="outline" className="flex-1" onClick={onDiscount} disabled={empty || busy}>
            <Percent aria-hidden /> Discount
          </Button>
          <Button variant="outline" className="flex-1" onClick={onHold} disabled={empty || busy} title="Hold (H)">
            <PauseCircle aria-hidden /> Hold
          </Button>
        </div>
        <dl className="space-y-1 text-sm">
          <div className="flex justify-between">
            <dt className="text-muted-foreground">Subtotal · {count} item{count === 1 ? "" : "s"}</dt>
            <dd className="tabular-nums">{fmt(totals.subtotal)}</dd>
          </div>
          {totals.discountTotal > 0 && (
            <div className="flex justify-between text-tone-success-foreground">
              <dt>Discount{cart.discountReason ? ` · ${cart.discountReason}` : ""}</dt>
              <dd className="tabular-nums">−{fmt(totals.discountTotal)}</dd>
            </div>
          )}
          <div className="flex justify-between">
            <dt className="text-muted-foreground">{taxInclusive ? "Tax (included)" : "Tax"}</dt>
            <dd className="tabular-nums">{fmt(totals.taxAmount)}</dd>
          </div>
          {totals.serviceCharge > 0 && (
            <div className="flex justify-between">
              <dt className="text-muted-foreground">Service charge</dt>
              <dd className="tabular-nums">{fmt(totals.serviceCharge)}</dd>
            </div>
          )}
        </dl>
        <Button size="lg" className="h-16 w-full justify-between px-5 text-lg" onClick={onPay} disabled={empty} loading={busy}>
          <span>Pay</span>
          <span className="tabular-nums">{fmt(totals.total)}</span>
        </Button>
        <p className="text-center text-[11px] text-muted-foreground">F2 pay · H hold · N new sale · / search</p>
      </footer>
    </section>
  );
}
