"use client";

import { Input, cn } from "@snapdine/ui";
import { useId, type KeyboardEvent } from "react";
import { parseTip, tipLooksHigh } from "@/lib/guest/checkout-math";
import { formatMinor } from "@/lib/money";
import { TIP_PERCENTS, tipFromPercent } from "@/lib/waiter/checkout";

export type TipChoice = { kind: "none" } | { kind: "percent"; value: number } | { kind: "custom"; text: string };

/** The tip in minor units for a choice, and whether the typed amount is valid. */
export function resolveTip(choice: TipChoice, billMinor: number): { minor: number; error: string | null } {
  switch (choice.kind) {
    case "percent":
      return { minor: tipFromPercent(billMinor, choice.value), error: null };
    case "custom":
      return parseTip(choice.text);
    default:
      return { minor: 0, error: null };
  }
}

const CHOICES: TipChoice[] = [
  { kind: "none" },
  ...TIP_PERCENTS.map((value) => ({ kind: "percent" as const, value })),
  { kind: "custom", text: "" },
];

const sameChoice = (a: TipChoice, b: TipChoice) =>
  a.kind === b.kind && (a.kind !== "percent" || (b.kind === "percent" && a.value === b.value));

/**
 * Quick-pick tip chips (None · 5% · 10% · 15% · Other), each showing what it
 * adds in money, as one radio group (arrow keys move between chips).
 */
export function TipSelector({
  value,
  onChange,
  billMinor,
  currency,
  waiterName,
}: {
  value: TipChoice;
  onChange: (choice: TipChoice) => void;
  billMinor: number;
  currency: string;
  waiterName: string | null;
}) {
  const id = useId();
  const { minor, error } = resolveTip(value, billMinor);
  const high = !error && tipLooksHigh(minor, billMinor);
  const selectedIndex = Math.max(0, CHOICES.findIndex((c) => sameChoice(c, value)));

  const select = (choice: TipChoice) =>
    onChange(choice.kind === "custom" && value.kind === "custom" ? value : choice);

  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    const step = event.key === "ArrowRight" || event.key === "ArrowDown" ? 1 : event.key === "ArrowLeft" || event.key === "ArrowUp" ? -1 : 0;
    if (!step) return;
    event.preventDefault();
    const next = (selectedIndex + step + CHOICES.length) % CHOICES.length;
    select(CHOICES[next]!);
    document.getElementById(`${id}-tip-${next}`)?.focus();
  };

  return (
    <section className="space-y-2" aria-labelledby={`${id}-label`}>
      <h2 id={`${id}-label`} className="font-semibold">
        Add a tip{waiterName ? ` for ${waiterName}` : ""}
      </h2>
      <div role="radiogroup" aria-labelledby={`${id}-label`} className="grid grid-cols-5 gap-2" onKeyDown={onKeyDown}>
        {CHOICES.map((choice, i) => {
          const active = i === selectedIndex;
          const amount = choice.kind === "percent" ? formatMinor(tipFromPercent(billMinor, choice.value), currency) : null;
          return (
            <button
              key={choice.kind === "percent" ? choice.value : choice.kind}
              id={`${id}-tip-${i}`}
              type="button"
              role="radio"
              aria-checked={active}
              tabIndex={active ? 0 : -1}
              onClick={() => select(choice)}
              className={cn(
                "flex min-h-14 flex-col items-center justify-center rounded-xl border-2 px-1 text-sm font-bold transition active:scale-95",
                "focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2",
                active ? "border-primary bg-primary text-primary-foreground" : "bg-card hover:border-primary/40",
              )}
            >
              <span>{choice.kind === "none" ? "None" : choice.kind === "percent" ? `${choice.value}%` : "Other"}</span>
              {amount && (
                <span className={cn("text-[11px] font-medium tabular-nums", active ? "text-primary-foreground/85" : "text-muted-foreground")}>
                  {amount}
                </span>
              )}
            </button>
          );
        })}
      </div>

      {value.kind === "custom" && (
        <div className="space-y-1">
          <Input
            autoFocus
            inputMode="decimal"
            aria-label="Tip amount"
            aria-invalid={!!error}
            aria-describedby={error || high ? `${id}-tip-hint` : undefined}
            placeholder="Tip amount"
            value={value.text}
            onChange={(e) => onChange({ kind: "custom", text: e.target.value })}
            className="h-12 text-lg tabular-nums"
          />
          {error && (
            <p id={`${id}-tip-hint`} className="text-xs text-destructive">
              {error}
            </p>
          )}
        </div>
      )}
      {high && (
        <p id={`${id}-tip-hint`} className="text-xs font-medium text-tone-warning-foreground" role="status">
          That tip is more than your bill — just double-check the amount.
        </p>
      )}
      {minor > 0 && !error && waiterName && (
        <p className="text-sm text-muted-foreground">
          {formatMinor(minor, currency)} goes to {waiterName}, your waiter. Thank you!
        </p>
      )}
    </section>
  );
}
