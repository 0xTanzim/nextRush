import { NextRushError } from '@nextrush/errors';
import { describe, expect, it } from 'vitest';
import { parseCron, ScheduleError } from '../index.js';
import { iso, thrown } from './helpers.js';

const FROM = '2026-01-01T00:00:00Z';

function upcoming(expr: string, n: number, from = FROM, dayMatch?: 'any' | 'all'): string[] {
  const s = parseCron(expr, dayMatch ? { dayMatch } : {});
  const out: string[] = [];
  let at: string | number = from;
  for (let i = 0; i < n; i++) {
    at = s.next(at).at;
    out.push(iso(at));
  }
  return out;
}

describe('cron expression parsing', () => {
  it('evaluates lists, ranges, steps, and names', () => {
    expect(upcoming('0,30 9-10 * * *', 5)).toEqual([
      '2026-01-01T09:00:00.000Z',
      '2026-01-01T09:30:00.000Z',
      '2026-01-01T10:00:00.000Z',
      '2026-01-01T10:30:00.000Z',
      '2026-01-02T09:00:00.000Z',
    ]);
    expect(upcoming('*/20 10-14/2 * * *', 4)).toEqual([
      '2026-01-01T10:00:00.000Z',
      '2026-01-01T10:20:00.000Z',
      '2026-01-01T10:40:00.000Z',
      '2026-01-01T12:00:00.000Z',
    ]);
    expect(upcoming('5/25 0 * * *', 3)).toEqual([
      '2026-01-01T00:05:00.000Z',
      '2026-01-01T00:30:00.000Z',
      '2026-01-01T00:55:00.000Z',
    ]);
    expect(upcoming('0 0 * jul,DEC mon-wed', 4)).toEqual([
      '2026-07-01T00:00:00.000Z',
      '2026-07-06T00:00:00.000Z',
      '2026-07-07T00:00:00.000Z',
      '2026-07-08T00:00:00.000Z',
    ]);
  });

  it('treats 0, 7, and SUN as Sunday', () => {
    for (const dow of ['0', '7', 'SUN', '0,7']) {
      expect(upcoming(`0 12 * * ${dow}`, 1)).toEqual(['2026-01-04T12:00:00.000Z']);
    }
    expect(upcoming('0 12 * * 6-7', 2)).toEqual(['2026-01-03T12:00:00.000Z', '2026-01-04T12:00:00.000Z']);
  });

  it.each([
    ['@hourly', '2026-01-01T01:00:00.000Z', 'interval'],
    ['@daily', '2026-01-02T00:00:00.000Z', 'fixed'],
    ['@weekly', '2026-01-04T00:00:00.000Z', 'fixed'],
    ['@monthly', '2026-02-01T00:00:00.000Z', 'fixed'],
    ['@yearly', '2027-01-01T00:00:00.000Z', 'fixed'],
  ])('expands preset %s', (preset, expected, kind) => {
    expect(upcoming(preset, 1)).toEqual([expected]);
    expect(parseCron(preset).kind).toBe(kind);
  });

  it('classifies wildcard or stepped minute and hour fields as interval', () => {
    for (const e of ['* 3 * * *', '0 * * * *', '*/5 3 * * *', '0 1-5/2 * * *', '10/5 2 * * *']) {
      expect(parseCron(e).kind).toBe('interval');
    }
    for (const e of ['0 9 * * *', '0,30 9-17 * * *', '0 9 */2 * *']) {
      expect(parseCron(e).kind).toBe('fixed');
    }
  });

  it('requires an explicit dayMatch when both day fields are restricted', () => {
    const err = thrown(() => parseCron('0 0 13 * FRI'));
    expect(err).toBeInstanceOf(ScheduleError);
    expect(err).toBeInstanceOf(NextRushError);
    expect(err.code).toBe('SCHEDULE_AMBIGUOUS_DAY');
    expect(err.fix).toContain('dayMatch');
    expect(upcoming('0 0 13 * FRI', 2, FROM, 'all')).toEqual(['2026-02-13T00:00:00.000Z', '2026-03-13T00:00:00.000Z']);
    expect(upcoming('0 0 13 * FRI', 3, FROM, 'any')).toEqual([
      '2026-01-02T00:00:00.000Z',
      '2026-01-09T00:00:00.000Z',
      '2026-01-13T00:00:00.000Z',
    ]);
  });

  it.each(['0 0 30 2 *', '0 0 31 2 *', '0 0 31 4 *', '0 0 31 6 *', '0 0 31 9 *', '0 0 31 11 *', '0 0 30-31 FEB *'])(
    'rejects impossible date %s',
    (e) => {
      expect(thrown(() => parseCron(e)).code).toBe('SCHEDULE_UNREACHABLE_DATE');
    }
  );

  it('skips nonexistent days when another listed date exists', () => {
    expect(upcoming('0 0 31 * *', 3)).toEqual([
      '2026-01-31T00:00:00.000Z',
      '2026-03-31T00:00:00.000Z',
      '2026-05-31T00:00:00.000Z',
    ]);
    expect(upcoming('0 0 31 2 MON', 1, FROM, 'any')).toEqual(['2026-02-02T00:00:00.000Z']);
  });

  it('points six-field expressions to everyMs', () => {
    const err = thrown(() => parseCron('*/10 * * * * *'));
    expect(err.code).toBe('SCHEDULE_INVALID_CRON');
    expect(err.fix).toContain('{ everyMs: 10_000 }');
  });

  it.each(['0 0 ? * MON', '0 0 L * *', '0 0 15W * *', '0 0 LW * *', '0 0 * * 5L', '0 0 * * 5#2', '0 0 * * MON#1'])(
    'rejects Quartz extension %s with a specific fix',
    (e) => {
      const err = thrown(() => parseCron(e));
      expect(err.code).toBe('SCHEDULE_INVALID_CRON');
      expect(err.fix).toContain('Quartz');
    }
  );

  it.each([
    '',
    '   ',
    '* * * *',
    '* * * * * * *',
    '60 * * * *',
    '* 24 * * *',
    '* * 0 * *',
    '* * 32 * *',
    '* * * 13 *',
    '* * * * 8',
    '*/0 * * * *',
    '*/61 * * * *',
    '5-1 * * * *',
    '1,,2 * * * *',
    ',1 * * * *',
    '1, * * * *',
    '-1 * * * *',
    '1- * * * *',
    '*/ * * * *',
    '1.5 * * * *',
    '0-99999999999 * * * *',
    'MON * * * *',
    '* * * FOO *',
    '@reboot',
    '@constructor',
    '*-5 * * * *',
    '1/2/3 * * * *',
    'a'.repeat(257),
    `0 0 * * *${' '.repeat(300)}`,
  ])('rejects malformed expression %j', (e) => {
    const err = thrown(() => parseCron(e));
    expect(err.code).toBe('SCHEDULE_INVALID_CRON');
    expect(err.status).toBe(400);
    expect(err.fix?.length).toBeGreaterThan(10);
  });

  it('rejects non-string input and unknown dayMatch', () => {
    expect(thrown(() => parseCron(42 as never)).code).toBe('SCHEDULE_INVALID_CRON');
    expect(thrown(() => parseCron({} as never)).code).toBe('SCHEDULE_INVALID_CRON');
    expect(thrown(() => parseCron('* * * * *', { dayMatch: 'or' as never })).code).toBe('SCHEDULE_INVALID_OPTIONS');
  });

  it('sanitizes and truncates echoed input', () => {
    const err = thrown(() => parseCron(`bad\nINJECTED\u001b[31m\u2028${'x'.repeat(200)}`));
    expect(err.message).not.toMatch(/[\n\r\u2028]|\p{Cc}/u);
    expect(err.message?.length).toBeLessThan(200);
    const hostile = { toString: () => { throw new Error('no'); } };
    expect(thrown(() => parseCron(hostile as never)).code).toBe('SCHEDULE_INVALID_CRON');
  });
});

