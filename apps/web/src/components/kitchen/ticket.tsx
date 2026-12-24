"use client";

import { COOK_MINUTES_MAX, OrderSource, OrderStatus, type KitchenTicket, type KitchenTicketItem } from "@snapdine/types";
import { Button, cn } from "@snapdine/ui";
import {
  AlertTriangle,
  Ban,
  BellRing,
  Check,
  ChefHat,
  Clock,
  Flame,
  MessageSquareText,
  Plus,
  Undo2,
  type LucideIcon,
} from "lucide-react";
import { useRef, useState } from "react";
import {
  formatClock,
  remainingMs,
  ticketUrgency,
  useSecondTicker,
  type Urgency,
} from "@/lib/kitchen/kitchen-time";
import { CookTimeStepper, clampMinutes, lastCookMinutes, rememberCookMinutes } from "./cook-time-stepper";

// Status colours always travel with an icon and words — never colour alone.
export const URGENCY_STYLE: Record<Urgency, { bar: string; chip: string; icon: LucideIcon }> = {
  ok: {
    bar: "border-t-tone-success",
    chip: "bg-tone-success-subtle text-tone-success-foreground",
    icon: Clock,
  },
  warn: {
    bar: "border-t-tone-warning",
    chip: "bg-tone-warning-subtle text-tone-warning-foreground",
    icon: AlertTriangle,
  },
  late: {
    bar: "border-t-tone-danger",
    chip: "bg-tone-danger text-white motion-safe:animate-pulse",
    icon: Flame,
  },
};

export interface TicketActions {
  onAccept: (ticket: KitchenTicket, cookMinutes: number) => void;
  onReject: (ticket: KitchenTicket) => void;
  onExtend: (ticket: KitchenTicket, minutes: number) => void;
  onReady: (ticket: KitchenTicket) => void;
  onRecall: (ticket: KitchenTicket) => void;
  on86: (item: KitchenTicketItem) => void;
}

/** What the age chip says, per column. */
function timing(ticket: KitchenTicket, serverNow: number): { text: string; srText: string } {
  const since = (iso: string) => formatClock(serverNow - Date.parse(iso));
  switch (ticket.status) {
    case OrderStatus.PLACED:
      return { text: `Waiting ${since(ticket.createdAt)}`, srText: "waiting to be accepted" };
    case OrderStatus.READY:
      return { text: `Ready ${since(ticket.readyAt ?? ticket.statusChangedAt)}`, srText: "waiting for pickup" };
    default: {
      if (!ticket.estimatedReadyAt) return { text: "Cooking", srText: "cooking" };
      const left = Date.parse(ticket.estimatedReadyAt) - serverNow;
      return left >= 0
        ? { text: `${formatClock(left)} left`, srText: "cooking" }
        : { text: `Over by ${formatClock(left)}`, srText: "over the estimate" };
    }
  }
}

function ItemLine({ item, on86 }: { item: KitchenTicketItem; on86: (item: KitchenTicketItem) => void }) {
  // Long-press anywhere on the line also offers the 86 — quicker mid-service.
  const timer = useRef<ReturnType<typeof setTimeout>>();
  const cancel = () => clearTimeout(timer.current);
  const press = item.isAvailable
    ? {
        onPointerDown: () => {
          timer.current = setTimeout(() => on86(item), 650);
        },
        onPointerUp: cancel,
        onPointerLeave: cancel,
        onPointerCancel: cancel,
        onContextMenu: (e: React.MouseEvent) => e.preventDefault(),
      }
    : {};

  return (
    <li className="flex items-start gap-3 py-2.5 select-none" {...press}>
      <span className="min-w-[2.75rem] text-2xl font-black tabular-nums leading-tight">{item.quantity}×</span>
      <div className="min-w-0 flex-1 space-y-1.5">
        <p className={cn("text-lg font-semibold leading-snug", !item.isAvailable && "line-through opacity-70")}>
          {item.name}
        </p>
        {!item.isAvailable && (
          <span className="inline-flex items-center gap-1 rounded bg-tone-danger px-2 py-0.5 text-xs font-bold uppercase tracking-wide text-white">
            <Ban className="size-3.5" aria-hidden /> Sold out
          </span>
        )}
        {item.notes && (
          <p className="flex gap-2 rounded-lg border-2 border-tone-warning bg-tone-warning-subtle px-3 py-2 text-base font-semibold text-tone-warning-foreground">
            <MessageSquareText className="mt-0.5 size-5 shrink-0" aria-hidden />
            <span className="break-words">{item.notes}</span>
          </p>
        )}
      </div>
      {item.isAvailable && (
        <button
          type="button"
          onClick={() => on86(item)}
          aria-label={`Mark ${item.name} sold out`}
          title="Mark sold out (86)"
          className="grid h-11 min-w-11 place-items-center rounded-lg border-2 px-2 text-sm font-black text-muted-foreground transition hover:border-destructive hover:text-destructive active:scale-95"
        >
          86
        </button>
      )}
    </li>
  );
}

