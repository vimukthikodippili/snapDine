"use client";

import {
  AUDIT_SAVED_VIEWS,
  AuditCategory,
  AuditOutcome,
  type AuditPerson,
  type AuditSavedViewKey,
} from "@snapdine/types";
import {
  Button,
  Input,
  Popover,
  PopoverContent,
  PopoverTrigger,
  Sheet,
  SheetBody,
  SheetContent,
  SheetHeader,
  SheetTitle,
  cn,
} from "@snapdine/ui";
import { Check, ChevronDown, Search, SlidersHorizontal, X } from "lucide-react";
import { useEffect, useState, type ReactNode } from "react";
import {
  CATEGORY_META,
  EMPTY_FILTERS,
  OUTCOME_META,
  RANGE_PRESETS,
  SEVERITY_META,
  SEVERITY_ORDER,
  activeFilterCount,
  roleLabel,
  type AuditFilters,
  type RangePreset,
} from "@/lib/audit/audit-ui";

interface Option<T extends string> {
  value: T;
  label: string;
  hint?: string | null;
}

/** A compact, accessible pick-list: one or many, checkmarks show the choice. */
function ChoiceMenu<T extends string>({
  label,
  options,
  selected,
  onChange,
  multiple = false,
  allLabel,
}: {
  label: string;
  options: Array<Option<T>>;
  selected: T[];
  onChange: (next: T[]) => void;
  multiple?: boolean;
  allLabel?: string;
}) {
  const [open, setOpen] = useState(false);
  const chosen = options.filter((o) => selected.includes(o.value));
  const summary =
    chosen.length === 0 ? (allLabel ?? label) : chosen.length === 1 ? chosen[0]!.label : `${label} · ${chosen.length}`;
  const toggle = (value: T) => {
    if (!multiple) {
      onChange(selected[0] === value ? [] : [value]);
      setOpen(false);
      return;
    }
    onChange(selected.includes(value) ? selected.filter((v) => v !== value) : [...selected, value]);
  };
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <Button
          variant="outline"
          size="sm"
          className={cn("justify-between gap-1.5", chosen.length > 0 && "border-primary/50 bg-primary/5 text-primary")}
          aria-label={`${label}: ${chosen.length ? chosen.map((c) => c.label).join(", ") : (allLabel ?? "any")}`}
        >
          <span className="max-w-40 truncate">{summary}</span>
          <ChevronDown className="opacity-60" aria-hidden />
        </Button>
      </PopoverTrigger>
      <PopoverContent className="w-64 p-1.5">
        <ul role="listbox" aria-multiselectable={multiple} aria-label={label} className="max-h-72 overflow-y-auto">
          {options.map((o) => {
            const on = selected.includes(o.value);
            return (
              <li key={o.value} role="option" aria-selected={on}>
                <button
                  type="button"
                  onClick={() => toggle(o.value)}
                  className="flex w-full items-center gap-2 rounded-lg px-2.5 py-2 text-left text-sm transition hover:bg-accent"
                >
                  <span
                    className={cn(
                      "grid size-4 shrink-0 place-items-center rounded border",
                      on ? "border-primary bg-primary text-primary-foreground" : "border-input",
                      !multiple && "rounded-full",
                    )}
                    aria-hidden
                  >
                    {on && <Check className="size-3" />}
                  </span>
                  <span className="min-w-0 flex-1 truncate">{o.label}</span>
                  {o.hint && <span className="shrink-0 text-xs text-muted-foreground">{o.hint}</span>}
                </button>
              </li>
            );
          })}
        </ul>
        {multiple && selected.length > 0 && (
          <div className="border-t p-1 pt-1.5">
            <Button variant="ghost" size="sm" className="w-full" onClick={() => onChange([])}>
              Clear
            </Button>
          </div>
        )}
      </PopoverContent>
    </Popover>
  );
}

const RANGE_OPTIONS = (Object.keys(RANGE_PRESETS) as RangePreset[]).map((value) => ({
  value,
  label: RANGE_PRESETS[value].label,
}));
const CATEGORY_OPTIONS = Object.values(AuditCategory).map((value) => ({
  value,
  label: CATEGORY_META[value].label,
}));
const SEVERITY_OPTIONS = SEVERITY_ORDER.map((value) => ({ value, label: SEVERITY_META[value].label }));
const OUTCOME_OPTIONS = Object.values(AuditOutcome).map((value) => ({ value, label: OUTCOME_META[value].label }));

