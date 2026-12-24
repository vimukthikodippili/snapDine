"use client";

import type { PosReceipt } from "@snapdine/types";
import { Badge, Button, ConfirmDialog, Sheet, SheetBody, SheetContent, SheetDescription, SheetHeader, SheetTitle } from "@snapdine/ui";
import { AlertTriangle, CloudUpload, Printer, RotateCw, Trash2 } from "lucide-react";
import { useState } from "react";
import { formatMinor } from "@/lib/money";
import type { QueuedSale } from "@/lib/pos/offline/outbox";

export interface OfflineQueueSheetProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  queue: QueuedSale[];
  online: boolean;
  syncing: boolean;
  currency: string;
  onSyncNow: () => void;
  onRetry: (clientId: string) => void;
  onDiscard: (clientId: string) => void;
  onReprint: (receipt: PosReceipt) => void;
}

const time = (iso: string) => new Date(iso).toLocaleString([], { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" });

/** Sales rung up offline that the server hasn't confirmed yet. */
export function OfflineQueueSheet({ open, onOpenChange, queue, online, syncing, currency, onSyncNow, onRetry, onDiscard, onReprint }: OfflineQueueSheetProps) {
  const [discarding, setDiscarding] = useState<QueuedSale | null>(null);
  const waiting = queue.filter((q) => q.state === "queued").length;

  return (
    <Sheet open={open} onOpenChange={onOpenChange}>
      <SheetContent>
        <SheetHeader>
          <SheetTitle>Offline sales</SheetTitle>
          <SheetDescription>
            {online
              ? "These sales were taken without a connection. They get their official receipt numbers as they sync."
              : "You’re offline. Sales are kept safely on this device and sync on their own when the connection is back."}
          </SheetDescription>
        </SheetHeader>
        <SheetBody className="space-y-3">
          {online && waiting > 0 && (
            <Button className="w-full" onClick={onSyncNow} loading={syncing}>
              <CloudUpload aria-hidden /> Sync {waiting} sale{waiting === 1 ? "" : "s"} now
            </Button>
          )}
          {!queue.length && <p className="py-8 text-center text-sm text-muted-foreground">Everything is synced.</p>}
          <ul className="space-y-2">
            {queue.map((q) => {
              const rejected = q.state === "rejected";
              return (
                <li key={q.sale.clientId} className="rounded-xl border p-3">
                  <div className="flex items-start justify-between gap-3">
                    <div className="min-w-0">
                      <p className="font-semibold tabular-nums">{q.sale.offlineRef}</p>
                      <p className="text-xs text-muted-foreground">
                        {time(q.sale.soldAt)} · {q.receipt.lines.length} line{q.receipt.lines.length === 1 ? "" : "s"}
                      </p>
                    </div>
                    <div className="flex flex-col items-end gap-1">
                      <span className="font-semibold tabular-nums">{formatMinor(Math.round(Number(q.receipt.totals.total) * 100), currency)}</span>
                      {rejected ? (
                        <Badge variant="danger">Needs attention</Badge>
                      ) : (
                        <Badge variant="warning">{q.attempts ? `Retrying · try ${q.attempts + 1}` : "Waiting"}</Badge>
                      )}
                    </div>
                  </div>
                  {rejected && q.error && (
                    <p className="mt-2 flex gap-2 rounded-lg bg-tone-danger-subtle px-3 py-2 text-sm text-tone-danger-foreground">
                      <AlertTriangle className="mt-0.5 size-4 shrink-0" aria-hidden />
                      {q.error.message}
                    </p>
                  )}
                  <div className="mt-2 flex flex-wrap gap-2">
                    <Button variant="ghost" size="sm" onClick={() => onReprint(q.receipt)}>
                      <Printer aria-hidden /> Reprint
                    </Button>
                    {rejected && (
                      <>
                        <Button variant="outline" size="sm" onClick={() => onRetry(q.sale.clientId)} disabled={!online}>
                          <RotateCw aria-hidden /> Try again
                        </Button>
                        <Button variant="ghost" size="sm" className="text-tone-danger-foreground" onClick={() => setDiscarding(q)}>
                          <Trash2 aria-hidden /> Discard
                        </Button>
                      </>
                    )}
                  </div>
                </li>
              );
            })}
          </ul>
        </SheetBody>
      </SheetContent>
      <ConfirmDialog
        open={!!discarding}
        onOpenChange={(o) => !o && setDiscarding(null)}
        title={`Discard ${discarding?.sale.offlineRef ?? "this sale"}?`}
        description="It won’t be recorded in sales or the shift’s cash. Only do this if the sale was entered again another way — the cash taken for it must be accounted for by hand."
        confirmLabel="Discard sale"
        destructive
        onConfirm={() => {
          if (discarding) onDiscard(discarding.sale.clientId);
          setDiscarding(null);
        }}
      />
    </Sheet>
  );
}
