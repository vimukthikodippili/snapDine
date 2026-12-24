import type { AuditChange } from "@snapdine/types";
import { cn } from "@snapdine/ui";
import { Minus, Plus } from "lucide-react";
import { fieldLabel, formatValue } from "@/lib/audit/audit-ui";

/**
 * Field-by-field before/after. The old value is marked "−" and labelled
 * Before, the new one "+" and After, so the change reads without colour.
 */
export function DiffViewer({ changes, className }: { changes: Record<string, AuditChange>; className?: string }) {
  const fields = Object.entries(changes);
  if (!fields.length) return null;
  return (
    <dl className={cn("divide-y overflow-hidden rounded-xl border", className)}>
      {fields.map(([field, change]) => {
        const before = formatValue(change.from);
        const after = formatValue(change.to);
        return (
          <div key={field} className="grid gap-1.5 px-4 py-3">
            <dt className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">{fieldLabel(field)}</dt>
            <dd className="grid gap-1 text-sm">
              <DiffLine kind="before" value={before} />
              <DiffLine kind="after" value={after} />
            </dd>
          </div>
        );
      })}
    </dl>
  );
}

function DiffLine({ kind, value }: { kind: "before" | "after"; value: string | null }) {
  const before = kind === "before";
  const Icon = before ? Minus : Plus;
  return (
    <span
      data-testid={`diff-${kind}`}
      className={cn(
        "flex items-start gap-2 rounded-md px-2 py-1",
        before ? "bg-tone-danger-subtle/60 text-foreground/80" : "bg-tone-success-subtle/60 text-foreground",
      )}
    >
      <Icon
        aria-hidden
        className={cn("mt-0.5 size-3.5 shrink-0", before ? "text-tone-danger-foreground" : "text-tone-success-foreground")}
      />
      <span className="sr-only">{before ? "Before:" : "After:"}</span>
      <span className="w-12 shrink-0 text-xs font-medium text-muted-foreground" aria-hidden>
        {before ? "Before" : "After"}
      </span>
      <span className={cn("min-w-0 break-words", before && value !== null && "line-through decoration-1")}>
        {value ?? <span className="text-muted-foreground">—</span>}
      </span>
    </span>
  );
}
