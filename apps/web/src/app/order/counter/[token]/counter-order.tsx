"use client";

import {
  ErrorCode,
  ORDER_NOTE_MAX,
  type CounterInfo,
  type CounterOrderStatus,
  type CreateCounterOrderRequest,
} from "@snapdine/types";
import {
  Button,
  EmptyState,
  ErrorState,
  Input,
  Label,
  Logo,
  Sheet,
  SheetBody,
  SheetContent,
  SheetDescription,
  SheetHeader,
  SheetTitle,
  Skeleton,
  cn,
  toast,
} from "@snapdine/ui";
import { useMutation, useQuery } from "@tanstack/react-query";
import { BellRing, ChefHat, CircleCheck, Clock, Minus, Plus, ShoppingBag, Store, Trash2, WifiOff } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { MenuBrowser } from "@/components/menu/menu-browser";
import { ApiError, apiFetch, errorMessage } from "@/lib/api-client";
import { cartTotals, removeLine, setLineQuantity, setNotes, toOrderItems, type Cart } from "@/lib/menu/cart";
import type { PublicMenu } from "@/lib/menu/public-menu";
import { stockLimitsFrom, stockLimitsToast } from "@/lib/menu/stock-errors";
import { formatMinor, toMinor } from "@/lib/money";
import { minutesLeft, rememberOrder, rememberedOrder, stepFor, type CounterTone } from "@/lib/pos/counter-order";

const newKey = () =>
  typeof crypto !== "undefined" && "randomUUID" in crypto
    ? crypto.randomUUID()
    : `k${Date.now()}${Math.random().toString(36).slice(2)}`;

export function CounterOrder({ token }: { token: string }) {
  const info = useQuery({
    queryKey: ["counter", token],
    queryFn: () => apiFetch<CounterInfo>(`/public/counter/${encodeURIComponent(token)}`),
    retry: (n, e) => !(e instanceof ApiError && e.status < 500) && n < 2,
  });
  const [statusToken, setStatusToken] = useState<string | null>(null);
  const [restored, setRestored] = useState(false);
  useEffect(() => {
    if (!info.data || restored) return;
    setStatusToken(rememberedOrder(info.data.restaurantId));
    setRestored(true);
  }, [info.data, restored]);

  const track = (o: CounterOrderStatus | null) => {
    if (!info.data) return;
    rememberOrder(info.data.restaurantId, o?.statusToken ?? null);
    setStatusToken(o?.statusToken ?? null);
  };

  return (
    <div className="min-h-dvh bg-muted/30">
      <header className="sticky top-0 z-20 flex h-14 items-center justify-between gap-3 border-b bg-background/95 px-4 backdrop-blur">
        <p className="truncate font-semibold">{info.data?.restaurantName ?? <Logo />}</p>
        <span className="flex items-center gap-1 text-xs font-medium text-muted-foreground">
          <Store className="size-3.5" aria-hidden /> Pay at the counter
        </span>
      </header>
      <main className="mx-auto max-w-2xl px-4 pb-28 pt-4">
        {info.isPending && <Skeleton className="h-96 rounded-2xl" />}
        {info.isError && (
          <ErrorState
            title={info.error instanceof ApiError && info.error.status === 404 ? "This QR code isn’t valid" : "We couldn’t load this page"}
            description={
              info.error instanceof ApiError && info.error.status === 404
                ? "Please order at the counter."
                : "Check your connection and try again."
            }
            action={<Button onClick={() => void info.refetch()}>Try again</Button>}
          />
        )}
        {info.data && restored && statusToken && (
          <OrderStatusView statusToken={statusToken} onStartOver={() => track(null)} onLost={() => track(null)} />
        )}
        {info.data && restored && !statusToken &&
          (info.data.open ? (
            <Ordering token={token} info={info.data} onPlaced={track} />
          ) : (
            <EmptyState icon={<Store />} title="Order at the counter" description={info.data.closedReason ?? undefined} />
          ))}
      </main>
    </div>
  );
}

