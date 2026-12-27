import * as fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { BodyParserError } from '../errors';
import { parseUrlEncoded, setNestedValue } from '../utils/url-decode';

function expectOnlyTypedThrow(fn: () => void): void {
  try {
    fn();
  } catch (err) {
    expect(err).toBeInstanceOf(BodyParserError);
  }
}

describe('parseUrlEncoded() — fuzz invariants (task 8.4)', () => {
  it('never throws an unhandled error for arbitrary string input', async () => {
    await fc.assert(
      fc.property(fc.string({ maxLength: 2000 }), (input) => {
        expectOnlyTypedThrow(() => parseUrlEncoded(input));
      }),
      { numRuns: 500 }
    );
  });

  it('never modifies Object.prototype for arbitrary prototype-shaped keys', async () => {
    const before = JSON.stringify(Object.getOwnPropertyNames(Object.prototype));
    await fc.assert(
      fc.property(
        fc.array(
          fc.tuple(
            fc.constantFrom(
              '__proto__',
              'constructor[prototype]',
              'a[__proto__][polluted]',
              'a[b][c]',
              'name'
            ),
            fc.string({ maxLength: 30 })
          ),
          { maxLength: 20 }
        ),
        (pairs) => {
          const qs = pairs
            .map(([k, v]) => `${encodeURIComponent(k)}=${encodeURIComponent(v)}`)
            .join('&');
          expectOnlyTypedThrow(() => parseUrlEncoded(qs));
        }
      ),
      { numRuns: 300 }
    );
    expect(JSON.stringify(Object.getOwnPropertyNames(Object.prototype))).toBe(before);
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    expect((Object.prototype as any).polluted).toBeUndefined();
  });

});

describe('setNestedValue() — fuzz invariants (task 8.4)', () => {
  it('never throws an unhandled error, and never pollutes Object.prototype', async () => {
    const before = JSON.stringify(Object.getOwnPropertyNames(Object.prototype));
    await fc.assert(
      fc.property(
        fc.constantFrom(
          '__proto__',
          '__proto__[polluted]',
          'constructor',
          'constructor[prototype][polluted]',
          'a[b][c]',
          'items[]'
        ),
        fc.string({ maxLength: 50 }),
        (key, value) => {
          expectOnlyTypedThrow(() => {
            setNestedValue(Object.create(null) as Record<string, unknown>, key, value);
          });
        }
      ),
      { numRuns: 300 }
    );
    expect(JSON.stringify(Object.getOwnPropertyNames(Object.prototype))).toBe(before);
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    expect((Object.prototype as any).polluted).toBeUndefined();
  });

  it('rejects non-digit array properties like a[0foo] without polluting Array instances', () => {
    const bag = Object.create(null) as Record<string, unknown>;
    setNestedValue(bag, 'items[0]', 'ok');
    setNestedValue(bag, 'items[0foo]', 'polluted');
    setNestedValue(bag, 'items[1][bar]', 'valid');
    const items = bag['items'] as unknown[];
    expect(Array.isArray(items)).toBe(true);
    expect(items[0]).toBe('ok');
    expect((items as unknown as Record<string, unknown>)['0foo']).toBeUndefined();
    expect((items[1] as Record<string, unknown>)['bar']).toBe('valid');
  });

  it('enforces maxDepth deterministically on arbitrary bracket-heavy keys', async () => {
    const maxDepth = 5;
    await fc.assert(
      fc.property(
        fc.array(fc.constantFrom('a', '[', ']', '0', '[]', '__proto__'), {
          minLength: 1,
          maxLength: 40,
        }),
        fc.string({ maxLength: 20 }),
        (tokens, value) => {
          const key = tokens.join('');
          const bag = Object.create(null) as Record<string, unknown>;
          expectOnlyTypedThrow(() => {
            setNestedValue(bag, key, value, maxDepth);
          });
        }
      ),
      { seed: 0x5eeda11, numRuns: 500 }
    );
  });

  it('terminates in bounded time on pathological nested-bracket input', () => {
    const deep = 'a' + '[b]'.repeat(10_000);
    const start = performance.now();
    expect(() => setNestedValue(Object.create(null) as Record<string, unknown>, deep, 'x', 10)).toThrow(
      BodyParserError
    );
    expect(performance.now() - start).toBeLessThan(100);
  });
});
