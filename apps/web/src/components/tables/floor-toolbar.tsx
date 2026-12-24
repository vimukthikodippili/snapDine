"use client";

import type { FloorTable, TableStatus } from "@snapdine/types";
import { Input, StatusSummaryBar } from "@snapdine/ui";
import { Search } from "lucide-react";
import { useMemo, useState } from "react";

// Status-chip + search filtering shared by the admin and waiter floors.
// Counts in the chips always reflect `scope` (e.g. "my tables"), not the
// filtered result, so they never collapse to zero while filtering.
export function useFloorFilter(scope: FloorTable[]) {
  const [statuses, setStatuses] = useState<ReadonlySet<TableStatus>>(new Set());
  const [query, setQuery] = useState("");

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    return scope.filter(
      (t) =>
        (statuses.size === 0 || statuses.has(t.status)) &&
        (!q || t.label.toLowerCase().includes(q) || t.section?.toLowerCase().includes(q)),
    );
  }, [scope, statuses, query]);

  return {
    filtered,
    statuses,
    query,
    setQuery,
    toggle: (status: TableStatus) =>
      setStatuses((prev) => {
        const next = new Set(prev);
        if (next.has(status)) next.delete(status);
        else next.add(status);
        return next;
      }),
    clear: () => {
      setStatuses(new Set());
      setQuery("");
    },
    isFiltering: statuses.size > 0 || query.trim() !== "",
  };
}

export function FloorToolbar({
  scope,
  filter,
}: {
  scope: FloorTable[];
  filter: ReturnType<typeof useFloorFilter>;
}) {
  return (
    <div className="flex flex-col gap-3 lg:flex-row lg:items-center">
      <StatusSummaryBar
        tables={scope}
        active={filter.statuses}
        onToggle={filter.toggle}
        onClear={() => filter.clear()}
        className="flex-1"
      />
      <div className="relative lg:w-60">
        <Search className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" aria-hidden />
        <Input
          type="search"
          value={filter.query}
          onChange={(e) => filter.setQuery(e.target.value)}
          placeholder="Find a table…"
          aria-label="Find a table by name or section"
          className="h-10 pl-9"
        />
      </div>
    </div>
  );
}
