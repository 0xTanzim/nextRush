import { RESOLVED_PROMISE } from '@nextrush/http-codec/thenable';
import { DISPATCH_SETTLED_SYNC, TELEMETRY_CARRIER_KEY } from '@nextrush/stage-meta';
import type { Context, DispatchMarkerCarrier, Middleware, TelemetryObserver } from '@nextrush/types';
import { describe, expect, it, vi } from 'vitest';
import { acceptQuery, createRouter, type Router } from '../index';

function createCtx(overrides: Partial<Context> = {}): Context {
  let stored: (() => Promise<void>) | undefined;
  const ctx = {
    method: 'GET',
    path: '/',
    originalPath: undefined as string | undefined,
    params: {} as Record<string, string>,
    query: {},
    body: undefined as unknown,
    headers: {} as Record<string, string>,
    status: 200,
    responded: false,
    state: {} as Record<string | symbol, unknown>,
    json: vi.fn(),
    send: vi.fn(),
    html: vi.fn(),
    redirect: vi.fn(),
    set: vi.fn(),
    get: vi.fn(),
    setNext: (fn: () => Promise<void>) => {
      stored = fn;
    },
    next: () => (stored !== undefined ? stored() : Promise.resolve()),
    raw: { req: {}, res: {} },
    ...overrides,
  };
  return ctx as unknown as Context;
}

const dispatch = (router: Router, ctx: Context, next?: () => Promise<void>): Promise<void> =>
  Promise.resolve(
    next !== undefined
      ? router.routes()(ctx, next)
      : (router.routes() as (ctx: Context) => void | Promise<void>)(ctx)
  );

describe('standalone routes dispatch parity for static, param, wildcard, constrained, and auto-HEAD routes', () => {
  it('dispatches static, param, wildcard, constrained routes and derived HEAD with bound params', async () => {
    const calls: string[] = [];
    const router = createRouter();
    router.get('/health', (ctx) => {
      calls.push('health');
      ctx.json({ ok: true });
    });
    router.get('/users/:id<int>', (ctx) => {
      calls.push(`user:${ctx.params.id}`);
    });
    router.get('/files/*', (ctx) => {
      calls.push(`files:${ctx.params['*']}`);
    });

    const healthCtx = createCtx({ method: 'GET', path: '/health' });
    await dispatch(router, healthCtx, async () => undefined);
    expect(calls).toEqual(['health']);
    expect(healthCtx.params).toEqual({});

    const userCtx = createCtx({ method: 'GET', path: '/users/42' });
    await dispatch(router, userCtx, async () => undefined);
    expect(calls).toEqual(['health', 'user:42']);
    expect(userCtx.params).toEqual({ id: '42' });

    const headCtx = createCtx({ method: 'HEAD', path: '/users/42' });
    await dispatch(router, headCtx, async () => undefined);
    expect(calls).toEqual(['health', 'user:42', 'user:42']);

    const wildCtx = createCtx({ method: 'GET', path: '/files/a/b/c.txt' });
    await dispatch(router, wildCtx, async () => undefined);
    expect(calls.at(-1)).toBe('files:a/b/c.txt');

    const missCtx = createCtx({ method: 'GET', path: '/users/not-an-int' });
    const next = vi.fn(async () => undefined);
    await dispatch(router, missCtx, next);
    expect(missCtx.status).toBe(404);
    expect(next).toHaveBeenCalledTimes(1);
  });

  it('rejects dot-segment paths with 400 before any handler runs', async () => {
    const handler = vi.fn();
    const router = createRouter();
    router.get('/admin/secret', handler);
    router.get('/files/*', handler);

    for (const path of ['/files/../admin/secret', '/files/%2e%2e/admin/secret']) {
      const ctx = createCtx({ method: 'GET', path }) as Context & DispatchMarkerCarrier;
      const pending = dispatch(router, ctx);
      expect(pending).toBe(RESOLVED_PROMISE);
      await pending;
      expect(ctx.status).toBe(400);
      expect(ctx[DISPATCH_SETTLED_SYNC]).toBe(true);
      expect(ctx.originalPath).toBe(path);
    }
    expect(handler).not.toHaveBeenCalled();
  });

  it('preserves encoded slashes inside param values without re-segmentation', async () => {
    let seen: string | undefined;
    const router = createRouter();
    router.get('/docs/:name', (ctx) => {
      seen = ctx.params.name;
    });
    await dispatch(router, createCtx({ method: 'GET', path: '/docs/a%2Fb' }), async () => undefined);
    expect(seen).toBe('a/b');
  });

  it('settles a synchronous handler-only route with the shared resolved promise and sync marker', async () => {
    const router = createRouter();
    router.get('/sync', (ctx) => {
      ctx.json({ ok: true });
    });
    const ctx = createCtx({ method: 'GET', path: '/sync' }) as Context & DispatchMarkerCarrier;
    const pending = dispatch(router, ctx);
    expect(pending).toBe(RESOLVED_PROMISE);
    await pending;
    expect(ctx[DISPATCH_SETTLED_SYNC]).toBe(true);
  });

  it('isolates a double-next rejection to its own request while a concurrent sibling succeeds', async () => {
    const greedy: Middleware = async (_ctx, next) => {
      await next();
      await next();
    };
    const router = createRouter();
    router.get('/greedy', greedy, (ctx) => {
      ctx.json({ greedy: true });
    });
    router.get('/calm', (ctx) => {
      ctx.json({ calm: true });
    });

    const greedyCtx = createCtx({ method: 'GET', path: '/greedy' });
    const calmCtx = createCtx({ method: 'GET', path: '/calm' });
    const [greedyResult, calmResult] = await Promise.allSettled([
      dispatch(router, greedyCtx, async () => undefined),
      dispatch(router, calmCtx, async () => undefined),
    ]);
    expect(greedyResult.status).toBe('rejected');
    expect(String((greedyResult as PromiseRejectedResult).reason)).toContain('next() called multiple times');
    expect(calmResult.status).toBe('fulfilled');
    expect(calmCtx.json).toHaveBeenCalledWith({ calm: true });
  });

  it('skips bodyless-marked route middleware on GET dispatch for standalone routes', async () => {
    const bodylessMw: Middleware = (async (_ctx: Context, next?: () => Promise<void>) => {
      (bodylessMw as unknown as Record<string, unknown>).called = true;
      await next?.();
    }) as Middleware;
    (bodylessMw as unknown as Record<symbol, unknown>)[Symbol.for('nextrush.skipOnBodyless')] = true;

    const router = createRouter();
    router.get('/skip-me', bodylessMw, (ctx) => ctx.json({ ok: true }));
    router.post('/run-me', bodylessMw, (ctx) => ctx.json({ ok: true }));

    await dispatch(router, createCtx({ method: 'GET', path: '/skip-me' }), async () => undefined);
    expect((bodylessMw as unknown as Record<string, unknown>).called).toBeUndefined();

    await dispatch(router, createCtx({ method: 'POST', path: '/run-me' }), async () => undefined);
    expect((bodylessMw as unknown as Record<string, unknown>).called).toBe(true);
  });
});

