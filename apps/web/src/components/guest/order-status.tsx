"use client";

import { OrderSource, OrderStatus, REJECTION_REASON_LABELS, type GuestOrder } from "@snapdine/types";
import { Button, EmptyState, ErrorState, Skeleton, cn } from "@snapdine/ui";
import {
  BellRing,
  Check,
  ChefHat,
  CircleX,
  ClipboardCheck,
  CookingPot,
  HandPlatter,
  ReceiptText,
  ShoppingBag,
  Star,
  type LucideIcon,
} from "lucide-react";
import Link from "next/link";
import { useEffect, useRef } from "react";
import { errorMessage } from "@/lib/api-client";
import { useGuest } from "@/lib/guest/guest-context";
import { useGuestOrders, useReviewState } from "@/lib/guest/use-guest-api";
import { formatMinor, toMinor } from "@/lib/money";
import { CountdownRing } from "./countdown-ring";

export const STEPS: Array<{ label: string; icon: LucideIcon }> = [
  { label: "Placed", icon: ClipboardCheck },
  { label: "Accepted", icon: Check },
  { label: "Preparing", icon: CookingPot },
  { label: "Ready", icon: BellRing },
  { label: "Served", icon: HandPlatter },
];

/** Which step of the timeline an order is on (-1 = rejected). */
export function stepOf(status: OrderStatus): number {
  switch (status) {
    case OrderStatus.PLACED:
      return 0;
    case OrderStatus.ACCEPTED:
      return 1;
    case OrderStatus.PREPARING:
      return 2;
    case OrderStatus.READY:
      return 3;
    case OrderStatus.SERVED:
    case OrderStatus.BILLED:
      return 4;
    default:
      return -1;
  }
}

function Timeline({ status }: { status: OrderStatus }) {
  const current = stepOf(status);
  return (
    <ol className="grid grid-cols-5 gap-1" aria-label="Order progress">
      {STEPS.map(({ label, icon: Icon }, index) => {
        const done = index < current;
        const now = index === current;
        return (
          <li key={label} className="flex flex-col items-center gap-1.5 text-center" aria-current={now ? "step" : undefined}>
            <span
              className={cn(
                "grid size-9 place-items-center rounded-full border-2 transition-colors",
                done && "border-primary bg-primary text-primary-foreground",
                now && "border-primary bg-primary/10 text-primary motion-safe:animate-pulse",
                !done && !now && "border-muted text-muted-foreground",
              )}
            >
              {done ? <Check className="size-4" aria-hidden /> : <Icon className="size-4" aria-hidden />}
            </span>
            <span className={cn("text-[11px] font-semibold", now ? "text-foreground" : "text-muted-foreground")}>
              {label}
              <span className="sr-only">{done ? " — done" : now ? " — now" : ""}</span>
            </span>
          </li>
        );
      })}
    </ol>
  );
}

function Headline({ order }: { order: GuestOrder }) {
  switch (order.status) {
    case OrderStatus.PLACED:
      return <>Sent to the kitchen</>;
    case OrderStatus.ACCEPTED:
    case OrderStatus.PREPARING:
      return <>Your food is being prepared</>;
    case OrderStatus.READY:
      return <>Ready! It’s on its way to you</>;
    case OrderStatus.SERVED:
    case OrderStatus.BILLED:
      return <>Served — enjoy your meal</>;
    default:
      return <>This order couldn’t be made</>;
  }
}

function whoOrdered(order: GuestOrder) {
  if (order.source === OrderSource.WAITER_MANUAL) return "Added by staff";
  return order.mine ? "From your phone" : "From another phone at your table";
}

