import { describe, expect, it } from 'vitest';
import { parseCron, type Slot } from '../index.js';
import { cachedZoneCount } from '../zone.js';
import { iso, ms, thrown } from './helpers.js';

const show = (s: Slot) => [iso(s.at), s.slot, s.adjustment ?? '-'];

function forward(expr: string, tz: string, from: string, n: number): string[][] {
  const s = parseCron(expr, { tz });
  const out: Slot[] = [];
  let at = ms(from);
  for (let i = 0; i < n; i++) {
    const slot = s.next(at);
    out.push(slot);
    at = slot.at;
  }
  const back: Slot[] = [];
  for (let i = 0; i < n; i++) {
    const slot = s.previous(at);
    back.unshift(slot);
    at = slot.at - 1;
  }
  expect(back).toEqual(out);
  return out.map(show);
}

describe('fixed schedules across DST', () => {
  it('runs a gap time at the transition and merges collisions', () => {
    expect(forward('30 2 * * *', 'America/New_York', '2026-03-07T00:00:00Z', 3)).toEqual([
      ['2026-03-07T07:30:00.000Z', '2026-03-07T02:30', '-'],
      ['2026-03-08T07:00:00.000Z', '2026-03-08T02:30', 'gap'],
      ['2026-03-09T06:30:00.000Z', '2026-03-09T02:30', '-'],
    ]);
    expect(forward('0,15,30 2,3 * * *', 'America/New_York', '2026-03-08T05:00:00Z', 3)).toEqual([
      ['2026-03-08T07:00:00.000Z', '2026-03-08T02:00', 'gap'],
      ['2026-03-08T07:15:00.000Z', '2026-03-08T03:15', '-'],
      ['2026-03-08T07:30:00.000Z', '2026-03-08T03:30', '-'],
    ]);
  });

  it('runs a folded time once, on the first pass', () => {
    expect(forward('30 1 * * *', 'America/New_York', '2026-11-01T00:00:00Z', 2)).toEqual([
      ['2026-11-01T05:30:00.000Z', '2026-11-01T01:30', 'fold'],
      ['2026-11-02T06:30:00.000Z', '2026-11-02T01:30', '-'],
    ]);
    const s = parseCron('30 1 * * *', { tz: 'America/New_York' });
    expect(show(s.previous('2026-11-01T06:10:00Z'))).toEqual(['2026-11-01T05:30:00.000Z', '2026-11-01T01:30', 'fold']);
    expect(iso(s.next('2026-11-01T06:10:00Z').at)).toBe('2026-11-02T06:30:00.000Z');
  });

  it('handles Europe/Berlin', () => {
    expect(forward('30 2 * * *', 'Europe/Berlin', '2026-03-29T00:00:00Z', 1)).toEqual([
      ['2026-03-29T01:00:00.000Z', '2026-03-29T02:30', 'gap'],
    ]);
    expect(forward('30 2 * * *', 'Europe/Berlin', '2026-10-24T12:00:00Z', 1)).toEqual([
      ['2026-10-25T00:30:00.000Z', '2026-10-25T02:30', 'fold'],
    ]);
  });

  it('handles the 30-minute shift on Lord Howe', () => {
    expect(forward('15,45 1,2 * * *', 'Australia/Lord_Howe', '2026-04-04T13:00:00Z', 4)).toEqual([
      ['2026-04-04T14:15:00.000Z', '2026-04-05T01:15', '-'],
      ['2026-04-04T14:45:00.000Z', '2026-04-05T01:45', 'fold'],
      ['2026-04-04T15:45:00.000Z', '2026-04-05T02:15', '-'],
      ['2026-04-04T16:15:00.000Z', '2026-04-05T02:45', '-'],
    ]);
    expect(forward('15,45 2 * * *', 'Australia/Lord_Howe', '2026-10-03T14:00:00Z', 2)).toEqual([
      ['2026-10-03T15:30:00.000Z', '2026-10-04T02:15', 'gap'],
      ['2026-10-03T15:45:00.000Z', '2026-10-04T02:45', '-'],
    ]);
  });

  it('handles the 45-minute offset and midnight gap in Kathmandu', () => {
    expect(forward('0 9 * * *', 'Asia/Kathmandu', '2026-01-01T00:00:00Z', 1)).toEqual([
      ['2026-01-01T03:15:00.000Z', '2026-01-01T09:00', '-'],
    ]);
    expect(forward('5 0 * * *', 'Asia/Kathmandu', '1985-12-31T00:00:00Z', 1)).toEqual([
      ['1985-12-31T18:30:00.000Z', '1986-01-01T00:05', 'gap'],
    ]);
  });

  it('handles Asia/Dhaka including its 2009 transitions', () => {
    expect(forward('0 9 * * *', 'Asia/Dhaka', '2026-01-01T00:00:00Z', 1)).toEqual([
      ['2026-01-01T03:00:00.000Z', '2026-01-01T09:00', '-'],
    ]);
    expect(forward('30 23 * * *', 'Asia/Dhaka', '2009-06-19T00:00:00Z', 1)).toEqual([
      ['2009-06-19T17:00:00.000Z', '2009-06-19T23:30', 'gap'],
    ]);
    expect(forward('30 23 * * *', 'Asia/Dhaka', '2009-12-31T00:00:00Z', 2)).toEqual([
      ['2009-12-31T16:30:00.000Z', '2009-12-31T23:30', 'fold'],
      ['2010-01-01T17:30:00.000Z', '2010-01-01T23:30', '-'],
    ]);
  });

  it('keeps the original slot of a skipped calendar day in Apia', () => {
    expect(forward('0 9 * * *', 'Pacific/Apia', '2011-12-29T00:00:00Z', 3)).toEqual([
      ['2011-12-29T19:00:00.000Z', '2011-12-29T09:00', '-'],
      ['2011-12-30T10:00:00.000Z', '2011-12-30T09:00', 'gap'],
      ['2011-12-30T19:00:00.000Z', '2011-12-31T09:00', '-'],
    ]);
  });

  it('handles midnight transitions in Havana', () => {
    expect(forward('0 0 * * *', 'America/Havana', '2024-03-10T00:00:00Z', 1)).toEqual([
      ['2024-03-10T05:00:00.000Z', '2024-03-10T00:00', 'gap'],
    ]);
    expect(forward('0 0 * * *', 'America/Havana', '2024-11-03T00:00:00Z', 2)).toEqual([
      ['2024-11-03T04:00:00.000Z', '2024-11-03T00:00', 'fold'],
      ['2024-11-04T05:00:00.000Z', '2024-11-04T00:00', '-'],
    ]);
  });
});