/** Search that waits for a pause in typing (and doesn't fire on every key). */
function SearchBox({ value, onChange }: { value: string; onChange: (q: string) => void }) {
  const [draft, setDraft] = useState(value);
  useEffect(() => setDraft(value), [value]);
  useEffect(() => {
    if (draft === value) return;
    const t = setTimeout(() => onChange(draft), 350);
    return () => clearTimeout(t);
  }, [draft, value, onChange]);
  return (
    <div className="relative min-w-0 flex-1 sm:max-w-xs">
      <Search className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" aria-hidden />
      <Input
        type="search"
        value={draft}
        onChange={(e) => setDraft(e.target.value)}
        placeholder="Search: a dish, a person, a table…"
        aria-label="Search the activity log"
        className="h-9 pl-9"
        maxLength={100}
      />
    </div>
  );
}

export function SavedViews({
  value,
  onChange,
  className,
}: {
  value: AuditSavedViewKey | null;
  onChange: (view: AuditSavedViewKey | null) => void;
  className?: string;
}) {
  const keys = Object.keys(AUDIT_SAVED_VIEWS) as AuditSavedViewKey[];
  return (
    <div className={cn("-mx-1 flex gap-2 overflow-x-auto px-1 pb-1", className)} role="group" aria-label="Saved views">
      <ViewChip active={!value} onClick={() => onChange(null)}>
        Everything
      </ViewChip>
      {keys.map((key) => (
        <ViewChip key={key} active={value === key} onClick={() => onChange(value === key ? null : key)}>
          {AUDIT_SAVED_VIEWS[key].label}
        </ViewChip>
      ))}
    </div>
  );
}

function ViewChip({ active, onClick, children }: { active: boolean; onClick: () => void; children: ReactNode }) {
  return (
    <button
      type="button"
      aria-pressed={active}
      onClick={onClick}
      className={cn(
        "shrink-0 rounded-full border px-3.5 py-1.5 text-sm font-medium transition",
        active ? "border-primary bg-primary text-primary-foreground shadow-sm" : "bg-background hover:bg-accent",
      )}
    >
      {children}
    </button>
  );
}

export function AuditFilterBar({
  filters,
  onChange,
  people,
  showPeople = true,
}: {
  filters: AuditFilters;
  onChange: (next: AuditFilters) => void;
  people?: AuditPerson[];
  showPeople?: boolean;
}) {
  const [sheetOpen, setSheetOpen] = useState(false);
  const set = (patch: Partial<AuditFilters>) => onChange({ ...filters, ...patch });
  const count = activeFilterCount({ ...filters, view: null, q: "" });

  const controls = (
    <>
      <ChoiceMenu
        label="When"
        options={RANGE_OPTIONS}
        selected={[filters.range]}
        onChange={([range]) => set({ range: range ?? EMPTY_FILTERS.range })}
      />
      {showPeople && people && (
        <ChoiceMenu
          label="Person"
          allLabel="Everyone"
          options={people.map((p) => ({
            value: p.id,
            label: p.name,
            hint: p.isActive ? roleLabel(p.role) : "Former staff",
          }))}
          selected={filters.actorId ? [filters.actorId] : []}
          onChange={([actorId]) => set({ actorId: actorId ?? null })}
        />
      )}
      <ChoiceMenu
        label="Area"
        allLabel="All areas"
        multiple
        options={CATEGORY_OPTIONS}
        selected={filters.categories}
        onChange={(categories) => set({ categories })}
      />
      <ChoiceMenu
        label="Importance"
        allLabel="Any importance"
        multiple
        options={SEVERITY_OPTIONS}
        selected={filters.severities}
        onChange={(severities) => set({ severities })}
      />
      <ChoiceMenu
        label="Result"
        allLabel="Any result"
        multiple
        options={OUTCOME_OPTIONS}
        selected={filters.outcomes}
        onChange={(outcomes) => set({ outcomes })}
      />
    </>
  );

  return (
    <div className="flex flex-wrap items-center gap-2">
      <SearchBox value={filters.q} onChange={(q) => set({ q })} />
      <div className="hidden flex-wrap items-center gap-2 md:flex">{controls}</div>
      {/* Phones: the same controls in a bottom sheet. */}
      <Button variant="outline" size="sm" className="md:hidden" onClick={() => setSheetOpen(true)}>
        <SlidersHorizontal aria-hidden /> Filters{count > 0 ? ` · ${count}` : ""}
      </Button>
      {count > 0 && (
        <Button
          variant="ghost"
          size="sm"
          onClick={() => onChange({ ...EMPTY_FILTERS, view: filters.view, q: filters.q })}
        >
          <X aria-hidden /> Clear filters
        </Button>
      )}
      <Sheet open={sheetOpen} onOpenChange={setSheetOpen}>
        <SheetContent aria-describedby={undefined}>
          <SheetHeader>
            <SheetTitle>Filters</SheetTitle>
          </SheetHeader>
          <SheetBody className="flex flex-col items-stretch gap-3 [&_button]:w-full">{controls}</SheetBody>
          <div className="border-t p-4">
            <Button className="w-full" onClick={() => setSheetOpen(false)}>
              Show results
            </Button>
          </div>
        </SheetContent>
      </Sheet>
    </div>
  );
}