describe('fixed-period schedules', () => {
  it('anchors everyMs to the Unix epoch', () => {
    const s = parseCron({ everyMs: 10_000 });
    expect(s.kind).toBe('interval');
    expect(s.next(25_000)).toEqual({ at: 30_000, slot: '@30000' });
    expect(s.next(30_000)).toEqual({ at: 40_000, slot: '@40000' });
    expect(s.previous(30_000)).toEqual({ at: 30_000, slot: '@30000' });
    expect(s.previous(29_999)).toEqual({ at: 20_000, slot: '@20000' });
  });

  it.each([999, 0, -1000, 1500.5, Number.NaN, Infinity, 2 ** 60])('rejects everyMs %s', (everyMs) => {
    expect(thrown(() => parseCron({ everyMs })).code).toBe('SCHEDULE_INVALID_CRON');
  });
});

describe('instant parsing', () => {
  it('accepts epoch milliseconds and offset ISO strings', () => {
    const s = parseCron('0 * * * *');
    const expected = Date.parse('2026-01-01T05:00:00Z');
    expect(s.next('2026-01-01T10:00:00+06:00').at).toBe(expected);
    expect(s.next('2026-01-01T04:30Z').at).toBe(expected);
    expect(s.next('2026-01-01T04:59:59.999Z').at).toBe(expected);
    expect(s.next(expected - 1).at).toBe(expected);
  });

  it.each(['2026-01-01T10:00:00', '2026-01-01', '2026-02-30T00:00:00Z', '2026-01-01T24:00:00Z', 'tomorrow', '', Number.NaN, 1.5, '1899-12-31T00:00:00Z', 8.64e15, null])(
    'rejects ambiguous or out-of-range instant %j',
    (v) => {
      expect(thrown(() => parseCron('* * * * *').next(v as never)).code).toBe('SCHEDULE_INVALID_INSTANT');
    }
  );
});
