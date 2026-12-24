"use client";

import { ORDER_NOTE_MAX } from "@snapdine/types";
import { Button, EmptyState, Input, cn, toast } from "@snapdine/ui";
import { ArrowLeft, ChefHat, Minus, Plus, ShoppingBag, Trash2, TriangleAlert } from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useState } from "react";
import { errorMessage } from "@/lib/api-client";
import { useGuest } from "@/lib/guest/guest-context";
import { usePlaceOrder } from "@/lib/guest/use-guest-api";
import {
  capDishQuantity,
  cartTotals,
  quantityOf,
  removeLine,
  setLineQuantity,
  setNotes,
  toOrderItems,
} from "@/lib/menu/cart";
import { overLimit, stockLimitMessage, stockLimitsFrom, stockLimitsToast, type StockLimits } from "@/lib/menu/stock-errors";
import { formatMinor, toMinor } from "@/lib/money";
import { markOrderedOnce } from "./install-prompt";

export function GuestCart() {
  const { cart, setCart, base } = useGuest();
  const router = useRouter();
  const place = usePlaceOrder();
  // Dishes the kitchen can't make as many of as asked (409 from placement).
  const [limits, setLimits] = useState<StockLimits>(new Map());
  const [online, setOnline] = useState(true);
  useEffect(() => {
    const sync = () => setOnline(navigator.onLine);
    sync();
    window.addEventListener("online", sync);
    window.addEventListener("offline", sync);
    return () => {
      window.removeEventListener("online", sync);
      window.removeEventListener("offline", sync);
    };
  }, []);

  const { items, totalMinor } = cartTotals(cart);
  const blocked = cart.some((l) => overLimit(limits, l.menuItemId, quantityOf(cart, l.menuItemId)));

  const submit = () =>
    place.mutate(toOrderItems(cart), {
      onSuccess: () => {
        setCart([]);
        markOrderedOnce();
        navigator.vibrate?.([30, 40, 30]);
        toast.success("Order sent to the kitchen!", { description: "Follow it live on the next screen." });
        router.push(`${base}/status`);
      },
      onError: (error) => {
        const short = stockLimitsFrom(error);
        if (short) {
          setLimits(short);
          const copy = stockLimitsToast(short);
          toast.error(copy.title, { description: copy.description });
          return;
        }
        toast.error("Couldn’t place your order", { description: errorMessage(error) });
      },
    });

  return (
    <div className="space-y-5">
      <header className="flex items-center gap-3">
        <Link
          href={`${base}/menu`}
          aria-label="Back to the menu"
          className="grid size-10 shrink-0 place-items-center rounded-full border hover:bg-accent"
        >
          <ArrowLeft className="size-5" />
        </Link>
        <h1 className="text-2xl font-bold tracking-tight">Your cart</h1>
      </header>

      {cart.length === 0 ? (
        <EmptyState
          icon={<ShoppingBag />}
          title="Your cart is empty"
          description="Add a few dishes from the menu — they’ll go to the kitchen when you place your order."
          action={
            <Button asChild>
              <Link href={`${base}/menu`}>Browse the menu</Link>
            </Button>
          }
        />
      ) : (
        <>
          <ul className="divide-y overflow-hidden rounded-2xl border bg-card">
            {cart.map((line) => {
              const available = limits.get(line.menuItemId);
              const short = overLimit(limits, line.menuItemId, quantityOf(cart, line.menuItemId));
              const gone = short && available === 0;
              return (
                <li key={line.key} className={cn("space-y-3 p-4", short && (gone ? "bg-tone-danger-subtle" : "bg-tone-warning-subtle"))}>
                  <div className="flex items-start gap-3">
                    <div className="min-w-0 flex-1">
                      <p className={cn("font-semibold", gone && "line-through")}>{line.name}</p>
                      {short ? (
                        <p
                          className={cn(
                            "mt-0.5 flex items-center gap-1 text-sm font-semibold",
                            gone ? "text-tone-danger-foreground" : "text-tone-warning-foreground",
                          )}
                        >
                          <TriangleAlert className="size-4" aria-hidden /> {stockLimitMessage(available ?? 0)}
                        </p>
                      ) : (
                        <p className="text-sm tabular-nums text-muted-foreground">
                          {formatMinor(toMinor(line.price) * line.quantity)}
                        </p>
                      )}
                    </div>
                    {gone ? (
                      <Button
                        variant="outline"
                        size="icon"
                        className="size-10"
                        aria-label={`Remove ${line.name}`}
                        onClick={() => setCart(removeLine(cart, line.key))}
                      >
                        <Trash2 />
                      </Button>
                    ) : short ? (
                      <Button
                        variant="outline"
                        className="h-10"
                        onClick={() => setCart(capDishQuantity(cart, line.menuItemId, available ?? 0))}
                      >
                        Set to {available}
                      </Button>
                    ) : (
                      <div className="inline-flex h-10 items-center rounded-full border-2" role="group" aria-label={`${line.name} quantity`}>
                        <button
                          type="button"
                          className="grid size-9 place-items-center"
                          aria-label={line.quantity === 1 ? `Remove ${line.name}` : `One less ${line.name}`}
                          onClick={() => setCart(setLineQuantity(cart, line.key, line.quantity - 1))}
                        >
                          {line.quantity === 1 ? <Trash2 className="size-4" /> : <Minus className="size-4" />}
                        </button>
                        <span className="min-w-[1.5rem] text-center font-bold tabular-nums">{line.quantity}</span>
                        <button
                          type="button"
                          className="grid size-9 place-items-center disabled:opacity-40"
                          aria-label={`One more ${line.name}`}
                          disabled={available !== undefined && quantityOf(cart, line.menuItemId) >= available}
                          onClick={() => setCart(setLineQuantity(cart, line.key, line.quantity + 1))}
                        >
                          <Plus className="size-4" />
                        </button>
                      </div>
                    )}
                  </div>
                  {!gone && (
                    <Input
                      aria-label={`Note for ${line.name}`}
                      placeholder="Add a note (e.g. less spicy)"
                      value={line.notes}
                      maxLength={ORDER_NOTE_MAX}
                      onChange={(e) => setCart(setNotes(cart, line.key, e.target.value))}
                      className="h-10"
                    />
                  )}
                </li>
              );
            })}
          </ul>

          <Link href={`${base}/menu`} className="inline-flex items-center gap-1 text-sm font-semibold text-primary">
            <Plus className="size-4" aria-hidden /> Add more dishes
          </Link>

          <div className="space-y-1 rounded-2xl bg-muted/60 p-4">
            <div className="flex items-baseline justify-between">
              <span className="font-semibold">
                {items} item{items === 1 ? "" : "s"}
              </span>
              <span className="text-2xl font-black tabular-nums">{formatMinor(totalMinor)}</span>
            </div>
            <p className="text-sm text-muted-foreground">
              Goes straight to the kitchen. Taxes are added on your bill — pay whenever you’re ready.
            </p>
          </div>

          <div className="fixed inset-x-0 bottom-[calc(4rem+env(safe-area-inset-bottom))] z-30 px-4 pb-3">
            <Button
              size="lg"
              className="mx-auto flex h-14 w-full max-w-xl text-base shadow-lg"
              disabled={blocked || !online}
              loading={place.isPending}
              onClick={submit}
            >
              {!place.isPending && <ChefHat />}
              {online ? `Place order · ${formatMinor(totalMinor)}` : "You’re offline"}
            </Button>
          </div>
        </>
      )}
    </div>
  );
}
