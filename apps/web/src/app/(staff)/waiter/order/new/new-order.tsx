"use client";

import { ErrorCode, ORDER_NOTE_MAX, TableStatus, type FloorTable } from "@snapdine/types";
import {
  Button,
  EmptyState,
  ErrorState,
  Input,
  Sheet,
  SheetBody,
  SheetContent,
  SheetDescription,
  SheetHeader,
  SheetTitle,
  Skeleton,
  TABLE_STATUS_META,
  TONE_CLASSES,
  cn,
  toast,
} from "@snapdine/ui";
import { ArrowLeft, ChefHat, Minus, Plus, ShoppingBag, Soup, Trash2, TriangleAlert } from "lucide-react";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { useEffect, useMemo, useState } from "react";
import { MenuBrowser } from "@/components/menu/menu-browser";
import { useWaiter } from "@/components/waiter/waiter-provider";
import { ApiError, errorMessage } from "@/lib/api-client";
import {
  capDishQuantity,
  cartTotals,
  loadDraft,
  quantityOf,
  removeLine,
  saveDraft,
  setLineQuantity,
  setNotes,
  toOrderItems,
  type Cart,
} from "@/lib/menu/cart";
import { findMenuItem } from "@/lib/menu/public-menu";
import { overLimit, stockLimitMessage, stockLimitsFrom, stockLimitsToast, type StockLimits } from "@/lib/menu/stock-errors";
import { useStaffMenu } from "@/lib/menu/use-staff-menu";
import { formatMinor, toMinor } from "@/lib/money";
import { useManualOrder } from "@/lib/waiter/use-waiter";

// --- Step 1: which table --------------------------------------------------------------

function TableButton({ table, onPick }: { table: FloorTable; onPick: () => void }) {
  const meta = TABLE_STATUS_META[table.status];
  const cleaning = table.status === TableStatus.CLEANING;
  const tone = TONE_CLASSES[meta.tone];
  return (
    <li>
      <button
        type="button"
        onClick={onPick}
        disabled={cleaning}
        className={cn(
          "flex h-24 w-full flex-col items-start justify-between rounded-2xl border-2 p-3 text-left transition active:scale-[0.98] disabled:opacity-50",
          tone.tile,
        )}
      >
        <span className="text-2xl font-black leading-none tabular-nums">{table.label}</span>
        <span className={cn("text-xs font-semibold", tone.text)}>
          {table.status === TableStatus.AVAILABLE ? "Seat & order" : cleaning ? "Being cleaned" : meta.label}
        </span>
      </button>
    </li>
  );
}

function TablePicker({ onPick }: { onPick: (tableId: string) => void }) {
  const { floor, tables, mine } = useWaiter();
  const others = tables.filter((t) => !mine.includes(t));
  const sort = (list: FloorTable[]) =>
    [...list].sort((a, b) => a.label.localeCompare(b.label, undefined, { numeric: true }));

  if (floor.isPending) {
    return (
      <div className="grid grid-cols-3 gap-3 sm:grid-cols-5">
        {Array.from({ length: 10 }).map((_, i) => (
          <Skeleton key={i} className="h-24 rounded-2xl" />
        ))}
      </div>
    );
  }
  if (floor.isError) {
    return (
      <ErrorState
        title="Couldn't load the tables"
        description={errorMessage(floor.error)}
        action={<Button onClick={() => floor.refetch()}>Try again</Button>}
      />
    );
  }
  const group = (title: string, list: FloorTable[]) =>
    list.length > 0 && (
      <section className="space-y-3">
        <h2 className="text-sm font-bold uppercase tracking-wider text-muted-foreground">{title}</h2>
        <ul className="grid grid-cols-3 gap-3 sm:grid-cols-5 lg:grid-cols-6">
          {sort(list).map((t) => (
            <TableButton key={t.id} table={t} onPick={() => onPick(t.id)} />
          ))}
        </ul>
      </section>
    );
  return (
    <div className="space-y-6">
      {group("My tables", mine)}
      {group(mine.length ? "Other tables" : "All tables", others)}
    </div>
  );
}

// --- Step 2: review & send -------------------------------------------------------------