function Ordering({
  token,
  info,
  onPlaced,
}: {
  token: string;
  info: CounterInfo;
  onPlaced: (o: CounterOrderStatus) => void;
}) {
  const menu = useQuery({
    queryKey: ["public-menu", info.restaurantId],
    queryFn: () => apiFetch<PublicMenu>(`/public/restaurants/${info.restaurantId}/menu`),
    // No live socket here: a gentle refresh keeps sold-out items honest.
    refetchInterval: 60_000,
  });
  const [cart, setCart] = useState<Cart>([]);
  const [reviewing, setReviewing] = useState(false);
  const [name, setName] = useState("");
  // One key per checkout: a double tap or retry makes one order.
  const checkoutKey = useRef(newKey());
  const place = useMutation({
    mutationFn: (body: CreateCounterOrderRequest) =>
      apiFetch<CounterOrderStatus>(`/public/counter/${encodeURIComponent(token)}/orders`, { method: "POST", body }),
  });
  const { items, totalMinor } = cartTotals(cart);
  const currency = info.currency;

  const submit = () =>
    place.mutate(
      { items: toOrderItems(cart), idempotencyKey: checkoutKey.current, customerName: name.trim() || null },
      {
        onSuccess: (o) => {
          navigator.vibrate?.([30, 40, 30]);
          setReviewing(false);
          setCart([]);
          checkoutKey.current = newKey();
          onPlaced(o);
        },
        onError: (error) => {
          const short = stockLimitsFrom(error);
          if (short) {
            // Take sold-out / short items down to what's left, then ask again.
            let next = cart;
            for (const line of cart) {
              const max = short.get(line.menuItemId);
              if (max !== undefined) next = max === 0 ? removeLine(next, line.key) : setLineQuantity(next, line.key, Math.min(line.quantity, max));
            }
            setCart(next);
            checkoutKey.current = newKey();
            const copy = stockLimitsToast(short);
            toast.error(copy.title, { description: copy.description });
            void menu.refetch();
            return;
          }
          if (error instanceof ApiError && error.code === ErrorCode.RESTAURANT_UNAVAILABLE) {
            toast.error(error.message);
            return;
          }
          toast.error(errorMessage(error));
        },
      },
    );

  return (
    <div className="space-y-4">
      <div>
        <h1 className="text-2xl font-bold tracking-tight">What would you like?</h1>
        <p className="text-sm text-muted-foreground">Order here, then pay at the counter with a short code.</p>
      </div>
      {menu.isPending && <Skeleton className="h-96 rounded-2xl" />}
      {menu.isError && !menu.data && (
        <ErrorState
          icon={<WifiOff />}
          title="We couldn’t load the menu"
          description="Check your connection and try again."
          action={<Button onClick={() => void menu.refetch()}>Try again</Button>}
        />
      )}
      {menu.data && (
        <MenuBrowser menu={menu.data} currency={currency} variant="guest" cart={cart} onCartChange={setCart} stickyClassName="top-14" stickyOffset={56} />
      )}

      {items > 0 && (
        <div className="fixed inset-x-0 bottom-0 z-30 border-t bg-background/95 p-3 backdrop-blur">
          <Button size="lg" className="mx-auto flex h-14 w-full max-w-2xl justify-between px-5 text-base" onClick={() => setReviewing(true)}>
            <span className="flex items-center gap-2">
              <ShoppingBag aria-hidden /> Review order · {items}
            </span>
            <span className="tabular-nums">{formatMinor(totalMinor, currency)}</span>
          </Button>
        </div>
      )}

      <Sheet open={reviewing} onOpenChange={setReviewing}>
        <SheetContent>
          <SheetHeader>
            <SheetTitle>Your order</SheetTitle>
            <SheetDescription>You’ll pay at the counter — nothing is charged now.</SheetDescription>
          </SheetHeader>
          <SheetBody className="space-y-4">
            <ul className="divide-y rounded-xl border">
              {cart.map((l) => (
                <li key={l.key} className="space-y-2 p-3">
                  <div className="flex items-center justify-between gap-2">
                    <span className="min-w-0 truncate font-medium">{l.name}</span>
                    <span className="shrink-0 font-semibold tabular-nums">{formatMinor(toMinor(l.price) * l.quantity, currency)}</span>
                  </div>
                  <div className="flex items-center gap-2">
                    <Button size="icon" variant="outline" className="size-9" aria-label={`One less ${l.name}`} onClick={() => setCart(setLineQuantity(cart, l.key, l.quantity - 1))}>
                      {l.quantity === 1 ? <Trash2 aria-hidden /> : <Minus aria-hidden />}
                    </Button>
                    <span className="w-6 text-center font-bold tabular-nums">{l.quantity}</span>
                    <Button size="icon" variant="outline" className="size-9" aria-label={`One more ${l.name}`} onClick={() => setCart(setLineQuantity(cart, l.key, l.quantity + 1))}>
                      <Plus aria-hidden />
                    </Button>
                    <Input
                      value={l.notes}
                      onChange={(e) => setCart(setNotes(cart, l.key, e.target.value))}
                      maxLength={ORDER_NOTE_MAX}
                      placeholder="Note (optional)"
                      aria-label={`Note for ${l.name}`}
                      className="h-9"
                    />
                  </div>
                </li>
              ))}
            </ul>
            <div className="space-y-1.5">
              <Label htmlFor="counter-name">Your name (optional)</Label>
              <Input id="counter-name" value={name} onChange={(e) => setName(e.target.value)} maxLength={40} autoComplete="given-name" placeholder="So we can call you" />
            </div>
            <div className="flex items-center justify-between rounded-xl bg-muted px-4 py-3">
              <span className="font-semibold">Total{info.taxInclusive ? " (incl. tax)" : ""}</span>
              <span className="text-xl font-bold tabular-nums">{formatMinor(totalMinor, currency)}</span>
            </div>
            {!info.taxInclusive && <p className="text-xs text-muted-foreground">Taxes are added at the counter.</p>}
            <Button size="lg" className="h-14 w-full text-base" loading={place.isPending} disabled={!items} onClick={submit}>
              Place order — pay at the counter
            </Button>
            <p className="text-center text-xs text-muted-foreground">Unpaid orders are cancelled after {info.ttlMinutes} minutes.</p>
          </SheetBody>
        </SheetContent>
      </Sheet>
    </div>
  );
}

