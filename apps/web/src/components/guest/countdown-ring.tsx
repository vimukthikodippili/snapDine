"use client";

import { cn } from "@snapdine/ui";
import { formatClock, useSecondTicker } from "@/lib/kitchen/kitchen-time";

/**
 * Pure: how far along the cook is. `progress` 0→1 fills the ring;
 * `remainingMs` is negative once the estimate has passed.
 */
export function cookProgress(
  opts: { estimatedReadyAt: string; acceptedAt: string | null; cookMinutes: number | null },
  serverNow: number,
) {
  const end = Date.parse(opts.estimatedReadyAt);
  const total = opts.cookMinutes
    ? opts.cookMinutes * 60_000
    : opts.acceptedAt
      ? end - Date.parse(opts.acceptedAt)
      : 0;
  const remainingMs = end - serverNow;
  const progress = total > 0 ? Math.min(1, Math.max(0, 1 - remainingMs / total)) : remainingMs <= 0 ? 1 : 0;
  return { remainingMs, progress, overdue: remainingMs < 0 };
}

const SIZE = 208;
const STROKE = 14;
const R = (SIZE - STROKE) / 2;
const C = 2 * Math.PI * R;

/**
 * The live countdown guests watch: a ring that fills as the food cooks and
 * a big "8:32" in the middle. Timed in server time (`offset`), so a phone
 * with a wrong clock still shows the kitchen's exact estimate. Running
 * over is shown calmly — never in alarm red to a hungry guest.
 */
export function CountdownRing({
  estimatedReadyAt,
  acceptedAt,
  cookMinutes,
  offset,
  className,
}: {
  estimatedReadyAt: string;
  acceptedAt: string | null;
  cookMinutes: number | null;
  offset: number;
  className?: string;
}) {
  const now = useSecondTicker();
  const { remainingMs, progress, overdue } = cookProgress({ estimatedReadyAt, acceptedAt, cookMinutes }, now + offset);
  const readyAround = new Date(estimatedReadyAt).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" });

  return (
    <div className={cn("flex flex-col items-center gap-3", className)}>
      <div className="relative" style={{ width: SIZE, height: SIZE }}>
        <svg
          width={SIZE}
          height={SIZE}
          viewBox={`0 0 ${SIZE} ${SIZE}`}
          className="-rotate-90"
          role="progressbar"
          aria-label="Cooking progress"
          aria-valuemin={0}
          aria-valuemax={100}
          aria-valuenow={Math.round(progress * 100)}
        >
          <circle cx={SIZE / 2} cy={SIZE / 2} r={R} fill="none" strokeWidth={STROKE} className="stroke-muted" />
          <circle
            cx={SIZE / 2}
            cy={SIZE / 2}
            r={R}
            fill="none"
            strokeWidth={STROKE}
            strokeLinecap="round"
            strokeDasharray={C}
            strokeDashoffset={C * (1 - progress)}
            className="stroke-primary motion-safe:transition-[stroke-dashoffset] motion-safe:duration-1000 motion-safe:ease-linear"
          />
        </svg>
        <div className="absolute inset-0 flex flex-col items-center justify-center text-center" role="timer" aria-live="off">
          {overdue ? (
            <>
              <span className="text-2xl font-black leading-tight">Almost</span>
              <span className="text-2xl font-black leading-tight">there</span>
            </>
          ) : (
            <>
              <span className="text-5xl font-black tabular-nums tracking-tight">{formatClock(remainingMs)}</span>
              <span className="text-sm font-medium text-muted-foreground">left</span>
            </>
          )}
        </div>
      </div>
      <p className="text-center text-sm text-muted-foreground">
        {overdue ? "Taking a little longer — your food is nearly ready." : `Ready around ${readyAround}`}
      </p>
    </div>
  );
}
