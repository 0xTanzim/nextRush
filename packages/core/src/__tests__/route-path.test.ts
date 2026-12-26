import * as fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import {
  normalizeRouteParityKey,
  normalizeRoutePattern,
  routeIdentityKey,
} from '../compiler/route-path.js';

describe('@nextrush/core route-path canonical normalization & HEAD parity', () => {
  it('collapses repeated slashes and strips trailing slashes matching router semantics', () => {
    expect(normalizeRoutePattern('/Admin///Users///', { caseSensitive: false, strict: false })).toBe(
      '/admin/users',
    );
    expect(normalizeRoutePattern('/Admin///Users///', { caseSensitive: true, strict: false })).toBe(
      '/Admin/Users',
    );
    expect(normalizeRoutePattern('/admin///', { caseSensitive: true, strict: true })).toBe('/admin/');
    expect(normalizeRoutePattern('///', { caseSensitive: false, strict: false })).toBe('/');
    expect(routeIdentityKey('get', '/Admin//', { caseSensitive: false, strict: false })).toBe(
      'GET /admin',
    );
  });

  it('pairs renamed route params while preserving param constraints for HEAD parity', () => {
    const opts = { caseSensitive: true, strict: false };
    expect(normalizeRouteParityKey('/users/:id', opts)).toBe(
      normalizeRouteParityKey('/users/:userId', opts),
    );
    expect(normalizeRouteParityKey('/users/:id<int>/posts/:slug<slug>', opts)).toBe(
      normalizeRouteParityKey('/users/:uid<int>/posts/:postSlug<slug>', opts),
    );
    expect(normalizeRouteParityKey('/users/:id<int>', opts)).not.toBe(
      normalizeRouteParityKey('/users/:userId', opts),
    );
    expect(normalizeRouteParityKey('/users/:id<int>', opts)).not.toBe(
      normalizeRouteParityKey('/users/:id<uuid>', opts),
    );
  });

  it('normalizes idempotently across arbitrary route-like paths (fast-check)', async () => {
    await fc.assert(
      fc.property(
        fc.array(fc.constantFrom('a', 'A', 'users', ':id', ':id<int>', '', '/'), { maxLength: 10 }),
        fc.boolean(),
        fc.boolean(),
        (parts, caseSensitive, strict) => {
          const raw = `/${parts.join('/')}`;
          const once = normalizeRoutePattern(raw, { caseSensitive, strict });
          const twice = normalizeRoutePattern(once, { caseSensitive, strict });
          expect(twice).toBe(once);
          expect(once.includes('//')).toBe(false);
        },
      ),
      { seed: 20261224, numRuns: 100 },
    );
  });
});
