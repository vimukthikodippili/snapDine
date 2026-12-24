import { zonedDayStart } from './local-date';

describe('zonedDayStart', () => {
  it('finds local midnight in a fixed-offset zone', () => {
    expect(zonedDayStart('2026-12-24', 'Asia/Kolkata').toISOString()).toBe(
      '2026-12-23T18:30:00.000Z',
    );
  });

  it('handles zones ahead of and behind UTC', () => {
    expect(zonedDayStart('2026-12-24', 'UTC').toISOString()).toBe(
      '2026-12-24T00:00:00.000Z',
    );
    expect(zonedDayStart('2026-12-24', 'America/New_York').toISOString()).toBe(
      '2026-12-24T05:00:00.000Z',
    );
  });

  it('is right on a daylight-saving change day', () => {
    // London springs forward at 01:00 UTC on 2026-03-29; midnight is still GMT.
    expect(zonedDayStart('2026-03-29', 'Europe/London').toISOString()).toBe(
      '2026-03-29T00:00:00.000Z',
    );
    // The day after, midnight is BST (UTC+1).
    expect(zonedDayStart('2026-03-30', 'Europe/London').toISOString()).toBe(
      '2026-03-29T23:00:00.000Z',
    );
  });
});
