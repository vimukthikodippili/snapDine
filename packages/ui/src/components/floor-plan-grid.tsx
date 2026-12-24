'use client';

import * as React from 'react';
import { cn } from '../lib/utils';
import { TABLE_STATUS_META } from './table-status-badge';
import { TableTile, type TileTable } from './table-tile';

export const UNSECTIONED_LABEL = 'Main floor';

const byLabel = (a: TileTable, b: TileTable) =>
  a.sortOrder - b.sortOrder ||
  a.label.localeCompare(b.label, undefined, { numeric: true });

/** Groups tables by section (unsectioned first), each sorted by sortOrder then label (T2 before T10). */
export function groupBySection<T extends TileTable>(
  tables: readonly T[],
): Array<{ section: string; tables: T[] }> {
  const groups = new Map<string, T[]>();
  for (const table of tables) {
    const key = table.section?.trim() || UNSECTIONED_LABEL;
    groups.set(key, [...(groups.get(key) ?? []), table]);
  }
  return [...groups.entries()]
    .sort(([a], [b]) =>
      a === UNSECTIONED_LABEL ? -1 : b === UNSECTIONED_LABEL ? 1 : a.localeCompare(b),
    )
    .map(([section, list]) => ({ section, tables: [...list].sort(byLabel) }));
}

export interface FloorPlanGridProps<T extends TileTable> {
  tables: readonly T[];
  onTableClick?: (table: T) => void;
  /** Tables whose status just changed — they flash and are announced. */
  highlightIds?: ReadonlySet<string>;
  selectedId?: string | null;
  compact?: boolean;
  /** Hide section headings (e.g. when there's only one section). */
  flat?: boolean;
  className?: string;
}

// Presentational floor plan used identically by Admin, Waiter and Kitchen.
// It renders whatever it's given; live data comes from the app's
// useLiveFloor() hook, which keeps sockets and auth out of the UI package.
export function FloorPlanGrid<T extends TileTable>({
  tables,
  onTableClick,
  highlightIds,
  selectedId,
  compact,
  flat,
  className,
}: FloorPlanGridProps<T>) {
  const groups = React.useMemo(() => groupBySection(tables), [tables]);
  const showHeadings = !flat && groups.length > 1;

  // Screen-reader announcement for live changes ("Table T4 is now Needs bill").
  const [announcement, setAnnouncement] = React.useState('');
  const byId = React.useMemo(() => new Map(tables.map((t) => [t.id, t])), [tables]);
  React.useEffect(() => {
    if (!highlightIds?.size) return;
    const messages = [...highlightIds]
      .map((id) => byId.get(id))
      .filter((t): t is T => !!t)
      .map((t) => `Table ${t.label} is now ${TABLE_STATUS_META[t.status].label}.`);
    if (messages.length) setAnnouncement(messages.join(' '));
    // Only re-announce when the set of changed tables changes.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [highlightIds]);

  return (
    <div className={cn('space-y-6', className)}>
      {groups.map(({ section, tables: sectionTables }) => (
        <section key={section} aria-label={showHeadings ? section : 'Tables'}>
          {showHeadings && (
            <h3 className="mb-3 flex items-center gap-2 text-sm font-semibold uppercase tracking-wider text-muted-foreground">
              {section}
              <span className="rounded-full bg-muted px-2 py-0.5 text-[11px] font-medium normal-case tracking-normal">
                {sectionTables.length}
              </span>
            </h3>
          )}
          <ul
            className={cn(
              'grid gap-3',
              compact
                ? 'grid-cols-[repeat(auto-fill,minmax(7.5rem,1fr))]'
                : 'grid-cols-[repeat(auto-fill,minmax(9.5rem,1fr))] sm:gap-4',
            )}
          >
            {sectionTables.map((table) => (
              <li key={table.id}>
                <TableTile
                  table={table}
                  compact={compact}
                  highlight={highlightIds?.has(table.id)}
                  selected={selectedId === table.id}
                  onSelect={() => onTableClick?.(table)}
                />
              </li>
            ))}
          </ul>
        </section>
      ))}
      <p className="sr-only" aria-live="polite" aria-atomic>
        {announcement}
      </p>
    </div>
  );
}
