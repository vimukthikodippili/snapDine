"use client";

import { Button, Input, Label, Popover, PopoverContent, PopoverTrigger, cn } from "@snapdine/ui";
import { CalendarDays } from "lucide-react";
import { useEffect, useState } from "react";
import { addDays, daysInRange, type DateRange } from "@/lib/reports/use-reports";

export type PresetId = "today" | "7d" | "30d" | "month" | "custom";

export function presetRange(preset: Exclude<PresetId, "custom">, today: string): DateRange {
  switch (preset) {
    case "today":
      return { from: today, to: today };
    case "7d":
      return { from: addDays(today, -6), to: today };
    case "30d":
      return { from: addDays(today, -29), to: today };
    case "month":
      return { from: `${today.slice(0, 8)}01`, to: today };
  }
}

const PRESETS: Array<{ id: Exclude<PresetId, "custom">; label: string }> = [
  { id: "today", label: "Today" },
  { id: "7d", label: "7 days" },
  { id: "30d", label: "30 days" },
  { id: "month", label: "This month" },
];

const pretty = (date: string) =>
  new Date(`${date}T12:00:00Z`).toLocaleDateString([], { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" });

// Date range control: one-tap presets (in the restaurant's local calendar)
// plus a custom range. Lives in a single row above the charts it filters.
export function DateRangeFilter({
  preset,
  range,
  today,
  onChange,
}: {
  preset: PresetId;
  range: DateRange;
  today: string;
  onChange: (preset: PresetId, range: DateRange) => void;
}) {
  const [open, setOpen] = useState(false);
  const [draft, setDraft] = useState(range);
  useEffect(() => setDraft(range), [range]);
  const invalid = draft.from > draft.to || daysInRange(draft) > 366;

  return (
    <div className="flex flex-wrap items-center gap-2" role="group" aria-label="Date range">
      <div className="inline-flex rounded-xl bg-muted p-1">
        {PRESETS.map((p) => (
          <button
            key={p.id}
            type="button"
            aria-pressed={preset === p.id}
            onClick={() => onChange(p.id, presetRange(p.id, today))}
            className={cn(
              "rounded-lg px-3 py-1.5 text-sm font-semibold transition-colors",
              preset === p.id ? "bg-background shadow-sm" : "text-muted-foreground hover:text-foreground",
            )}
          >
            {p.label}
          </button>
        ))}
      </div>
      <Popover open={open} onOpenChange={setOpen}>
        <PopoverTrigger asChild>
          <Button variant={preset === "custom" ? "default" : "outline"} size="sm" className="h-9">
            <CalendarDays />
            {preset === "custom" ? `${pretty(range.from)} – ${pretty(range.to)}` : "Custom"}
          </Button>
        </PopoverTrigger>
        <PopoverContent className="w-72 space-y-4">
          <div className="grid gap-3">
            <div className="grid gap-1.5">
              <Label htmlFor="range-from">From</Label>
              <Input id="range-from" type="date" max={today} value={draft.from} onChange={(e) => setDraft((d) => ({ ...d, from: e.target.value }))} />
            </div>
            <div className="grid gap-1.5">
              <Label htmlFor="range-to">To</Label>
              <Input id="range-to" type="date" max={today} value={draft.to} onChange={(e) => setDraft((d) => ({ ...d, to: e.target.value }))} />
            </div>
          </div>
          {invalid && (
            <p className="text-xs text-destructive" role="alert">
              Choose a start on or before the end, up to one year.
            </p>
          )}
          <Button
            className="w-full"
            disabled={invalid || !draft.from || !draft.to}
            onClick={() => {
              onChange("custom", draft);
              setOpen(false);
            }}
          >
            Apply
          </Button>
        </PopoverContent>
      </Popover>
    </div>
  );
}
