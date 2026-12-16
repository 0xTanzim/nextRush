import { describe, expect, it } from 'vitest';
import { createApp } from '../application';
import { trace } from '../ax';
import { assignMountOwnership, matchesFoldedMountPrefix } from '../compiler/mount-ownership';
import { createCompilableTestRouter } from './_shared/compilable-test-router';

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

describe('AX trace across baked-mount, unbaked-mount, and root pipeline segments', () => {
  it('traces baked mounts (patterns hit/miss), unbaked mounts, error markers, and root routes cleanly', async () => {
    const rootRouter = createCompilableTestRouter();
    rootRouter.get('/root-ok', (ctx) => ctx.json({ root: true }));

    const bakedApi = createCompilableTestRouter();
    bakedApi.get('/ping', (ctx) => ctx.json({ api: 'baked' }));

    const unbakedStrict = createCompilableTestRouter({ caseSensitive: true });
    unbakedStrict.get('/Exact', (ctx) => ctx.json({ strict: true }));

    const app = createApp({ router: rootRouter });
    app.setErrorHandler((_err, ctx) => ctx.json({ err: true }, 500));
    app.use((_ctx, next) => next());
    app.route('/api', bakedApi);
    app.route('/Strict', unbakedStrict);

    const bakedHit = await trace(app, '/api/ping');
    expect(bakedHit.status).toBe(200);
    expect(bakedHit.hops.some((h) => h.name === 'router:/api' && h.stage === 'routing')).toBe(true);

    const strictHit = await trace(app, '/Strict/Exact');
    expect(strictHit.status).toBe(200);
    expect(strictHit.hops.some((h) => h.name === 'router:/Strict')).toBe(true);

    const rootHit = await trace(app, '/root-ok');
    expect(rootHit.status).toBe(200);
    expect(rootHit.hops.some((h) => h.name === 'router:/')).toBe(true);

    const missRes = await trace(app, '/api/missing');
    expect(missRes.hops.some((h) => h.name === 'router:/api' && h.calledNext)).toBe(true);
    expect(missRes.hops.some((h) => h.name === 'router:/' && h.calledNext)).toBe(true);
  });

  it('traces baked-mount segments with omitted patterns using prefix ownership', async () => {
    const rootRouter = createCompilableTestRouter();
    const bakedChild = createCompilableTestRouter();
    bakedChild.get('/items', (ctx) => ctx.json({ items: true }));
    rootRouter.mount('/v1', bakedChild as never);

    const app = createApp({ router: rootRouter });
    (app as unknown as { _segments: unknown[] })._segments.push({
      kind: 'baked-mount',
      prefixes: ['/v1'],
      mountPath: '/v1',
      router: bakedChild,
      applied: true,
      seq: 1,
    });

    const hit = await trace(app, '/v1/items');
    expect(hit.status).toBe(200);
    expect(hit.hops[0]?.name).toBe('router:/v1');

    const miss = await trace(app, '/other/path');
    expect(miss.hops[0]?.name).toBe('router:/v1');
    expect(miss.hops[0]?.calledNext).toBe(true);
  });
});
