import type { RouteHandler } from '@nextrush/types';
import * as fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { RouterError } from '../errors';
import { createRouter } from '../router';

const handler: RouteHandler = (ctx) => ctx.text('hit');

describe('router.mount with non-ASCII static segments', () => {
  it.each(['/café', '/über', '/naïve', '/aéx', '/caf%C3%A9', '/résumé/details'])(
    'mounts a child route %s without a spurious conflict',
    (route) => {
      const child = createRouter();
      child.get(route, handler);
      const parent = createRouter();
      expect(() => parent.mount('/api', child)).not.toThrow();
      expect(parent.match('GET', `/api${route}`)).not.toBeNull();
    }
  );

  it('matches both raw and percent-encoded request segments after mount', () => {
    const child = createRouter();
    child.get('/café', handler);
    const parent = createRouter();
    parent.mount('/api', child);
    expect(parent.match('GET', '/api/café')).not.toBeNull();
    expect(parent.match('GET', '/api/caf%C3%A9')).not.toBeNull();
  });

  it('mounts many non-ASCII siblings in one child', () => {
    const child = createRouter();
    child.get('/café', handler);
    child.get('/über', handler);
    child.get('/naïve/items', handler);
    const parent = createRouter();
    parent.mount('/api', child);
    expect(parent.match('GET', '/api/café')).not.toBeNull();
    expect(parent.match('GET', '/api/über')).not.toBeNull();
    expect(parent.match('GET', '/api/naïve/items')).not.toBeNull();
    expect(parent.match('GET', '/api/ missing'.trim())).toBeNull();
    expect(parent.match('GET', '/api/nope')).toBeNull();
  });
});

describe('router.mount matching-options parity', () => {
  it('rejects a caseSensitive mismatch with an actionable error', () => {
    const child = createRouter({ caseSensitive: true });
    child.get('/Hello', handler);
    const parent = createRouter();
    let caught: unknown;
    try {
      parent.mount('/api', child);
    } catch (err) {
      caught = err;
    }
    expect(caught).toBeInstanceOf(RouterError);
    const routerErr = caught as RouterError;
    expect(routerErr.code).toBe('NR_RTR_MOUNT_OPTIONS_MISMATCH');
    expect(routerErr.fix).toContain('caseSensitive');
  });

  it('rejects strict and decode mismatches', () => {
    const strictChild = createRouter({ strict: true });
    strictChild.get('/items/', handler);
    expect(() => createRouter().mount('/api', strictChild)).toThrowError(
      expect.objectContaining({ code: 'NR_RTR_MOUNT_OPTIONS_MISMATCH' })
    );

    const noDecodeChild = createRouter({ decode: false });
    noDecodeChild.get('/café', handler);
    expect(() => createRouter().mount('/api', noDecodeChild)).toThrowError(
      expect.objectContaining({ code: 'NR_RTR_MOUNT_OPTIONS_MISMATCH' })
    );
  });

  it('accepts matching options and preserves child semantics', () => {
    const child = createRouter({ caseSensitive: true, strict: true, decode: false });
    child.get('/Hello', handler);
    const parent = createRouter({ caseSensitive: true, strict: true, decode: false });
    parent.mount('/api', child);
    expect(parent.match('GET', '/api/Hello')).not.toBeNull();
    expect(parent.match('GET', '/api/hello')).toBeNull();
  });
});

describe('router.mount non-ASCII parity — property oracle', () => {
  const segmentArb = fc
    .array(
      fc.constantFrom(...'abcdefgilmnoprstuvz'.split(''), 'é', 'ü', 'ß', 'ï', 'ç'),
      { minLength: 2, maxLength: 7 }
    )
    .map((chars) => chars.join(''))
    .filter((seg) => /[éüßïç]/.test(seg));

  it('mounted parent matches exactly where the standalone child matches', async () => {
    await fc.assert(
      fc.asyncProperty(segmentArb, fc.stringMatching(/^[a-z]{2,5}$/), async (seg, leaf) => {
        const child = createRouter();
        child.get(`/${seg}/${leaf}`, handler);
        const parent = createRouter();
        parent.mount('/api', child);
        const childPath = `/${seg}/${leaf}`;
        expect(parent.match('GET', `/api${childPath}`)).not.toBeNull();
        expect(child.match('GET', childPath)).not.toBeNull();
        expect(parent.match('GET', `/api/${seg}`)).toBeNull();
        expect(parent.match('GET', `/api/${seg}/${leaf}/extra`)).toBeNull();
      }),
      { numRuns: 200, seed: 0x5eed }
    );
  });
});
