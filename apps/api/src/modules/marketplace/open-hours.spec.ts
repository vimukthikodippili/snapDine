import { distanceKm, priceLevel } from './derive';
import { availabilityOf, HoursRow, openState } from './open-hours';

// 2026-10-21 is a Wednesday (day 3). Asia/Kolkata = UTC+5:30.
const ist = (hhmm: string, date = '2026-10-21') =>
  new Date(`${date}T${hhmm}:00+05:30`);
const day = (
  dayOfWeek: number,
  opensAt: string,
  closesAt: string,
  isClosed = false,
): HoursRow => ({
  dayOfWeek,
  opensAt,
  closesAt,
  isClosed,
});
const week = (opensAt: string, closesAt: string) =>
  [0, 1, 2, 3, 4, 5, 6].map((d) => day(d, opensAt, closesAt));

describe('openState', () => {
  const tz = 'Asia/Kolkata';

  it('is open inside today’s hours, in the restaurant’s own timezone', () => {
    expect(openState(week('11:00', '23:00'), tz, ist('12:30'))).toEqual({
      openNow: true,
      closesAt: '23:00',
      opensAt: null,
    });
    // 06:30 UTC is 12:00 in Kolkata — the server's clock zone doesn't matter.
    expect(
      openState(week('11:00', '23:00'), tz, new Date('2026-10-21T06:30:00Z'))
        .openNow,
    ).toBe(true);
  });

  it('knows when it opens next when closed', () => {
    expect(openState(week('11:00', '23:00'), tz, ist('09:00'))).toEqual({
      openNow: false,
      closesAt: null,
      opensAt: { time: '11:00', dayOfWeek: 3, today: true },
    });
    expect(openState(week('11:00', '23:00'), tz, ist('23:30')).opensAt).toEqual(
      {
        time: '11:00',
        dayOfWeek: 4,
        today: false,
      },
    );
  });

  it('handles hours that run past midnight', () => {
    const late = week('18:00', '02:00');
    expect(openState(late, tz, ist('23:30')).openNow).toBe(true);
    // 01:00 on Thursday is still Wednesday night's service.
    expect(openState(late, tz, ist('01:00', '2026-10-22'))).toMatchObject({
      openNow: true,
      closesAt: '02:00',
    });
    expect(openState(late, tz, ist('03:00', '2026-10-22')).openNow).toBe(false);
  });

  it('skips closed days and treats “no hours set” as open', () => {
    const hours = [
      ...week('11:00', '22:00').filter((d) => d.dayOfWeek !== 3),
      day(3, '11:00', '22:00', true),
    ];
    expect(openState(hours, tz, ist('12:00'))).toMatchObject({
      openNow: false,
      opensAt: { dayOfWeek: 4, today: false },
    });
    expect(openState([], tz, ist('04:00')).openNow).toBe(true);
  });
});

describe('availabilityOf', () => {
  const hours = week('11:00', '23:00');
  it.each([
    [{ available: 3, total: 10 }, '12:00', 'AVAILABLE'],
    [{ available: 0, total: 10 }, '12:00', 'FULL'],
    [{ available: 0, total: 0 }, '12:00', 'NO_TABLES'],
    [{ available: 5, total: 10 }, '08:00', 'CLOSED'],
  ])('%o at %s → %s', (tables, at, state) => {
    expect(availabilityOf(hours, 'Asia/Kolkata', tables, ist(at)).state).toBe(
      state,
    );
  });
});

describe('derived values', () => {
  it('bands the median dish price per currency', () => {
    expect(priceLevel(180, 'INR')).toBe(1);
    expect(priceLevel(250, 'INR')).toBe(2);
    expect(priceLevel(650, 'INR')).toBe(3);
    expect(priceLevel(20, 'USD')).toBe(2);
    expect(priceLevel(null, 'INR')).toBeNull();
  });

  it('measures great-circle distance', () => {
    // Bandra → Colaba, Mumbai: ≈ 17 km as the crow flies
    const km = distanceKm(
      { lat: 19.0596, lng: 72.8295 },
      { lat: 18.9067, lng: 72.8147 },
    );
    expect(km).toBeGreaterThan(16);
    expect(km).toBeLessThan(18);
    expect(distanceKm({ lat: 1, lng: 1 }, { lat: 1, lng: 1 })).toBe(0);
  });
});
