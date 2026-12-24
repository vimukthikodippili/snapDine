"use client";

import { ErrorCode, SOCKET_EVENTS, SOCKET_EXCEPTION_EVENT, type ApiErrorBody, type BoardSnapshot, type BoardTokenEvent } from "@snapdine/types";
import { cn } from "@snapdine/ui";
import { BellRing, ChefHat, Maximize, Volume2, VolumeX, WifiOff } from "lucide-react";
import { useCallback, useEffect, useRef, useState } from "react";
import { API_BASE_URL } from "@/lib/api-client";
import { applyBoardEvent, fromSnapshot, type BoardState } from "@/lib/pos/board";
import { createDisplaySocket } from "@/lib/socket-client";

type Phase = "loading" | "live" | "invalid";
const SAFETY_REFRESH_MS = 60_000;
const HIGHLIGHT_MS = 8_000;

export function BoardScreen({ displayToken }: { displayToken: string }) {
  const [phase, setPhase] = useState<Phase>("loading");
  const [name, setName] = useState("");
  const [board, setBoard] = useState<BoardState>({ preparing: [], ready: [] });
  const [online, setOnline] = useState(true);
  const [fresh, setFresh] = useState<number[]>([]);
  const sound = useChime();
  useWakeLock(phase === "live");

  const load = useCallback(async () => {
    try {
      const res = await fetch(`${API_BASE_URL}/public/board/${encodeURIComponent(displayToken)}`, { cache: "no-store" });
      if (res.status === 404) return setPhase("invalid");
      if (!res.ok) return;
      const snap = (await res.json()) as BoardSnapshot;
      setName(snap.restaurantName);
      setBoard(fromSnapshot(snap));
      setPhase("live");
    } catch {
      // Network blip: the socket banner says so; keep what's on screen.
    }
  }, [displayToken]);

  useEffect(() => {
    void load();
    const timer = setInterval(() => void load(), SAFETY_REFRESH_MS);
    return () => clearInterval(timer);
  }, [load]);

  const play = sound.play;
  useEffect(() => {
    const socket = createDisplaySocket(displayToken);
    const invalid = (body?: Partial<ApiErrorBody>) => {
      if (body?.code === ErrorCode.AUTH_TOKEN_INVALID) {
        setPhase("invalid");
        socket.disconnect();
      }
    };
    socket.on("connect", () => {
      setOnline(true);
      // Catch up on anything missed while disconnected.
      void load();
    });
    socket.on("disconnect", () => setOnline(false));
    socket.on("connect_error", (err: Error & { data?: ApiErrorBody }) => {
      setOnline(false);
      invalid(err.data);
    });
    socket.on(SOCKET_EXCEPTION_EVENT, invalid);
    socket.on(SOCKET_EVENTS.BOARD_TOKEN, (e: BoardTokenEvent) => {
      setBoard((current) => {
        const next = applyBoardEvent(current, e);
        if (next.becameReady) {
          play();
          setFresh((f) => [...f, e.token]);
          setTimeout(() => setFresh((f) => f.filter((t) => t !== e.token)), HIGHLIGHT_MS);
        }
        return next.state;
      });
    });
    socket.connect();
    return () => {
      socket.removeAllListeners();
      socket.disconnect();
    };
  }, [displayToken, load, play]);

  if (phase === "invalid") {
    return (
      <main className="flex min-h-dvh flex-col items-center justify-center gap-3 bg-zinc-950 p-8 text-center text-zinc-100">
        <ChefHat className="size-12 text-zinc-500" aria-hidden />
        <h1 className="text-3xl font-bold">This screen link has changed</h1>
        <p className="max-w-md text-lg text-zinc-400">
          Open the current link from SnapDine → Business &amp; POS → Pickup token screen.
        </p>
      </main>
    );
  }

  return (
    <main className="flex min-h-dvh flex-col bg-zinc-950 text-zinc-100" aria-busy={phase === "loading"}>
      <header className="flex items-center justify-between gap-4 px-8 py-5">
        <h1 className="truncate text-2xl font-bold tracking-tight lg:text-3xl">{name || "Order pickup"}</h1>
        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={sound.toggle}
            className="flex items-center gap-2 rounded-full bg-zinc-800 px-4 py-2 text-sm font-semibold hover:bg-zinc-700"
            aria-pressed={sound.enabled}
          >
            {sound.enabled ? <Volume2 className="size-4" aria-hidden /> : <VolumeX className="size-4" aria-hidden />}
            {sound.enabled ? "Sound on" : "Tap for sound"}
          </button>
          <button
            type="button"
            onClick={() => void document.documentElement.requestFullscreen?.().catch(() => undefined)}
            className="rounded-full bg-zinc-800 p-2.5 hover:bg-zinc-700"
            aria-label="Full screen"
          >
            <Maximize className="size-4" aria-hidden />
          </button>
        </div>
      </header>

      {!online && phase === "live" && (
        <div className="mx-8 flex items-center gap-2 rounded-xl bg-amber-500/15 px-4 py-2 text-amber-200" role="status">
          <WifiOff className="size-4" aria-hidden /> Reconnecting… numbers may be a moment behind.
        </div>
      )}

      <div className="grid flex-1 gap-6 p-8 md:grid-cols-2">
        <Column title="Preparing" tokens={board.preparing} tone="prep" />
        <Column title="Ready to collect" tokens={board.ready} tone="ready" fresh={fresh} />
      </div>
    </main>
  );
}

