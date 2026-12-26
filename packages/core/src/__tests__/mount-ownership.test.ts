import { describe, expect, it } from 'vitest';
import { assignMountOwnership, matchesFoldedMountPrefix } from '../compiler/mount-ownership';

describe('Mount ownership assignment and prefix matching', () => {
  it('matchesFoldedMountPrefix handles root wildcard restrictions, exact segments, and sibling exclusions', () => {
    expect(matchesFoldedMountPrefix(undefined, ['/api'])).toBe(false);
    expect(matchesFoldedMountPrefix('/api', ['/'])).toBe(true);
    expect(matchesFoldedMountPrefix('/api', ['/'], false)).toBe(false);
    expect(matchesFoldedMountPrefix('/', ['/'], false)).toBe(true);
    expect(matchesFoldedMountPrefix('/api', ['/api'])).toBe(true);
    expect(matchesFoldedMountPrefix('/api/items', ['/api'])).toBe(true);
    expect(matchesFoldedMountPrefix('/apiv2', ['/api'])).toBe(false);
  });

  it('resolves explicit pattern claims, last-claimer overrides, ordinal filters, and autoHead sibling inheritance', () => {
    const routes = [
      { id: 2, method: 'GET', pattern: '/api/users', mountPrefix: '/api', mountOrdinal: 0 },
      { id: 3, method: 'HEAD', pattern: '/api/users', mountPrefix: '/api', mountOrdinal: 0 },
      { id: 4, method: 'POST', pattern: '/api/items', mountPrefix: '/other', mountOrdinal: 0 },
      { id: 5, method: 'GET', pattern: '/admin/stats', mountPrefix: '/admin', mountOrdinal: 1 },
      { id: 6, method: 'GET', pattern: '/admin/late', mountPrefix: '/admin', mountOrdinal: 2 },
    ];

    const assignments = assignMountOwnership(
      routes,
      [
        {
          index: 0,
          prefixes: ['/api'],
          patterns: ['GET /api/users', 'HEAD /api/users', 'POST /api/items'],
          ordinals: [0],
        },
        {
          index: 1,
          prefixes: ['/api'],
          patterns: ['HEAD /api/users'],
          ordinals: [],
        },
        {
          index: 2,
          prefixes: ['/admin'],
          patterns: ['GET /admin/stats', 'GET /admin/late'],
          ordinals: [1],
        },
        {
          index: 9,
          prefixes: ['/ignored'],
          patterns: ['GET /ignored'],
        },
      ],
      5
    );

    expect(assignments).toHaveLength(3);
    expect([...assignments[0]!.patterns!]).toEqual([
      'GET /api/users',
      'HEAD /api/users',
      'POST /api/items',
    ]);
    expect([...assignments[0]!.routeIds]).toEqual([2, 3, 4]);
    expect([...assignments[1]!.patterns!]).toEqual([]);
    expect([...assignments[2]!.patterns!]).toEqual(['GET /admin/stats']);
  });

  it('assigns wildcard and prefix-based fallback ownership when patterns are omitted', () => {
    const routesWithoutOrdinals = [
      { id: 2, method: 'GET', pattern: '/a/one', mountPrefix: '/a' },
      { id: 3, method: 'GET', pattern: '/b/two', mountPrefix: '/b' },
      { id: 4, method: 'GET', pattern: '/root' },
    ];

    const byPrefix = assignMountOwnership(routesWithoutOrdinals, [
      { index: 0, prefixes: ['/a'] },
      { index: 1, prefixes: ['/b'] },
    ]);
    expect([...byPrefix[0]!.routeIds]).toEqual([2]);
    expect([...byPrefix[1]!.routeIds]).toEqual([3]);

    const routesWithOrdinals = [
      { id: 2, method: 'GET', pattern: '/v1/a', mountPrefix: '/v1', mountOrdinal: 0 },
      { id: 3, method: 'GET', pattern: '/v1/b', mountPrefix: '/v1', mountOrdinal: 1 },
    ];
    const byOrdinal = assignMountOwnership(routesWithOrdinals, [
      { index: 0, prefixes: ['/v1'], ordinals: [] },
      { index: 1, prefixes: ['/v1'] },
    ]);
    expect([...byOrdinal[0]!.routeIds]).toEqual([]);
    expect([...byOrdinal[1]!.routeIds]).toEqual([2]);

    const emptyPatterns = assignMountOwnership(routesWithoutOrdinals, [
      { index: 0, prefixes: ['/'], patterns: [] },
    ]);
    expect([...emptyPatterns[0]!.routeIds]).toEqual([]);
  });
});
