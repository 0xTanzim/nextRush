import { appFetch } from './_shared/test-fetch';
import { StageKind } from '@nextrush/stage-meta';
import type {
  CompiledApp,
  CompiledMatcher,
  CompiledRouteIR,
  Context,
  HttpMethod,
  Middleware,
  RouteHandler,
  Router,
  TelemetryObserver,
} from '@nextrush/types';
import { RESOLVED_PROMISE } from '@nextrush/http-codec/thenable';
import * as fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { Application, createApp } from '../application';
import { compileApp, type CompilableApplication } from '../compiler/compile-app';
import { registerCompiler } from '../compiler/index';
import { createMockContext } from './_shared/create-mock-context';

registerCompiler();

interface DoubleRouteSpec {
  id: number;
  method: HttpMethod;
  pattern: string;
  mountPrefix?: string;
  mountOrdinal?: number;
  handler: RouteHandler;
  middleware?: Middleware[];
  staticKey?: string;
  overflow?: boolean;
}

function makeStatefulMockCtx(overrides: Partial<Context> = {}): Context {
  const headers: Record<string, string> = {};
  const ctx = createMockContext({
    set(key: string, value: string | number | string[]) {
      headers[key.toLowerCase()] = Array.isArray(value) ? value.join(', ') : String(value);
    },
    get(key: string) {
      return headers[key.toLowerCase()];
    },
    json(data: unknown, statusOrOpts?: number | { status?: number }) {
      if (typeof statusOrOpts === 'number') {
        ctx.status = statusOrOpts;
      } else if (typeof statusOrOpts === 'object' && statusOrOpts.status !== undefined) {
        ctx.status = statusOrOpts.status;
      }
      ctx.body = data;
      (ctx as { responded: boolean }).responded = true;
    },
    send(data: unknown, statusOrOpts?: number | { status?: number }) {
      if (typeof statusOrOpts === 'number') {
        ctx.status = statusOrOpts;
      } else if (typeof statusOrOpts === 'object' && statusOrOpts.status !== undefined) {
        ctx.status = statusOrOpts.status;
      }
      ctx.body = data;
      (ctx as { responded: boolean }).responded = true;
    },
    ...overrides,
  });
  return ctx;
}

