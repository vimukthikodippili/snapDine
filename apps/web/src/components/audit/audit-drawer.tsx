"use client";

import type { AuditEntryView } from "@snapdine/types";
import {
  Button,
  ErrorState,
  Sheet,
  SheetBody,
  SheetContent,
  SheetDescription,
  SheetHeader,
  SheetTitle,
  Skeleton,
} from "@snapdine/ui";
import { ChevronDown, Copy, History, Lock, MessageSquareQuote } from "lucide-react";
import { useState } from "react";
import { errorMessage } from "@/lib/api-client";
import { fieldLabel, formatValue } from "@/lib/audit/audit-ui";
import { useAuditEntry } from "@/lib/audit/use-audit";
import { ActorCell, CategoryChip, OutcomeChip, SeverityMarker } from "./audit-chips";
import { DiffViewer } from "./diff-viewer";

// Metadata keys that are plumbing, not something an owner needs to read.
const HIDDEN_META = new Set(["kind", "body", "query", "truncated", "seeded"]);

const fullTime = (iso: string) =>
  new Date(iso).toLocaleString(undefined, { dateStyle: "full", timeStyle: "medium" });

export function AuditDrawer({
  entryId,
  onClose,
  onOpenEntry,
  onShowHistory,
}: {
  entryId: string | null;
  onClose: () => void;
  onOpenEntry: (id: string) => void;
  /** Filter the timeline to everything about this entry's item. */
  onShowHistory?: (entity: { type: string; id: string; label: string | null }) => void;
}) {
  const detail = useAuditEntry(entryId);
  const entry = detail.data?.entry;

  return (
    <Sheet open={!!entryId} onOpenChange={(open) => !open && onClose()}>
      <SheetContent aria-describedby={undefined}>
        {detail.isPending ? (
          <div className="space-y-4 p-6" aria-busy>
            <Skeleton className="h-7 w-3/4" />
            <Skeleton className="h-4 w-1/2" />
            <Skeleton className="h-32 w-full" />
            <SheetTitle className="sr-only">Loading entry</SheetTitle>
          </div>
        ) : detail.isError || !entry ? (
          <div className="p-6">
            <SheetTitle className="sr-only">Entry unavailable</SheetTitle>
            <ErrorState
              title="Couldn't open this entry"
              description={errorMessage(detail.error)}
              action={<Button onClick={() => detail.refetch()}>Try again</Button>}
            />
          </div>
        ) : (
          <>
            <SheetHeader>
              <div className="flex flex-wrap items-center gap-1.5">
                <CategoryChip category={entry.category} />
                <SeverityMarker severity={entry.severity} />
                <OutcomeChip outcome={entry.outcome} />
              </div>
              <SheetTitle className="text-lg leading-snug">{entry.summary}</SheetTitle>
              <SheetDescription>
                <time dateTime={entry.occurredAt}>{fullTime(entry.occurredAt)}</time>
              </SheetDescription>
            </SheetHeader>
            <SheetBody>
              <section className="space-y-2">
                <h3 className="text-sm font-semibold">Who</h3>
                <ActorCell actor={entry.actor} />
              </section>

              {entry.reason && (
                <section className="space-y-2">
                  <h3 className="text-sm font-semibold">Reason given</h3>
                  <p className="flex gap-2 rounded-xl bg-muted/60 px-4 py-3 text-sm">
                    <MessageSquareQuote className="mt-0.5 size-4 shrink-0 text-muted-foreground" aria-hidden />
                    <span>{entry.reason}</span>
                  </p>
                </section>
              )}

              {entry.changes && Object.keys(entry.changes).length > 0 && (
                <section className="space-y-2">
                  <h3 className="text-sm font-semibold">What changed</h3>
                  <DiffViewer changes={entry.changes} />
                </section>
              )}

              <Details entry={entry} />

              {entry.entity?.id && onShowHistory && (
                <Button
                  variant="outline"
                  className="w-full"
                  onClick={() =>
                    onShowHistory({ type: entry.entity!.type, id: entry.entity!.id!, label: entry.entity!.label })
                  }
                >
                  <History /> History of {entry.entity.label ?? "this item"}
                </Button>
              )}

              {detail.data.related.length > 0 && (
                <section className="space-y-2">
                  <h3 className="text-sm font-semibold">Happened in the same action</h3>
                  <ul className="divide-y rounded-xl border">
                    {detail.data.related.map((r) => (
                      <li key={r.id}>
                        <button
                          type="button"
                          onClick={() => onOpenEntry(r.id)}
                          className="flex w-full items-start gap-2 px-4 py-2.5 text-left text-sm transition hover:bg-accent"
                        >
                          <span className="min-w-0 flex-1">{r.summary}</span>
                          <OutcomeChip outcome={r.outcome} />
                        </button>
                      </li>
                    ))}
                  </ul>
                </section>
              )}

              <Technical entry={entry} />

              <p className="flex items-center gap-2 text-xs text-muted-foreground">
                <Lock className="size-3.5" aria-hidden />
                Audit entries can&apos;t be changed or deleted.
              </p>
            </SheetBody>
          </>
        )}
      </SheetContent>
    </Sheet>
  );
}

