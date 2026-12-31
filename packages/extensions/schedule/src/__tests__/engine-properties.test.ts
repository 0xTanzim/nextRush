import * as fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { parseCron, ScheduleError, type Slot } from '../index.js';
import { DAY, HOUR, MIN, ms, thrown } from './helpers.js';

const SEED = 20261231;
const ZONES = ['UTC', 'America/New_York', 'Europe/Berlin', 'Australia/Lord_Howe', 'Asia/Kathmandu', 'Asia/Dhaka', 'Pacific/Apia', 'America/Havana'];
const TRANSITIONS: [string, string][] = [
  ['America/New_York', '2026-03-08T07:00:00Z'],
  ['America/New_York', '2026-11-01T06:00:00Z'],
  ['Europe/Berlin', '2026-03-29T01:00:00Z'],
  ['Europe/Berlin', '2026-10-25T01:00:00Z'],
  ['Australia/Lord_Howe', '2026-04-04T15:00:00Z'],
  ['Australia/Lord_Howe', '2026-10-03T15:30:00Z'],
  ['Asia/Kathmandu', '1985-12-31T18:30:00Z'],
  ['Asia/Dhaka', '2009-06-19T17:00:00Z'],
  ['Asia/Dhaka', '2009-12-31T17:00:00Z'],
  ['Pacific/Apia', '2011-12-30T10:00:00Z'],
  ['America/Havana', '2024-03-10T05:00:00Z'],
  ['America/Havana', '2024-11-03T05:00:00Z'],
];

const list = (min: number, max: number, maxLength = 4) =>
  fc.uniqueArray(fc.integer({ min, max }), { minLength: 1, maxLength });

const exprArb = fc
  .record({
    m: fc.oneof(list(0, 59).map((l) => l.join(',')), fc.integer({ min: 5, max: 30 }).map((n) => `*/${n}`)),
    h: fc.oneof(list(0, 23).map((l) => l.join(',')), fc.constant('*'), fc.integer({ min: 2, max: 8 }).map((n) => `*/${n}`)),
    dom: fc.oneof(fc.constant('*'), list(1, 28).map((l) => l.join(','))),
    mon: fc.oneof(fc.constant('*'), list(1, 12).map((l) => l.join(','))),
    dow: fc.oneof(fc.constant('*'), list(0, 7).map((l) => l.join(','))),
  })
  .map((f) => `${f.m} ${f.h} ${f.dom} ${f.mon} ${f.dow}`);

const instantArb = fc.integer({ min: ms('1990-01-01T00:00:00Z'), max: ms('2100-01-01T00:00:00Z') });

function wallReader(tz: string): (t: number) => number {
  const f = new Intl.DateTimeFormat('en-US', {
    timeZone: tz, hourCycle: 'h23', year: 'numeric', month: 'numeric', day: 'numeric', hour: 'numeric', minute: 'numeric',
  });
  return (t) => {
    const p: Record<string, number> = {};
    for (const part of f.formatToParts(t)) p[part.type] = Number(part.value);
    return Date.UTC(p.year!, p.month! - 1, p.day!, p.hour!, p.minute!);
  };
}

