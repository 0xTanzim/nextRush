import { describe, expect, it } from 'vitest';
import * as fc from 'fast-check';
import { describeThrown, toError } from '../error.js';
import { hasCtlChar, isWildcardShadowing, normalizeExplainPath } from '../text.js';

const SEED = 0x4e525348;

function corsHelmetHasCtlChar(value: string): boolean {
  for (let i = 0; i < value.length; i++) {
    const code = value.charCodeAt(i);
    if (code <= 0x08 || (code >= 0x0a && code <= 0x1f) || code === 0x7f) {
      return true;
    }
  }
  return false;
}

describe('shared helper invariants (pre-extraction parity locks)', () => {
  it('describeThrown never throws and stringifies adversarial values', async () => {
    await fc.assert(
      fc.property(
        fc.oneof(
          fc.string(),
          fc.integer(),
          fc.constant(null),
          fc.constant(undefined),
          fc.constant(Symbol('x')),
          fc.constant({
            toString() {
              throw new Error('boom');
            },
          }),
          fc.constant(
            new Proxy(
              {},
              {
                get() {
                  throw new Error('getter');
                },
              }
            )
          )
        ),
        (value) => {
          const described = describeThrown(value);
          expect(typeof described).toBe('string');
          if (value === '') {
            expect(described).toBe('');
            return;
          }
          expect(described.length).toBeGreaterThan(0);
        }
      ),
      { seed: SEED, numRuns: 100 }
    );
  });

  it('toError always returns Error and preserves Error identity', async () => {
    await fc.assert(
      fc.property(fc.string(), (message) => {
        const original = new Error(message);
        expect(toError(original)).toBe(original);
        const wrapped = toError(message);
        expect(wrapped).toBeInstanceOf(Error);
        expect(wrapped.message).toBe(message);
        expect(wrapped.cause).toBe(message);
      }),
      { seed: SEED, numRuns: 50 }
    );

    const withStatus = toError({ message: 'nope', status: 418, code: 'TEAPOT' });
    expect(withStatus).toBeInstanceOf(Error);
    expect((withStatus as Error & { status?: number; code?: string }).status).toBe(418);
    expect((withStatus as Error & { status?: number; code?: string }).code).toBe('TEAPOT');
  });

  it('hasCtlChar detects C0, DEL, and C1 CTL bytes and optional HTAB', async () => {
    expect(hasCtlChar('ok')).toBe(false);
    expect(hasCtlChar('a\x00b')).toBe(true);
    expect(hasCtlChar('a\nb')).toBe(true);
    expect(hasCtlChar('a\x7fb')).toBe(true);
    expect(hasCtlChar('a\x80b')).toBe(true);
    expect(hasCtlChar('a\x85b')).toBe(true);
    expect(hasCtlChar('a\x9bb')).toBe(true);
    expect(hasCtlChar('a\x9fb')).toBe(true);
    expect(hasCtlChar('a\x9fb', true)).toBe(true);
    expect(hasCtlChar('a\xa0b')).toBe(false);
    expect(hasCtlChar('/café')).toBe(false);
    expect(hasCtlChar('a\tb')).toBe(true);
    expect(hasCtlChar('a\tb', true)).toBe(false);

    await fc.assert(
      fc.property(fc.string({ unit: 'binary', minLength: 0, maxLength: 32 }), (value) => {
        let expected = false;
        for (let i = 0; i < value.length; i++) {
          const c = value.charCodeAt(i);
          if (c < 0x20 || (c >= 0x7f && c <= 0x9f)) {
            expected = true;
            break;
          }
        }
        expect(hasCtlChar(value)).toBe(expected);
      }),
      { seed: SEED, numRuns: 200 }
    );
  });

  it('documents HTAB and C1 divergence between shared.hasCtlChar and cors/helmet allowHtab copies', async () => {
    expect(hasCtlChar('\t')).toBe(true);
    expect(corsHelmetHasCtlChar('\t')).toBe(false);

    await fc.assert(
      fc.property(fc.string({ unit: 'binary', minLength: 0, maxLength: 24 }), (value) => {
        const typesResult = hasCtlChar(value);
        const localResult = corsHelmetHasCtlChar(value);
        let hasC1 = false;
        for (let i = 0; i < value.length; i++) {
          const c = value.charCodeAt(i);
          if (c >= 0x80 && c <= 0x9f) {
            hasC1 = true;
            break;
          }
        }
        if (hasC1) {
          expect(typesResult).toBe(true);
          return;
        }
        if (!value.includes('\t')) {
          expect(typesResult).toBe(localResult);
          return;
        }
        let onlyHtabCtl = true;
        for (let i = 0; i < value.length; i++) {
          const c = value.charCodeAt(i);
          if (c === 0x09) continue;
          if (c < 0x20 || c === 0x7f) {
            onlyHtabCtl = false;
            break;
          }
        }
        if (onlyHtabCtl) {
          expect(typesResult).toBe(true);
          expect(localResult).toBe(false);
        }
      }),
      { seed: SEED, numRuns: 150 }
    );
  });

  it('isWildcardShadowing only shadows when earlier has * and later shares the prefix', async () => {
    await fc.assert(
      fc.property(fc.string({ maxLength: 24 }), fc.string({ maxLength: 24 }), (earlier, later) => {
        const starIdx = earlier.indexOf('*');
        const expected =
          earlier !== later && starIdx !== -1 && later.startsWith(earlier.slice(0, starIdx));
        expect(isWildcardShadowing(earlier, later)).toBe(expected);
      }),
      { seed: SEED, numRuns: 200 }
    );
  });

  it('normalizeExplainPath strips query and trailing slash except root', async () => {
    await fc.assert(
      fc.property(
        fc.string({ maxLength: 48 }),
        fc.option(fc.string({ maxLength: 16 }), { nil: undefined }),
        (path, query) => {
          const raw = query === undefined ? path : `${path}?${query}`;
          const normalized = normalizeExplainPath(raw);
          expect(normalized.includes('?')).toBe(false);
          if (normalized !== '/') {
            expect(normalized.endsWith('/')).toBe(false);
          }
          expect(normalized.startsWith('/') || normalized === '/').toBe(true);
        }
      ),
      { seed: SEED, numRuns: 150 }
    );

    expect(normalizeExplainPath('')).toBe('/');
    expect(normalizeExplainPath('/')).toBe('/');
    expect(normalizeExplainPath('/api/')).toBe('/api');
    expect(normalizeExplainPath('api?x=1')).toBe('/api');
  });
});
