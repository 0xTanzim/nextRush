import * as fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { validateOccurrenceMessage, type Occurrence } from '../index.js';
import { createOccurrence, occurrenceId } from '../occurrence.js';
import { ms, oracleId, thrown } from './helpers.js';

const AT = ms('2026-01-01T09:00:00Z');
const base = () => createOccurrence({ job: 'digest', scheduledAt: AT, slot: '2026-01-01T09:00', tz: 'UTC' });

describe('occurrence identity', () => {
  it('hashes the canonical tuple with SHA-256', async () => {
    expect(base().id).toBe('nr_digest_10dce1a082575a059d44cf2c34be9b4f');
    expect(occurrenceId('digest', undefined, undefined, '2026-01-01T09:00')).toBe(
      await oracleId('digest', null, null, '2026-01-01T09:00')
    );
    expect(occurrenceId('a:b.c', 'tenant-1', 'k'.repeat(200), '@1000')).toBe(
      await oracleId('a:b.c', 'tenant-1', 'k'.repeat(200), '@1000')
    );
  });

  it('matches Web Crypto for arbitrary inputs and stays broker-safe', async () => {
    await fc.assert(
      fc.property(fc.string({ unit: 'binary', minLength: 1, maxLength: 128 }), fc.option(fc.string({ unit: 'grapheme' })), fc.option(fc.string()), fc.string(), async (job, t, k, slot) => {
        const id = occurrenceId(job, t ?? undefined, k ?? undefined, slot);
        expect(id.length).toBeLessThanOrEqual(80);
        expect(id).toMatch(/^nr_[A-Za-z0-9_-]+_[0-9a-f]{32}$/);
        expect(Number.isNaN(Number(id))).toBe(true);
        expect(id).toBe(await oracleId(job, t, k, slot));
      }),
      { seed: 7, numRuns: 200 }
    );
  });

  it('separates tenant and key and hides the tenant', () => {
    const a = occurrenceId('j', 'acme-secret', undefined, '@0');
    expect(a).not.toContain('acme');
    expect(a).not.toBe(occurrenceId('j', undefined, 'acme-secret', '@0'));
    expect(occurrenceId('123', undefined, undefined, '@0').startsWith('nr_123_')).toBe(true);
  });
});

describe('occurrence envelope validation', () => {
  it('round-trips through JSON into a frozen copy', () => {
    const o = createOccurrence({ job: 'digest', scheduledAt: AT, slot: `@${AT}`, tz: 'Asia/Dhaka', tenantId: 't1', key: 'u1' });
    const wire = JSON.parse(JSON.stringify(o)) as Occurrence;
    const out = validateOccurrenceMessage(wire);
    expect(out).toEqual(o);
    expect(out).not.toBe(wire);
    expect(Object.isFrozen(out)).toBe(true);
    expect(Object.keys(base())).toEqual(['v', 'id', 'job', 'scheduledAt', 'slot', 'tz']);
  });

  it('tolerates time zone data drift on wall-time slots', () => {
    const o = { ...base(), scheduledAt: AT + 3_600_000 };
    expect(validateOccurrenceMessage(o).scheduledAt).toBe(AT + 3_600_000);
  });

  const cases: [string, () => unknown][] = [
    ['null', () => null],
    ['string', () => JSON.stringify(base())],
    ['array', () => [base()]],
    ['inherited', () => Object.create(base())],
    ['class instance', () => Object.assign(new (class X {})(), base())],
    ['proto key', () => JSON.parse(JSON.stringify(base()).replace('{', '{"__proto__":{"x":1},'))],
    ['extra key', () => ({ ...base(), payload: 1 })],
    ['symbol key', () => ({ ...base(), [Symbol('s')]: 1 })],
    ['getter', () => Object.defineProperty({ ...base() }, 'job', { get: () => 'digest', enumerable: true })],
    ['version', () => ({ ...base(), v: 2 })],
    ['tampered id', () => ({ ...base(), id: `${base().id.slice(0, -1)}z` })],
    ['tampered tenant', () => ({ ...base(), tenantId: 'other' })],
    ['missing field', () => { const { tz: _tz, ...rest } = base(); return rest; }],
    ['bad zone', () => ({ ...base(), tz: 'EST' })],
    ['bad slot', () => ({ ...base(), slot: 'nope', id: occurrenceId('digest', undefined, undefined, 'nope') })],
    ['impossible slot', () => ({ ...base(), slot: '2026-02-30T09:00', id: occurrenceId('digest', undefined, undefined, '2026-02-30T09:00') })],
    ['epoch slot mismatch', () => ({ ...base(), slot: '@5', id: occurrenceId('digest', undefined, undefined, '@5') })],
    ['far scheduledAt', () => ({ ...base(), scheduledAt: AT + 10 * 86_400_000 })],
    ['fractional scheduledAt', () => ({ ...base(), scheduledAt: AT + 0.5 })],
    ['null tenant', () => ({ ...base(), tenantId: null })],
    ['proto job', () => ({ ...base(), job: '__proto__', id: occurrenceId('__proto__', undefined, undefined, base().slot) })],
    ['long key', () => ({ ...base(), key: 'k'.repeat(1000), id: occurrenceId('digest', undefined, 'k'.repeat(1000), base().slot) })],
    ['control char', () => ({ ...base(), key: 'a\nb', id: occurrenceId('digest', undefined, 'a\nb', base().slot) })],
    ['throwing proxy', () => new Proxy({}, { ownKeys: () => { throw new Error('trap'); } })],
  ];

  it.each(cases)('rejects %s', (_name, make) => {
    const err = thrown(() => validateOccurrenceMessage(make()));
    expect(err.code).toBe('SCHEDULE_INVALID_MESSAGE');
    expect(err.fix?.length).toBeGreaterThan(10);
  });

  it('never throws anything but SCHEDULE_INVALID_MESSAGE on fuzzed input', async () => {
    await fc.assert(
      fc.property(fc.oneof(fc.anything(), fc.dictionary(fc.constantFrom('v', 'id', 'job', 'slot', 'tz', 'scheduledAt'), fc.anything())), (v) => {
        expect(thrown(() => validateOccurrenceMessage(v)).code).toBe('SCHEDULE_INVALID_MESSAGE');
      }),
      { seed: 11, numRuns: 300 }
    );
  });
});
