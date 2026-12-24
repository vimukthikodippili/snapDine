'use client';

import * as React from 'react';

// One shared clock for every ElapsedTime on the page: a floor of 60 tiles
// runs a single 30s interval instead of 60 timers.
const TICK_MS = 30_000;
const listeners = new Set<() => void>();
let timer: ReturnType<typeof setInterval> | null = null;
let now = Date.now();

function subscribe(listener: () => void) {
  listeners.add(listener);
  if (!timer) {
    now = Date.now();
    timer = setInterval(() => {
      now = Date.now();
      listeners.forEach((l) => l());
    }, TICK_MS);
  }
  return () => {
    listeners.delete(listener);
    if (listeners.size === 0 && timer) {
      clearInterval(timer);
      timer = null;
    }
  };
}

export function useNow(): number {
  return React.useSyncExternalStore(
    subscribe,
    () => now,
    () => now,
  );
}

/** "just now", "4m", "1h 05m", "2d" */
export function formatElapsed(fromIso: string, nowMs: number): string {
  const minutes = Math.max(0, Math.floor((nowMs - Date.parse(fromIso)) / 60_000));
  if (minutes < 1) return 'just now';
  if (minutes < 60) return `${minutes}m`;
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return `${hours}h ${String(minutes % 60).padStart(2, '0')}m`;
  return `${Math.floor(hours / 24)}d`;
}

/** Long form for screen readers: "12 minutes", "1 hour 5 minutes". */
export function describeElapsed(fromIso: string, nowMs: number): string {
  const minutes = Math.max(0, Math.floor((nowMs - Date.parse(fromIso)) / 60_000));
  if (minutes < 1) return 'less than a minute';
  const hours = Math.floor(minutes / 60);
  const rest = minutes % 60;
  const plural = (n: number, unit: string) => `${n} ${unit}${n === 1 ? '' : 's'}`;
  if (!hours) return plural(minutes, 'minute');
  return rest ? `${plural(hours, 'hour')} ${plural(rest, 'minute')}` : plural(hours, 'hour');
}

export function ElapsedTime({
  since,
  className,
}: {
  since: string;
  className?: string;
}) {
  const nowMs = useNow();
  return (
    <time
      dateTime={since}
      title={new Date(since).toLocaleString()}
      className={className}
    >
      {formatElapsed(since, nowMs)}
    </time>
  );
}
