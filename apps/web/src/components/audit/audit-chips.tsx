import { AuditOutcome, AuditSeverity, type AuditActorView, type AuditCategory } from "@snapdine/types";
import { cn } from "@snapdine/ui";
import {
  CATEGORY_META,
  OUTCOME_META,
  SEVERITY_META,
  actorIcon,
  actorInitials,
  actorName,
  roleLabel,
} from "@/lib/audit/audit-ui";

// Colour never carries meaning alone: every chip pairs it with an icon and a word.

const chip = "inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-xs font-medium [&_svg]:size-3.5";

export function CategoryChip({ category, className }: { category: AuditCategory; className?: string }) {
  const meta = CATEGORY_META[category];
  if (!meta) return null;
  const Icon = meta.icon;
  return (
    <span className={cn(chip, "border bg-background text-muted-foreground", className)}>
      <Icon aria-hidden />
      {meta.label}
    </span>
  );
}

/** Shown for anything above "Info"; info entries stay quiet. */
export function SeverityMarker({
  severity,
  showInfo = false,
  className,
}: {
  severity: AuditSeverity;
  showInfo?: boolean;
  className?: string;
}) {
  if (severity === AuditSeverity.INFO && !showInfo) return null;
  const meta = SEVERITY_META[severity];
  const Icon = meta.icon;
  return (
    <span className={cn(chip, meta.className, className)}>
      <Icon aria-hidden />
      {meta.label}
    </span>
  );
}

/** Only blocked or failed attempts are flagged; success is the normal case. */
export function OutcomeChip({
  outcome,
  showSuccess = false,
  className,
}: {
  outcome: AuditOutcome;
  showSuccess?: boolean;
  className?: string;
}) {
  if (outcome === AuditOutcome.SUCCESS && !showSuccess) return null;
  const meta = OUTCOME_META[outcome];
  const Icon = meta.icon;
  return (
    <span className={cn(chip, meta.className, className)}>
      <Icon aria-hidden />
      {meta.label}
    </span>
  );
}

export function ActorAvatar({ actor, className }: { actor: AuditActorView; className?: string }) {
  const Icon = actorIcon(actor);
  return (
    <span
      aria-hidden
      className={cn(
        "grid size-9 shrink-0 place-items-center rounded-full text-xs font-bold",
        Icon ? "bg-muted text-muted-foreground" : "bg-primary/10 text-primary",
        className,
      )}
    >
      {Icon ? <Icon className="size-4" /> : actorInitials(actor)}
    </span>
  );
}

export function ActorCell({ actor, className }: { actor: AuditActorView; className?: string }) {
  const role = roleLabel(actor.role);
  const name = actorName(actor);
  return (
    <span className={cn("flex min-w-0 items-center gap-2", className)}>
      <ActorAvatar actor={actor} className="size-7" />
      <span className="min-w-0">
        <span className="block truncate text-sm font-medium">{name}</span>
        {role && role !== name && <span className="block truncate text-xs text-muted-foreground">{role}</span>}
      </span>
    </span>
  );
}
