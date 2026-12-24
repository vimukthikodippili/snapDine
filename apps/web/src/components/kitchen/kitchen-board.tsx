"use client";

import { OrderStatus, type KitchenTicket, type KitchenTicketItem } from "@snapdine/types";
import { Button, ConfirmDialog, EmptyState, ErrorState, Skeleton, cn, toast } from "@snapdine/ui";
import { BellRing, CookingPot, Flame, Inbox, Maximize, Minimize, Sun, Volume2, VolumeX, WifiOff, type LucideIcon } from "lucide-react";
import { useRouter } from "next/navigation";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { errorMessage } from "@/lib/api-client";
import { sortTickets, useSecondTicker } from "@/lib/kitchen/kitchen-time";
import { useEightySix, useKitchenActions, useKitchenQueue } from "@/lib/kitchen/use-kitchen-queue";
import { useRealtime } from "@/lib/realtime/realtime-provider";
import { KitchenStockStrip } from "./kitchen-stock-strip";
import { RejectSheet, type RejectInput } from "./reject-sheet";
import { Ticket, type TicketActions } from "./ticket";

type ColumnKey = "new" | "cooking" | "ready";

export const COLUMNS: Array<{ key: ColumnKey; title: string; empty: string; icon: LucideIcon; statuses: OrderStatus[] }> = [
  { key: "new", title: "New", empty: "No new orders", icon: Inbox, statuses: [OrderStatus.PLACED] },
  {
    key: "cooking",
    title: "Cooking",
    empty: "Nothing on the stove",
    icon: Flame,
    statuses: [OrderStatus.ACCEPTED, OrderStatus.PREPARING],
  },
  { key: "ready", title: "Ready", empty: "Nothing waiting for pickup", icon: BellRing, statuses: [OrderStatus.READY] },
];

// --- Tablet conveniences -------------------------------------------------------------

/** A short two-note chime, synthesised so there's no asset to load. */
function useChime() {
  const ctx = useRef<AudioContext | null>(null);
  const [enabled, setEnabled] = useState(false);

  const toggle = useCallback(() => {
    if (enabled) {
      setEnabled(false);
      return;
    }
    // Browsers only allow audio after a tap, so the context is created here.
    try {
      ctx.current ??= new AudioContext();
      void ctx.current.resume();
      setEnabled(true);
    } catch {
      setEnabled(false);
    }
  }, [enabled]);

  const play = useCallback(() => {
    const audio = ctx.current;
    if (!enabled || !audio) return;
    const start = audio.currentTime;
    [880, 1320].forEach((freq, i) => {
      const osc = audio.createOscillator();
      const gain = audio.createGain();
      osc.frequency.value = freq;
      gain.gain.setValueAtTime(0.0001, start + i * 0.18);
      gain.gain.exponentialRampToValueAtTime(0.35, start + i * 0.18 + 0.02);
      gain.gain.exponentialRampToValueAtTime(0.0001, start + i * 0.18 + 0.5);
      osc.connect(gain).connect(audio.destination);
      osc.start(start + i * 0.18);
      osc.stop(start + i * 0.18 + 0.55);
    });
  }, [enabled]);

  return { enabled, toggle, play };
}

/** Keeps the tablet from dimming mid-service (Screen Wake Lock API). */
function useWakeLock() {
  const supported = typeof navigator !== "undefined" && "wakeLock" in navigator;
  const [wanted, setWanted] = useState(false);
  const [active, setActive] = useState(false);

  useEffect(() => {
    if (!wanted || !supported) return;
    let lock: WakeLockSentinel | null = null;
    let disposed = false;
    const acquire = async () => {
      try {
        lock = await navigator.wakeLock.request("screen");
        if (disposed) return void lock.release();
        setActive(true);
        lock.addEventListener("release", () => setActive(false));
      } catch {
        setActive(false);
      }
    };
    // The lock is dropped whenever the tab is hidden; take it again on return.
    const onVisible = () => document.visibilityState === "visible" && void acquire();
    void acquire();
    document.addEventListener("visibilitychange", onVisible);
    return () => {
      disposed = true;
      document.removeEventListener("visibilitychange", onVisible);
      void lock?.release();
      setActive(false);
    };
  }, [wanted, supported]);

  return { supported, active, toggle: () => setWanted((w) => !w) };
}

