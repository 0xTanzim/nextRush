import * as fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import {
  assignMountSeq,
  matchMountPrefix,
  type MountSeqRoute,
  type MountSeqSpec,
} from '../compiler/mount-seq-dispatch';

function referenceMatchesFoldedMountPrefix(
  hitPrefix: string | undefined,
  foldedPrefixes: readonly string[],
  allowRootWildcard = true
): boolean {
  if (hitPrefix === undefined) return false;
  for (const p of foldedPrefixes) {
    if (p === '/') {
      if (allowRootWildcard || hitPrefix === '/') return true;
    } else if (hitPrefix === p || hitPrefix.startsWith(`${p}/`)) {
      return true;
    }
  }
  return false;
}

function referenceAssignMountOwnership(
  routes: readonly MountSeqRoute[],
  specs: readonly MountSeqSpec[],
  caseSensitive = false
): Map<number | string, number> {
  const assigned = new Set<string>();
  const explicitlyClaimed = new Set<string>();
  const allSpecPatterns = new Set<string>();
  const lastClaimSpecIndex = new Map<string, number>();
  const hasOrdinals = routes.some((r) => r.mountOrdinal !== undefined);

  const routeByKey = new Map<string, MountSeqRoute>();
  for (const route of routes) {
    routeByKey.set(`${route.method} ${route.pattern}`, route);
  }

  let ordinalCursor = 0;
  const specOrdinals: Set<number>[] = [];
  for (let si = 0; si < specs.length; si++) {
    const spec = specs[si]!;
    const ordinals = new Set<number>();
    if (spec.ordinals !== undefined) {
      for (const ord of spec.ordinals) ordinals.add(ord);
      for (const ord of spec.ordinals) if (ord >= ordinalCursor) ordinalCursor = ord + 1;
    } else if (spec.patterns === undefined || spec.patterns.length > 0) {
      for (const _prefix of spec.prefixes) ordinals.add(ordinalCursor++);
    }
    if (spec.patterns !== undefined) {
      for (const key of spec.patterns) {
        allSpecPatterns.add(key);
        lastClaimSpecIndex.set(key, si);
      }
    }
    specOrdinals.push(ordinals);
  }

  const specFoldedPrefixes = new Array<readonly string[]>(specs.length);
  const specResolvedKeys = new Array<string[] | undefined>(specs.length);
  for (let si = 0; si < specs.length; si++) {
    const spec = specs[si]!;
    const foldedPrefixes = caseSensitive
      ? spec.prefixes
      : spec.prefixes.map((p) => p.toLowerCase());
    specFoldedPrefixes[si] = foldedPrefixes;
    if (spec.patterns !== undefined) {
      const ordinals = specOrdinals[si]!;
      const resolved: string[] = [];
      for (const key of spec.patterns) {
        if (lastClaimSpecIndex.get(key) !== si) continue;
        const route = routeByKey.get(key);
        const routePrefix =
          route === undefined
            ? undefined
            : caseSensitive
              ? route.mountPrefix
              : route.mountPrefix?.toLowerCase();
        if (
          route === undefined ||
          !referenceMatchesFoldedMountPrefix(routePrefix, foldedPrefixes)
        ) {
          continue;
        }
        if (
          spec.ordinals !== undefined &&
          spec.ordinals.length > 0 &&
          (route.mountOrdinal === undefined || !ordinals.has(route.mountOrdinal))
        ) {
          continue;
        }
        if (hasOrdinals && route.mountOrdinal !== undefined && !ordinals.has(route.mountOrdinal)) {
          continue;
        }
        explicitlyClaimed.add(key);
        resolved.push(key);
      }
      specResolvedKeys[si] = resolved;
    }
  }

  const owners = new Map<number | string, number>();
  const routeKeys = new Array<string>(routes.length);
  const routeFoldedPrefixes = new Array<string | undefined>(routes.length);
  const routesByOrdinal = hasOrdinals ? new Map<number, number[]>() : undefined;
  for (let ri = 0; ri < routes.length; ri++) {
    const route = routes[ri]!;
    routeKeys[ri] = `${route.method} ${route.pattern}`;
    routeFoldedPrefixes[ri] = caseSensitive
      ? route.mountPrefix
      : route.mountPrefix?.toLowerCase();
    if (routesByOrdinal !== undefined && route.mountOrdinal !== undefined) {
      let bucket = routesByOrdinal.get(route.mountOrdinal);
      if (bucket === undefined) {
        bucket = [];
        routesByOrdinal.set(route.mountOrdinal, bucket);
      }
      bucket.push(ri);
    }
  }

  const record = (route: MountSeqRoute, key: string, si: number): void => {
    owners.set(route.id !== undefined && route.id >= 2 ? route.id : key, si);
  };

  for (let si = 0; si < specs.length; si++) {
    const spec = specs[si]!;
    const foldedPrefixes = specFoldedPrefixes[si]!;
    const ordinals = specOrdinals[si]!;
    const resolvedKeys = specResolvedKeys[si];

    if (resolvedKeys !== undefined) {
      for (const key of resolvedKeys) {
        assigned.add(key);
        const route = routeByKey.get(key);
        if (route !== undefined) record(route, key, si);
      }
      if (routesByOrdinal !== undefined) {
        for (const ord of ordinals) {
          const bucket = routesByOrdinal.get(ord);
          if (bucket === undefined) continue;
          for (const ri of bucket) {
            const key = routeKeys[ri]!;
            if (assigned.has(key) || explicitlyClaimed.has(key) || !allSpecPatterns.has(key)) {
              continue;
            }
            assigned.add(key);
            record(routes[ri]!, key, si);
          }
        }
      }
    } else if (routesByOrdinal !== undefined) {
      for (const ord of ordinals) {
        const bucket = routesByOrdinal.get(ord);
        if (bucket === undefined) continue;
        for (const ri of bucket) {
          const key = routeKeys[ri]!;
          if (assigned.has(key) || explicitlyClaimed.has(key)) continue;
          assigned.add(key);
          record(routes[ri]!, key, si);
        }
      }
    } else {
      const allowRootWildcard = spec.patterns === undefined;
      for (let ri = 0; ri < routes.length; ri++) {
        const key = routeKeys[ri]!;
        if (assigned.has(key) || explicitlyClaimed.has(key)) continue;
        if (
          !referenceMatchesFoldedMountPrefix(
            routeFoldedPrefixes[ri],
            foldedPrefixes,
            allowRootWildcard
          )
        ) {
          continue;
        }
        assigned.add(key);
        record(routes[ri]!, key, si);
      }
    }
  }

  return owners;
}