function Details({ entry }: { entry: AuditEntryView }) {
  const rows = Object.entries(entry.metadata ?? {})
    .filter(([key, value]) => !HIDDEN_META.has(key) && formatValue(value) !== null)
    .map(([key, value]) => [key === "errorCode" ? "Error" : fieldLabel(key), formatValue(value)!] as const);
  if (!rows.length) return null;
  return (
    <section className="space-y-2">
      <h3 className="text-sm font-semibold">Details</h3>
      <dl className="grid grid-cols-[minmax(0,2fr)_minmax(0,3fr)] gap-x-4 gap-y-2 rounded-xl border px-4 py-3 text-sm">
        {rows.map(([label, value]) => (
          <div key={label} className="contents">
            <dt className="text-muted-foreground">{label}</dt>
            <dd className="break-words">{value}</dd>
          </div>
        ))}
      </dl>
    </section>
  );
}

function Technical({ entry }: { entry: AuditEntryView }) {
  const [open, setOpen] = useState(false);
  const r = entry.request;
  const rows: Array<[string, string | null]> = [
    ["Request", r.method && r.route ? `${r.method} ${r.route}` : null],
    ["Result", r.statusCode ? String(r.statusCode) : null],
    ["Took", r.durationMs !== null ? `${r.durationMs} ms` : null],
    ["IP address", r.ip],
    ["Device", r.deviceId ? `…${r.deviceId.slice(-8)}` : null],
    ["Browser", r.userAgent],
  ];
  return (
    <section className="rounded-xl border">
      <button
        type="button"
        aria-expanded={open}
        onClick={() => setOpen((v) => !v)}
        className="flex w-full items-center justify-between px-4 py-3 text-sm font-semibold"
      >
        Technical details
        <ChevronDown className={`size-4 transition-transform ${open ? "rotate-180" : ""}`} aria-hidden />
      </button>
      {open && (
        <dl className="grid grid-cols-[minmax(0,2fr)_minmax(0,3fr)] gap-x-4 gap-y-2 border-t px-4 py-3 text-sm">
          {rows
            .filter(([, v]) => v)
            .map(([label, value]) => (
              <div key={label} className="contents">
                <dt className="text-muted-foreground">{label}</dt>
                <dd className="break-all">{value}</dd>
              </div>
            ))}
          <dt className="text-muted-foreground">Request ID</dt>
          <dd className="flex items-center gap-1 break-all font-mono text-xs">
            {r.id}
            <button
              type="button"
              aria-label="Copy request ID"
              className="rounded p-1 hover:bg-accent"
              onClick={() => void navigator.clipboard?.writeText(r.id)}
            >
              <Copy className="size-3.5" />
            </button>
          </dd>
        </dl>
      )}
    </section>
  );
}