describe('standalone routes nesting, chaining, and telemetry parity', () => {
  it('strips and restores ctx.path for mounted sub-routers across sync and async exits', async () => {
    const exits: Record<string, (ctx: Context) => unknown> = {
      sync: () => undefined,
      async: async () => undefined,
      throwSync: () => {
        throw new Error('sync boom');
      },
      rejectAsync: async () => {
        throw new Error('async boom');
      },
    };

    for (const [label, exit] of Object.entries(exits)) {
      const seenInside: string[] = [];
      const child = createRouter();
      child.get('/items', (ctx) => {
        seenInside.push(ctx.path);
        return exit(ctx) as void | Promise<void>;
      });
      const grandchild = createRouter();
      grandchild.get('/deep', (ctx) => {
        seenInside.push(ctx.path);
      });
      child.mount('/v1', grandchild);

      const parent = createRouter();
      parent.mount('/api', child);
      const mw = parent.routes();

      const ctx = createCtx({ method: 'GET', path: '/api/items' });
      if (label === 'throwSync' || label === 'rejectAsync') {
        await expect(mw(ctx, async () => undefined)).rejects.toThrow(/boom/);
      } else {
        await mw(ctx, async () => undefined);
      }
      expect(seenInside).toEqual(['/items']);
      expect(ctx.path).toBe('/api/items');

      const deepCtx = createCtx({ method: 'GET', path: '/api/v1/deep' });
      await mw(deepCtx, async () => undefined);
      expect(seenInside).toEqual(['/items', '/deep']);
      expect(deepCtx.path).toBe('/api/v1/deep');
    }
  });

  it('strips a mount root request down to slash inside the mounted handler', async () => {
    const seen: string[] = [];
    const child = createRouter();
    child.get('/', (ctx) => {
      seen.push(ctx.path);
    });
    const parent = createRouter();
    parent.mount('/api', child);

    const ctx = createCtx({ method: 'GET', path: '/api' });
    await parent.routes()(ctx, async () => undefined);
    expect(seen).toEqual(['/']);
    expect(ctx.path).toBe('/api');
  });

  it('never strips ctx.path for prefix-option routers', async () => {
    let seen: string | undefined;
    const router = createRouter({ prefix: '/v1' });
    router.get('/items', (ctx) => {
      seen = ctx.path;
    });
    await dispatch(router, createCtx({ method: 'GET', path: '/v1/items' }), async () => undefined);
    expect(seen).toBe('/v1/items');
  });

  it('recovers a sticky 404 when a chained second router matches and answers 405 and OPTIONS via allowedMethods', async () => {
    const routerA = createRouter();
    routerA.get('/orders', (ctx) => ctx.json({ orders: true }));
    routerA.query('/search', acceptQuery(['application/json']), (ctx) => ctx.json({ hits: [] }));
    const routerB = createRouter();
    routerB.get('/health', (ctx) => ctx.json({ ok: true }));

    const chain = async (ctx: Context): Promise<void> => {
      await routerA.routes()(ctx, async () => {
        await routerB.routes()(ctx, async () => {
          await routerA.allowedMethods()(ctx, async () => undefined);
        });
      });
    };

    const healthCtx = createCtx({ method: 'GET', path: '/health' });
    await chain(healthCtx);
    expect(healthCtx.status).toBe(200);
    expect(healthCtx.json).toHaveBeenCalledWith({ ok: true });

    const postCtx = createCtx({ method: 'POST', path: '/orders' });
    await chain(postCtx);
    expect(postCtx.status).toBe(405);
    expect(postCtx.set).toHaveBeenCalledWith('Allow', 'GET, HEAD');

    const headers = new Map<string, string>();
    const optionsCtx = createCtx({ method: 'OPTIONS', path: '/search' });
    (optionsCtx as unknown as { set: (name: string, value: string) => void }).set = (name, value) => {
      headers.set(name.toLowerCase(), value);
    };
    await chain(optionsCtx);
    expect(optionsCtx.status).toBe(200);
    expect(headers.get('allow')).toContain('QUERY');
    expect(headers.get('accept-query')).toBe('application/json');
  });

  it('notifies the telemetry carrier on standalone route matches without an application', async () => {
    const onRouteMatched = vi.fn();
    const observer = { onRouteMatched } as unknown as TelemetryObserver;
    const router = createRouter();
    router.get('/watched/:id', (ctx) => ctx.json({ id: ctx.params.id }));

    const ctx = createCtx({ method: 'GET', path: '/watched/7' });
    (ctx as unknown as Record<symbol, unknown>)[TELEMETRY_CARRIER_KEY] = {
      observer,
      token: 'token-1',
    };
    await dispatch(router, ctx, async () => undefined);
    expect(onRouteMatched).toHaveBeenCalledTimes(1);
    const [token, routeId, pattern, methodId] = onRouteMatched.mock.calls[0] as [
      unknown,
      number,
      string,
      number,
    ];
    expect(token).toBe('token-1');
    expect(routeId).toBeGreaterThanOrEqual(2);
    expect(pattern).toBe('/watched/:id');
    expect(methodId).toBe(0);
  });

  it('dispatches dense and overflow route ids to their distinct handlers', async () => {
    const calls: string[] = [];
    const router = createRouter();
    const state = (router as unknown as { state: { routeIds: { nextId: number } } }).state;
    state.routeIds.nextId = 65534;

    router.get('/dense', () => {
      calls.push('dense');
    });
    router.get('/over-a', () => {
      calls.push('over-a');
    });
    router.get('/over-b', () => {
      calls.push('over-b');
    });

    expect(router.match('GET', '/dense')?.routeId).toBe(65534);
    expect(router.match('GET', '/over-a')?.routeId).toBe(1);
    expect(router.match('GET', '/over-b')?.routeId).toBe(1);

    for (const path of ['/dense', '/over-a', '/over-b']) {
      await dispatch(router, createCtx({ method: 'GET', path }), async () => undefined);
    }
    expect(calls).toEqual(['dense', 'over-a', 'over-b']);
  });
});