function createCompiledRouterDouble(
  specs: readonly DoubleRouteSpec[],
  options: {
    hasUnsafeStaticKey?: boolean;
    omitMatchRouteId?: boolean;
    throwOnMatch?: (method: HttpMethod, path: string) => void;
    onCompileRoutes?: () => void;
    onCompileMatcher?: () => void;
  } = {}
): Router {
  const routes: CompiledRouteIR[] = specs.map((spec) => ({
    id: spec.overflow ? 1 : spec.id,
    method: spec.method,
    pattern: spec.pattern,
    handler: spec.handler,
    staticSegments:
      spec.pattern === '/'
        ? []
        : spec.pattern
            .slice(1)
            .split('/')
            .map((seg) => (seg.startsWith(':') || seg === '*' ? null : seg)),
    params: spec.pattern.includes(':id') ? [{ name: 'id', segmentIndex: 1 }] : [],
    isWildcard: spec.pattern.endsWith('/*'),
    mountPrefix: spec.mountPrefix,
    mountOrdinal: spec.mountOrdinal,
    autoHead: false,
    caps: 0,
    executionTier: spec.middleware?.length ? 'tier1-onion' : 'route-first-lean',
    allowHeader: spec.method,
    stages: [
      ...(spec.middleware ?? []).map((fn) => ({
        kind: StageKind.ONION,
        name: fn.name || 'mw',
        fn,
      })),
      { kind: StageKind.HANDLER, name: spec.handler.name || 'handler', fn: spec.handler },
    ],
  }));

  const matchRoute = (method: HttpMethod, cleanPath: string): CompiledRouteIR | undefined => {
    options.throwOnMatch?.(method, cleanPath);
    return routes.find((r) => {
      if (r.method !== method) return false;
      if (r.pattern === cleanPath) return true;
      if (r.pattern.endsWith('/:id')) {
        const base = r.pattern.slice(0, -3);
        if (cleanPath.startsWith(base) && cleanPath.length > base.length) {
          return true;
        }
      }
      return false;
    });
  };

  const extractParams = (pattern: string, cleanPath: string): Record<string, string> => {
    if (!pattern.endsWith('/:id')) return {};
    const base = pattern.slice(0, -3);
    return { id: cleanPath.slice(base.length) };
  };

  const buildMatcher = (activeRoutes: readonly CompiledRouteIR[]): CompiledMatcher => {
    const matcher: CompiledMatcher = {
      hasUnsafeStaticKey: options.hasUnsafeStaticKey ?? false,
      forEachStaticKey(cb) {
        for (const spec of specs) {
          if (!spec.overflow && spec.staticKey !== undefined) {
            cb(spec.method, spec.staticKey, spec.id);
          }
        }
      },
      match(method, cleanPath) {
        options.throwOnMatch?.(method, cleanPath);
        const hit = activeRoutes.find((r) => {
          if (r.method !== method) return false;
          if (r.pattern === cleanPath) return true;
          if (r.pattern.endsWith('/:id')) {
            const base = r.pattern.slice(0, -3);
            return cleanPath.startsWith(base) && cleanPath.length > base.length;
          }
          return false;
        });
        if (!hit) return null;
        return { route: hit, params: extractParams(hit.pattern, cleanPath) };
      },
      findAllowed() {
        return { allowed: [], allowHeader: '' };
      },
    };

    if (!options.omitMatchRouteId) {
      matcher.matchRouteId = (method, cleanPath, ctx) => {
        const hit = matchRoute(method, cleanPath);
        if (!hit) return -1;
        if (hit.id < 2) {
          return -3;
        }
        (ctx as { params: Record<string, string> }).params = extractParams(hit.pattern, cleanPath);
        return hit.id;
      };
    }

    return matcher;
  };

  return {
    compileRoutes() {
      options.onCompileRoutes?.();
      return routes;
    },
    compileMatcher(activeRoutes: readonly CompiledRouteIR[]) {
      options.onCompileMatcher?.();
      return buildMatcher(activeRoutes);
    },
    mount() {
      return this;
    },
    routes(): Middleware {
      return (ctx, next) => {
        const hit = matchRoute(ctx.method, ctx.path);
        if (!hit) {
          ctx.status = 404;
          (ctx as { _routeMiss404?: boolean })._routeMiss404 = true;
          return next();
        }
        (ctx as { params: Record<string, string> }).params = extractParams(hit.pattern, ctx.path);
        const stages = hit.stages;
        const dispatchStage = (idx: number): Promise<void> => {
          if (idx >= stages.length) return RESOLVED_PROMISE;
          const stage = stages[idx]!;
          if (stage.kind === StageKind.HANDLER) {
            return Promise.resolve((stage.fn as (c: Context) => unknown)(ctx)).then(() => undefined);
          }
          return Promise.resolve(
            stage.fn(ctx, () => dispatchStage(idx + 1))
          ).then(() => undefined);
        };
        return dispatchStage(0);
      };
    },
    seal() {
      return this;
    },
  } as unknown as Router;
}

function createUnbakedCustomRouter(handler: (ctx: Context) => unknown): Router {
  return {
    routes: () => (ctx: Context) => handler(ctx) as Promise<void>,
  } as unknown as Router;
}

function unbakedChildMissMiddleware(prefix: string): Middleware {
  return (ctx, next) => {
    if (ctx.path.startsWith(prefix)) {
      ctx.status = 404;
      (ctx as { _routeMiss404?: boolean })._routeMiss404 = true;
    }
    return next();
  };
}

function permute<T>(items: readonly T[]): T[][] {
  if (items.length <= 1) return [items.slice()];
  const result: T[][] = [];
  for (let i = 0; i < items.length; i++) {
    const rest = [...items.slice(0, i), ...items.slice(i + 1)];
    for (const tail of permute(rest)) {
      result.push([items[i]!, ...tail]);
    }
  }
  return result;
}