function createMulberry32(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

describe('Mount ownership assignment and prefix matching', () => {
  it('matchMountPrefix handles root wildcard restrictions, exact segments, empty strings, and sibling exclusions', () => {
    expect(matchMountPrefix(undefined, ['/api'])).toBe(false);
    expect(matchMountPrefix('', [''])).toBe(true);
    expect(matchMountPrefix('/api', [''])).toBe(true);
    expect(matchMountPrefix('', ['/api'])).toBe(false);
    expect(matchMountPrefix('', ['/'])).toBe(true);
    expect(matchMountPrefix('', ['/'], false)).toBe(false);
    expect(matchMountPrefix('/api', ['/'])).toBe(true);
    expect(matchMountPrefix('/api', ['/'], false)).toBe(false);
    expect(matchMountPrefix('/', ['/'], false)).toBe(true);
    expect(matchMountPrefix('/api', ['/api'])).toBe(true);
    expect(matchMountPrefix('/api/items', ['/api'])).toBe(true);
    expect(matchMountPrefix('/apiv2', ['/api'])).toBe(false);
  });

  it('resolves explicit pattern claims, last-claimer overrides, ordinal filters, and autoHead sibling inheritance', () => {
    const routes = [
      { id: 2, method: 'GET', pattern: '/api/users', mountPrefix: '/api', mountOrdinal: 0 },
      { id: 3, method: 'HEAD', pattern: '/api/users', mountPrefix: '/api', mountOrdinal: 0 },
      { id: 4, method: 'POST', pattern: '/api/items', mountPrefix: '/other', mountOrdinal: 0 },
      { id: 5, method: 'GET', pattern: '/admin/stats', mountPrefix: '/admin', mountOrdinal: 1 },
      { id: 6, method: 'GET', pattern: '/admin/late', mountPrefix: '/admin', mountOrdinal: 2 },
    ];

    const table = assignMountSeq(routes, [
      {
        mountSeq: 0,
        prefixes: ['/api'],
        patterns: ['GET /api/users', 'HEAD /api/users', 'POST /api/items'],
        ordinals: [0],
      },
      {
        mountSeq: 1,
        prefixes: ['/api'],
        patterns: ['HEAD /api/users'],
        ordinals: [],
      },
      {
        mountSeq: 2,
        prefixes: ['/admin'],
        patterns: ['GET /admin/stats', 'GET /admin/late'],
        ordinals: [1],
      },
    ]);

    expect(table.get(2)).toBe(0);
    expect(table.get(3)).toBe(0);
    expect(table.get(4)).toBe(0);
    expect(table.get(5)).toBe(2);
    expect(table.get(6)).toBeUndefined();
    expect([...table.values()].includes(1)).toBe(false);
  });

  it('matches reference ownership when multiple specs share explicit ordinals or use empty mount prefixes', () => {
    const disjointSharedOrdinal = assignMountSeq(
      [
        { id: 2, method: 'GET', pattern: '/api/first', mountPrefix: '/api', mountOrdinal: 0 },
        { id: 3, method: 'GET', pattern: '/api/target', mountPrefix: '/api', mountOrdinal: 0 },
      ],
      [
        { mountSeq: 0, prefixes: ['/api'], patterns: ['GET /api/first'], ordinals: [0] },
        { mountSeq: 1, prefixes: ['/api'], patterns: ['GET /api/target'], ordinals: [0] },
      ]
    );
    expect(disjointSharedOrdinal.get(2)).toBe(0);
    expect(disjointSharedOrdinal.get(3)).toBe(1);

    const emptyPatternsSharedOrdinal = assignMountSeq(
      [{ id: 2, method: 'GET', pattern: '/api/target', mountPrefix: '/api', mountOrdinal: 0 }],
      [
        { mountSeq: 0, prefixes: ['/api'], patterns: [], ordinals: [0] },
        { mountSeq: 1, prefixes: ['/api'], patterns: ['GET /api/target'], ordinals: [0] },
      ]
    );
    expect(emptyPatternsSharedOrdinal.get(2)).toBe(1);

    const emptyPrefixOwnership = assignMountSeq(
      [{ id: 2, method: 'GET', pattern: '/empty', mountPrefix: '' }],
      [{ mountSeq: 0, prefixes: [''], patterns: ['GET /empty'] }]
    );
    expect(emptyPrefixOwnership.get(2)).toBe(0);

    const wildcardSharingOrdinalWithPatterned = assignMountSeq(
      [
        { id: 2, method: 'GET', pattern: '/api/a', mountPrefix: '/api', mountOrdinal: 0 },
        { id: 3, method: 'HEAD', pattern: '/admin/x', mountPrefix: '/api', mountOrdinal: 0 },
      ],
      [
        { mountSeq: 0, prefixes: ['/api'], patterns: ['GET /api/a'], ordinals: [0] },
        { mountSeq: 1, prefixes: ['/other'], patterns: ['POST /other/y'], ordinals: [1] },
        { mountSeq: 2, prefixes: ['/admin'], ordinals: [2, 0] },
      ],
      true
    );
    expect(wildcardSharingOrdinalWithPatterned.get(2)).toBe(0);
    expect(wildcardSharingOrdinalWithPatterned.get(3)).toBe(2);
  });

  it('assigns wildcard and prefix-based fallback ownership when patterns are omitted', () => {
    const routesWithoutOrdinals = [
      { id: 2, method: 'GET', pattern: '/a/one', mountPrefix: '/a' },
      { id: 3, method: 'GET', pattern: '/b/two', mountPrefix: '/b' },
      { id: 4, method: 'GET', pattern: '/root' },
    ];

    const byPrefix = assignMountSeq(routesWithoutOrdinals, [
      { mountSeq: 0, prefixes: ['/a'] },
      { mountSeq: 1, prefixes: ['/b'] },
    ]);
    expect(byPrefix.get(2)).toBe(0);
    expect(byPrefix.get(3)).toBe(1);
    expect(byPrefix.get(4)).toBeUndefined();

    const routesWithOrdinals = [
      { id: 2, method: 'GET', pattern: '/v1/a', mountPrefix: '/v1', mountOrdinal: 0 },
      { id: 3, method: 'GET', pattern: '/v1/b', mountPrefix: '/v1', mountOrdinal: 1 },
    ];
    const byOrdinal = assignMountSeq(routesWithOrdinals, [
      { mountSeq: 0, prefixes: ['/v1'], ordinals: [] },
      { mountSeq: 1, prefixes: ['/v1'] },
    ]);
    expect(byOrdinal.get(2)).toBe(1);
    expect(byOrdinal.get(3)).toBeUndefined();

    const emptyPatterns = assignMountSeq(routesWithoutOrdinals, [
      { mountSeq: 0, prefixes: ['/'], patterns: [] },
    ]);
    expect(emptyPatterns.size).toBe(0);
  });

  it('has 0 / 5,000 divergences against reference assignMountOwnership across seeded fuzz trials', () => {
    const rand = createMulberry32(0x5eed1337);
    const pick = <T>(items: readonly T[]): T => items[Math.floor(rand() * items.length)]!;
    const methods = ['GET', 'HEAD', 'POST'] as const;
    const prefixPool = ['', '/', '/api', '/API', '/api/v1', '/apiv2', '/admin', '/sub'] as const;
    const pathPool = [
      '/root',
      '/api/a',
      '/API/a',
      '/api/b',
      '/api/v1/c',
      '/apiv2/d',
      '/admin/x',
      '/sub/y',
    ] as const;

    let divergences = 0;
    const samples: string[] = [];

    for (let trial = 0; trial < 5000; trial++) {
      const cs = rand() < 0.5;
      const useOrdinals = rand() < 0.7;
      const routeCount = 1 + Math.floor(rand() * 6);
      const specCount = 1 + Math.floor(rand() * 5);

      const usedKeys = new Set<string>();
      const routes: MountSeqRoute[] = [];
      for (let i = 0; i < routeCount; i++) {
        const method = pick(methods);
        const pattern = pick(pathPool);
        const key = `${method} ${pattern}`;
        if (usedKeys.has(key)) continue;
        usedKeys.add(key);
        const id = rand() < 0.15 ? 1 : i + 2;
        const mountPrefix = rand() < 0.15 ? undefined : pick(prefixPool);
        const mountOrdinal =
          useOrdinals && rand() < 0.8 ? Math.floor(rand() * 4) : undefined;
        routes.push({
          id,
          method,
          pattern,
          ...(mountPrefix !== undefined ? { mountPrefix } : {}),
          ...(mountOrdinal !== undefined ? { mountOrdinal } : {}),
        });
      }

      const routeKeys = routes.map((r) => `${r.method} ${r.pattern}`);
      const specs: MountSeqSpec[] = [];
      for (let si = 0; si < specCount; si++) {
        const pfxCount = 1 + Math.floor(rand() * 2);
        const prefixes = Array.from({ length: pfxCount }, () => pick(prefixPool));
        const patMode = rand();
        let patterns: string[] | undefined;
        if (patMode < 0.3) {
          patterns = undefined;
        } else if (patMode < 0.45) {
          patterns = [];
        } else {
          const count = 1 + Math.floor(rand() * 3);
          patterns = Array.from({ length: count }, () =>
            routeKeys.length > 0 && rand() < 0.85
              ? pick(routeKeys)
              : `${pick(methods)} ${pick(pathPool)}`
          );
        }

        const ordMode = rand();
        let ordinals: number[] | undefined;
        if (ordMode < 0.4) {
          ordinals = undefined;
        } else if (ordMode < 0.55) {
          ordinals = [];
        } else {
          const count = 1 + Math.floor(rand() * 3);
          ordinals = Array.from({ length: count }, () => Math.floor(rand() * 4));
        }

        specs.push({
          mountSeq: si,
          prefixes,
          ...(patterns !== undefined ? { patterns } : {}),
          ...(ordinals !== undefined ? { ordinals } : {}),
        });
      }

      const expected = referenceAssignMountOwnership(routes, specs, cs);
      const actual = assignMountSeq(routes, specs, cs);

      let matched = expected.size === actual.size;
      if (matched) {
        for (const [k, v] of expected) {
          if (actual.get(k) !== v) {
            matched = false;
            break;
          }
        }
      }
      if (!matched) {
        divergences++;
        if (samples.length < 3) {
          samples.push(
            `trial ${trial} (cs=${cs}): expected=${JSON.stringify([...expected])} actual=${JSON.stringify([...actual])}`
          );
        }
      }
    }

    expect(divergences, samples.join('\n')).toBe(0);
  });

  it('preserves exact reference ownership parity under fast-check property shrinking', async () => {
    const prefixArb = fc.constantFrom('', '/', '/api', '/API', '/api/v1', '/apiv2', '/admin');
    const methodArb = fc.constantFrom('GET', 'HEAD', 'POST');
    const pathArb = fc.constantFrom('/root', '/api/a', '/API/a', '/api/v1/b', '/apiv2/c', '/admin/d');

    const routeArb = fc.record({
      method: methodArb,
      pattern: pathArb,
      overflow: fc.boolean(),
      mountPrefix: fc.option(prefixArb, { nil: undefined }),
      mountOrdinal: fc.option(fc.integer({ min: 0, max: 4 }), { nil: undefined }),
    });

    const specArb = fc.record({
      prefixes: fc.array(prefixArb, { minLength: 1, maxLength: 3 }),
      patterns: fc.option(
        fc.array(
          fc.tuple(methodArb, pathArb).map(([m, p]) => `${m} ${p}`),
          { minLength: 0, maxLength: 4 }
        ),
        { nil: undefined }
      ),
      ordinals: fc.option(fc.array(fc.integer({ min: 0, max: 4 }), { minLength: 0, maxLength: 3 }), {
        nil: undefined,
      }),
    });

    await fc.assert(
      fc.property(
        fc.array(routeArb, { minLength: 1, maxLength: 6 }),
        fc.array(specArb, { minLength: 1, maxLength: 4 }),
        fc.boolean(),
        (rawRoutes, rawSpecs, cs) => {
          const seen = new Set<string>();
          const routes: MountSeqRoute[] = [];
          let nextId = 2;
          for (const r of rawRoutes) {
            const key = `${r.method} ${r.pattern}`;
            if (seen.has(key)) continue;
            seen.add(key);
            routes.push({
              id: r.overflow ? 1 : nextId++,
              method: r.method,
              pattern: r.pattern,
              ...(r.mountPrefix !== undefined ? { mountPrefix: r.mountPrefix } : {}),
              ...(r.mountOrdinal !== undefined ? { mountOrdinal: r.mountOrdinal } : {}),
            });
          }
          const specs: MountSeqSpec[] = rawSpecs.map((s, si) => ({
            mountSeq: si,
            prefixes: s.prefixes,
            ...(s.patterns !== undefined ? { patterns: s.patterns } : {}),
            ...(s.ordinals !== undefined ? { ordinals: s.ordinals } : {}),
          }));

          const expected = referenceAssignMountOwnership(routes, specs, cs);
          const actual = assignMountSeq(routes, specs, cs);
          expect([...actual.entries()].sort((a, b) => String(a[0]).localeCompare(String(b[0])))).toEqual(
            [...expected.entries()].sort((a, b) => String(a[0]).localeCompare(String(b[0])))
          );
        }
      ),
      { seed: 20261228, numRuns: 500 }
    );
  });
});
