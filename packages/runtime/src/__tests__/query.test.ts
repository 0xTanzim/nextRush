import { describe, expect, it } from 'vitest';
import { parseQueryString } from '../query.js';

const OVER_LIMIT = `${'a=1&'.repeat(600)}`;

describe('parseQueryString — prototype-sensitive keys', () => {
  it('never writes __proto__, constructor, or prototype onto the result or Object.prototype', () => {
    const parsed = parseQueryString('__proto__=polluted&constructor=c&prototype=p&safe=1&__proto__=again');

    expect(Object.keys(parsed)).toEqual(['safe']);
    expect(Object.getPrototypeOf(parsed)).not.toBe(Object.prototype);
    expect((parsed as Record<string, unknown>)['toString']).toBeUndefined();
    expect(Object.hasOwn(Object.prototype, 'polluted')).toBe(false);
    expect(({} as Record<string, unknown>)['polluted']).toBeUndefined();
  });

  it('stores ordinary keys that shadow Object.prototype names as own data properties', () => {
    const parsed = parseQueryString('toString=a&toString=b&hasOwnProperty=x');

    expect(parsed['toString']).toEqual(['a', 'b']);
    expect(parsed['hasOwnProperty']).toBe('x');
    expect(Object.hasOwn(parsed, 'toString')).toBe(true);
  });
});

describe('parseQueryString — HP-2-web shared frozen empty query', () => {
  it('returns the shared frozen empty object for an empty input, identity-stable across calls', () => {
    const a = parseQueryString('');
    const b = parseQueryString('');
    expect(a).toEqual({});
    expect(a).toBe(b);
    expect(Object.isFrozen(a)).toBe(true);
  });

  it('returns the same shared frozen empty object for an over-limit query (reject-to-empty)', () => {
    expect(OVER_LIMIT.length).toBeGreaterThan(2048);
    const empty = parseQueryString('');
    const overLimit = parseQueryString(OVER_LIMIT);
    expect(overLimit).toEqual({});
    expect(overLimit).toBe(empty);
  });

  it('returns its own parsed object (not the shared instance) for a non-empty query, values unchanged', () => {
    const shared = parseQueryString('');
    const parsed = parseQueryString('a=1&b=2');
    expect(parsed).not.toBe(shared);
    expect(parsed).toEqual({ a: '1', b: '2' });
    expect(Object.isFrozen(parsed)).toBe(false);
  });

  it('accumulates repeated keys into an array on its own object', () => {
    expect(parseQueryString('c=1&c=2&c=3')).toEqual({ c: ['1', '2', '3'] });
  });

  it('returns the raw component when percent-decoding fails (safe decode)', () => {
    expect(parseQueryString('k=%')).toEqual({ k: '%' });
  });

  it('bounds repeated duplicate-key arrays by MAX_QUERY_PARAMS (D-03)', () => {
    const pairs = Array.from({ length: 400 }, () => 'k=1').join('&');
    const parsed = parseQueryString(pairs);
    expect(Array.isArray(parsed['k'])).toBe(true);
    expect((parsed['k'] as string[]).length).toBe(256);
  });
});
