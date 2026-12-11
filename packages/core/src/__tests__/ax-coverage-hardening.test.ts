import {
  INSPECT_PROVIDER,
  MIDDLEWARE_META,
  type Middleware,
  type Router,
} from '@nextrush/types';
import { describe, expect, it } from 'vitest';
import { createApp, type Application } from '../application';
import {
  batch,
  buildApplicationModel,
  context,
  createReceipt,
  doctor,
  explain,
  inspect,
  middleware,
  snapshot,
  trace,
  tree,
  withOverrides,
} from '../ax';
import { composeTracedPipeline } from '../middleware-trace';

function createDeclarativeOnlyRouter(
  routes: ReadonlyArray<{ method: string; path: string; origin?: { file: string; line: number } }>
): Router {
  const router = {
    routes: (): Middleware => async (_ctx, next) => {
      await next();
    },
    get: () => router,
    post: () => router,
    put: () => router,
    patch: () => router,
    delete: () => router,
    head: () => router,
    options: () => router,
    all: () => router,
    query: () => router,
    use: () => router,
    mount: () => router,
    group: () => router,
    [INSPECT_PROVIDER]: () => ({
      routes: routes.map((r) => ({ ...r, state: 'declared' })),
    }),
  } as unknown as Router;
  return router;
}

describe('AX queries, model, runtime & trace branch hardening', () => {
  it('covers tree(), inspect(), middleware(), context(), and doctor() filters and omissions', () => {
    const app = createApp({
      router: createDeclarativeOnlyRouter([
        { method: 'GET', path: '/api/users/:id', origin: { file: 'users.ts', line: 10 } },
        { method: 'POST', path: '/api/users' },
        { method: 'GET', path: '/health' },
        { method: 'GET', path: '/files/*' },
        { method: 'GET', path: '/files/docs' },
      ]),
    });

    const authMw: Middleware = async (_ctx, next) => {
      await next();
    };
    (authMw as unknown as Record<symbol, unknown>)[MIDDLEWARE_META] = {
      name: 'auth',
      category: 'security',
      origin: { file: 'auth.ts', line: 5 },
    };
    app.use(authMw);
    app.use(async (_ctx, next) => {
      await next();
    });

    const opaqueChild = {
      routes: (): Middleware => async (_ctx, next) => {
        await next();
      },
    };
    app.route('/opaque', opaqueChild);

    const t = tree(app, { method: 'get', prefix: '/api' });
    expect(t.routes).toHaveLength(1);
    expect(t.omitted).toContain('routes:method!=GET');
    expect(t.omitted).toContain('routes:prefix!=/api');

    const partial = inspect(app, { include: ['mounts', 'middleware', 'extensions', 'checks'] });
    expect(partial.routes).toBeUndefined();
    expect(partial.omitted).toContain('routes');
    expect(partial.omitted).toContain('di');
    expect(partial.missingProviders).toContain('mount:/opaque');

    const mwFiltered = middleware(app, { category: 'security', state: 'declared' });
    expect(mwFiltered.middleware).toHaveLength(1);
    expect(mwFiltered.omitted).toContain('middleware:category!=security');

    const mwUnknown = middleware(app, { state: 'unknown' });
    expect(mwUnknown.middleware).toHaveLength(1);
    expect(mwUnknown.omitted).toContain('middleware:state!=unknown');

    const ctxTrimmed = context(app, { maxRoutes: 2 });
    expect(ctxTrimmed.routes).toHaveLength(2);
    expect(ctxTrimmed.omitted.some((o) => o.startsWith('routes:truncated('))).toBe(true);

    const doc = doctor(app);
    expect(doc.schema).toBe('nextrush.doctor.v1');
    expect(doc.summary?.info).toBeGreaterThanOrEqual(1);
  });

  it('covers declarative explain() branches: match, wildcard, 405, trailing slash, case mismatch, double prefix, prefix not mounted, malformed URL', () => {
    const sub = createDeclarativeOnlyRouter([
      { method: 'GET', path: '/users/:id', origin: { file: 'sub.ts', line: 2 } },
      { method: 'GET', path: '/v1/orders' },
      { method: 'GET', path: '/files/*' },
      { method: 'GET', path: '/CamelCase' },
      { method: 'POST', path: '/submit' },
    ]);
    const app = createApp({ router: createDeclarativeOnlyRouter([]) });
    app.route('/v1', sub);

    expect(explain(app, 'GET', '/v1/users/42').matched).toBe(true);
    expect(explain(app, 'GET', '/v1/files/a/b/c').matched).toBe(true);
    expect(explain(app, 'GET', 'http://[invalid/v1/users/42?x=1').reason).toBe('NO_ROUTE');
    expect(explain(app, 'GET', 'http://localhost').path).toBe('/');
    expect(explain(app, 'GET', '').path).toBe('/');

    const r405 = explain(app, 'DELETE', '/v1/submit');
    expect(r405.matched).toBe(false);
    expect(r405.reason).toBe('METHOD_NOT_ALLOWED');
    expect(r405.allowedMethods).toContain('POST');

    const rSlash = explain(app, 'GET', '/v1/users/42/');
    expect(rSlash.matched).toBe(false);
    expect(rSlash.reason).toBe('TRAILING_SLASH_MISMATCH');

    const rCase = explain(app, 'GET', '/v1/camelcase');
    expect(rCase.matched).toBe(false);
    expect(rCase.reason).toBe('CASE_MISMATCH');

    const rDouble = explain(app, 'GET', '/v1/orders');
    expect(rDouble.matched).toBe(false);
    expect(rDouble.reason).toBe('DOUBLE_PREFIX_SUSPECT');

    const rRepeated = explain(app, 'GET', '/v1/v1/users/42');
    expect(rRepeated.matched).toBe(false);
    expect(rRepeated.reason).toBe('DOUBLE_PREFIX_SUSPECT');

    const rUnmounted = explain(app, 'GET', '/CamelCase');
    expect(rUnmounted.matched).toBe(false);
    expect(rUnmounted.reason).toBe('PREFIX_NOT_MOUNTED');
  });

  it('covers live-router explain() with custom live matchers and stripMountPrefix fallbacks', () => {
    const liveSub = {
      routes: (): Middleware => async (_ctx, next) => {
        await next();
      },
      match: (method: string, path: string) => {
        if (method === 'GET' && path === '/items/99') {
          return { routePattern: '/items/:id', params: { id: '99' } };
        }
        if (method === 'GET' && path === '/') {
          return { routePattern: '/', params: {} };
        }
        return null;
      },
      [INSPECT_PROVIDER]: () => ({
        routes: [
          { method: 'GET', path: '/items/:id', state: 'declared' },
          { method: 'GET', path: '/', state: 'declared' },
        ],
      }),
    } as unknown as Router;

    const app = createApp({ router: createDeclarativeOnlyRouter([]) });
    app.route('/api', liveSub);

    const hitItem = explain(app, 'GET', '/api/items/99');
    expect(hitItem.matched).toBe(true);
    expect(hitItem.state).toBe('observed');
    expect(hitItem.matchedRoute?.mountPrefix).toBe('/api');
    expect(hitItem.matchedRoute?.params).toEqual({ id: '99' });

    const hitRoot = explain(app, 'GET', '/api/');
    expect(hitRoot.matched).toBe(true);

    const missMethod = explain(app, 'POST', '/api/items/99');
    expect(missMethod.reason).toBe('METHOD_NOT_ALLOWED');
    expect(missMethod.state).toBe('observed');

    const missSlash = explain(app, 'GET', '/api/items/99/');
    expect(missSlash.reason).toBe('TRAILING_SLASH_MISMATCH');
  });

  it('covers model.ts DI inspection extraction via container.inspect() and INSPECT_PROVIDER', () => {
    const containerWithInspect = {
      inspect: () => ({
        providers: [{ token: 'Db', scope: 'singleton' }],
      }),
    };
    const app1 = createApp({ container: containerWithInspect as never });
    const m1 = buildApplicationModel(app1);
    expect((m1.di as { providers?: unknown[] } | undefined)?.providers).toHaveLength(1);
    expect(m1.missingProviders).toContain('router');

    const containerWithProvider = {
      [INSPECT_PROVIDER]: () => ({
        data: {
          providers: [{ token: 'Cache', scope: 'request' }],
        },
      }),
    };
    const app2 = createApp({ container: containerWithProvider as never });
    const m2 = buildApplicationModel(app2);
    expect((m2.di as { providers?: unknown[] } | undefined)?.providers).toHaveLength(1);
  });

  it('covers batch() header/body/status diffs, interpolation, snapshot(), withOverrides(), and createReceipt()', async () => {
    const app = createApp();
    app.use(async (ctx) => {
      if (ctx.path === '/echo') {
        ctx.set('x-echo', ctx.get('x-req') ?? 'none');
        ctx.json({ id: '42', nested: { arr: [1, 2] }, body: await ctx.readBody() });
        return;
      }
      if (ctx.path === '/fail400') {
        ctx.status = 400;
        ctx.json({ error: 'bad' });
        return;
      }
      ctx.status = 404;
      ctx.json({ error: 'nope' });
    });

    const overridden = withOverrides(app, { headers: { 'x-role': 'admin' } });
    const run = await batch(overridden, [
      {
        method: 'POST',
        path: '/echo',
        headers: { 'x-req': 'abc' },
        body: { tag: 'first', list: ['a'] },
        expect: {
          status: 200,
          headers: { 'x-echo': 'abc' },
        },
        save: { itemId: 'id', missing: 'nonexistent.deep' },
      },
      {
        method: 'POST',
        path: '/echo?ref={{itemId}}',
        headers: { 'x-req': '{{itemId}}' },
        body: { ref: '{{itemId}}', arr: ['{{itemId}}'] },
        expect: {
          status: 201,
          headers: { 'x-echo': 'wrong' },
          body: { mismatched: true },
        },
      },
    ]);

    expect(run.overridesUsed).toBe(true);
    expect(run.ok).toBe(false);
    expect(run.steps[0]?.pass).toBe(true);
    expect(run.steps[1]?.pass).toBe(false);
    expect(run.steps[1]?.diffs.length).toBe(3);

    const tr400 = await trace(app, '/fail400');
    expect(tr400.status).toBe(400);
    expect(tr400.attribution?.category).toBe('VALIDATION_400');

    const snap = await snapshot(app, { probeGet: true });
    expect(snap.model.schema).toBe('nextrush.model.v1');

    const receipt = createReceipt(overridden, [
      { id: 'c1', status: 'PASS' },
      { id: 'c2', status: 'FAIL' },
      { id: 'c3', status: 'NOT_RUN' },
      { id: 'c4', status: 'SKIPPED' },
    ]);
    expect(receipt.ok).toBe(false);
    expect(receipt.overridesUsed).toBe(true);
    expect(receipt.summary).toEqual({ pass: 1, fail: 1, notRun: 1, skipped: 1 });
  });

  it('covers composeTracedPipeline validation, empty stack, and Node-style res.getHeaders() diffing', async () => {
    expect(() => composeTracedPipeline('bad' as never, false, false, { onStageEnd: () => undefined })).toThrow(TypeError);
    expect(() => composeTracedPipeline(['bad' as never], false, false, { onStageEnd: () => undefined })).toThrow(TypeError);

    const empty = composeTracedPipeline([], false, false, { onStageEnd: () => undefined });
    let nextCalled = false;
    await empty({} as never, async () => {
      nextCalled = true;
    });
    expect(nextCalled).toBe(true);

    const hops: unknown[] = [];
    const headers: Record<string, unknown> = { 'x-init': '1' };
    const ctx = {
      path: '/test',
      status: 200,
      responded: false,
      res: {
        getHeaders: () => headers,
      },
    };
    const mw: Middleware = async (_c, next) => {
      headers['x-added'] = ['a', 'b'];
      headers['x-init'] = '2';
      await next();
    };
    const traced = composeTracedPipeline([mw], false, false, {
      onStageEnd: (h) => hops.push(h),
    });
    await traced(ctx as never);
    expect(hops).toHaveLength(1);
    const hop = hops[0] as { headersAdded: Record<string, string>; headersModified: Record<string, string> };
    expect(hop.headersAdded['x-added']).toBe('a, b');
    expect(hop.headersModified['x-init']).toBe('2');
  });

  it('covers traced pipeline hang warnings, double responses, unawaited next, path rewrite, sync/async throws, and DI/streaming branches', async () => {
    const events: string[] = [];
    const headers: Record<string, unknown> = {};
    const ctx = {
      path: '/start',
      status: 200,
      responded: false,
      res: { getHeaders: () => headers },
    };

    const slowMw: Middleware = async (c, next) => {
      (c as unknown as { path: string }).path = '/rewritten';
      await new Promise((r) => setTimeout(r, 15));
      await next();
    };
    const doubleRespMw: Middleware = async (c, next) => {
      (c as unknown as { responded: boolean }).responded = true;
      await next();
    };
    const mutateAfterRespMw: Middleware = (c) => {
      c.status = 201;
      headers['x-late'] = 'yes';
    };

    const traced = composeTracedPipeline(
      [slowMw, doubleRespMw, mutateAfterRespMw],
      true,
      false,
      {
        hangTimeoutMs: 5,
        onHangWarning: () => events.push('hang'),
        onDoubleResponse: () => events.push('double'),
        onStageEnd: (h) => {
          if (h.rewrittenPath === '/rewritten') events.push('rewritten');
        },
      },
    );
    await traced(ctx as never);
    expect(events).toContain('hang');
    expect(events).toContain('double');
    expect(events).toContain('rewritten');

    let unawaited = false;
    const unawaitedPipeline = composeTracedPipeline(
      [
        (_c, next) => {
          void next();
        },
        async () => {
          await new Promise((r) => setTimeout(r, 5));
        },
      ],
      false,
      false,
      { onUnawaitedNext: () => (unawaited = true) },
    );
    await unawaitedPipeline({ path: '/', status: 200, responded: false } as never);
    expect(unawaited).toBe(true);

    const syncThrowPipeline = composeTracedPipeline(
      [
        () => {
          throw new Error('sync boom');
        },
      ],
      false,
      false,
      { onStageEnd: () => undefined },
    );
    await expect(syncThrowPipeline({ path: '/', status: 200, responded: false } as never)).rejects.toThrow('sync boom');

    const asyncThrowPipeline = composeTracedPipeline(
      [
        async () => {
          throw new Error('async boom');
        },
      ],
      false,
      false,
      { onStageEnd: () => undefined },
    );
    await expect(asyncThrowPipeline({ path: '/', status: 200, responded: false } as never)).rejects.toThrow('async boom');

    const multiNextPipeline = composeTracedPipeline(
      [
        async (_c, next) => {
          await next();
          await next();
        },
      ],
      false,
      false,
      { onStageEnd: () => undefined },
    );
    await expect(multiNextPipeline({ path: '/', status: 200, responded: false } as never)).rejects.toThrow();

    const app = createApp({
      router: createDeclarativeOnlyRouter([
        { method: 'GET', path: '/*' },
        { method: 'GET', path: '/shadowed' },
      ]),
    });
    app.use(async (ctx, next) => {
      if (ctx.path === '/sse') {
        ctx.set('content-type', 'text/event-stream');
        ctx.send('data: 1\n\ndata: 2\n\n');
        return;
      }
      if (ctx.path === '/echo-raw' && ctx.method === 'POST') {
        ctx.send('raw-ok');
        return;
      }
      await next();
    });

    const sseTrace = await trace(app, 'http://localhost/sse', { maxBytes: 8 });
    expect(sseTrace.streaming).toBe(true);
    expect(sseTrace.truncated).toBe(true);
    expect(sseTrace.originalBytes).toBeGreaterThan(8);

    const rawTrace = await trace(app, '/echo-raw', {
      method: 'POST',
      headers: { 'content-type': 'text/plain' },
      body: 'raw-string-body',
    });
    expect(rawTrace.body).toBe('raw-ok');

    const diApp = createApp() as unknown as Record<string | symbol, unknown>;
    diApp[Symbol.for('nextrush.class.inspection')] = () => ({
      providers: [{ token: 'Svc', declaredScope: 'singleton', effectiveScope: 'request', bubbled: true, bubbledFrom: 'ReqDep' }],
    });
    const mClass = inspect(diApp as never);
    expect((mClass.di as { providers?: unknown[] } | undefined)?.providers).toHaveLength(1);

    const diApp2 = createApp() as unknown as Record<string | symbol, unknown>;
    diApp2.container = {
      [INSPECT_PROVIDER]: () => ({
        data: { providers: [{ token: 'A', declaredScope: 'singleton', effectiveScope: 'singleton', bubbled: false }] },
      }),
    };
    const mProv = inspect(diApp2 as never);
    expect(mProv.di).toBeDefined();

    const noRouterApp = {} as unknown as Application;
    const mNoRouter = buildApplicationModel(noRouterApp);
    expect(mNoRouter.missingProviders).toContain('router');

    const diApp3 = createApp() as unknown as Record<string | symbol, unknown>;
    diApp3.container = {};
    expect(buildApplicationModel(diApp3 as never).di).toBeUndefined();

    const opaqueApp = createApp({
      router: { routes: () => async (_c: unknown, n: () => Promise<void>) => n() } as never,
    });
    expect(buildApplicationModel(opaqueApp).missingProviders).toContain('router');

    const jsonApp = createApp();
    jsonApp.use(async (ctx) => {
      if (ctx.path === '/vals') {
        ctx.json({ num: 7, flag: true, obj: { a: 1 } });
        return;
      }
      ctx.json({ seen: ctx.path });
    });
    const interpRun = await batch(jsonApp, [
      {
        method: 'GET',
        path: '/vals',
        save: { num: 'num', flag: 'flag', obj: 'obj', nope: 'nope' },
      },
      {
        method: 'GET',
        path: '/v/{{num}}/{{flag}}/{{nope}}',
        headers: { 'x-obj': '{{obj}}' },
        expect: { status: 200 },
      },
    ]);
    expect(interpRun.steps[1]?.status).toBe(200);
  });
});
