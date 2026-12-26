import type {
  CompiledMatcher,
  CompiledRouteIR,
  Context,
  HttpMethod,
  Router,
} from '@nextrush/types';
import { RouteCaps, StageKind } from '@nextrush/stage-meta';
import { describe, expect, it } from 'vitest';
import { createApp } from '../application';

function makeContext(method: HttpMethod, path: string): Context & { payload?: unknown } {
  const ctx: Record<string, unknown> = {
    method,
    path,
    originalPath: path,
    status: 200,
    params: Object.create(null) as Record<string, string>,
    query: Object.create(null) as Record<string, string>,
    headers: Object.create(null) as Record<string, string>,
    state: Object.create(null) as Record<string, unknown>,
    body: undefined,
    payload: undefined,
    json(data: unknown) {
      ctx.payload = data;
    },
    send(data: unknown) {
      ctx.payload = data;
    },
    set() {},
    setNext() {},
  };
  return ctx as unknown as Context & { payload?: unknown };
}

function makeCompilableRouter(
  handler: (ctx: Context) => void | Promise<void>,
  options?: { prefix?: string; caseSensitive?: boolean; strict?: boolean }
): Router {
  const route: CompiledRouteIR = {
    id: 2,
    method: 'GET',
    pattern: '/',
    allowHeader: 'GET',
    autoHead: false,
    handler,
    isWildcard: false,
    params: [],
    staticSegments: [''],
    caps: RouteCaps.NONE,
    executionTier: 'route-first-lean',
    stages: [{ kind: StageKind.HANDLER, name: 'handler', fn: handler }],
    metadata: {},
  };

  const matcher: CompiledMatcher = {
    match(method, path) {
      if (method === 'GET' && path === '/') {
        return { route, params: Object.create(null) as Record<string, string> };
      }
      return null;
    },
    matchRouteId(method, path) {
      if (method === 'GET' && path === '/') return 2;
      return -1;
    },
    findAllowed() {
      return { allowed: [], allowHeader: '' };
    },
  };

  const router: Record<string, unknown> = {
    routes: () => async (ctx: Context, next?: () => Promise<void>) => {
      if (ctx.method === 'GET' && ctx.path === '/') {
        await handler(ctx);
        return;
      }
      ctx.status = 404;
      if (next) await next();
    },
    compileRoutes: () => [route],
    compileMatcher: () => matcher,
    get: () => router,
    post: () => router,
    put: () => router,
    patch: () => router,
    delete: () => router,
    head: () => router,
    all: () => router,
    use: () => router,
  };
  if (options) {
    Object.defineProperty(router, 'options', { value: options, enumerable: false });
  }
  return router as unknown as Router;
}

describe('compileApp root unbaked-mount promotion', () => {
  it('promotes a single root-mounted compilable router into matcher and syncDispatchSafe without mutating app.router', async () => {
    const app = createApp();
    const router = makeCompilableRouter((ctx) => {
      ctx.json({ ok: true });
    });
    app.route('/', router);
    await app.ready();

    const compiled = app.compile();
    expect(app.router).toBeUndefined();
    expect(compiled.matcher).not.toBeNull();
    expect(compiled.syncDispatchSafe).toBe(true);
    expect(compiled.hasGlobalFallback).toBe(false);

    const hit = makeContext('GET', '/');
    await compiled.dispatch?.(hit);
    expect(hit.status).toBe(200);
    expect(hit.payload).toEqual({ ok: true });

    const miss = makeContext('GET', '/missing');
    await compiled.dispatch?.(miss);
    expect(miss.status).toBe(404);
  });

  it('preserves middleware order before and after a promoted single root mount', async () => {
    const trace: string[] = [];
    const app = createApp();
    app.use(async (_ctx, next) => {
      trace.push('before');
      await next();
      trace.push('after-unwind');
    });
    app.route(
      '/',
      makeCompilableRouter((ctx) => {
        trace.push('handler');
        ctx.json({ ok: true });
      })
    );
    app.use(async (_ctx, next) => {
      trace.push('post');
      await next();
    });
    await app.ready();

    const compiled = app.compile();
    expect(compiled.matcher).not.toBeNull();
    expect(compiled.syncDispatchSafe).toBe(false);

    const hit = makeContext('GET', '/');
    await compiled.dispatch?.(hit);
    expect(trace).toEqual(['before', 'handler', 'after-unwind']);

    trace.length = 0;
    const miss = makeContext('GET', '/missing');
    await compiled.dispatch?.(miss);
    expect(trace).toEqual(['before', 'post', 'after-unwind']);
  });

  it('does not promote non-root mounts or multiple unbaked mounts', async () => {
    const nonRoot = createApp();
    nonRoot.route('/api', makeCompilableRouter((ctx) => ctx.json({ ok: true })));
    await nonRoot.ready();
    expect(nonRoot.compile().matcher).toBeNull();
    expect(nonRoot.compile().syncDispatchSafe).toBe(false);

    const multi = createApp();
    multi.route('/', makeCompilableRouter((ctx) => ctx.json({ a: 1 })));
    multi.route('/', makeCompilableRouter((ctx) => ctx.json({ b: 2 })));
    await multi.ready();
    expect(multi.compile().matcher).toBeNull();
    expect(multi.compile().syncDispatchSafe).toBe(false);
  });
});