describe('Application compiled dispatch parity, cache isolation, and error confinement', () => {
  describe('Compiled cache sharing, call-order independence, and subclass overrides', () => {
    it('shares one compiled dispatch plan across compile(), callback(), and compileRunnerCallback() in all call orders without recursion or error-mode pollution', async () => {
      type EntryCall = 'compile' | 'callback' | 'runner';
      const permutations = permute<EntryCall>(['compile', 'callback', 'runner']);

      for (const order of permutations) {
        let compileRoutesCalls = 0;
        let compileMatcherCalls = 0;
        let legacyRoutesCalls = 0;
        const innerRouter = createCompiledRouterDouble(
          [
            {
              id: 2,
              method: 'GET',
              pattern: '/ok',
              staticKey: '/ok',
              handler: (ctx) => {
                ctx.json({ order: order.join(',') });
              },
            },
            {
              id: 3,
              method: 'GET',
              pattern: '/boom',
              staticKey: '/boom',
              handler: async () => {
                await Promise.resolve();
                throw new Error('async-boom');
              },
            },
          ],
          {
            onCompileRoutes: () => {
              compileRoutesCalls++;
            },
            onCompileMatcher: () => {
              compileMatcherCalls++;
            },
          }
        );

        const baseRoutes = innerRouter.routes.bind(innerRouter);
        const router: Router = {
          ...innerRouter,
          routes() {
            const mw = baseRoutes();
            return (ctx: Context, next?: () => Promise<void>) => {
              legacyRoutesCalls++;
              return mw(ctx, next as () => Promise<void>);
            };
          },
        } as unknown as Router;

        const app = createApp({ router });
        app.setErrorHandler((err, ctx) => {
          ctx.status = 418;
          ctx.json({ teapot: err.message });
        });
        await app.ready();

        const beforeCompileRoutes = compileRoutesCalls;
        const beforeCompileMatcher = compileMatcherCalls;

        let compiled: CompiledApp | undefined;
        let cb: ((ctx: Context) => Promise<void>) | undefined;
        let runnerCb: ((ctx: Context) => Promise<void>) | undefined;

        for (const step of order) {
          if (step === 'compile') compiled = app.compile();
          else if (step === 'callback') cb = app.callback();
          else runnerCb = app.compileRunnerCallback();
        }

        expect(compileRoutesCalls - beforeCompileRoutes).toBe(1);
        expect(compileMatcherCalls - beforeCompileMatcher).toBe(1);
        expect(cb).toBeDefined();
        expect(runnerCb).toBeDefined();
        expect(compiled!.dispatch).toBeDefined();

        const okCbCtx = makeStatefulMockCtx({ path: '/ok' });
        await expect(cb!(okCbCtx)).resolves.toBeUndefined();
        expect(okCbCtx.status).toBe(200);

        const cbCtx = makeStatefulMockCtx({ path: '/boom' });
        await expect(cb!(cbCtx)).resolves.toBeUndefined();
        expect(cbCtx.status).toBe(418);

        const runnerCtx = makeStatefulMockCtx({ path: '/boom' });
        await expect(runnerCb!(runnerCtx)).rejects.toThrow('async-boom');
        expect(runnerCtx.responded).toBe(false);

        const execCtx = makeStatefulMockCtx({ path: '/boom' });
        await expect(compiled!.execute(execCtx)).rejects.toThrow('async-boom');
        expect(execCtx.responded).toBe(false);

        const fetchRes = await appFetch(app, new Request('http://localhost/boom'));
        expect(fetchRes.status).toBe(418);
        expect(await fetchRes.json()).toEqual({ teapot: 'async-boom' });
        expect(legacyRoutesCalls).toBe(0);

        await app.close();
      }
    });

    it('preserves subclass super.callback() override without recursion when compileRunnerCallback() and fetch execute', async () => {
      class SubApp extends Application {
        override callback() {
          const inner = super.callback();
          return async (ctx: Context) => {
            ctx.set('x-sub-wrap', 'yes');
            return inner(ctx);
          };
        }
      }

      const router = createCompiledRouterDouble([
        {
          id: 2,
          method: 'GET',
          pattern: '/sub',
          staticKey: '/sub',
          handler: (ctx) => ctx.json({ sub: true }),
        },
        {
          id: 3,
          method: 'GET',
          pattern: '/sub-fail',
          staticKey: '/sub-fail',
          handler: () => {
            throw new Error('sub-boom');
          },
        },
      ]);

      const app = new SubApp({ router });
      app.setErrorHandler((err, ctx) => {
        ctx.status = 418;
        ctx.json({ subErr: err.message });
      });
      await app.ready();

      const runner = app.compileRunnerCallback();
      const runnerCtx = makeStatefulMockCtx({ path: '/sub' });
      await runner(runnerCtx);
      expect(runnerCtx.get('x-sub-wrap')).toBe('yes');

      const res = await appFetch(app, new Request('http://localhost/sub-fail'));
      expect(res.status).toBe(418);
      expect(res.headers.get('x-sub-wrap')).toBe('yes');
      expect(await res.json()).toEqual({ subErr: 'sub-boom' });

      await app.close();
    });

    it('option-differing unbaked mounted sub-router preserves callback() error formatting vs compileRunnerCallback() rejection in both call orders', async () => {
      const { INSPECT_PROVIDER } = await import('@nextrush/stage-meta');
      for (const runnerFirst of [false, true]) {
        const emptyMatcher = () => ({ match: () => null, findAllowed: () => ({ allowed: [], allowHeader: '' }) });
        const parentRouter = {
          compileRoutes: () => [],
          compileMatcher: emptyMatcher,
          routes: () => async (_ctx: Context, next: () => Promise<void>) => next(),
          [INSPECT_PROVIDER]: () => ({ data: { caseSensitive: false } }),
        } as unknown as Router;
        const app = createApp({ router: parentRouter });
        const unbakedChild = Object.assign(
          createUnbakedCustomRouter(async () => {
            await Promise.resolve();
            throw new Error('unbaked-boom');
          }),
          {
            compileRoutes: () => [],
            compileMatcher: emptyMatcher,
            [INSPECT_PROVIDER]: () => ({ data: { caseSensitive: true } }),
          }
        ) as unknown as Router;
        app.route('/unbaked', unbakedChild);
        app.setErrorHandler((err, ctx) => {
          ctx.status = 418;
          ctx.json({ custom: err.message });
        });
        await app.ready();

        const runnerCb = runnerFirst ? app.compileRunnerCallback() : undefined;
        const stdCb = app.callback();
        const lateRunnerCb = runnerFirst ? runnerCb! : app.compileRunnerCallback();
        const compiled = app.compile();

        const stdCtx = makeStatefulMockCtx({ path: '/unbaked/anything' });
        await expect(stdCb(stdCtx)).resolves.toBeUndefined();
        expect(stdCtx.status).toBe(418);

        await expect(lateRunnerCb(makeStatefulMockCtx({ path: '/unbaked/anything' }))).rejects.toThrow(
          'unbaked-boom'
        );
        await expect(compiled.execute(makeStatefulMockCtx({ path: '/unbaked/anything' }))).rejects.toThrow(
          'unbaked-boom'
        );

        const fetchRes = await appFetch(app, new Request('http://localhost/unbaked/anything'));
        expect(fetchRes.status).toBe(418);
        expect(await fetchRes.json()).toEqual({ custom: 'unbaked-boom' });

        await app.close();
      }
    });

    it('invalidates cached compiled plan when setTelemetryObserver() is called after pre-boot compile()', async () => {
      const app = createApp();
      app.use((ctx) => ctx.json({ ok: true }));
      const firstCompiled = app.compile();

      let starts = 0;
      const observer: TelemetryObserver = {
        onRequestStart: () => {
          starts += 1;
          return {};
        },
        onRequestEnd: () => undefined,
      };
      app.setTelemetryObserver(observer);

      const cb = app.callback();
      const ctx = makeStatefulMockCtx({ path: '/' });
      await cb(ctx);
      expect(starts).toBe(1);
      expect(app.compile()).not.toBe(firstCompiled);
      expect(app.compile().hasTelemetry).toBe(true);
    });
  });

  describe('Route-miss 404 reset invariant across all compiled dispatch paths', () => {
    it('resets sticky 404 status after an unbaked child router misses across terminal, mount-guard, overflow, and executeRoute paths', async () => {
      const setupApp = (omitMatchRouteId: boolean) => {
        const router = createCompiledRouterDouble(
          [
            {
              id: 2,
              method: 'GET',
              pattern: '/static-hit',
              staticKey: '/static-hit',
              handler: (ctx) => ctx.json({ site: 'terminal-static' }),
            },
            {
              id: 3,
              method: 'GET',
              pattern: '/guarded/static',
              mountPrefix: '/guarded',
              mountOrdinal: 0,
              staticKey: '/guarded/static',
              handler: (ctx) => ctx.json({ site: 'guard-static' }),
            },
            {
              id: 4,
              method: 'GET',
              pattern: '/guarded/:id',
              mountPrefix: '/guarded',
              mountOrdinal: 0,
              handler: (ctx) => ctx.json({ site: 'guard-dynamic', id: ctx.params.id }),
            },
            {
              id: 1,
              overflow: true,
              method: 'GET',
              pattern: '/overflow/:id',
              mountPrefix: '/overflow',
              mountOrdinal: 1,
              handler: (ctx) => ctx.json({ site: 'guard-overflow', id: ctx.params.id }),
            },
          ],
          { omitMatchRouteId }
        );

        const app = createApp({ router });
        app.use(unbakedChildMissMiddleware('/'));
        app.use(async (_ctx, next) => next());
        (app as unknown as { _segments: unknown[] })._segments.push(
          {
            kind: 'baked-mount',
            prefixes: ['/guarded'],
            patterns: ['GET /guarded/static', 'GET /guarded/:id'],
            ordinals: [0],
            seq: 3,
          },
          {
            kind: 'baked-mount',
            prefixes: ['/overflow'],
            patterns: ['GET /overflow/:id'],
            ordinals: [1],
            seq: 4,
          }
        );
        return app;
      };

      const denseApp = setupApp(false);
      await denseApp.ready();
      const denseCompiled = denseApp.compile();

      for (const [path, expectedSite] of [
        ['/static-hit', 'terminal-static'],
        ['/guarded/static', 'guard-static'],
        ['/guarded/42', 'guard-dynamic'],
        ['/overflow/99', 'guard-overflow'],
      ] as const) {
        const compileCtx = makeStatefulMockCtx({ path });
        await denseCompiled.dispatch!(compileCtx);
        expect(compileCtx.status).toBe(200);
        expect((compileCtx as { _routeMiss404?: boolean })._routeMiss404).toBe(false);
        expect(compileCtx.body).toEqual(expect.objectContaining({ site: expectedSite }));

        const fetchRes = await appFetch(denseApp, new Request(`http://localhost${path}`));
        expect(fetchRes.status).toBe(200);
        expect(await fetchRes.json()).toMatchObject({ site: expectedSite });
      }

      const routeCtx = makeStatefulMockCtx({ path: '/static-hit' });
      routeCtx.status = 404;
      (routeCtx as { _routeMiss404?: boolean })._routeMiss404 = true;
      await denseCompiled.executeRoute(denseCompiled.ir.routes[0]!, routeCtx);
      expect(routeCtx.status).toBe(200);
      expect((routeCtx as { _routeMiss404?: boolean })._routeMiss404).toBe(false);

      const matchOnlyApp = setupApp(true);
      await matchOnlyApp.ready();
      const matchOnlyCompiled = matchOnlyApp.compile();
      const matchOnlyCtx = makeStatefulMockCtx({ path: '/guarded/77' });
      await matchOnlyCompiled.dispatch!(matchOnlyCtx);
      expect(matchOnlyCtx.status).toBe(200);
      expect((matchOnlyCtx as { _routeMiss404?: boolean })._routeMiss404).toBe(false);

      await Promise.all([denseApp.close(), matchOnlyApp.close()]);
    });

    it('preserves explicit middleware 404 status when _routeMiss404 marker is not set', async () => {
      const router = createCompiledRouterDouble([
        {
          id: 2,
          method: 'GET',
          pattern: '/explicit-status',
          staticKey: '/explicit-status',
          handler: (ctx) => ctx.json({ preserved: ctx.status }),
        },
      ]);
      const app = createApp({ router });
      app.use((ctx, next) => {
        ctx.status = 404;
        return next();
      });
      await app.ready();
      const ctx = makeStatefulMockCtx({ path: '/explicit-status' });
      await app.compile().dispatch!(ctx);
      expect(ctx.status).toBe(404);
      expect(ctx.body).toEqual({ preserved: 404 });
      await app.close();
    });
  });

  describe('Telemetry envelope and incomplete-observer compatibility', () => {
    it('wraps complete observers with the request envelope and passes through incomplete observers', async () => {
      const router1 = createCompiledRouterDouble([
        {
          id: 2,
          method: 'GET',
          pattern: '/ping',
          staticKey: '/ping',
          handler: (ctx) => ctx.json({ pong: true }),
        },
      ]);
      const instrumentedApp = createApp({ router: router1 });
      let starts = 0;
      let ends = 0;
      instrumentedApp.setTelemetryObserver({
        onRequestStart: () => {
          starts += 1;
          return {};
        },
        onRequestEnd: () => {
          ends += 1;
        },
      });
      await instrumentedApp.ready();
      const instrumentedRes = await appFetch(instrumentedApp, new Request('http://localhost/ping'));
      expect(instrumentedRes.status).toBe(200);
      expect(starts).toBe(1);
      expect(ends).toBe(1);

      const router2 = createCompiledRouterDouble([
        {
          id: 2,
          method: 'GET',
          pattern: '/ping',
          staticKey: '/ping',
          handler: (ctx) => ctx.json({ plainObserver: true }),
        },
      ]);
      const observerOnlyApp = createApp({ router: router2 });
      observerOnlyApp.setTelemetryObserver({
        runInContext: <T>(_token: unknown, fn: () => T) => fn(),
      } as unknown as TelemetryObserver);
      await observerOnlyApp.ready();
      const obsRes = await appFetch(observerOnlyApp, new Request('http://localhost/ping'));
      expect(obsRes.status).toBe(200);
      expect(await obsRes.json()).toEqual({ plainObserver: true });

      await Promise.all([instrumentedApp.close(), observerOnlyApp.close()]);
    });
  });

  describe('Multi-stage async onion pipeline settlement guard', () => {
    it('does not set DISPATCH_SETTLED_SYNC prematurely when syncDispatchSafe is true and route onion has async post-next work', async () => {
      const router = createCompiledRouterDouble([
        {
          id: 2,
          method: 'GET',
          pattern: '/onion-async',
          staticKey: '/onion-async',
          middleware: [
            async (ctx, next) => {
              await next();
              await new Promise((resolve) => setTimeout(resolve, 10));
              ctx.set('x-after', 'done');
            },
          ],
          handler: (ctx) => {
            ctx.json({ ok: true });
          },
        },
      ]);
      const app = createApp({ router });
      await app.ready();
      expect(app.compile().syncDispatchSafe).toBe(true);

      const warmRes = await appFetch(app, new Request('http://localhost/onion-async'));
      expect(warmRes.status).toBe(200);
      expect(warmRes.headers.get('x-after')).toBe('done');

      const steadyRes = await appFetch(app, new Request('http://localhost/onion-async'));
      expect(steadyRes.status).toBe(200);
      expect(await steadyRes.json()).toEqual({ ok: true });
      expect(steadyRes.headers.get('x-after')).toBe('done');
      await app.close();
    });
  });

  describe('Synchronous throw confinement in compiled runner dispatch', () => {
    it('converts synchronous throws in matcher, route, and fallback into rejected Promises reaching custom setErrorHandler on Web runners', async () => {
      const router = createCompiledRouterDouble(
        [
          {
            id: 2,
            method: 'GET',
            pattern: '/sync-boom',
            staticKey: '/sync-boom',
            handler: () => {
              throw new Error('sync route boom');
            },
          },
        ],
        {
          throwOnMatch(_method, cleanPath) {
            if (cleanPath === '/matcher-sync-boom') {
              throw new Error('matcher sync boom');
            }
          },
        }
      );
      const app = createApp({ router });
      app.use((ctx, next) => {
        if (ctx.path === '/mw-sync-boom') {
          throw new Error('sync mw boom');
        }
        return next();
      });
      app.setErrorHandler((err, ctx) => {
        ctx.status = 422;
        ctx.json({ caught: err.message });
      });
      await app.ready();

      const runnerCompiled = compileApp(app as unknown as CompilableApplication, {
        runnerManagedErrors: true,
      });

      const routeRejects = runnerCompiled.executeRoute(
        runnerCompiled.ir.routes[0]!,
        makeStatefulMockCtx({ path: '/sync-boom' })
      );
      await expect(routeRejects).rejects.toThrow('sync route boom');

      const fallbackRejects = runnerCompiled.executeFallback(
        makeStatefulMockCtx({ path: '/mw-sync-boom' })
      );
      await expect(fallbackRejects).rejects.toThrow('sync mw boom');

      const execRejects = runnerCompiled.execute(makeStatefulMockCtx({ path: '/matcher-sync-boom' }));
      await expect(execRejects).rejects.toThrow('matcher sync boom');

      const matcherRes = await appFetch(app, new Request('http://localhost/matcher-sync-boom'));
      expect(matcherRes.status).toBe(422);
      expect(await matcherRes.json()).toEqual({ caught: 'matcher sync boom' });

      const routeRes = await appFetch(app, new Request('http://localhost/sync-boom'));
      expect(routeRes.status).toBe(422);
      expect(await routeRes.json()).toEqual({ caught: 'sync route boom' });

      const mwRes = await appFetch(app, new Request('http://localhost/mw-sync-boom'));
      expect(mwRes.status).toBe(422);
      expect(await mwRes.json()).toEqual({ caught: 'sync mw boom' });

      const directMatchRouter = createCompiledRouterDouble(
        [
          {
            id: 2,
            method: 'GET',
            pattern: '/ok',
            staticKey: '/ok',
            handler: (ctx) => ctx.json({ ok: true }),
          },
        ],
        {
          throwOnMatch(_method, cleanPath) {
            if (cleanPath === '/direct-matcher-boom') {
              throw new Error('direct matcher sync boom');
            }
          },
        }
      );
      const directApp = createApp({ router: directMatchRouter });
      directApp.setErrorHandler((err, ctx) => {
        ctx.status = 422;
        ctx.json({ caught: err.message });
      });
      await directApp.ready();
      const directCompiled = compileApp(directApp as unknown as CompilableApplication, {
        runnerManagedErrors: true,
      });
      const directExecPromise = directCompiled.execute(
        makeStatefulMockCtx({ path: '/direct-matcher-boom' })
      );
      await expect(directExecPromise).rejects.toThrow('direct matcher sync boom');
      const directFetchRes = await appFetch(directApp, new Request('http://localhost/direct-matcher-boom'));
      expect(directFetchRes.status).toBe(422);
      expect(await directFetchRes.json()).toEqual({ caught: 'direct matcher sync boom' });

      await Promise.all([app.close(), directApp.close()]);
    });
  });

  describe('Routerless dispatch parity and seeded differential fuzzing', () => {
    it('preserves empty, middleware-only, manual standalone-router, and pre-ready snapshot parity across app.fetch and app.callback()', async () => {
      const emptyApp = createApp();
      const emptyRes = await appFetch(emptyApp, new Request('http://localhost/none'));
      expect(emptyRes.status).toBe(200);
      const emptyCtx = makeStatefulMockCtx({ path: '/none' });
      await emptyApp.callback()(emptyCtx);
      expect(emptyCtx.status).toBe(200);

      const mwApp = createApp();
      mwApp.use((ctx) => ctx.json({ mwOnly: ctx.path }, 202));
      const mwRes = await appFetch(mwApp, new Request('http://localhost/hello'));
      expect(mwRes.status).toBe(202);
      const mwCtx = makeStatefulMockCtx({ path: '/hello' });
      await mwApp.callback()(mwCtx);
      expect(mwCtx.status).toBe(202);

      const manualApp = createApp();
      const manualRouter = createUnbakedCustomRouter((ctx) => {
        if (ctx.path === '/manual') {
          ctx.json({ manual: true });
          return;
        }
        ctx.status = 405;
        ctx.set('Allow', 'GET');
        ctx.json({ error: 'Method Not Allowed' });
      });
      manualApp.use(manualRouter.routes());
      const manualOk = await appFetch(manualApp, new Request('http://localhost/manual'));
      expect(manualOk.status).toBe(200);
      const manual405 = await appFetch(manualApp, new Request('http://localhost/other'));
      expect(manual405.status).toBe(405);
      expect(manual405.headers.get('allow')).toBe('GET');

      const snapApp = createApp();
      snapApp.use(async (ctx, next) => {
        ctx.set(
          'x-step',
          (ctx.state.steps = ((ctx.state.steps as number | undefined) ?? 0) + 1).toString()
        );
        await next();
      });
      const snap1 = snapApp.callback();
      snapApp.use((ctx) => ctx.json({ twoSteps: true }));
      const snap2 = snapApp.callback();

      const c1 = makeStatefulMockCtx({ path: '/' });
      await snap1(c1);
      expect(c1.responded).toBe(false);

      const c2 = makeStatefulMockCtx({ path: '/' });
      await snap2(c2);
      expect(c2.responded).toBe(true);
      expect(c2.body).toEqual({ twoSteps: true });
    });

    it('seeded differential fuzzing: app.fetch matches app.callback() across mixed static, param, unbaked-miss, and throw modes', async () => {
      await fc.assert(
        fc.property(
          fc.record({
            hasGlobalPre: fc.boolean(),
            hasUnbakedMiss: fc.boolean(),
            hasAsyncDelay: fc.boolean(),
            mode: fc.constantFrom<'static' | 'param' | 'sync-throw' | 'async-throw' | 'miss'>(
              'static',
              'param',
              'sync-throw',
              'async-throw',
              'miss'
            ),
            itemId: fc.integer({ min: 1, max: 999 }),
          }),
          async (cfg) => {
            const specs: DoubleRouteSpec[] = [
              {
                id: 2,
                method: 'GET',
                pattern: '/static',
                staticKey: '/static',
                handler: async (ctx) => {
                  if (cfg.hasAsyncDelay) await Promise.resolve();
                  ctx.json({ kind: 'static', pre: ctx.state.pre ?? false });
                },
              },
              {
                id: 3,
                method: 'GET',
                pattern: '/items/:id',
                handler: async (ctx) => {
                  if (cfg.hasAsyncDelay) await Promise.resolve();
                  ctx.json({ kind: 'param', id: ctx.params.id, pre: ctx.state.pre ?? false });
                },
              },
              {
                id: 4,
                method: 'GET',
                pattern: '/sync-throw',
                staticKey: '/sync-throw',
                handler: () => {
                  throw new Error('fuzz-sync');
                },
              },
              {
                id: 5,
                method: 'GET',
                pattern: '/async-throw',
                staticKey: '/async-throw',
                handler: async () => {
                  await Promise.resolve();
                  throw new Error('fuzz-async');
                },
              },
            ];

            const app = createApp({ router: createCompiledRouterDouble(specs) });
            if (cfg.hasGlobalPre) {
              app.use(async (ctx, next) => {
                ctx.state.pre = true;
                await next();
              });
            }
            if (cfg.hasUnbakedMiss) {
              app.use(unbakedChildMissMiddleware('/'));
            }
            app.setErrorHandler((err, ctx) => {
              ctx.status = 422;
              ctx.json({ fuzzErr: err.message });
            });
            await app.ready();

            const targetPath =
              cfg.mode === 'static'
                ? '/static'
                : cfg.mode === 'param'
                  ? `/items/${cfg.itemId}`
                  : cfg.mode === 'sync-throw'
                    ? '/sync-throw'
                    : cfg.mode === 'async-throw'
                      ? '/async-throw'
                      : '/definitely-missing';

            const fetchRes = await appFetch(app, new Request(`http://localhost${targetPath}`));
            const fetchJson = (await fetchRes.json()) as Record<string, unknown>;

            const cbCtx = makeStatefulMockCtx({ path: targetPath });
            await app.callback()(cbCtx);

            expect(fetchRes.status).toBe(cbCtx.status);
            if (cfg.mode === 'miss') {
              expect(fetchRes.status).toBe(404);
            } else if (cfg.mode === 'sync-throw' || cfg.mode === 'async-throw') {
              expect(fetchRes.status).toBe(422);
              expect(fetchJson).toEqual({
                fuzzErr: cfg.mode === 'sync-throw' ? 'fuzz-sync' : 'fuzz-async',
              });
            } else {
              expect(fetchRes.status).toBe(200);
              expect(fetchJson.pre).toBe(cfg.hasGlobalPre);
              if (cfg.mode === 'param') {
                expect(fetchJson.id).toBe(String(cfg.itemId));
              }
            }

            await app.close();
          }
        ),
        { seed: 20261215, numRuns: 30 }
      );
    });
  });
});