function Column({
  title,
  tokens,
  tone,
  fresh = [],
}: {
  title: string;
  tokens: number[];
  tone: "prep" | "ready";
  fresh?: number[];
}) {
  const ready = tone === "ready";
  return (
    <section
      aria-label={title}
      aria-live={ready ? "polite" : "off"}
      className={cn("flex flex-col rounded-3xl p-6", ready ? "bg-emerald-500/10 ring-1 ring-emerald-400/30" : "bg-zinc-900")}
    >
      <h2 className={cn("mb-5 flex items-center gap-2 text-xl font-bold uppercase tracking-widest", ready ? "text-emerald-300" : "text-zinc-400")}>
        {ready ? <BellRing className="size-6" aria-hidden /> : <ChefHat className="size-6" aria-hidden />}
        {title}
      </h2>
      {tokens.length ? (
        <ul className="flex flex-wrap content-start gap-4">
          {tokens.map((t) => (
            <li
              key={t}
              className={cn(
                "min-w-[5ch] rounded-2xl px-5 py-3 text-center font-black tabular-nums leading-none transition",
                ready ? "bg-emerald-400 text-6xl text-emerald-950 lg:text-8xl" : "bg-zinc-800 text-5xl text-zinc-200 lg:text-6xl",
                fresh.includes(t) && "animate-pulse ring-4 ring-white",
              )}
            >
              {t}
            </li>
          ))}
        </ul>
      ) : (
        <p className="m-auto text-lg text-zinc-500">{ready ? "Nothing waiting" : "No orders in progress"}</p>
      )}
    </section>
  );
}

/** A soft two-note chime. Browsers allow audio only after a tap, hence the button. */
function useChime() {
  const ctx = useRef<AudioContext | null>(null);
  const [enabled, setEnabled] = useState(false);
  const enabledRef = useRef(false);
  const toggle = useCallback(() => {
    if (enabledRef.current) {
      enabledRef.current = false;
      return setEnabled(false);
    }
    try {
      ctx.current ??= new AudioContext();
      void ctx.current.resume();
      enabledRef.current = true;
      setEnabled(true);
    } catch {
      setEnabled(false);
    }
  }, []);
  // Stable identity (reads a ref) so the socket isn't rebuilt on toggle.
  const play = useCallback(() => {
    const audio = ctx.current;
    if (!enabledRef.current || !audio) return;
    const start = audio.currentTime;
    [660, 990].forEach((freq, i) => {
      const osc = audio.createOscillator();
      const gain = audio.createGain();
      osc.frequency.value = freq;
      gain.gain.setValueAtTime(0.0001, start + i * 0.22);
      gain.gain.exponentialRampToValueAtTime(0.3, start + i * 0.22 + 0.03);
      gain.gain.exponentialRampToValueAtTime(0.0001, start + i * 0.22 + 0.7);
      osc.connect(gain).connect(audio.destination);
      osc.start(start + i * 0.22);
      osc.stop(start + i * 0.22 + 0.75);
    });
  }, []);
  return { enabled, toggle, play };
}

/** Keeps the wall screen awake; re-taken when the tab becomes visible again. */
function useWakeLock(wanted: boolean) {
  useEffect(() => {
    if (!wanted || typeof navigator === "undefined" || !("wakeLock" in navigator)) return;
    let lock: WakeLockSentinel | null = null;
    let disposed = false;
    const acquire = async () => {
      try {
        lock = await navigator.wakeLock.request("screen");
        if (disposed) void lock.release();
      } catch {
        // Not allowed (battery saver, no gesture yet) — the screen may dim.
      }
    };
    const onVisible = () => document.visibilityState === "visible" && void acquire();
    void acquire();
    document.addEventListener("visibilitychange", onVisible);
    return () => {
      disposed = true;
      document.removeEventListener("visibilitychange", onVisible);
      void lock?.release();
    };
  }, [wanted]);
}