const TONE: Record<CounterTone, { icon: typeof Clock; ring: string }> = {
  waiting: { icon: Store, ring: "bg-primary/10 text-primary" },
  cooking: { icon: ChefHat, ring: "bg-tone-warning-subtle text-tone-warning-foreground" },
  ready: { icon: BellRing, ring: "bg-tone-success-subtle text-tone-success-foreground" },
  done: { icon: CircleCheck, ring: "bg-tone-success-subtle text-tone-success-foreground" },
  stopped: { icon: Clock, ring: "bg-muted text-muted-foreground" },
};

function OrderStatusView({
  statusToken,
  onStartOver,
  onLost,
}: {
  statusToken: string;
  onStartOver: () => void;
  onLost: () => void;
}) {
  const [receivedAt, setReceivedAt] = useState(() => Date.now());
  const status = useQuery({
    queryKey: ["counter-order", statusToken],
    queryFn: async () => {
      const o = await apiFetch<CounterOrderStatus>(`/public/counter/orders/${encodeURIComponent(statusToken)}`);
      setReceivedAt(Date.now());
      return o;
    },
    refetchInterval: (q) => (q.state.data && !stepFor(q.state.data).live ? false : 5_000),
    retry: (n, e) => !(e instanceof ApiError && e.status === 404) && n < 3,
  });
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), 10_000);
    return () => clearInterval(t);
  }, []);

  const o = status.data;
  const step = o ? stepFor(o) : null;
  const ready = step?.tone === "ready";
  useEffect(() => {
    if (ready) navigator.vibrate?.([200, 100, 200]);
  }, [ready]);

  if (status.isError && status.error instanceof ApiError && status.error.status === 404) {
    return (
      <EmptyState
        icon={<Store />}
        title="We can’t find that order"
        description="If you’ve paid, your receipt is with the cashier."
        action={<Button onClick={onLost}>Order again</Button>}
      />
    );
  }
  if (!o || !step) return <Skeleton className="h-96 rounded-2xl" />;
  const left = o.status === "PENDING_PAYMENT" ? minutesLeft(o.expiresAt, o.serverTime, now, receivedAt) : null;
  const Icon = TONE[step.tone].icon;

  return (
    <div className="space-y-4">
      <section className="flex flex-col items-center gap-3 rounded-3xl bg-background p-6 text-center shadow-sm" aria-live="polite">
        <span className={cn("flex size-14 items-center justify-center rounded-full", TONE[step.tone].ring)}>
          <Icon className="size-7" aria-hidden />
        </span>
        <h1 className="text-2xl font-bold">{step.title}</h1>
        <p className="text-muted-foreground">{step.detail}</p>
        {step.showCode && (
          <div className="w-full rounded-2xl border-2 border-dashed border-primary/40 bg-primary/5 p-5">
            <p className="text-xs font-semibold uppercase tracking-widest text-muted-foreground">Your code</p>
            <p className="font-mono text-6xl font-black tracking-[0.2em] text-foreground" aria-label={`Code ${o.counterCode.split("").join(" ")}`}>
              {o.counterCode}
            </p>
          </div>
        )}
        {o.pickupToken !== null && step.tone !== "stopped" && (
          <p className="text-lg">
            Token <span className="text-3xl font-black tabular-nums">#{o.pickupToken}</span>
          </p>
        )}
        {left !== null && (
          <p className={cn("flex items-center gap-1 text-sm", left <= 3 ? "font-semibold text-tone-warning-foreground" : "text-muted-foreground")}>
            <Clock className="size-4" aria-hidden /> {left > 0 ? `Pay within ${left} min` : "Time’s nearly up — please pay now"}
          </p>
        )}
        {status.isError && (
          <p className="flex items-center gap-1 text-sm text-muted-foreground" role="status">
            <WifiOff className="size-4" aria-hidden /> Reconnecting…
          </p>
        )}
      </section>

      <section className="rounded-2xl bg-background p-4 shadow-sm">
        <h2 className="mb-2 font-semibold">{o.customerName ? `${o.customerName}’s order` : "Your order"}</h2>
        <ul className="divide-y text-sm">
          {o.lines.map((l, i) => (
            <li key={i} className="flex justify-between gap-3 py-2">
              <span>
                {l.quantity}× {l.name}
              </span>
              <span className="tabular-nums">{formatMinor(toMinor(l.lineTotal), o.currency)}</span>
            </li>
          ))}
        </ul>
        <p className="mt-2 flex justify-between border-t pt-2 font-bold">
          <span>Total</span>
          <span className="tabular-nums">{formatMinor(toMinor(o.total), o.currency)}</span>
        </p>
      </section>

      {!step.live && (
        <Button size="lg" className="h-12 w-full" onClick={onStartOver}>
          Order something else
        </Button>
      )}
    </div>
  );
}
