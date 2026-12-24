"use client";

import { COOK_MINUTES_MAX, COOK_MINUTES_MIN } from "@snapdine/types";
import { cn } from "@snapdine/ui";
import { Minus, Plus } from "lucide-react";

export const COOK_PRESETS = [5, 10, 15, 20, 30] as const;
const LAST_KEY = "snapdine.kds.cookMinutes";
const DEFAULT_MINUTES = 15;

export function clampMinutes(value: number): number {
  if (!Number.isFinite(value)) return DEFAULT_MINUTES;
  return Math.min(COOK_MINUTES_MAX, Math.max(COOK_MINUTES_MIN, Math.round(value)));
}

/** The cook time used last on this tablet: most tickets are similar. */
export function lastCookMinutes(): number {
  try {
    const saved = Number(localStorage.getItem(LAST_KEY));
    return saved ? clampMinutes(saved) : DEFAULT_MINUTES;
  } catch {
    return DEFAULT_MINUTES;
  }
}
export function rememberCookMinutes(minutes: number) {
  try {
    localStorage.setItem(LAST_KEY, String(minutes));
  } catch {
    // Private mode / blocked storage: just don't remember.
  }
}

// Giant −/+ and presets: usable with wet or gloved hands, no keyboard.
export function CookTimeStepper({
  value,
  onChange,
}: {
  value: number;
  onChange: (minutes: number) => void;
}) {
  const step = value >= 30 ? 5 : 1;
  return (
    <div className="space-y-3">
      <div className="flex items-center gap-3" role="group" aria-label="Cook time">
        <button
          type="button"
          onClick={() => onChange(clampMinutes(value - step))}
          disabled={value <= COOK_MINUTES_MIN}
          aria-label={`${step} minute${step > 1 ? "s" : ""} less`}
          className="grid size-14 shrink-0 place-items-center rounded-xl border-2 bg-background transition active:scale-95 disabled:opacity-40"
        >
          <Minus className="size-6" />
        </button>
        <output
          aria-live="polite"
          className="flex-1 text-center text-4xl font-black tabular-nums leading-none"
        >
          {value}
          <span className="ml-1 text-lg font-semibold text-muted-foreground">min</span>
        </output>
        <button
          type="button"
          onClick={() => onChange(clampMinutes(value + step))}
          disabled={value >= COOK_MINUTES_MAX}
          aria-label={`${step} minute${step > 1 ? "s" : ""} more`}
          className="grid size-14 shrink-0 place-items-center rounded-xl border-2 bg-background transition active:scale-95 disabled:opacity-40"
        >
          <Plus className="size-6" />
        </button>
      </div>
      <div className="grid grid-cols-5 gap-2">
        {COOK_PRESETS.map((preset) => (
          <button
            key={preset}
            type="button"
            onClick={() => onChange(preset)}
            aria-pressed={value === preset}
            className={cn(
              "h-12 rounded-lg border-2 text-lg font-bold tabular-nums transition active:scale-95",
              value === preset ? "border-primary bg-primary text-primary-foreground" : "bg-background",
            )}
          >
            {preset}
          </button>
        ))}
      </div>
    </div>
  );
}
