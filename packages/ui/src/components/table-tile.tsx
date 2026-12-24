'use client';

import type { FloorTable } from '@snapdine/types';
import { BellRing, CheckCircle2, Clock, Receipt, Users } from 'lucide-react';
import * as React from 'react';
import { cn } from '../lib/utils';
import { describeElapsed, formatElapsed, useNow } from './elapsed-time';
import {
  TABLE_STATUS_META,
  TONE_CLASSES,
  TableStatusBadge,
} from './table-status-badge';

export type TileTable = Pick<
  FloorTable,
  | 'id'
  | 'label'
  | 'capacity'
  | 'section'
  | 'sortOrder'
  | 'status'
  | 'statusChangedAt'
  | 'assignedWaiter'
  | 'activeOrderCount'
> &
  // Module 6 (optional so older callers and fixtures keep working).
  Partial<Pick<FloorTable, 'billSettled' | 'openCall'>>;

export interface TableTileProps
  extends Omit<
    React.ButtonHTMLAttributes<HTMLButtonElement>,
    'onClick' | 'onSelect'
  > {
  table: TileTable;
  onSelect?: (table: TileTable) => void;
  /** Plays the "just changed" flash. */
  highlight?: boolean;
  selected?: boolean;
  compact?: boolean;
}

function initials(name: string) {
  return name
    .split(/\s+/)
    .slice(0, 2)
    .map((part) => part[0]?.toUpperCase())
    .join('');
}

// One table on the floor plan: tinted with its status color, number large
// enough to read across a room, plus the time since its last change.
export const TableTile = React.forwardRef<HTMLButtonElement, TableTileProps>(
  ({ table, onSelect, highlight, selected, compact, className, ...props }, ref) => {
    const nowMs = useNow();
    const meta = TABLE_STATUS_META[table.status];
    const tone = TONE_CLASSES[meta.tone];
    const elapsed = formatElapsed(table.statusChangedAt, nowMs);
    const calling = table.openCall?.status === 'OPEN';
    const onTheWay = table.openCall?.status === 'ACKNOWLEDGED';

    return (
      <button
        ref={ref}
        type="button"
        onClick={() => onSelect?.(table)}
        aria-label={`Table ${table.label}, ${meta.label}, for ${describeElapsed(
          table.statusChangedAt,
          nowMs,
        )}${table.assignedWaiter ? `, assigned to ${table.assignedWaiter.name}` : ''}${
          calling ? ', guest is calling a waiter' : onTheWay ? ', waiter on the way' : ''
        }${table.billSettled ? ', bill paid' : ''}`}
        aria-pressed={selected || undefined}
        data-status={table.status}
        className={cn(
          'group relative flex w-full flex-col overflow-hidden rounded-xl border-2 text-left transition-all duration-200',
          'hover:-translate-y-0.5 hover:shadow-soft focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-background',
          'motion-reduce:transition-none motion-reduce:hover:translate-y-0',
          tone.tile,
          selected && 'ring-2 ring-primary ring-offset-2 ring-offset-background',
          highlight && 'motion-safe:animate-status-flash',
          calling && 'ring-2 ring-tone-danger ring-offset-2 ring-offset-background',
          compact ? 'min-h-[5.5rem] gap-2 p-2.5' : 'min-h-[8.5rem] gap-3 p-3.5',
          className,
        )}
        {...props}
      >
        {/* Solid status bar: a second, shape-based cue on top of the tint. */}
        <span className={cn('absolute inset-x-0 top-0 h-1', tone.solid)} aria-hidden />

        <span className="flex items-start justify-between gap-2">
          <span
            className={cn(
              'font-extrabold leading-none tracking-tight tabular-nums',
              compact ? 'text-xl' : 'text-3xl',
            )}
          >
            {table.label}
          </span>
          {table.assignedWaiter && (
            <span
              className="flex size-7 shrink-0 items-center justify-center rounded-full bg-background/80 text-[11px] font-bold text-foreground shadow-sm"
              title={`Assigned to ${table.assignedWaiter.name}`}
              aria-hidden
            >
              {initials(table.assignedWaiter.name)}
            </span>
          )}
        </span>

        <span className="flex flex-wrap items-center gap-1.5">
          <TableStatusBadge
            status={table.status}
            size={compact ? 'sm' : 'md'}
            className="bg-background/85"
          />
          {/* Icon + words, never colour alone. */}
          {(calling || onTheWay) && (
            <span
              className={cn(
                'inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[11px] font-bold',
                calling
                  ? 'bg-tone-danger text-white motion-safe:animate-pulse'
                  : 'bg-background/85 text-foreground',
              )}
              aria-hidden
            >
              <BellRing className="size-3" />
              {calling ? 'Calling' : 'On the way'}
            </span>
          )}
          {table.billSettled && (
            <span
              className="inline-flex items-center gap-1 rounded-full bg-tone-success px-2 py-0.5 text-[11px] font-bold text-white"
              aria-hidden
            >
              <CheckCircle2 className="size-3" />
              Paid
            </span>
          )}
        </span>

        <span
          className={cn(
            'mt-auto flex items-center gap-3 text-xs font-medium',
            tone.text,
          )}
          aria-hidden
        >
          <span className="inline-flex items-center gap-1">
            <Clock className="size-3.5" />
            {elapsed}
          </span>
          {!compact && (
            <span className="inline-flex items-center gap-1">
              <Users className="size-3.5" />
              {table.capacity}
            </span>
          )}
          {table.activeOrderCount > 0 && (
            <span className="inline-flex items-center gap-1">
              <Receipt className="size-3.5" />
              {table.activeOrderCount}
            </span>
          )}
        </span>
      </button>
    );
  },
);
TableTile.displayName = 'TableTile';