function useFullscreen() {
  const [on, setOn] = useState(false);
  useEffect(() => {
    const sync = () => setOn(!!document.fullscreenElement);
    document.addEventListener("fullscreenchange", sync);
    return () => document.removeEventListener("fullscreenchange", sync);
  }, []);
  const toggle = () => {
    if (document.fullscreenElement) void document.exitFullscreen();
    else void document.documentElement.requestFullscreen?.().catch(() => undefined);
  };
  return { on, toggle };
}

function ToolbarToggle({
  on,
  onClick,
  icon: Icon,
  offIcon: OffIcon = Icon,
  label,
}: {
  on: boolean;
  onClick: () => void;
  icon: LucideIcon;
  offIcon?: LucideIcon;
  label: string;
}) {
  const Shown = on ? Icon : OffIcon;
  return (
    <Button
      variant={on ? "default" : "outline"}
      size="lg"
      className="h-12 px-4"
      aria-pressed={on}
      onClick={onClick}
    >
      <Shown /> <span className="hidden sm:inline">{label}</span>
    </Button>
  );
}

// --- Board --------------------------------------------------------------------------

export function KitchenBoard() {
  const chime = useChime();
  const wake = useWakeLock();
  const fullscreen = useFullscreen();
  const { status: connection } = useRealtime();
  const router = useRouter();
  const { queue, tickets, offset, fresh } = useKitchenQueue({
    onNewTicket: chime.play,
    // Stock for a cancelled order is put back automatically; if the food was
    // already made, the cooks can book it as waste instead in one tap.
    onCancelledWhileCooking: (ticket) =>
      toast(`Order ${ticket.code} was cancelled`, {
        description: "Its ingredients were put back in stock. Already cooked? Log it as waste instead.",
        duration: 15_000,
        action: {
          label: "Log as waste",
          onClick: () => router.push(`/kitchen/stock?order=${ticket.id}&code=${encodeURIComponent(ticket.code)}`),
        },
      }),
  });
  const { accept, reject, extend, setStatus } = useKitchenActions();
  const eightySix = useEightySix();
  const now = useSecondTicker();
  const serverNow = now + offset;

  const [tab, setTab] = useState<ColumnKey>("new");
  const [rejecting, setRejecting] = useState<KitchenTicket | null>(null);
  const [toEightySix, setToEightySix] = useState<KitchenTicketItem | null>(null);

  const columns = useMemo(
    () =>
      COLUMNS.map((column) => ({
        ...column,
        tickets: sortTickets(
          tickets.filter((t) => column.statuses.includes(t.status)),
          serverNow,
        ),
      })),
    [tickets, serverNow],
  );

  const pendingIds = new Set(
    [accept, reject, extend, setStatus].flatMap((m) => (m.isPending && m.variables ? [m.variables.ticket.id] : [])),
  );

  const actions: TicketActions = {
    onAccept: (ticket, cookMinutes) => accept.mutate({ ticket, cookMinutes }),
    onReject: setRejecting,
    onExtend: (ticket, minutes) => extend.mutate({ ticket, minutes }),
    onReady: (ticket) => setStatus.mutate({ ticket, status: OrderStatus.READY }),
    onRecall: (ticket) => setStatus.mutate({ ticket, status: OrderStatus.PREPARING }),
    on86: setToEightySix,
  };

  const confirmReject = (input: RejectInput) => {
    if (!rejecting) return;
    reject.mutate({ ticket: rejecting, ...input }, { onSuccess: () => setRejecting(null) });
  };

  const clock = new Date(serverNow).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" });

  return (
    <div className="space-y-4">
      {connection === "offline" && (
        <div
          role="alert"
          className="flex items-center gap-3 rounded-xl bg-tone-danger px-4 py-3 text-base font-bold text-white"
        >
          <WifiOff className="size-6 shrink-0" aria-hidden />
          Offline — new orders won&apos;t appear until this screen reconnects. Reconnecting…
        </div>
      )}

      <KitchenStockStrip />

      <header className="flex flex-wrap items-center gap-x-6 gap-y-3">
        <div className="mr-auto">
          <h1 className="text-3xl font-black tracking-tight">Kitchen</h1>
          <p className="text-base text-muted-foreground" aria-live="polite">
            {columns.map((c) => `${c.tickets.length} ${c.title.toLowerCase()}`).join(" · ")}
          </p>
        </div>
        <p className="text-4xl font-black tabular-nums" aria-label={`Time ${clock}`}>
          {clock}
        </p>
        <div className="flex gap-2">
          <ToolbarToggle on={chime.enabled} onClick={chime.toggle} icon={Volume2} offIcon={VolumeX} label="Sound" />
          {wake.supported && (
            <ToolbarToggle on={wake.active} onClick={wake.toggle} icon={Sun} label="Keep on" />
          )}
          <ToolbarToggle
            on={fullscreen.on}
            onClick={fullscreen.toggle}
            icon={Minimize}
            offIcon={Maximize}
            label="Fullscreen"
          />
        </div>
      </header>

      {/* Portrait tablets & phones: one column at a time. */}
      <div role="tablist" aria-label="Ticket columns" className="grid grid-cols-3 gap-2 lg:hidden">
        {columns.map(({ key, title, icon: Icon, tickets: list }) => (
          <button
            key={key}
            role="tab"
            type="button"
            aria-selected={tab === key}
            aria-controls={`kds-col-${key}`}
            onClick={() => setTab(key)}
            className={cn(
              "flex h-14 items-center justify-center gap-2 rounded-xl border-2 text-base font-bold transition",
              tab === key ? "border-primary bg-primary text-primary-foreground" : "bg-card",
            )}
          >
            <Icon className="size-5" aria-hidden />
            {title}
            <span className="rounded-full bg-background/90 px-2 text-sm text-foreground tabular-nums">{list.length}</span>
          </button>
        ))}
      </div>

      {queue.isPending && (
        <div className="grid gap-4 lg:grid-cols-3">
          {COLUMNS.map((c) => (
            <Skeleton key={c.key} className="h-80 rounded-2xl" />
          ))}
        </div>
      )}
      {queue.isError && (
        <ErrorState
          title="Couldn't load the kitchen queue"
          description={errorMessage(queue.error)}
          action={<Button onClick={() => queue.refetch()}>Try again</Button>}
        />
      )}

      {queue.isSuccess && (
        <div className="grid items-start gap-4 lg:grid-cols-3">
          {columns.map(({ key, title, empty, icon: Icon, tickets: list }) => (
            <section
              key={key}
              id={`kds-col-${key}`}
              aria-label={`${title} — ${list.length}`}
              className={cn("space-y-3 rounded-2xl bg-muted/50 p-3", tab !== key && "hidden lg:block")}
            >
              <h2 className="hidden items-center gap-2 px-1 text-xl font-black lg:flex">
                <Icon className="size-5" aria-hidden /> {title}
                <span className="ml-auto rounded-full bg-background px-2.5 text-base tabular-nums">{list.length}</span>
              </h2>
              {list.length === 0 ? (
                <EmptyState
                  icon={key === "new" ? <CookingPot /> : <Icon />}
                  title={empty}
                  description={key === "new" ? "Orders chime in the moment guests place them." : undefined}
                  className="rounded-xl border border-dashed bg-card"
                />
              ) : (
                <ul className="grid gap-3 sm:grid-cols-2 lg:grid-cols-1">
                  {list.map((ticket) => (
                    <li key={ticket.id}>
                      <Ticket
                        ticket={ticket}
                        offset={offset}
                        fresh={fresh.has(ticket.id)}
                        pending={pendingIds.has(ticket.id)}
                        actions={actions}
                      />
                    </li>
                  ))}
                </ul>
              )}
            </section>
          ))}
        </div>
      )}

      <RejectSheet
        ticket={rejecting}
        onOpenChange={(open) => !open && setRejecting(null)}
        onConfirm={confirmReject}
        pending={reject.isPending}
      />
      <ConfirmDialog
        open={!!toEightySix}
        onOpenChange={(open) => !open && setToEightySix(null)}
        title={`Mark ${toEightySix?.name ?? "this item"} sold out?`}
        description="Guests stop seeing it immediately. Turn it back on from the menu when it's available again."
        confirmLabel="Mark sold out"
        destructive
        loading={eightySix.isPending}
        onConfirm={() =>
          toEightySix &&
          eightySix.mutate(
            { menuItemId: toEightySix.menuItemId, name: toEightySix.name },
            { onSettled: () => setToEightySix(null) },
          )
        }
      />
    </div>
  );
}