describe('interval schedules across DST', () => {
  const times = (rows: string[][]) => rows.map((r) => r[0]);

  it('skips gap times and runs both fold passes', () => {
    expect(times(forward('*/30 1-3 * * *', 'America/New_York', '2026-03-08T05:00:00Z', 4))).toEqual([
      '2026-03-08T06:00:00.000Z',
      '2026-03-08T06:30:00.000Z',
      '2026-03-08T07:00:00.000Z',
      '2026-03-08T07:30:00.000Z',
    ]);
    const rows = forward('*/30 1 * * *', 'America/New_York', '2026-11-01T00:00:00Z', 5);
    expect(times(rows)).toEqual([
      '2026-11-01T05:00:00.000Z',
      '2026-11-01T05:30:00.000Z',
      '2026-11-01T06:00:00.000Z',
      '2026-11-01T06:30:00.000Z',
      '2026-11-02T06:00:00.000Z',
    ]);
    expect(rows[2]?.[1]).toBe(`@${ms('2026-11-01T06:00:00Z')}`);
  });

  it('skips a whole missing day in Apia', () => {
    expect(times(forward('0 */12 * * *', 'Pacific/Apia', '2011-12-29T21:00:00Z', 2))).toEqual([
      '2011-12-29T22:00:00.000Z',
      '2011-12-30T10:00:00.000Z',
    ]);
  });
});

describe('leap years and horizon', () => {
  it('finds 2024-02-29 and crosses the 2100 century gap', () => {
    const s = parseCron('0 0 29 2 *');
    expect(iso(s.next('2023-03-01T00:00:00Z').at)).toBe('2024-02-29T00:00:00.000Z');
    expect(iso(s.next('2096-02-29T00:00:00Z').at)).toBe('2104-02-29T00:00:00.000Z');
    expect(iso(s.previous('2104-02-28T00:00:00Z').at)).toBe('2096-02-29T00:00:00.000Z');
    const zoned = parseCron('0 */6 29 2 *', { tz: 'Asia/Dhaka' });
    expect(iso(zoned.next('2097-01-01T00:00:00Z').at)).toBe('2104-02-28T18:00:00.000Z');
  });

  it('fails with SCHEDULE_UNREACHABLE_DATE beyond the nine-year horizon', () => {
    const s = parseCron('0 0 29 2 MON', { dayMatch: 'all' });
    expect(iso(s.next('2015-01-01T00:00:00Z').at)).toBe('2016-02-29T00:00:00.000Z');
    expect(thrown(() => s.next('2016-03-01T00:00:00Z')).code).toBe('SCHEDULE_UNREACHABLE_DATE');
    expect(thrown(() => s.previous('2040-01-01T00:00:00Z')).code).toBe('SCHEDULE_UNREACHABLE_DATE');
  });
});

describe('time zone validation', () => {
  it.each(['Etc/GMT+5', 'Etc/UTC', 'etc/gmt', '+05:00', '-0800', 'EST', 'GMT', 'utc', 'america/new_york', 'US/Eastern', 'Mars/Olympus', 'Asia/', 'Asia//Dhaka', '', `Asia/${'a'.repeat(100)}`, 5])(
    'rejects %j',
    (tz) => {
      const err = thrown(() => parseCron('* * * * *', { tz: tz as string }));
      expect(err.code).toBe('SCHEDULE_INVALID_TZ');
      expect(err.fix).toContain('UTC');
    }
  );

  it('defaults to UTC and preserves the supplied identifier', () => {
    expect(parseCron('* * * * *').tz).toBe('UTC');
    expect(parseCron('* * * * *', { tz: 'Asia/Kolkata' }).tz).toBe('Asia/Kolkata');
    expect(parseCron('* * * * *', { tz: 'America/Argentina/Buenos_Aires' }).tz).toBe('America/Argentina/Buenos_Aires');
  });

  it('bounds the formatter cache at 128 zones', () => {
    const zones = Intl.supportedValuesOf('timeZone').filter((z) => z.includes('/'));
    const kept = parseCron('0 9 * * *', { tz: 'Asia/Dhaka' });
    for (const tz of zones.slice(0, 200)) parseCron('0 9 * * *', { tz });
    expect(cachedZoneCount()).toBe(128);
    expect(iso(kept.next('2026-01-01T00:00:00Z').at)).toBe('2026-01-01T03:00:00.000Z');
  });
});
