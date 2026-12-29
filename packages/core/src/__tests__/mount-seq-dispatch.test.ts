import { performance } from 'node:perf_hooks';
import { describe, expect, it } from 'vitest';
import { StageKind, tagStage } from '@nextrush/stage-meta';
import type { Context, Middleware } from '@nextrush/types';
import { createApp } from '../application';
import { compileApp } from '../compiler/compile-app';
import { appFetch } from './_shared/test-fetch';
import { createCompilableTestRouter } from './_shared/compilable-test-router';

describe('mountSeq guarded dispatch parity and cold-start scaling', () => {
  it('enforces interleaved use() + route() guard isolation and /api vs /apiv2 prefix boundaries', async () => {
    const root = createCompilableTestRouter();
    const api = createCompilableTestRouter();
    const apiv2 = createCompilableTestRouter();

    const traceOf = (ctx: Context): string[] => {
      const state = ctx.state as { trace?: string[] };
      return (state.trace ??= []);
    };

    const mw1: Middleware = async (ctx, next) => {
      traceOf(ctx).push(`mw1:in:${ctx.path}`);
      await next();
      traceOf(ctx).push(`mw1:out:${ctx.path}`);
    };
    const mw2: Middleware = async (ctx, next) => {
      traceOf(ctx).push(`mw2:in:${ctx.path}`);
      await next();
      traceOf(ctx).push(`mw2:out:${ctx.path}`);
    };

    api.get('/items', (ctx) => {
      ctx.json({ scope: 'api', path: ctx.path, trace: [...traceOf(ctx)] });
    });
    apiv2.get('/items', (ctx) => {
      ctx.json({ scope: 'apiv2', path: ctx.path, trace: [...traceOf(ctx)] });
    });

    const app = createApp({ router: root });
    app.use(mw1);
    app.route('/api', api);
    app.use(mw2);
    app.route('/apiv2', apiv2);
    app.get('/root', (ctx) => {
      ctx.json({ scope: 'root', path: ctx.path, trace: [...traceOf(ctx)] });
    });

    try {
      const apiRes = await appFetch(app, new Request('http://localhost/api/items'));
      expect(apiRes.status).toBe(200);
      expect(await apiRes.json()).toEqual({
        scope: 'api',
        path: '/items',
        trace: ['mw1:in:/api/items'],
      });

      const v2Res = await appFetch(app, new Request('http://localhost/apiv2/items'));
      expect(v2Res.status).toBe(200);
      expect(await v2Res.json()).toEqual({
        scope: 'apiv2',
        path: '/items',
        trace: ['mw1:in:/apiv2/items', 'mw2:in:/apiv2/items'],
      });

      const rootRes = await appFetch(app, new Request('http://localhost/root'));
      expect(rootRes.status).toBe(200);
      expect(await rootRes.json()).toEqual({
        scope: 'root',
        path: '/root',
        trace: ['mw1:in:/root', 'mw2:in:/root'],
      });
    } finally {
      await app.close();
    }
  });

  it('resets sticky 404 after unbaked child miss while preserving explicit middleware 404 and 405 Allow', async () => {
    const root = createCompilableTestRouter();
    const baked = createCompilableTestRouter();
    const unbaked = createCompilableTestRouter({ caseSensitive: true });

    unbaked.get('/Exact', (ctx) => ctx.json({ from: 'unbaked' }));
    baked.get('/ok', (ctx) => ctx.json({ from: 'baked', status: ctx.status }));
    baked.post('/only-post', (ctx) => ctx.json({ posted: true }));

    const app = createApp({ router: root });
    app.use(async (ctx, next) => {
      if (ctx.get('x-explicit-404') === '1') {
        ctx.status = 404;
      }
      await next();
    });
    app.route('/Strict', unbaked);
    app.route('/baked', baked);
    app.use(async (ctx, next) => {
      await next();
      if (!ctx.responded && ctx.status === 404) {
        const info = app.compile().matcher?.findAllowed(ctx.path);
        if (info && info.allowed.length > 0) {
          ctx.status = 405;
          ctx.set('Allow', info.allowHeader);
          ctx.json({ error: 'Method Not Allowed' }, 405);
        }
      }
    });

    try {
      const recovered = await appFetch(app, new Request('http://localhost/baked/ok'));
      expect(recovered.status).toBe(200);
      expect(await recovered.json()).toEqual({ from: 'baked', status: 200 });

      const explicit404 = await appFetch(
        app,
        new Request('http://localhost/baked/ok', { headers: { 'x-explicit-404': '1' } })
      );
      expect(explicit404.status).toBe(404);

      const methodNotAllowed = await appFetch(
        app,
        new Request('http://localhost/baked/only-post', { method: 'GET' })
      );
      expect(methodNotAllowed.status).toBe(405);
      expect(methodNotAllowed.headers.get('allow')).toContain('POST');

      const trueMiss = await appFetch(app, new Request('http://localhost/does-not-exist'));
      expect(trueMiss.status).toBe(404);
      expect(trueMiss.headers.get('allow')).toBeNull();
    } finally {
      await app.close();
    }
  });

  it('clears middleware-mutated ctx.params before static route handlers execute', async () => {
    const root = createCompilableTestRouter();
    const origCompileMatcher = root.compileMatcher.bind(root);
    root.compileMatcher = (compiled = root.compileRoutes()) => {
      const base = origCompileMatcher(compiled);
      return {
        ...base,
        forEachStaticKey(cb) {
          for (const route of compiled) {
            if (!route.pattern.includes(':') && !route.pattern.includes('*')) {
              cb(route.method, route.pattern, route.id);
            }
          }
        },
      };
    };

    const api = createCompilableTestRouter();
    const other = createCompilableTestRouter();

    api.get('/static', (ctx) => {
      ctx.json({
        scope: 'api',
        params: { ...ctx.params },
        path: ctx.path,
        originalPath: ctx.originalPath,
      });
    });
    other.get('/target', (ctx) => {
      ctx.json({
        scope: 'other',
        params: { ...ctx.params },
        path: ctx.path,
        originalPath: ctx.originalPath,
      });
    });

    const app = createApp({ router: root });
    app.use(async (ctx, next) => {
      (ctx as { params: Record<string, string> }).params = { injected: 'stale-value' };
      await next();
    });
    app.route('/api', api);
    app.use(async (ctx, next) => {
      if (ctx.path === '/rewrite-me') {
        (ctx as { originalPath: string }).originalPath = '/rewrite-me';
        (ctx as { path: string }).path = '/other/target';
        (ctx as { params: Record<string, string> }).params = { dirty: 'yes' };
      }
      await next();
    });
    app.route('/other', other);
    app.get('/root-static', (ctx) => {
      ctx.json({
        scope: 'root',
        params: { ...ctx.params },
        path: ctx.path,
        originalPath: ctx.originalPath,
      });
    });

    try {
      const apiRes = await appFetch(app, new Request('http://localhost/api/static'));
      expect(apiRes.status).toBe(200);
      expect(await apiRes.json()).toEqual({
        scope: 'api',
        params: {},
        path: '/static',
        originalPath: '/api/static',
      });

      const rootRes = await appFetch(app, new Request('http://localhost/root-static'));
      expect(rootRes.status).toBe(200);
      expect(await rootRes.json()).toEqual({
        scope: 'root',
        params: {},
        path: '/root-static',
        originalPath: '/root-static',
      });

      const rewriteRes = await appFetch(app, new Request('http://localhost/rewrite-me'));
      expect(rewriteRes.status).toBe(200);
      expect(await rewriteRes.json()).toEqual({
        scope: 'other',
        params: {},
        path: '/target',
        originalPath: '/rewrite-me',
      });
    } finally {
      await app.close();
    }
  });

  it('runs downstream AFTER stages when an earlier guard middleware responds early', async () => {
    const root = createCompilableTestRouter();
    const first = createCompilableTestRouter();
    const second = createCompilableTestRouter();
    first.get('/a', (ctx) => ctx.json({ a: true }));
    second.get('/b', (ctx) => ctx.json({ b: true }));

    const events: string[] = [];
    const blockEarly: Middleware = async (ctx, next) => {
      events.push('block');
      ctx.json({ blocked: true }, 403);
      await next();
    };
    const trailingAfter = tagStage(async (ctx, next) => {
      events.push(`after:${ctx.status}`);
      await next();
    }, StageKind.AFTER);

    const app = createApp({ router: root });
    app.use(blockEarly);
    app.route('/first', first);
    app.use(trailingAfter);
    app.route('/second', second);

    try {
      const res = await appFetch(app, new Request('http://localhost/second/b'));
      expect(res.status).toBe(403);
      expect(events).toEqual(['block', 'after:403']);
    } finally {
      await app.close();
    }
  });

  it('compiles M=50 interleaved mounts quickly without O(M^2) regression and isolates every mount', async () => {
    const buildInterleavedApp = (mounts: number) => {
      const root = createCompilableTestRouter();
      const app = createApp({ router: root, env: 'production' });
      for (let i = 0; i < mounts; i++) {
        const tag = i;
        app.use(async (ctx, next) => {
          const state = ctx.state as { count?: number };
          state.count = (state.count ?? 0) + 1;
          await next();
        });
        const child = createCompilableTestRouter();
        child.get('/ping', (ctx) => {
          const state = ctx.state as { count?: number };
          ctx.json({ mount: tag, guardCount: state.count ?? 0 });
        });
        app.route(`/m${i}`, child);
      }
      return app;
    };

    const app10 = buildInterleavedApp(10);
    await app10.ready();
    const t0 = performance.now();
    compileApp(app10);
    const ms10 = performance.now() - t0;

    const app50 = buildInterleavedApp(50);
    await app50.ready();
    const t1 = performance.now();
    const compiled50 = compileApp(app50);
    const ms50 = performance.now() - t1;

    try {
      expect(compiled50.ir.routes.filter((r) => !r.autoHead)).toHaveLength(50);
      expect(ms50).toBeLessThan(250);
      expect(ms10).toBeLessThan(150);

      for (const idx of [0, 25, 49]) {
        const res = await appFetch(app50, new Request(`http://localhost/m${idx}/ping`));
        expect(res.status).toBe(200);
        expect(await res.json()).toEqual({ mount: idx, guardCount: idx + 1 });
      }

      const concurrent = await Promise.all(
        Array.from({ length: 50 }, async (_, idx) => {
          const res = await appFetch(app50, new Request(`http://localhost/m${idx}/ping`));
          return res.json() as Promise<{ mount: number; guardCount: number }>;
        })
      );
      for (let idx = 0; idx < 50; idx++) {
        expect(concurrent[idx]).toEqual({ mount: idx, guardCount: idx + 1 });
      }
    } finally {
      await app10.close();
      await app50.close();
    }
  });

  it('short-circuits protected route handlers when an early guard responds with rootPre empty and no AFTER stages', async () => {
    for (const mountCount of [1, 2] as const) {
      const root = createCompilableTestRouter();
      const app = createApp({ router: root });
      let handlerRan = false;

      app.use(async (ctx, next) => {
        ctx.json({ error: 'Unauthorized' }, 401);
        await next();
      });

      const first = createCompilableTestRouter();
      first.get('/secret', (ctx) => {
        handlerRan = true;
        ctx.json({ secret: 'leaked' });
      });
      app.route('/api', first);

      if (mountCount === 2) {
        app.use(async (_ctx, next) => {
          await next();
        });
        const second = createCompilableTestRouter();
        second.get('/other', (ctx) => {
          handlerRan = true;
          ctx.json({ other: true });
        });
        app.route('/v2', second);
      }

      try {
        const res = await appFetch(app, new Request('http://localhost/api/secret'));
        expect(res.status).toBe(401);
        expect(await res.json()).toEqual({ error: 'Unauthorized' });
        expect(handlerRan).toBe(false);

        if (mountCount === 2) {
          const res2 = await appFetch(app, new Request('http://localhost/v2/other'));
          expect(res2.status).toBe(401);
          expect(handlerRan).toBe(false);
        }
      } finally {
        await app.close();
      }
    }
  });

  it('preserves outer context during sync re-entrant dispatch and restores ctx on sync resolveSlot throw', async () => {
    const { compileMountSeq } = await import('../compiler/mount-seq-dispatch');
    const makeCtx = (method: string, path: string): Context =>
      ({
        method,
        path,
        originalPath: path,
        params: { initial: path },
        status: 200,
        responded: false,
        state: {},
        _canonicalValuePath: `cv:${path}`,
        _canonicalForPath: path,
      }) as unknown as Context;

    const apiSlot = {
      route: { id: 2, method: 'GET', pattern: '/api/data', mountPrefix: '/api' },
      exec: async (ctx: Context) => {
        (ctx.state as { result?: unknown }).result = {
          path: ctx.path,
          originalPath: ctx.originalPath,
          params: { ...ctx.params },
        };
      },
    } as never;
    const otherSlot = {
      route: { id: 3, method: 'GET', pattern: '/other/item', mountPrefix: '/other' },
      exec: async (ctx: Context) => {
        (ctx.state as { result?: unknown }).result = {
          path: ctx.path,
          originalPath: ctx.originalPath,
          params: { ...ctx.params },
        };
      },
    } as never;

    let innerDone = false;
    const outerDispatch = compileMountSeq(
      [
        {
          mountSeq: 0,
          preStages: [],
        },
        { mountSeq: 1, preStages: [] },
      ],
      [],
      new Map<number | string, number>([
        [2, 0],
        [3, 1],
      ]),
      false,
      (ctx) => {
        const c = ctx as { path: string; params: Record<string, string> };
        if (c.path === '/other/item') {
          c.path = '/item';
          c.params = { from: 'resolve-other' };
          if (!innerDone) {
            innerDone = true;
            const innerCtx = makeCtx('GET', '/api/data');
            void outerDispatch(innerCtx);
            expect((innerCtx.state as { result?: unknown }).result).toEqual({
              path: '/data',
              originalPath: '/api/data',
              params: { from: 'resolve-api' },
            });
          }
          return otherSlot;
        }
        if (c.path === '/api/data') {
          c.path = '/data';
          c.params = { from: 'resolve-api' };
          return apiSlot;
        }
        return undefined;
      },
      (_ctx, slot) => slot.exec(_ctx),
      async () => undefined
    );

    const outerCtx = makeCtx('GET', '/other/item');
    await outerDispatch(outerCtx);
    expect((outerCtx.state as { result?: unknown }).result).toEqual({
      path: '/item',
      originalPath: '/other/item',
      params: { from: 'resolve-other' },
    });

    const boom = new Error('resolve-boom');
    const throwingDispatch = compileMountSeq(
      [{ mountSeq: 0, preStages: [] }],
      [],
      new Map<number | string, number>(),
      false,
      (ctx) => {
        const c = ctx as { path: string; params: Record<string, string> };
        c.path = '/mutated-before-throw';
        c.params = { corrupted: 'yes' };
        throw boom;
      },
      async () => undefined,
      async () => undefined
    );
    const errCtx = makeCtx('GET', '/throw-me');
    await expect(throwingDispatch(errCtx)).rejects.toBe(boom);
    expect(errCtx.path).toBe('/throw-me');
    expect(errCtx.originalPath).toBe('/throw-me');
    expect(errCtx.params).toEqual({ initial: '/throw-me' });
  });

  it('detects IR-INV-07 duplicate guard ownership for overflow and pattern/prefix-only views', async () => {
    const { verifyRouteSafetyFloor } = await import('../compiler/ir-verify-fast');
    const { RouteCaps } = await import('@nextrush/stage-meta');
    const handler = () => undefined;
    const overflowRoute = {
      id: 1,
      method: 'GET' as const,
      pattern: '/api/items',
      mountPrefix: '/api',
      handler,
      stages: [{ kind: StageKind.HANDLER, name: 'h', fn: handler }],
      params: [],
      staticSegments: ['api', 'items'],
      isWildcard: false,
      autoHead: false,
      allowHeader: 'GET, HEAD',
      caps: RouteCaps.NONE,
      executionTier: 'route-first-lean' as const,
    };

    const patternGuards = [
      {
        preStages: [],
        assignment: {
          spec: { index: 0, prefixes: ['/api'] },
          patterns: new Set(['GET /api/items']),
          routeIds: new Set<number>(),
        },
      },
      {
        preStages: [],
        assignment: {
          spec: { index: 1, prefixes: ['/api'] },
          patterns: new Set(['GET /api/items']),
          routeIds: new Set<number>(),
        },
      },
    ];
    expect(() =>
      verifyRouteSafetyFloor(overflowRoute, 'GET /api/items', undefined, undefined, { caseSensitive: false, strict: false }, patternGuards)
    ).toThrow(/IR-INV-07/);

    const prefixGuards = [
      {
        preStages: [],
        assignment: {
          spec: { index: 0, prefixes: ['/api'] },
          patterns: undefined,
          routeIds: new Set<number>(),
        },
      },
      {
        preStages: [],
        assignment: {
          spec: { index: 1, prefixes: ['/api'] },
          patterns: undefined,
          routeIds: new Set<number>(),
        },
      },
    ];
    expect(() =>
      verifyRouteSafetyFloor(overflowRoute, 'GET /api/items', undefined, undefined, { caseSensitive: false, strict: false }, prefixGuards)
    ).toThrow(/IR-INV-07/);
  });
});
