import { appFetch } from './_shared/test-fetch';
import { describe, expect, it, vi } from 'vitest';
import { createApp } from '../application';
import { StageKind } from '@nextrush/stage-meta';
import type {
  CompiledMatcher,
  CompiledRouteIR,
  Context,
  Middleware,
  RouteEntry,
  Router,
} from '@nextrush/types';

const SKIP_ON_BODYLESS = Symbol.for('nextrush.skipOnBodyless');

function createFakeRouter(): Router {
  const queryRoutes = new Map<string, RouteEntry[]>();
  const compileRoutes = (): readonly CompiledRouteIR[] => {
    const out: CompiledRouteIR[] = [];
    let id = 2;
    for (const [pattern, entries] of queryRoutes) {
      const handler = entries[entries.length - 1] as unknown as Middleware;
      out.push({
        id: id++,
        method: 'QUERY',
        pattern,
        handler,
        autoHead: false,
        staticSegments: pattern.split('/').filter(Boolean),
        params: [],
        isWildcard: false,
        allowHeader: 'QUERY',
        caps: 0 as CompiledRouteIR['caps'],
        executionTier: 'tier1-direct',
        stages: [
          {
            kind: StageKind.HANDLER,
            name: 'queryHandler',
            fn: handler,
          },
        ],
      });
    }
    return out;
  };
  const compileMatcher = (compiled = compileRoutes()): CompiledMatcher => ({
    match(method, path) {
      if (method !== 'QUERY') return null;
      const hit = compiled.find((r) => r.pattern === path);
      return hit ? { route: hit, params: Object.create(null) as Record<string, string> } : null;
    },
    findAllowed(path) {
      const has = compiled.some((r) => r.pattern === path);
      return { allowHeader: has ? 'QUERY' : '', allowed: has ? ['QUERY'] : [] };
    },
  });
  return {
    get: vi.fn().mockReturnThis(),
    post: vi.fn().mockReturnThis(),
    put: vi.fn().mockReturnThis(),
    delete: vi.fn().mockReturnThis(),
    patch: vi.fn().mockReturnThis(),
    query: vi.fn((path: string, ...entries: RouteEntry[]) => {
      queryRoutes.set(path, entries);
    }) as unknown as Router['query'],
    head: vi.fn().mockReturnThis(),
    options: vi.fn().mockReturnThis(),
    all: vi.fn().mockReturnThis(),
    route: vi.fn().mockReturnThis(),
    use: vi.fn().mockReturnThis(),
    redirect: vi.fn().mockReturnThis(),
    routes: () => async (ctx, next) => {
      if (ctx.method === 'QUERY') {
        const entries = queryRoutes.get(ctx.path);
        const handler = entries?.[entries.length - 1];
        if (typeof handler === 'function') {
          await handler(ctx, next);
          return;
        }
      }
      await next();
    },
    match: () => null,
    compileRoutes,
    compileMatcher,
  };
}

describe('HTTP QUERY method in @nextrush/core', () => {
  it('supports app.query() and runs body-carrying middleware (not skipped by SKIP_ON_BODYLESS)', async () => {
    const router = createFakeRouter();
    const app = createApp({ router });
    const bodyMiddlewareCalls: string[] = [];

    const bodyCapture: Middleware = Object.assign(
      async (ctx: Context, next: () => Promise<void>) => {
        bodyMiddlewareCalls.push(ctx.method);
        ctx.body = await ctx.bodySource.json();
        await next();
      },
      { [SKIP_ON_BODYLESS]: true as const }
    );

    app.use(bodyCapture);
    app.query('/search', (ctx) => {
      ctx.json({
        method: ctx.method,
        body: ctx.body,
      });
    });

    const res = await appFetch(app, 
      new Request('http://localhost/search', {
        method: 'QUERY',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ filter: 'active', limit: 25 }),
      })
    );

    expect(res.status).toBe(200);
    expect(bodyMiddlewareCalls).toEqual(['QUERY']);
    expect(await res.json()).toEqual({
      method: 'QUERY',
      body: { filter: 'active', limit: 25 },
    });
  });
});