function ReviewSheet({
  open,
  onOpenChange,
  cart,
  onCart,
  limits,
  currency,
  table,
  sending,
  onSend,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  cart: Cart;
  onCart: (cart: Cart) => void;
  /** Dishes that can't be sent as asked: menuItemId → how many are left. */
  limits: StockLimits;
  currency: string;
  table: FloorTable;
  sending: boolean;
  onSend: () => void;
}) {
  const { items, totalMinor } = cartTotals(cart);
  const blocked = cart.some((l) => overLimit(limits, l.menuItemId, quantityOf(cart, l.menuItemId)));
  return (
    <Sheet open={open} onOpenChange={onOpenChange}>
      <SheetContent>
        <SheetHeader>
          <SheetTitle>Order for {table.label}</SheetTitle>
          <SheetDescription>
            {items} item{items === 1 ? "" : "s"} · goes straight to the kitchen
          </SheetDescription>
        </SheetHeader>
        <SheetBody className="space-y-3">
          {cart.length === 0 && (
            <EmptyState icon={<ShoppingBag />} title="Nothing added yet" description="Tap Add on a dish to start." />
          )}
          <ul className="space-y-3">
            {cart.map((line) => {
              const available = limits.get(line.menuItemId);
              const short = overLimit(limits, line.menuItemId, quantityOf(cart, line.menuItemId));
              const gone = short && available === 0;
              return (
                <li
                  key={line.key}
                  className={cn(
                    "space-y-2 rounded-xl border p-3",
                    short && (gone ? "border-destructive bg-tone-danger-subtle" : "border-tone-warning bg-tone-warning-subtle"),
                  )}
                >
                  <div className="flex items-center gap-3">
                    <div className="min-w-0 flex-1">
                      <p className={cn("font-semibold", gone && "line-through")}>{line.name}</p>
                      {short ? (
                        <p
                          className={cn(
                            "flex items-center gap-1 text-xs font-bold",
                            gone ? "text-tone-danger-foreground" : "text-tone-warning-foreground",
                          )}
                        >
                          <TriangleAlert className="size-3.5" aria-hidden /> {stockLimitMessage(available ?? 0)}
                        </p>
                      ) : (
                        <p className="text-sm text-muted-foreground tabular-nums">
                          {formatMinor(toMinor(line.price) * line.quantity, currency)}
                        </p>
                      )}
                    </div>
                    {gone ? (
                      <Button
                        variant="outline"
                        size="icon"
                        className="size-11"
                        aria-label={`Remove ${line.name}`}
                        onClick={() => onCart(removeLine(cart, line.key))}
                      >
                        <Trash2 />
                      </Button>
                    ) : short ? (
                      <Button
                        variant="outline"
                        className="h-11"
                        onClick={() => onCart(capDishQuantity(cart, line.menuItemId, available ?? 0))}
                      >
                        Set to {available}
                      </Button>
                    ) : (
                      <div className="inline-flex h-11 items-center rounded-xl border-2">
                        <button
                          type="button"
                          className="grid size-10 place-items-center"
                          aria-label={`One less ${line.name}`}
                          onClick={() =>
                            onCart(setLineQuantity(cart, line.key, line.quantity - 1))
                          }
                        >
                          <Minus className="size-4" />
                        </button>
                        <span className="min-w-[1.5rem] text-center font-bold tabular-nums">{line.quantity}</span>
                        <button
                          type="button"
                          className="grid size-10 place-items-center disabled:opacity-40"
                          aria-label={`One more ${line.name}`}
                          disabled={available !== undefined && quantityOf(cart, line.menuItemId) >= available}
                          onClick={() =>
                            onCart(setLineQuantity(cart, line.key, line.quantity + 1))
                          }
                        >
                          <Plus className="size-4" />
                        </button>
                      </div>
                    )}
                  </div>
                  {!gone && (
                    <Input
                      aria-label={`Note for ${line.name}`}
                      placeholder="Note for the kitchen (e.g. no onions)"
                      value={line.notes}
                      maxLength={ORDER_NOTE_MAX}
                      onChange={(e) => onCart(setNotes(cart, line.key, e.target.value))}
                      className="h-10"
                    />
                  )}
                </li>
              );
            })}
          </ul>
        </SheetBody>
        <div className="space-y-3 border-t bg-card p-4 pb-[max(1rem,env(safe-area-inset-bottom))]">
          <div className="flex items-baseline justify-between">
            <span className="text-sm text-muted-foreground">Food total (before tax)</span>
            <span className="text-xl font-bold tabular-nums">{formatMinor(totalMinor, currency)}</span>
          </div>
          <Button
            size="lg"
            className="h-14 w-full text-base"
            disabled={!cart.length || blocked}
            loading={sending}
            onClick={onSend}
          >
            {!sending && <ChefHat />} Send to kitchen
          </Button>
        </div>
      </SheetContent>
    </Sheet>
  );
}

// --- Page ---------------------------------------------------------------------------------

