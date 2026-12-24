import * as React from 'react';
import { cn } from '../lib/utils';

// Wordmark: a QR-ish plate glyph + "SnapDine". Pure SVG/CSS so it inherits
// theme colors and renders crisply at any size.
export function Logo({
  className,
  showText = true,
}: {
  className?: string;
  showText?: boolean;
}) {
  return (
    <span className={cn('inline-flex items-center gap-2', className)}>
      <svg
        viewBox="0 0 32 32"
        className="size-8 shrink-0"
        aria-hidden
        focusable="false"
      >
        <rect width="32" height="32" rx="9" className="fill-primary" />
        <circle
          cx="16"
          cy="16"
          r="8.5"
          className="fill-none stroke-primary-foreground"
          strokeWidth="2.2"
        />
        <rect
          x="12.5"
          y="12.5"
          width="3"
          height="3"
          rx="0.6"
          className="fill-primary-foreground"
        />
        <rect
          x="16.5"
          y="16.5"
          width="3"
          height="3"
          rx="0.6"
          className="fill-primary-foreground"
        />
      </svg>
      {showText && (
        <span className="text-lg font-bold tracking-tight">
          Snap<span className="text-primary">Dine</span>
        </span>
      )}
    </span>
  );
}

export function PageHeader({
  title,
  description,
  actions,
  className,
}: {
  title: React.ReactNode;
  description?: React.ReactNode;
  actions?: React.ReactNode;
  className?: string;
}) {
  return (
    <div
      className={cn(
        'flex flex-col gap-4 sm:flex-row sm:items-end sm:justify-between',
        className,
      )}
    >
      <div className="space-y-1">
        <h1 className="text-2xl font-bold tracking-tight sm:text-3xl">
          {title}
        </h1>
        {description && (
          <p className="text-muted-foreground">{description}</p>
        )}
      </div>
      {actions && <div className="flex items-center gap-2">{actions}</div>}
    </div>
  );
}
