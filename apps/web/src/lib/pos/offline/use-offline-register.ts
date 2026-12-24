"use client";

import type { PosConfig, ReceiptBlockView, ShiftView, SyncResult } from "@snapdine/types";
import { toast } from "@snapdine/ui";
import { useQueryClient } from "@tanstack/react-query";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { ApiError, apiFetch } from "@/lib/api-client";
import { useAuth } from "@/lib/auth/auth-context";
import type { Cart } from "../cart";
import type { TenderRow } from "../tenders";
import { POS_KEY } from "../use-pos";
import { buildLocalSale, type LocalSale } from "./local-sale";
import {
  addBlock,
  allQueued,
  applyResults,
  deferAll,
  discard as discardSale,
  due,
  enqueue,
  refsLeft,
  retry as retrySale,
  takeOfflineRef,
  type QueuedSale,
} from "./outbox";
import { idbKV, type KV } from "./store";

/** Keep this many provisional numbers in hand while online. */
const REFS_LOW_WATER = 20;
const PROBE_MS = 15_000;
const SYNC_TICK_MS = 30_000;

export const isNetworkError = (e: unknown) =>
  e instanceof ApiError && (e.code === "NETWORK_ERROR" || e.code === "TIMEOUT" || e.status >= 500);

const newId = () =>
  typeof crypto !== "undefined" && "randomUUID" in crypto
    ? `off_${crypto.randomUUID()}`
    : `off_${Date.now().toString(36)}${Math.random().toString(36).slice(2)}`;

/**
 * Keeps the register selling when the network drops: tracks connectivity,
 * keeps provisional numbers in hand, queues cash sales locally and replays
 * them through POST /pos/sync when the connection returns.
 */
export function useOfflineRegister({ cfg, shift }: { cfg: PosConfig | undefined; shift: ShiftView | null | undefined }) {
  const { authFetch } = useAuth();
  const queryClient = useQueryClient();
  const kv = useMemo<KV | null>(
    () => (cfg && typeof indexedDB !== "undefined" ? idbKV(cfg.restaurantId) : null),
    [cfg?.restaurantId], // eslint-disable-line react-hooks/exhaustive-deps -- one store per restaurant
  );
  const [online, setOnline] = useState(true);
  const [queue, setQueue] = useState<QueuedSale[]>([]);
  const [syncing, setSyncing] = useState(false);
  const syncingRef = useRef(false);

  const reload = useCallback(async () => {
    if (kv) setQueue(await allQueued(kv).catch(() => []));
  }, [kv]);
  useEffect(() => void reload(), [reload]);

  // The browser's own signal, plus "the API stopped answering" (markOffline).
  useEffect(() => {
    const up = () => setOnline(true);
    const down = () => setOnline(false);
    setOnline(navigator.onLine);
    window.addEventListener("online", up);
    window.addEventListener("offline", down);
    return () => {
      window.removeEventListener("online", up);
      window.removeEventListener("offline", down);
    };
  }, []);
  const markOffline = useCallback(() => setOnline(false), []);
  useEffect(() => {
    if (online) return;
    const t = setInterval(() => {
      if (!navigator.onLine) return;
      apiFetch("/health", { timeoutMs: 5_000 })
        .then(() => setOnline(true))
        .catch(() => undefined);
    }, PROBE_MS);
    return () => clearInterval(t);
  }, [online]);

  // Reserve provisional numbers while we can.
  const registerId = shift?.register.id;
  useEffect(() => {
    if (!kv || !online || !registerId) return;
    let cancelled = false;
    void (async () => {
      if ((await refsLeft(kv, registerId)) >= REFS_LOW_WATER || cancelled) return;
      try {
        await addBlock(kv, await authFetch<ReceiptBlockView>(`/pos/registers/${registerId}/receipt-block`, { method: "POST" }));
      } catch {
        // Try again next time we're online; selling online doesn't need them.
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [kv, online, registerId, authFetch, queue.length]);

  const syncNow = useCallback(async () => {
    if (!kv || syncingRef.current) return;
    syncingRef.current = true;
    setSyncing(true);
    let synced = 0;
    let rejected = 0;
    try {
      for (;;) {
        const batch = await due(kv, Date.now());
        if (!batch.length) break;
        let results: SyncResult[];
        try {
          results = await authFetch<SyncResult[]>("/pos/sync", { method: "POST", body: { sales: batch.map((b) => b.sale) } });
        } catch (error) {
          if (isNetworkError(error)) setOnline(false);
          await deferAll(kv, batch, Date.now());
          break;
        }
        const tally = await applyResults(kv, results, Date.now());
        synced += tally.synced;
        rejected += tally.rejected;
        if (tally.retrying) break;
      }
    } finally {
      syncingRef.current = false;
      setSyncing(false);
      await reload();
      if (synced || rejected) void queryClient.invalidateQueries({ queryKey: POS_KEY });
      if (synced) toast.success(`${synced} offline sale${synced === 1 ? "" : "s"} synced`, { description: "Official receipt numbers assigned." });
      if (rejected) toast.error(`${rejected} offline sale${rejected === 1 ? "" : "s"} need attention`, { description: "Open the offline queue to see why." });
    }
  }, [kv, authFetch, reload, queryClient]);

  const waiting = queue.filter((q) => q.state === "queued").length;
  useEffect(() => {
    if (!online || !waiting) return;
    void syncNow();
    const t = setInterval(() => void syncNow(), SYNC_TICK_MS);
    return () => clearInterval(t);
  }, [online, waiting, syncNow]);

  /** Records a cash sale locally (no network). Throws a message for the cashier. */
  const recordSale = useCallback(
    async (cart: Cart, rows: TenderRow[]): Promise<LocalSale> => {
      if (!kv || !cfg || !shift) throw new Error("Offline selling isn’t available on this device.");
      const offlineRef = await takeOfflineRef(kv, shift.register.id);
      if (!offlineRef) {
        throw new Error("This register has no offline numbers reserved. Reconnect to keep selling.");
      }
      const local = buildLocalSale({ cart, rows, cfg, shift, offlineRef, clientId: newId() });
      await enqueue(kv, local.sale, local.receipt);
      await reload();
      return local;
    },
    [kv, cfg, shift, reload],
  );

  const retry = useCallback(
    async (clientId: string) => {
      if (!kv) return;
      await retrySale(kv, clientId);
      await reload();
      if (online) void syncNow();
    },
    [kv, reload, online, syncNow],
  );
  const discard = useCallback(
    async (clientId: string) => {
      if (!kv) return;
      await discardSale(kv, clientId);
      await reload();
    },
    [kv, reload],
  );

  return {
    available: !!kv,
    online,
    markOffline,
    queue,
    waiting,
    rejected: queue.filter((q) => q.state === "rejected"),
    syncing,
    syncNow,
    recordSale,
    retry,
    discard,
  };
}
