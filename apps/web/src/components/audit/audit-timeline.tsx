"use client";

import type { AuditEntryView } from "@snapdine/types";
import { Button, Skeleton, cn } from "@snapdine/ui";
import { useWindowVirtualizer } from "@tanstack/react-virtual";
import { ChevronRight, MessageSquareQuote } from "lucide-react";
import { memo, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { SEVERITY_META, actorName, dayLabel, roleLabel, timeLabel } from "@/lib/audit/audit-ui";
import { ActorAvatar, CategoryChip, OutcomeChip, SeverityMarker } from "./audit-chips";

type Row = { kind: "day"; key: string; label: string } | { kind: "entry"; key: string; entry: AuditEntryView };

/** Day headings between entries ("Today", "Yesterday", "Mon 21 Dec"). */
export function toRows(entries: AuditEntryView[], now: Date): Row[] {
  const rows: Row[] = [];
  let day: string | null = null;
  for (const entry of entries) {
    const label = dayLabel(entry.occurredAt, now);
    if (label !== day) {
      rows.push({ kind: "day", key: `day-${label}-${entry.id}`, label });
      day = label;
    }
    rows.push({ kind: "entry", key: entry.id, entry });
  }
  return rows;
}

const EntryRow = memo(function EntryRow({
  entry,
  onOpen,
  selected,
}: {
  entry: AuditEntryView;
  onOpen: (id: string) => void;
  selected: boolean;
}) {
  const role = roleLabel(entry.actor.role);
  const name = actorName(entry.actor);
  return (
    <button
      type="button"
      onClick={() => onOpen(entry.id)}
      aria-current={selected || undefined}
      className={cn(
        "group relative flex w-full items-start gap-3 rounded-xl border bg-card px-3 py-3 pl-4 text-left transition sm:px-4 sm:pl-5",
        "hover:border-primary/40 hover:shadow-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
        selected && "border-primary/60 ring-1 ring-primary/30",
      )}
    >
      {/* Severity rail: a visual cue only; the marker chip says it in words. */}
      <span
        aria-hidden
        className={cn("absolute inset-y-2 left-1.5 w-1 rounded-full", SEVERITY_META[entry.severity].rail)}
      />
      <ActorAvatar actor={entry.actor} className="mt-0.5 hidden sm:grid" />
      <span className="min-w-0 flex-1 space-y-1.5">
        <span className="block text-sm font-medium leading-snug text-foreground">{entry.summary}</span>
        {entry.reason && !entry.summary.includes(entry.reason) && (
          <span className="flex items-start gap-1.5 text-xs text-muted-foreground">
            <MessageSquareQuote className="mt-px size-3.5 shrink-0" aria-hidden />
            <span className="line-clamp-1">{entry.reason}</span>
          </span>
        )}
        <span className="flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-muted-foreground">
          <time dateTime={entry.occurredAt} className="tabular-nums">
            {timeLabel(entry.occurredAt)}
          </time>
          <span aria-hidden>·</span>
          <span className="truncate">
            {name}
            {role && role !== name ? ` (${role})` : ""}
          </span>
          <CategoryChip category={entry.category} />
          <SeverityMarker severity={entry.severity} />
          <OutcomeChip outcome={entry.outcome} />
        </span>
      </span>
      <ChevronRight
        className="mt-1 size-4 shrink-0 text-muted-foreground opacity-0 transition group-hover:opacity-100"
        aria-hidden
      />
    </button>
  );
});

export function AuditTimelineSkeleton({ rows = 6 }: { rows?: number }) {
  return (
    <div className="space-y-2" aria-busy aria-label="Loading activity">
      <Skeleton className="h-4 w-24" />
      {Array.from({ length: rows }, (_, i) => (
        <div key={i} className="flex gap-3 rounded-xl border p-4">
          <Skeleton className="size-9 rounded-full" />
          <div className="flex-1 space-y-2">
            <Skeleton className="h-4 w-4/5" />
            <Skeleton className="h-3 w-2/5" />
          </div>
        </div>
      ))}
    </div>
  );
}

/**
 * The activity feed. Virtualised against the page scroll, so thousands of
 * entries stay smooth; reaching the end loads the next (older) page.
 */
export function AuditTimeline({
  entries,
  onOpen,
  selectedId,
  hasMore,
  loadingMore,
  onLoadMore,
}: {
  entries: AuditEntryView[];
  onOpen: (id: string) => void;
  selectedId?: string | null;
  hasMore: boolean;
  loadingMore: boolean;
  onLoadMore: () => void;
}) {
  const listRef = useRef<HTMLDivElement>(null);
  const [margin, setMargin] = useState(0);
  const now = useMemo(() => new Date(), []);
  const rows = useMemo(() => toRows(entries, now), [entries, now]);

  useLayoutEffect(() => {
    const update = () => setMargin(listRef.current ? listRef.current.getBoundingClientRect().top + window.scrollY : 0);
    update();
    window.addEventListener("resize", update);
    return () => window.removeEventListener("resize", update);
  }, []);

  const virtualizer = useWindowVirtualizer({
    count: rows.length,
    estimateSize: (i) => (rows[i]?.kind === "day" ? 40 : 84),
    overscan: 8,
    scrollMargin: margin,
    getItemKey: (i) => rows[i]!.key,
  });
  const items = virtualizer.getVirtualItems();
  const last = items[items.length - 1];

  useEffect(() => {
    if (last && last.index >= rows.length - 6 && hasMore && !loadingMore) onLoadMore();
  }, [last, rows.length, hasMore, loadingMore, onLoadMore]);

  return (
    <div>
      <div ref={listRef} role="feed" aria-busy={loadingMore} className="relative w-full" style={{ height: virtualizer.getTotalSize() }}>
        {items.map((item) => {
          const row = rows[item.index]!;
          return (
            <div
              key={item.key}
              data-index={item.index}
              ref={virtualizer.measureElement}
              className="absolute left-0 top-0 w-full"
              style={{ transform: `translateY(${item.start - virtualizer.options.scrollMargin}px)` }}
            >
              {row.kind === "day" ? (
                <h2 className="sticky top-0 px-1 pb-2 pt-4 text-xs font-semibold uppercase tracking-wide text-muted-foreground">
                  {row.label}
                </h2>
              ) : (
                <div className="pb-2">
                  <EntryRow entry={row.entry} onOpen={onOpen} selected={row.entry.id === selectedId} />
                </div>
              )}
            </div>
          );
        })}
      </div>
      <div className="flex justify-center py-4">
        {loadingMore ? (
          <AuditTimelineSkeleton rows={2} />
        ) : hasMore ? (
          <Button variant="outline" onClick={onLoadMore}>
            Load older activity
          </Button>
        ) : entries.length > 0 ? (
          <p className="text-sm text-muted-foreground">That&apos;s everything in this range.</p>
        ) : null}
      </div>
    </div>
  );
}
