import { OFFLINE_LIMITS, offlineRefFor, type OfflineSale, type PosReceipt, type ReceiptBlockView, type SyncResult } from "@snapdine/types";
import type { KV } from "./store";

// Sales rung up while offline wait here until the API takes them. Rules:
//  - a sale leaves the queue only when the API confirms it (SYNCED/DUPLICATE);
//  - a 4xx answer parks it as "needs attention" (a manager decides);
//  - anything else (network, 5xx) retries with backoff — nothing is lost.

const SALE = "sale:";
const blockKey = (registerId: string) => `block:${registerId}`;

export interface QueuedSale {
  sale: OfflineSale;
  /** What was printed, so it can be reprinted while still queued. */
  receipt: PosReceipt;
  state: "queued" | "rejected";
  attempts: number;
  nextTryAt: number;
  error: SyncResult["error"];
}

export const backoffMs = (attempts: number) => Math.min(5 * 60_000, 5_000 * 2 ** Math.max(0, attempts - 1));

export async function enqueue(kv: KV, sale: OfflineSale, receipt: PosReceipt): Promise<void> {
  const item: QueuedSale = { sale, receipt, state: "queued", attempts: 0, nextTryAt: 0, error: null };
  await kv.set(SALE + sale.clientId, item);
}

export async function allQueued(kv: KV): Promise<QueuedSale[]> {
  const rows = (await kv.entries<QueuedSale>(SALE)).map(([, v]) => v);
  return rows.sort((a, b) => a.sale.soldAt.localeCompare(b.sale.soldAt));
}

/** What to send now: oldest first, not parked, past its backoff. */
export async function due(kv: KV, now: number, limit: number = OFFLINE_LIMITS.syncBatch): Promise<QueuedSale[]> {
  return (await allQueued(kv)).filter((q) => q.state === "queued" && q.nextTryAt <= now).slice(0, limit);
}

export async function applyResults(kv: KV, results: SyncResult[], now: number): Promise<{ synced: number; rejected: number; retrying: number }> {
  const tally = { synced: 0, rejected: 0, retrying: 0 };
  for (const r of results) {
    const key = SALE + r.clientId;
    const item = await kv.get<QueuedSale>(key);
    if (!item) continue;
    if (r.outcome !== "REJECTED") {
      await kv.del(key);
      tally.synced++;
    } else if (r.error && r.error.status >= 400 && r.error.status < 500) {
      await kv.set(key, { ...item, state: "rejected", error: r.error });
      tally.rejected++;
    } else {
      const attempts = item.attempts + 1;
      await kv.set(key, { ...item, attempts, nextTryAt: now + backoffMs(attempts), error: r.error });
      tally.retrying++;
    }
  }
  return tally;
}

/** The whole batch failed to send (network / 5xx): back off every item in it. */
export async function deferAll(kv: KV, items: QueuedSale[], now: number): Promise<void> {
  for (const item of items) {
    const attempts = item.attempts + 1;
    await kv.set(SALE + item.sale.clientId, { ...item, attempts, nextTryAt: now + backoffMs(attempts) });
  }
}

/** A manager re-queues a parked sale (e.g. after reopening a shift) … */
export async function retry(kv: KV, clientId: string): Promise<void> {
  const item = await kv.get<QueuedSale>(SALE + clientId);
  if (item) await kv.set(SALE + clientId, { ...item, state: "queued", attempts: 0, nextTryAt: 0, error: null });
}

/** … or removes it (entered by hand instead). */
export async function discard(kv: KV, clientId: string): Promise<void> {
  await kv.del(SALE + clientId);
}

// --- Provisional numbers -------------------------------------------------------------

interface StoredBlock {
  registerCode: string;
  fromNo: number;
  toNo: number;
  next: number;
}

export async function addBlock(kv: KV, block: ReceiptBlockView): Promise<void> {
  const blocks = (await kv.get<StoredBlock[]>(blockKey(block.registerId))) ?? [];
  if (blocks.some((b) => b.fromNo === block.fromNo)) return;
  blocks.push({ registerCode: block.registerCode, fromNo: block.fromNo, toNo: block.toNo, next: block.fromNo });
  await kv.set(blockKey(block.registerId), blocks);
}

export async function refsLeft(kv: KV, registerId: string): Promise<number> {
  const blocks = (await kv.get<StoredBlock[]>(blockKey(registerId))) ?? [];
  return blocks.reduce((n, b) => n + Math.max(0, b.toNo - b.next + 1), 0);
}

/** The next provisional number for this register, or null if none are reserved. */
export async function takeOfflineRef(kv: KV, registerId: string): Promise<string | null> {
  const blocks = (await kv.get<StoredBlock[]>(blockKey(registerId))) ?? [];
  const block = blocks.find((b) => b.next <= b.toNo);
  if (!block) return null;
  const ref = offlineRefFor(block.registerCode, block.next);
  block.next++;
  // Used-up blocks are dropped so the list stays short.
  await kv.set(
    blockKey(registerId),
    blocks.filter((b) => b.next <= b.toNo),
  );
  return ref;
}