export function Ticket({
  ticket,
  offset,
  fresh,
  pending,
  actions,
}: {
  ticket: KitchenTicket;
  /** serverTime − device time. */
  offset: number;
  fresh?: boolean;
  pending?: boolean;
  actions: TicketActions;
}) {
  const now = useSecondTicker();
  const serverNow = now + offset;
  const urgency = ticketUrgency(ticket, serverNow);
  const style = URGENCY_STYLE[urgency];
  const { text, srText } = timing(ticket, serverNow);
  const [accepting, setAccepting] = useState(false);
  const [minutes, setMinutes] = useState(15);
  const cooking = ticket.status === OrderStatus.PREPARING || ticket.status === OrderStatus.ACCEPTED;
  const UrgencyIcon = style.icon;

  const openStepper = () => {
    setMinutes(lastCookMinutes());
    setAccepting(true);
  };
  const startCooking = () => {
    rememberCookMinutes(minutes);
    setAccepting(false);
    actions.onAccept(ticket, minutes);
  };
  const extend = () => {
    const left = ticket.estimatedReadyAt ? remainingMs(ticket.estimatedReadyAt, offset, now) : 0;
    actions.onExtend(ticket, clampMinutes(Math.max(0, Math.ceil(left / 60_000)) + 5));
  };
  const placedAt = new Date(ticket.createdAt).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" });

  return (
    <article
      aria-label={`Table ${ticket.table?.label ?? "unknown"}, order ${ticket.code}, ${srText}`}
      data-status={ticket.status}
      className={cn(
        "flex flex-col overflow-hidden rounded-2xl border-2 border-t-[10px] bg-card shadow-sm transition-shadow",
        style.bar,
        fresh && "ring-4 ring-primary/60 motion-safe:animate-status-flash",
        pending && "opacity-70",
      )}
    >
      <header className="flex items-start justify-between gap-3 px-4 pt-3">
        <div className="min-w-0">
          <p className="text-xs font-bold uppercase tracking-widest text-muted-foreground">Table</p>
          <p className="truncate text-4xl font-black leading-none tabular-nums">{ticket.table?.label ?? "—"}</p>
        </div>
        <div className="text-right">
          <p className="font-mono text-lg font-bold">#{ticket.code}</p>
          {ticket.source === OrderSource.WAITER_MANUAL && (
            <p className="text-xs font-bold uppercase tracking-wide text-muted-foreground">Waiter order</p>
          )}
          <p className="text-sm text-muted-foreground">{placedAt}</p>
        </div>
      </header>

      <div className="px-4 pt-3">
        <p
          className={cn(
            "inline-flex items-center gap-1.5 rounded-full px-3 py-1 text-base font-bold tabular-nums",
            style.chip,
          )}
        >
          <UrgencyIcon className="size-4" aria-hidden />
          <span role="timer">{text}</span>
        </p>
      </div>

      <ul className="flex-1 divide-y px-4 py-1">
        {ticket.items.map((item) => (
          <ItemLine key={item.id} item={item} on86={actions.on86} />
        ))}
      </ul>

      <footer className="space-y-3 border-t bg-muted/40 p-3">
        {ticket.status === OrderStatus.PLACED &&
          (accepting ? (
            <>
              <CookTimeStepper value={minutes} onChange={setMinutes} />
              <div className="flex gap-2">
                <Button variant="outline" size="lg" className="h-14 text-base" onClick={() => setAccepting(false)}>
                  Back
                </Button>
                <Button size="lg" className="h-14 flex-1 text-base" onClick={startCooking} disabled={pending}>
                  <ChefHat /> Start cooking · {minutes} min
                </Button>
              </div>
            </>
          ) : (
            <div className="flex gap-2">
              <Button
                variant="outline"
                size="lg"
                className="h-14 text-base"
                onClick={() => actions.onReject(ticket)}
                disabled={pending}
              >
                <Ban /> Reject
              </Button>
              <Button size="lg" className="h-14 flex-1 text-base" onClick={openStepper} disabled={pending}>
                <Check /> Accept
              </Button>
            </div>
          ))}

        {cooking && (
          <div className="flex gap-2">
            <Button
              variant="outline"
              size="lg"
              className="h-14 text-base"
              onClick={extend}
              disabled={pending || (ticket.cookMinutes ?? 0) >= COOK_MINUTES_MAX}
              aria-label="Add 5 minutes to the estimate"
            >
              <Plus /> 5 min
            </Button>
            <Button
              size="lg"
              className="h-14 flex-1 bg-tone-success text-base text-white hover:bg-tone-success/90"
              onClick={() => actions.onReady(ticket)}
              disabled={pending}
            >
              <BellRing /> Ready
            </Button>
          </div>
        )}

        {ticket.status === OrderStatus.READY && (
          <div className="flex items-center gap-2">
            <p className="flex-1 text-base font-semibold text-tone-success-foreground">Waiting for pickup</p>
            <Button
              variant="outline"
              size="lg"
              className="h-14 text-base"
              onClick={() => actions.onRecall(ticket)}
              disabled={pending}
            >
              <Undo2 /> Recall
            </Button>
          </div>
        )}
      </footer>
    </article>
  );
}
