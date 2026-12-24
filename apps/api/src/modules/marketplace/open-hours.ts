import type { Availability, AvailabilityState } from '@snapdine/types';

export interface HoursRow {
  dayOfWeek: number; // 0 = Sunday
  opensAt: string; // "HH:mm"
  closesAt: string; // "HH:mm", "24:00" = midnight
  isClosed: boolean;
}

const WEEKDAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];

const minutes = (hhmm: string) => {
  const [h, m] = hhmm.split(':').map(Number);
  return (h ?? 0) * 60 + (m ?? 0);
};

/** Day of week (0 = Sunday) and minutes past midnight, in `timeZone`. */
export function localClock(timeZone: string, at: Date = new Date()) {
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone,
    weekday: 'short',
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: 'h23',
  }).formatToParts(at);
  const get = (type: string) => parts.find((p) => p.type === type)?.value ?? '';
  return {
    day: WEEKDAYS.indexOf(get('weekday')),
    minute: Number(get('hour')) * 60 + Number(get('minute')),
  };
}

/** A day's window as [open, close) minutes; close > 1440 means it runs past midnight. */
function windowOf(row: HoursRow): [number, number] | null {
  if (row.isClosed) return null;
  const open = minutes(row.opensAt);
  let close = minutes(row.closesAt);
  if (close <= open) close += 24 * 60; // overnight, e.g. 22:00–02:00
  return [open, close];
}

/**
 * Is the restaurant open right now, when does it close, and when does it
 * next open — all in the restaurant's own timezone. Handles overnight hours
 * (open from yesterday's window) and closed days. With no hours set, the
 * restaurant is treated as open (we never mislabel it "closed").
 */
export function openState(
  hours: HoursRow[],
  timeZone: string,
  at: Date = new Date(),
): Pick<Availability, 'openNow' | 'closesAt' | 'opensAt'> {
  if (!hours.length) return { openNow: true, closesAt: null, opensAt: null };
  const byDay = new Map(hours.map((h) => [h.dayOfWeek, h]));
  const { day, minute } = localClock(timeZone, at);

  const today = byDay.get(day);
  const todayWindow = today ? windowOf(today) : null;
  if (todayWindow && minute >= todayWindow[0] && minute < todayWindow[1]) {
    return {
      openNow: true,
      closesAt: today!.closesAt === '24:00' ? '00:00' : today!.closesAt,
      opensAt: null,
    };
  }
  // Still inside yesterday's overnight window?
  const yesterday = byDay.get((day + 6) % 7);
  const yWindow = yesterday ? windowOf(yesterday) : null;
  if (yWindow && yWindow[1] > 1440 && minute < yWindow[1] - 1440) {
    return { openNow: true, closesAt: yesterday!.closesAt, opensAt: null };
  }

  // Closed: the next opening, today (later) or on a following day.
  for (let offset = 0; offset < 7; offset++) {
    const d = (day + offset) % 7;
    const row = byDay.get(d);
    const w = row ? windowOf(row) : null;
    if (!w) continue;
    if (offset === 0 && minute >= w[0]) continue;
    return {
      openNow: false,
      closesAt: null,
      opensAt: { time: row!.opensAt, dayOfWeek: d, today: offset === 0 },
    };
  }
  return { openNow: false, closesAt: null, opensAt: null };
}

/** The at-a-glance state, from open hours and live table counts. */
export function availabilityOf(
  hours: HoursRow[],
  timeZone: string,
  tables: { available: number; total: number } | 'COUNTER',
  at: Date = new Date(),
): Availability {
  const open = openState(hours, timeZone, at);
  // Module 11: shops without tables are simply open (order at the counter).
  if (tables === 'COUNTER') {
    return {
      availableTables: 0,
      totalTables: 0,
      state: open.openNow ? 'COUNTER' : 'CLOSED',
      ...open,
    };
  }
  const state: AvailabilityState = !open.openNow
    ? 'CLOSED'
    : tables.total === 0
      ? 'NO_TABLES'
      : tables.available > 0
        ? 'AVAILABLE'
        : 'FULL';
  return {
    availableTables: tables.available,
    totalTables: tables.total,
    state,
    ...open,
  };
}
