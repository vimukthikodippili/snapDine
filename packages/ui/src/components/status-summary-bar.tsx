'use client';

import { TableStatus } from '@snapdine/types';
import * as React from 'react';
import { cn } from '../lib/utils';
import { TABLE_STATUS_META, TONE_CLASSES } from './table-status-badge';

const ORDER: TableStatus[] = [
  TableStatus.NEEDS_BILL,
  TableStatus.READY_TO_SERVE,
  TableStatus.ORDERED,
  TableStatus.OCCUPIED,
  TableStatus.CLEANING,
  TableStatus.AVAILABLE,
];

export interface StatusSummaryBarProps {
  tables: ReadonlyArray<{ status: TableStatus }>;
  /** Currently filtered statuses; empty = show all. */
  active: ReadonlySet<TableStatus>;
  onToggle: (status: TableStatus) => void;
  onClear?: () => void;
  className?: string;
}

// Live counts per status, ordered by urgency (needs bill first), doubling as
// filter chips. Zero-count statuses stay visible but quiet, so the bar's
// layout doesn't jump around as the floor changes.
export function StatusSummaryBar({
  tables,
  active,
  onToggle,
  onClear,
  className,
}: StatusSummaryBarProps) {
  const counts = React.useMemo(() => {
    const result = Object.fromEntries(ORDER.map((s) => [s, 0])) as Record<
      TableStatus,
      number
    >;
    for (const table of tables) result[table.status] += 1;
    return result;
  }, [tables]);

  return (
    <div
      role="toolbar"
      aria-label="Filter tables by status"
      className={cn('scrollbar-none -mx-1 flex gap-2 overflow-x-auto px-1 pb-1', className)}
    >
      <button
        type="button"
        onClick={onClear}
        aria-pressed={active.size === 0}
        className={cn(
          'inline-flex shrink-0 items-center gap-2 rounded-full border px-3.5 py-2 text-sm font-semibold transition-colors',
          active.size === 0
            ? 'border-foreground bg-foreground text-background'
            : 'bg-card hover:bg-accent',
        )}
      >
        All
        <span className="tabular-nums opacity-70">{tables.length}</span>
      </button>
      {ORDER.map((status) => {
        const { label, icon: Icon, tone } = TABLE_STATUS_META[status];
        const count = counts[status];
        const pressed = active.has(status);
        return (
          <button
            key={status}
            type="button"
            onClick={() => onToggle(status)}
            aria-pressed={pressed}
            className={cn(
              'inline-flex shrink-0 items-center gap-2 rounded-full border px-3.5 py-2 text-sm font-semibold transition-colors',
              pressed
                ? cn(TONE_CLASSES[tone].badge, 'border-current')
                : 'bg-card hover:bg-accent',
              count === 0 && !pressed && 'text-muted-foreground',
            )}
          >
            <Icon className="size-4" aria-hidden />
            {label}
            <span
              className={cn(
                'min-w-5 rounded-full px-1.5 text-center text-xs tabular-nums',
                count > 0 ? cn(TONE_CLASSES[tone].solid, 'text-white') : 'bg-muted',
              )}
            >
              {count}
            </span>
          </button>
        );
      })}
    </div>
  );
}