function OrderCard({ order, offset, featured }: { order: GuestOrder; offset: number; featured: boolean }) {
  const { base } = useGuest();
  const cooking = order.status === OrderStatus.PREPARING || order.status === OrderStatus.ACCEPTED;
  const ready = order.status === OrderStatus.READY;
  const rejected = order.status === OrderStatus.CANCELLED;

  return (
    <article
      aria-label={`Order ${order.code}`}
      className={cn(
        "space-y-5 rounded-3xl border bg-card p-5 shadow-sm",
        ready && "border-tone-success bg-tone-success-subtle",
        rejected && "border-dashed",
      )}
    >
      <header className="flex items-start justify-between gap-3">
        <div>
          <h2 className={cn("font-bold leading-tight", featured ? "text-xl" : "text-lg")}>
            <Headline order={order} />
          </h2>
          <p className="text-sm text-muted-foreground">
            #{order.code} · {whoOrdered(order)}
          </p>
        </div>
        {ready && <BellRing className="size-7 shrink-0 text-tone-success motion-safe:animate-bounce" aria-hidden />}
        {rejected && <CircleX className="size-7 shrink-0 text-muted-foreground" aria-hidden />}
      </header>

      {cooking && order.estimatedReadyAt && featured && (
        <CountdownRing
          estimatedReadyAt={order.estimatedReadyAt}
          acceptedAt={order.acceptedAt}
          cookMinutes={order.cookMinutes}
          offset={offset}
        />
      )}
      {order.status === OrderStatus.PLACED && featured && (
        <p className="flex items-center gap-2 rounded-2xl bg-muted/60 p-4 text-sm">
          <ChefHat className="size-5 shrink-0 text-primary" aria-hidden />
          The kitchen will confirm in a moment and tell you how long it’ll take.
        </p>
      )}

      {rejected ? (
        <div className="space-y-3">
          <p className="text-sm">
            {order.rejectionReason ? REJECTION_REASON_LABELS[order.rejectionReason] : "The kitchen could not take this order"}
            {" — "}sorry about that. You haven’t been charged for it.
          </p>
          <Button asChild variant="outline">
            <Link href={`${base}/menu`}>Order something else</Link>
          </Button>
        </div>
      ) : (
        <Timeline status={order.status} />
      )}

      <ul className="space-y-1 border-t pt-4 text-sm">
        {order.items.map((item) => (
          <li key={item.id} className="flex justify-between gap-3">
            <span>
              <span className="font-semibold tabular-nums">{item.quantity}×</span> {item.name}
              {item.notes && <span className="block text-xs text-muted-foreground">“{item.notes}”</span>}
            </span>
            <span className="tabular-nums text-muted-foreground">{formatMinor(toMinor(item.unitPrice) * item.quantity)}</span>
          </li>
        ))}
      </ul>
    </article>
  );
}

const PRIORITY: Record<string, number> = { READY: 0, PREPARING: 1, ACCEPTED: 1, PLACED: 2, SERVED: 3, BILLED: 3, CANCELLED: 4 };

export function OrderStatusPage() {
  const { base, offset } = useGuest();
  const orders = useGuestOrders();
  const review = useReviewState();

  // A little buzz when food *becomes* ready while watching (not on arrival).
  const seenReady = useRef<Set<string> | null>(null);
  const list = orders.data?.orders ?? [];
  useEffect(() => {
    if (!orders.data) return;
    const ready = orders.data.orders.filter((o) => o.status === OrderStatus.READY).map((o) => o.id);
    if (seenReady.current && ready.some((id) => !seenReady.current!.has(id))) {
      navigator.vibrate?.([200, 100, 200]);
    }
    seenReady.current = new Set(ready);
  }, [orders.data]);

  if (orders.isPending) {
    return (
      <div className="space-y-4">
        <Skeleton className="h-8 w-48" />
        <Skeleton className="h-96 w-full rounded-3xl" />
      </div>
    );
  }
  if (orders.isError) {
    return (
      <ErrorState
        title="Couldn’t load your orders"
        description={errorMessage(orders.error)}
        action={<Button onClick={() => orders.refetch()}>Try again</Button>}
      />
    );
  }
  if (!list.length) {
    return (
      <EmptyState
        icon={<ShoppingBag />}
        title="No orders yet"
        description="Once you place an order, you can follow it here live — right down to the minute."
        action={
          <Button asChild>
            <Link href={`${base}/menu`}>Browse the menu</Link>
          </Button>
        }
      />
    );
  }

  const sorted = [...list].sort(
    (a, b) => PRIORITY[a.status]! - PRIORITY[b.status]! || Date.parse(b.createdAt) - Date.parse(a.createdAt),
  );
  const anyServed = list.some((o) => o.status === OrderStatus.SERVED || o.status === OrderStatus.BILLED);

  return (
    <div className="space-y-5">
      <h1 className="text-2xl font-bold tracking-tight">Your orders</h1>
      <div className="space-y-4" aria-live="polite">
        {sorted.map((order, index) => (
          <OrderCard key={order.id} order={order} offset={offset} featured={index === 0 || order.status === OrderStatus.READY} />
        ))}
      </div>

      {anyServed && review.data && review.data.reviewable && !review.data.submitted && (
        <Link
          href={`${base}/review`}
          className="flex items-center gap-4 rounded-2xl border bg-card p-4 transition hover:bg-accent"
        >
          <span className="grid size-11 place-items-center rounded-xl bg-amber-100 text-amber-600 dark:bg-amber-900/40">
            <Star className="size-6 fill-current" aria-hidden />
          </span>
          <span className="flex-1">
            <span className="block font-semibold">How was everything?</span>
            <span className="block text-sm text-muted-foreground">Rate your meal — it takes 10 seconds.</span>
          </span>
        </Link>
      )}

      <div className="grid grid-cols-2 gap-3">
        <Button asChild variant="outline" size="lg" className="h-12">
          <Link href={`${base}/menu`}>Order more</Link>
        </Button>
        <Button asChild size="lg" className="h-12">
          <Link href={`${base}/checkout`}>
            <ReceiptText /> View bill
          </Link>
        </Button>
      </div>
    </div>
  );
}