describe('engine properties', async () => {
  it('next() is strictly monotonic and symmetric with previous()', async () => {
    await fc.assert(
      fc.property(exprArb, fc.constantFrom(...ZONES), instantArb, fc.constantFrom('any' as const, 'all' as const), (expr, tz, t, dayMatch) => {
        const s = parseCron(expr, { tz, dayMatch });
        const a = s.next(t);
        const b = s.next(a.at);
        expect(a.at).toBeGreaterThan(t);
        expect(b.at).toBeGreaterThan(a.at);
        expect(s.previous(a.at)).toEqual(a);
        expect(s.previous(b.at - 1)).toEqual(a);
        expect(s.next(a.at - 1)).toEqual(a);
        const p = s.previous(t);
        expect(p.at).toBeLessThanOrEqual(t);
        expect(s.next(p.at)).toEqual(a);
      }),
      { seed: SEED, numRuns: 300 }
    );
  });

  it('matches a brute-force minute scan in UTC', async () => {
    await fc.assert(
      fc.property(list(0, 59), list(0, 23), list(0, 6), instantArb, (m, h, d, t) => {
        const s = parseCron(`${m.join(',')} ${h.join(',')} * * ${d.join(',')}`);
        const hit = (x: number) => {
          const dt = new Date(x);
          return m.includes(dt.getUTCMinutes()) && h.includes(dt.getUTCHours()) && d.includes(dt.getUTCDay());
        };
        let x = Math.floor(t / MIN) * MIN + MIN;
        while (!hit(x)) x += MIN;
        expect(s.next(t).at).toBe(x);
        let y = Math.floor(t / MIN) * MIN;
        while (!hit(y)) y -= MIN;
        expect(s.previous(t).at).toBe(y);
      }),
      { seed: SEED, numRuns: 60 }
    );
  });

  it.each(TRANSITIONS)('agrees with a brute-force oracle around %s %s', async (tz, when) => {
    const center = ms(when);
    const read = wallReader(tz);
    const before = read(center - MIN) - (center - MIN);
    const after = read(center) - center;
    const start = center - 6 * HOUR;
    const end = center + 6 * HOUR;
    const wallOf = (t: number) => t + (t < center ? before : after);
    const label = (w: number) => new Date(w).toISOString().slice(0, 16);

    await fc.assert(
      fc.property(list(0, 59, 3), list(0, 23, 8), fc.integer({ min: start, max: end }), (m, h, probe) => {
        const hours = [...new Set([...h, 0, 1, 2, 23])];
        const hit = (w: number) => {
          const dt = new Date(w);
          return m.includes(dt.getUTCMinutes()) && hours.includes(dt.getUTCHours());
        };
        const interval: number[] = [];
        for (let t = start - 2 * DAY; t <= end + 2 * DAY; t += MIN) if (hit(wallOf(t))) interval.push(t);

        const fixed = new Map<number, Slot>();
        for (let w = start - 3 * DAY; w <= end + 3 * DAY; w += MIN) {
          if (!hit(w)) continue;
          const first = w - before < center ? w - before : undefined;
          const second = w - after >= center ? w - after : undefined;
          const slot: Slot =
            first === undefined && second === undefined
              ? { at: center, slot: label(w), adjustment: 'gap' }
              : first !== undefined && second !== undefined
                ? { at: first, slot: label(w), adjustment: 'fold' }
                : { at: (first ?? second)!, slot: label(w) };
          if (!fixed.has(slot.at)) fixed.set(slot.at, slot);
        }
        const fixedList = [...fixed.values()].sort((a, b) => a.at - b.at);

        const f = parseCron(`${m.join(',')} ${hours.join(',')} * * *`, { tz });
        expect(f.next(probe)).toEqual(fixedList.find((s) => s.at > probe));
        expect(f.previous(probe)).toEqual(fixedList.findLast((s) => s.at <= probe));

        const i = parseCron(`${m.map((v) => `${v}-${v}/1`).join(',')} ${hours.join(',')} * * *`, { tz });
        expect(i.next(probe).at).toBe(interval.find((t) => t > probe));
        expect(i.previous(probe).at).toBe(interval.findLast((t) => t <= probe));
      }),
      { seed: SEED, numRuns: 8 }
    );
  });

  it('bounds work on hostile and fuzzed input', async () => {
    const alphabet = fc.constantFrom(...'0123456789*/,-? #LWJANSUMOTFR@\t\n'.split(''));
    const hostile = fc.oneof(
      fc.string({ maxLength: 400 }),
      fc.array(alphabet, { maxLength: 300 }).map((a) => a.join('')),
      fc.tuple(fc.nat(), fc.nat(), fc.nat()).map(([a, b, c]) => `${a}-${b}/${c} * * * *`)
    );
    const began = performance.now();
    await fc.assert(
      fc.property(hostile, (expr) => {
        try {
          const s = parseCron(expr, { dayMatch: 'all' });
          expect(['fixed', 'interval']).toContain(s.kind);
        } catch (err) {
          expect(err).toBeInstanceOf(ScheduleError);
          expect((err as ScheduleError).code).toMatch(/^SCHEDULE_(INVALID_CRON|UNREACHABLE_DATE)$/);
        }
      }),
      { seed: SEED, numRuns: 2000 }
    );
    expect(performance.now() - began).toBeLessThan(5000);
    const rare = parseCron('59 23 29 2 MON', { dayMatch: 'all', tz: 'America/New_York' });
    const t0 = performance.now();
    expect(thrown(() => rare.next('2016-03-02T00:00:00Z')).code).toBe('SCHEDULE_UNREACHABLE_DATE');
    expect(performance.now() - t0).toBeLessThan(1000);
  });
});
