import type { Context, Middleware } from '@nextrush/types';
import { describe, expect, it, vi } from 'vitest';
import { createRouter, type Router } from '../index';
import { MAX_DENSE_ROUTE_ID } from '../route-id';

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

function guard(calls: string[]): Middleware {
  return async (_ctx, next) => {
    calls.push('guard');
    await next?.();
  };
}

describe('standalone routes mutation invalidation after capture', () => {
  it('runs router middleware registered before capture for routes added after capture', async () => {
    const calls: string[] = [];
    const router = createRouter();
    router.use(guard(calls));
    router.get('/initial', (ctx) => ctx.json({ route: 'initial' }));
    const mw = router.routes();

    router.get('/added', (ctx) => ctx.json({ route: 'added' }));

    const ctx = createCtx({ method: 'GET', path: '/added' });
    await mw(ctx, async () => undefined);
    expect(calls).toEqual(['guard']);
    expect(ctx.json).toHaveBeenCalledWith({ route: 'added' });
  });

  it('runs router middleware registered after capture for previously registered routes', async () => {
    const calls: string[] = [];
    const router = createRouter();
    router.get('/initial', (ctx) => {
      calls.push('handler');
      ctx.json({ route: 'initial' });
    });
    const mw = router.routes();

    router.use(guard(calls));

    const ctx = createCtx({ method: 'GET', path: '/initial' });
    await mw(ctx, async () => undefined);
    expect(calls).toEqual(['guard', 'handler']);
  });

  it('serves every registration funnel added after capture behind the router guard', async () => {
    const calls: string[] = [];
    const router = createRouter();
    router.use(guard(calls));
    router.get('/initial', (ctx) => ctx.json({ route: 'initial' }));
    const mw = router.routes();

    router.post('/added', (ctx) => ctx.json({ route: 'added' }));
    router.all('/any', (ctx) => ctx.json({ route: 'any' }));
    router.redirect('/legacy', '/initial', 301);
    router.group('/grp', (group) => {
      group.get('/grouped', (ctx) => ctx.json({ route: 'grouped' }));
    });
    const child = createRouter();
    child.get('/kid', (ctx) => ctx.json({ route: 'kid' }));
    router.mount('/sub', child);

    const run = async (method: string, path: string): Promise<Context> => {
      calls.length = 0;
      const ctx = createCtx({ method: method as Context['method'], path });
      await mw(ctx, async () => undefined);
      return ctx;
    };

    const added = await run('POST', '/added');
    expect(calls).toEqual(['guard']);
    expect(added.json).toHaveBeenCalledWith({ route: 'added' });

    const any = await run('DELETE', '/any');
    expect(calls).toEqual(['guard']);
    expect(any.json).toHaveBeenCalledWith({ route: 'any' });

    const leaf = await run('GET', '/legacy');
    expect(calls).toEqual(['guard']);
    expect(leaf.status).toBe(301);

    const grouped = await run('GET', '/grp/grouped');
    expect(calls).toEqual(['guard']);
    expect(grouped.json).toHaveBeenCalledWith({ route: 'grouped' });

    const kid = await run('GET', '/sub/kid');
    expect(calls).toEqual(['guard']);
    expect(kid.json).toHaveBeenCalledWith({ route: 'kid' });
  });

  it('drops stale routes and middleware when reset follows a served capture', async () => {
    const calls: string[] = [];
    const router = createRouter();
    router.use(guard(calls));
    router.get('/old', (ctx) => ctx.json({ route: 'old' }));
    const mw = router.routes();

    await mw(createCtx({ method: 'GET', path: '/old' }), async () => undefined);
    expect(calls).toEqual(['guard']);

    router.reset();
    router.get('/fresh', (ctx) => ctx.json({ route: 'fresh' }));

    calls.length = 0;
    const stale = createCtx({ method: 'GET', path: '/old' });
    await mw(stale, async () => undefined);
    expect(stale.status).toBe(404);
    expect(calls).toEqual([]);

    const fresh = createCtx({ method: 'GET', path: '/fresh' });
    await mw(fresh, async () => undefined);
    expect(fresh.json).toHaveBeenCalledWith({ route: 'fresh' });
    expect(calls).toEqual([]);
  });

  it('recompiles standalone dispatch after router middleware changes and clears routes on reset', async () => {
    const calls: string[] = [];
    const router = createRouter();
    router.get('/ping', (ctx) => {
      calls.push('handler');
      ctx.json({ pong: true });
    });

    const dispatch = router.routes();
    await dispatch(createCtx({ method: 'GET', path: '/ping' }), async () => undefined);
    expect(calls).toEqual(['handler']);

    router.use(guard(calls));
    calls.length = 0;
    await dispatch(createCtx({ method: 'GET', path: '/ping' }), async () => undefined);
    expect(calls).toEqual(['guard', 'handler']);

    router.reset();
    expect(router.match('GET', '/ping')).toBeNull();
  });

  it('dispatches GET and derived HEAD routes to the same GET handler through routes()', async () => {
    const router = createRouter();
    const calls: string[] = [];
    router.get('/items', (ctx) => {
      calls.push(ctx.method);
      ctx.json({ items: [] });
    });

    const dispatch = router.routes();
    await dispatch(createCtx({ method: 'GET', path: '/items' }), async () => undefined);
    await dispatch(createCtx({ method: 'HEAD', path: '/items' }), async () => undefined);
    expect(calls).toEqual(['GET', 'HEAD']);
  });

  it('dispatches through a matcher that omits dense route-id lookup by falling back to match', async () => {
    const { createCompiledRoutesMiddlewareForMatcher } = await import('../dispatch');
    const router = createRouter();
    router.get('/items/:id', (ctx) => ctx.json({ id: ctx.params.id }));

    const state = (router as unknown as { state: never }).state;
    const realMatcher = router.compileMatcher();
    const fallbackMatcher = {
      match: realMatcher.match.bind(realMatcher),
      findAllowed: realMatcher.findAllowed.bind(realMatcher),
    };
    const mw = createCompiledRoutesMiddlewareForMatcher(state, fallbackMatcher as never);

    const ctx = createCtx({ method: 'GET', path: '/items/9' });
    await mw(ctx, async () => undefined);
    expect(ctx.params).toEqual({ id: '9' });
    expect(ctx.json).toHaveBeenCalledWith({ id: '9' });
  });

  it('strips query string on match while preserving raw originalPath and canonical ctx.path on 404', async () => {
    const router = createRouter({ caseSensitive: false });
    router.get('/items', (ctx) => ctx.json({ ok: true }));
    const mw = router.routes();

    const hitCtx = createCtx({ method: 'GET', path: '/items?a=1' });
    await mw(hitCtx, async () => undefined);
    expect(hitCtx.json).toHaveBeenCalledWith({ ok: true });
    expect((hitCtx as { originalPath?: string }).originalPath).toBe('/items?a=1');

    const missCtx = createCtx({ method: 'GET', path: '/MISSING/?x=1' });
    let downstreamPath: string | undefined;
    await mw(missCtx, async () => {
      downstreamPath = missCtx.path;
    });
    expect(missCtx.path).toBe('/missing');
    expect(downstreamPath).toBe('/missing');
    expect((missCtx as { originalPath?: string }).originalPath).toBe('/MISSING/?x=1');
  });

  it('dispatches dense route ids above 64 with canonical path and raw originalPath', async () => {
    const router = createRouter();
    for (let i = 0; i < 65; i++) {
      router.get(`/r-${String(i)}`, (ctx) => ctx.json({ i }));
    }
    const mw = router.routes();
    const ctx = createCtx({ method: 'GET', path: '/r-64?q=1' });
    await mw(ctx, async () => undefined);
    expect((ctx as { originalPath?: string }).originalPath).toBe('/r-64?q=1');
  });

  it('dispatches a dynamic-overflow route id through routes() with canonical path and raw originalPath', async () => {
    const router = createRouter({ caseSensitive: false });
    const state = (
      router as unknown as { state: { routeIds: { nextId: number } } }
    ).state;
    state.routeIds.nextId = MAX_DENSE_ROUTE_ID + 1;

    const seen: string[] = [];
    router.get('/r-overflow', (ctx) => {
      seen.push(ctx.path);
      return ctx.json({ overflow: true });
    });

    const mw = router.routes();
    const ctx = createCtx({ method: 'GET', path: '/R-OVERFLOW?q=1' });
    await mw(ctx, async () => undefined);

    expect(seen).toEqual(['/r-overflow']);
    expect((ctx as { originalPath?: string }).originalPath).toBe('/R-OVERFLOW?q=1');
    expect(ctx.json).toHaveBeenCalledWith({ overflow: true });
  });

  it('rejects encoded-slash-completed dot segments before the wildcard handler and allows benign encoded slashes', async () => {
    const router = createRouter();
    let handlerCalls = 0;
    router.get('/files/*', (ctx) => {
      handlerCalls++;
      return ctx.json({ star: ctx.params['*'] });
    });
    const mw = router.routes();

    for (const path of ['/files/..%2fadmin/secret', '/files/%2e%2e%2fadmin', '/files/.%2e%2fadmin']) {
      const ctx = createCtx({ method: 'GET', path });
      await mw(ctx, async () => undefined);
      expect(ctx.status, path).toBe(400);
    }
    expect(handlerCalls).toBe(0);

    const benign = createCtx({ method: 'GET', path: '/files/v1..2/report%2F2026.pdf' });
    await mw(benign, async () => undefined);
    expect(handlerCalls).toBe(1);
    expect(benign.status).toBe(200);
  });
});
