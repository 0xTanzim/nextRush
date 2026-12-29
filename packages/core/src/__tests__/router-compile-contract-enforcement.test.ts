import { appFetch } from './_shared/test-fetch';
import { NextRushError } from '@nextrush/errors';
import { INSPECT_PROVIDER, StageKind } from '@nextrush/stage-meta';
import type { CompiledMatcher, CompiledRouteIR, Middleware, Router } from '@nextrush/types';
import { describe, expect, it } from 'vitest';
import { createApp } from '../application';
import { createMockContext } from './_shared/create-mock-context';

function createConformantRouter(
  options: { prefix?: string; caseSensitive?: boolean; strict?: boolean; decode?: boolean } = {}
): Router {
  const itemHandler: Middleware = (ctx) => {
    const symOriginal = (ctx.state as Record<symbol, unknown>)[Symbol.for('nextrush.originalPath')];
    ctx.json({ matched: ctx.path, originalPath: symOriginal ?? ctx.originalPath });
  };
  const routes: CompiledRouteIR[] = [
    {
      id: 2,
      method: 'GET',
      pattern: '/Item',
      handler: itemHandler,
      autoHead: false,
      staticSegments: ['Item'],
      params: [],
      isWildcard: false,
      allowHeader: 'GET',
      caps: 0 as CompiledRouteIR['caps'],
      executionTier: 'tier1-direct',
      stages: [
        {
          kind: StageKind.HANDLER,
          name: 'handler',
          fn: itemHandler,
        },
      ],
    },
  ];
  const compileMatcher = (compiled = routes): CompiledMatcher => ({
    match(method, path) {
      for (const r of compiled) {
        if (r.method !== method) continue;
        const matches = options.caseSensitive ? path === r.pattern : path.toLowerCase() === r.pattern.toLowerCase();
        if (matches) {
          return { route: r, params: Object.create(null) as Record<string, string> };
        }
      }
      return null;
    },
    findAllowed(path: string) {
      const hit = compiled.some((r) =>
        options.caseSensitive ? path === r.pattern : path.toLowerCase() === r.pattern.toLowerCase()
      );
      return { allowHeader: hit ? 'GET' : '', allowed: hit ? ['GET'] : [] };
    },
  });
  const matcher = compileMatcher(routes);
  const mw: Middleware = async (ctx, next) => {
    const hit = matcher.match(ctx.method, ctx.path);
    if (hit === null) return next();
    await hit.route.stages[0]!.fn(ctx, next);
  };
  return {
    get: () => {
      throw new Error('not needed');
    },
    post: () => {
      throw new Error('not needed');
    },
    put: () => {
      throw new Error('not needed');
    },
    delete: () => {
      throw new Error('not needed');
    },
    patch: () => {
      throw new Error('not needed');
    },
    query: () => {
      throw new Error('not needed');
    },
    head: () => {
      throw new Error('not needed');
    },
    options: () => {
      throw new Error('not needed');
    },
    all: () => {
      throw new Error('not needed');
    },
    route: () => {
      throw new Error('not needed');
    },
    use: () => {
      throw new Error('not needed');
    },
    redirect: () => {
      throw new Error('not needed');
    },
    routes: () => mw,
    match: () => null,
    compileRoutes: () => routes,
    compileMatcher,
    [INSPECT_PROVIDER]: () => ({
      schema: 'nextrush.router.v1',
      data: options,
    }),
  } as unknown as Router;
}

describe('Router compile contract enforcement', () => {
  it('rejects a router missing both compileRoutes and compileMatcher in createApp() with NR_CORE_UNCOMPILABLE_ROUTER', () => {
    const legacyLikeRouter = {
      routes: (): Middleware => async () => {},
    } as unknown as Router;

    let caught: unknown;
    try {
      createApp({ router: legacyLikeRouter });
    } catch (err) {
      caught = err;
    }

    expect(caught).toBeInstanceOf(NextRushError);
    const err = caught as NextRushError;
    expect(err.code).toBe('NR_CORE_UNCOMPILABLE_ROUTER');
    expect(err.fix).toEqual(expect.stringContaining('compileRoutes'));
    expect(err.fix).toEqual(expect.stringContaining('compileMatcher'));
  });

  it('rejects a router missing only compileMatcher or only compileRoutes in app.route() fail-closed', async () => {
    const parent = createConformantRouter({ caseSensitive: false });
    const app = createApp({ router: parent });

    const onlyRoutes = {
      routes: (): Middleware => async () => {},
      compileRoutes: () => [],
    } as unknown as Router;

    expect(() => app.route('/partial-a', onlyRoutes)).toThrow(NextRushError);
    try {
      app.route('/partial-a', onlyRoutes);
    } catch (err) {
      expect((err as NextRushError).code).toBe('NR_CORE_UNCOMPILABLE_ROUTER');
      expect((err as NextRushError).fix).toEqual(expect.stringContaining('compileMatcher'));
    }

    const onlyMatcher = {
      routes: (): Middleware => async () => {},
      compileMatcher: () => ({ match: () => null, findAllowed: () => ({ allowHeader: '', allowed: [] }) }),
    } as unknown as Router;

    try {
      app.route('/partial-b', onlyMatcher);
      expect.unreachable('expected NR_CORE_UNCOMPILABLE_ROUTER');
    } catch (err) {
      expect(err).toBeInstanceOf(NextRushError);
      expect((err as NextRushError).code).toBe('NR_CORE_UNCOMPILABLE_ROUTER');
      expect((err as NextRushError).fix).toEqual(expect.stringContaining('compileRoutes'));
    }

    await app.close();
  });

  it('mounts a standard option-differing child router implementing compileRoutes and compileMatcher cleanly', async () => {
    const parent = createConformantRouter({ caseSensitive: false });
    const strictChild = createConformantRouter({ caseSensitive: true });
    const app = createApp({ router: parent });

    app.route('/Exact', strictChild);
    await app.ready();

    const hitRes = await appFetch(app, new Request('http://localhost/Exact/Item'));
    expect(hitRes.status).toBe(200);
    await expect(hitRes.json()).resolves.toEqual({ matched: '/Item', originalPath: '/Exact/Item' });

    const wrongCaseRes = await appFetch(app, new Request('http://localhost/Exact/item'));
    expect(wrongCaseRes.status).toBe(404);

    const wrongPrefixCase = await appFetch(app, new Request('http://localhost/exact/Item'));
    expect(wrongPrefixCase.status).toBe(404);

    const ctx = createMockContext({ method: 'GET', path: '/Exact/Item' });
    await app.callback()(ctx);
    expect(ctx.path).toBe('/Exact/Item');

    await app.close();
  });

  it.each([
    ['compileRoutes returns undefined', { compileRoutes: () => undefined }],
    ['compileMatcher returns null', { compileMatcher: () => null }],
    ['compileMatcher returns an object without match and findAllowed', { compileMatcher: () => ({}) }],
  ])('rejects a router whose %s with NR_CORE_UNCOMPILABLE_ROUTER', async (_label, broken) => {
    const conformant = createConformantRouter();
    const lying = {
      routes: conformant.routes,
      compileRoutes: conformant.compileRoutes,
      compileMatcher: conformant.compileMatcher,
      ...broken,
    } as unknown as Router;
    const app = createApp({ router: lying });

    let caught: unknown;
    try {
      await app.ready();
      app.compile();
    } catch (err) {
      caught = err;
    }

    expect(caught).toBeInstanceOf(NextRushError);
    expect((caught as NextRushError).code).toBe('NR_CORE_UNCOMPILABLE_ROUTER');
  });
});
