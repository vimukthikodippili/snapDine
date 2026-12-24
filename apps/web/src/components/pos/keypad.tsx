"use client";

import { cn } from "@snapdine/ui";
import { Delete } from "lucide-react";

// A big touch keypad for amounts and PINs. Keyboard typing works too (the
// owning screen handles keys); this is for fingers on a tablet till.

export type KeypadKey = "0" | "1" | "2" | "3" | "4" | "5" | "6" | "7" | "8" | "9" | "00" | "." | "back";

export function Keypad({
  onKey,
  decimal = true,
  disabled,
  className,
}: {
  onKey: (key: KeypadKey) => void;
  /** Amounts show "." and "00"; PINs don't. */
  decimal?: boolean;
  disabled?: boolean;
  className?: string;
}) {
  const keys: KeypadKey[] = ["1", "2", "3", "4", "5", "6", "7", "8", "9", decimal ? "." : "00", "0", "back"];
  return (
    <div className={cn("grid grid-cols-3 gap-2", className)}>
      {keys.map((key) =>
        !decimal && key === "00" ? (
          <span key={key} aria-hidden />
        ) : (
          <button
            key={key}
            type="button"
            disabled={disabled}
            onClick={() => onKey(key)}
            aria-label={key === "back" ? "Delete" : key}
            className="flex h-14 items-center justify-center rounded-xl border bg-background text-xl font-semibold tabular-nums shadow-sm transition active:scale-95 hover:bg-accent disabled:opacity-40"
          >
            {key === "back" ? <Delete className="size-5" aria-hidden /> : key}
          </button>
        ),
      )}
    </div>
  );
}

/** Applies a key to an amount being typed ("12.5" + "0" → "12.50"; max 2 decimals). */
export function typeAmount(current: string, key: KeypadKey, maxLength = 9): string {
  if (key === "back") return current.slice(0, -1);
  if (key === ".") return current.includes(".") ? current : `${current || "0"}.`;
  const next = current === "0" && key !== "00" ? key : current + key;
  const [, fraction] = next.split(".");
  if (fraction && fraction.length > 2) return current;
  if (next.replace(".", "").length > maxLength) return current;
  return next === "00" ? "0" : next;
}
