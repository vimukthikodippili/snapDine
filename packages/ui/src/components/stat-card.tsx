import { ArrowDownRight, ArrowUpRight, Minus, type LucideIcon } from 'lucide-react';
import * as React from 'react';
import { cn } from '../lib/utils';
import { Skeleton } from './skeleton';

export interface StatCardProps {
  label: string;
  value: React.ReactNode;
  icon?: LucideIcon;
  /** Percent change vs the comparison period; null hides the chip. */
  changePercent?: number | null;
  comparisonLabel?: string;
  /** For metrics where lower is better (e.g. cook time). */
  invert?: boolean;
  loading?: boolean;
  className?: string;
}

// Headline metric with an accessible change chip: direction is shown by
// arrow + sign + color, never color alone.
export function StatCard({
  label,
  value,
  icon: Icon,
  changePercent,
  comparisonLabel = 'vs last week',
  invert,
  loading,
  className,
}: StatCardProps) {
  const hasChange = typeof changePercent === 'number' && Number.isFinite(changePercent);
  const flat = hasChange && Math.abs(changePercent!) < 0.5;
  const up = hasChange && changePercent! > 0;
  const good = flat ? null : invert ? !up : up;
  const Arrow = flat ? Minus : up ? ArrowUpRight : ArrowDownRight;

  return (
    <div className={cn('rounded-xl border bg-card p-5 shadow-soft', className)}>
      <div className="flex items-center justify-between gap-2">
        <p className="text-sm font-medium text-muted-foreground">{label}</p>
        {Icon && (
          <span className="flex size-9 items-center justify-center rounded-lg bg-primary/10 text-primary">
            <Icon className="size-4" aria-hidden />
          </span>
        )}
      </div>
      {loading ? (
        <Skeleton className="mt-3 h-9 w-32" />
      ) : (
        // Proportional (not tabular) figures: a standalone big number looks
        // loose with every digit set to the width of a 0.
        <p className="mt-2 text-3xl font-semibold tracking-tight">{value}</p>
      )}
      <div className="mt-2 h-5 text-xs">
        {!loading && hasChange && (
          <span className="inline-flex items-center gap-1.5">
            <span
              className={cn(
                'inline-flex items-center gap-0.5 rounded-full px-1.5 py-0.5 font-semibold',
                good === null
                  ? 'bg-tone-neutral-subtle text-tone-neutral-foreground'
                  : good
                    ? 'bg-tone-success-subtle text-tone-success-foreground'
                    : 'bg-tone-danger-subtle text-tone-danger-foreground',
              )}
            >
              <Arrow className="size-3.5" aria-hidden />
              {flat ? '0%' : `${up ? '+' : ''}${changePercent!.toFixed(0)}%`}
            </span>
            <span className="text-muted-foreground">{comparisonLabel}</span>
          </span>
        )}
      </div>
    </div>
  );
}