export function NewOrder() {
  const params = useSearchParams();
  const router = useRouter();
  const pathname = usePathname();
  const { tables } = useWaiter();
  const tableId = params.get("table");
  const table = tables.find((t) => t.id === tableId) ?? null;
  const menu = useStaffMenu();
  const send = useManualOrder();
  const currency = menu.data?.restaurant.currency ?? "INR";

  // The cart is a per-table draft: an interruption never loses an order.
  const [cart, setCart] = useState<Cart>([]);
  useEffect(() => setCart(tableId ? loadDraft(`waiter.${tableId}`) : []), [tableId]);
  const updateCart = (next: Cart) => {
    setCart(next);
    if (tableId) saveDraft(`waiter.${tableId}`, next);
  };
  const [reviewing, setReviewing] = useState(false);
  const [rejected, setRejected] = useState<StockLimits>(new Map());

  // What the kitchen refused, plus dishes that have since vanished or sold
  // out on the live menu.
  const limits = useMemo(() => {
    const map = new Map(rejected);
    if (menu.data) {
      cart.forEach((l) => {
        const dish = findMenuItem(menu.data, l.menuItemId);
        if (!dish || dish.soldOut) map.set(l.menuItemId, 0);
      });
    }
    return map;
  }, [cart, menu.data, rejected]);
  const shortCount = useMemo(
    () => new Set(cart.filter((l) => overLimit(limits, l.menuItemId, quantityOf(cart, l.menuItemId))).map((l) => l.menuItemId)).size,
    [cart, limits],
  );

  const pickTable = (id: string | null) => router.replace(id ? `${pathname}?table=${id}` : pathname);

  const submit = () => {
    if (!table) return;
    send.mutate(
      { tableId: table.id, items: toOrderItems(cart) },
      {
        onSuccess: () => {
          saveDraft(`waiter.${table.id}`, []);
          setCart([]);
          setReviewing(false);
          toast.success(`Sent to the kitchen — ${table.label}`, { description: "You'll be alerted when it's ready." });
          router.push(`/waiter/tables?table=${table.id}`);
        },
        onError: (error) => {
          const short = stockLimitsFrom(error);
          if (short) {
            // Mark the offending lines; the waiter fixes them and resends.
            setRejected(short);
            setReviewing(true);
            toast.error(stockLimitsToast(short).title, { description: errorMessage(error) });
            return;
          }
          if (error instanceof ApiError && error.code === ErrorCode.TABLE_NOT_SEATABLE) {
            setReviewing(false);
            toast.error(error.message);
            pickTable(null);
            return;
          }
          toast.error("Couldn't send the order", { description: errorMessage(error) });
        },
      },
    );
  };

  if (!tableId || (!table && tables.length > 0)) {
    return (
      <div className="space-y-6">
        <header>
          <h1 className="text-2xl font-bold tracking-tight">New order</h1>
          <p className="text-muted-foreground">Which table are you taking the order for?</p>
        </header>
        <TablePicker onPick={pickTable} />
      </div>
    );
  }

  const { items, totalMinor } = cartTotals(cart);
  return (
    <div className="space-y-4">
      <header className="flex items-center gap-3">
        <Button variant="outline" size="icon" className="size-11 shrink-0" aria-label="Choose another table" onClick={() => pickTable(null)}>
          <ArrowLeft />
        </Button>
        <div className="min-w-0">
          <h1 className="truncate text-2xl font-bold tracking-tight">Order for {table?.label ?? "…"}</h1>
          <p className="text-sm text-muted-foreground">
            {table?.status === TableStatus.AVAILABLE
              ? "Guests will be seated when you send it."
              : "Tap Add — it goes to the kitchen when you send."}
          </p>
        </div>
      </header>

      {menu.isPending && (
        <div className="space-y-3">
          {Array.from({ length: 5 }).map((_, i) => (
            <Skeleton key={i} className="h-24 rounded-xl" />
          ))}
        </div>
      )}
      {menu.isError && (
        <ErrorState
          title="Couldn't load the menu"
          description={errorMessage(menu.error)}
          action={<Button onClick={() => menu.refetch()}>Try again</Button>}
        />
      )}
      {menu.data?.categories.length === 0 && (
        <EmptyState icon={<Soup />} title="Nothing on the menu" description="Every dish is sold out or hidden right now." />
      )}
      {menu.data && menu.data.categories.length > 0 && (
        <MenuBrowser menu={menu.data} currency={currency} cart={cart} onCartChange={updateCart} />
      )}

      {/* Cart bar: above the phone tab bar, always in thumb reach. */}
      {items > 0 && <div aria-hidden className="h-20" />}
      {items > 0 && table && (
        <div className="fixed inset-x-0 bottom-[calc(4rem+env(safe-area-inset-bottom))] z-30 px-4 pb-3 sm:bottom-0 sm:pb-6">
          <button
            type="button"
            onClick={() => setReviewing(true)}
            className="mx-auto flex h-14 w-full max-w-xl items-center justify-between gap-3 rounded-2xl bg-primary px-5 text-primary-foreground shadow-soft transition active:scale-[0.99]"
          >
            <span className="flex items-center gap-2 font-semibold">
              <ShoppingBag className="size-5" aria-hidden />
              {items} item{items === 1 ? "" : "s"}
              {shortCount > 0 && (
                <span className="rounded-full bg-white/20 px-2 py-0.5 text-xs">{shortCount} to fix</span>
              )}
            </span>
            <span className="font-bold tabular-nums">{formatMinor(totalMinor, currency)} · Review</span>
          </button>
        </div>
      )}

      {table && (
        <ReviewSheet
          open={reviewing}
          onOpenChange={setReviewing}
          cart={cart}
          onCart={(next) => {
            updateCart(next);
            setRejected((prev) => new Map([...prev].filter(([id]) => next.some((l) => l.menuItemId === id))));
          }}
          limits={limits}
          currency={currency}
          table={table}
          sending={send.isPending}
          onSend={submit}
        />
      )}
    </div>
  );
}
