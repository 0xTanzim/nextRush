import {
  DISPATCH_SETTLED_SYNC,
  DYNAMIC_OVERFLOW_ROUTE_ID,
  INSPECT_PROVIDER,
  RESOLVED_PROMISE,
  RouteCaps,
  STAGE_KIND,
  StageKind,
  UNMATCHED_ROUTE_ID,
  type CompiledMatcher,
  type CompiledRouteIR,
  type Context,
  type DispatchMarkerCarrier,
  type HttpMethod,
  type Middleware,
  type RouteHandler,
  type Router,
  type StageIR,
} from '@nextrush/types';
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { createApp } from '../application';
import { SKIP_ON_BODYLESS } from '@nextrush/types';
import { compileApp } from '../compiler/compile-app';
import { FLAG_ROUTER_MOUNTED } from '../lifecycle';
import { compose, composePipeline } from '@nextrush/types/executor';
import { createFourMiddlewareRunner, MULTIPLE_NEXT_MESSAGE } from '@nextrush/types/executor';
import { compileSlotWithPrefix } from '@nextrush/types/executor';
import { createMockContext } from './_shared/create-mock-context';
import { withCompileContract } from './_shared/compilable-test-router';

interface TestRouteSpec {
  id: number;
  method: HttpMethod;
  pattern: string;
  mountPrefix?: string;
  handler: RouteHandler;
  middleware?: Middleware[];
  staticKey?: string;
}

function createDispatchRouterDouble(
  initialSpecs: readonly TestRouteSpec[],
  options: { hasUnsafeStaticKey?: boolean; allowedByPath?: Record<string, HttpMethod[]> } = {}
): Router {
  const specs: TestRouteSpec[] = [...initialSpecs];
  const makeRoute = (spec: TestRouteSpec): CompiledRouteIR => ({
    id: spec.id,
    method: spec.method,
    pattern: spec.pattern,
    handler: spec.handler,
    staticSegments: spec.pattern === '/' ? [] : spec.pattern.slice(1).split('/'),
    params: [],
    isWildcard: spec.pattern.endsWith('/*'),
    mountPrefix: spec.mountPrefix,
    autoHead: false,
    caps: 0,
    executionTier: 'tier1-direct',
    allowHeader: spec.method,
    stages: [
      ...(spec.middleware ?? []).map((fn) => ({
        kind: StageKind.ONION,
        name: fn.name || 'mw',
        fn,
      })),
      { kind: StageKind.HANDLER, name: spec.handler.name || 'handler', fn: spec.handler },
    ],
  });
  let routes: CompiledRouteIR[] = specs.map(makeRoute);
  let nextDynamicId = specs.reduce((max, s) => Math.max(max, s.id), 1) + 1;

  const buildMatcher = (activeRoutes: readonly CompiledRouteIR[]): CompiledMatcher => ({
    hasUnsafeStaticKey: options.hasUnsafeStaticKey ?? false,
    forEachStaticKey(cb) {
      for (const spec of specs) {
        if (spec.staticKey !== undefined) {
          cb(spec.method, spec.staticKey, spec.id);
        }
      }
    },
    matchRouteId(method, cleanPath, ctx) {
      if (cleanPath.includes('..') || cleanPath.toLowerCase().includes('%2e%2e')) {
        (ctx as { originalPath?: string }).originalPath = cleanPath;
        return -2;
      }
      const route = activeRoutes.find((r) => {
        if (r.method !== method) return false;
        if (r.pattern === cleanPath) return true;
        if (r.pattern.endsWith('/:id') && cleanPath.startsWith(r.pattern.slice(0, -3))) {
          ctx.params = { id: cleanPath.slice(r.pattern.slice(0, -3).length) };
          return true;
        }
        return false;
      });
      if (route === undefined) return -1;
      if (route.id === UNMATCHED_ROUTE_ID || route.id === DYNAMIC_OVERFLOW_ROUTE_ID) {
        return -3;
      }
      return route.id;
    },
    match(method, rawPath) {
      const route = activeRoutes.find((r) => {
        if (r.method !== method) return false;
        if (r.pattern === rawPath) return true;
        if (r.pattern.endsWith('/:id') && rawPath.startsWith(r.pattern.slice(0, -3))) {
          return true;
        }
        return false;
      });
      if (route === undefined) return null;
      const params: Record<string, string> = route.pattern.endsWith('/:id')
        ? { id: rawPath.slice(route.pattern.slice(0, -3).length) }
        : {};
      return { route, params };
    },
    findAllowed(path) {
      const allowed = options.allowedByPath?.[path] ?? [];
      return { allowed, allowHeader: allowed.join(', ') };
    },
  });

  const defaultMatcher = buildMatcher(routes);

  return {
    get: () => {
      throw new Error('unused');
    },
    post: () => {
      throw new Error('unused');
    },
    put: () => {
      throw new Error('unused');
    },
    delete: () => {
      throw new Error('unused');
    },
    patch: () => {
      throw new Error('unused');
    },
    head: () => {
      throw new Error('unused');
    },
    options: () => {
      throw new Error('unused');
    },
    connect: () => {
      throw new Error('unused');
    },
    trace: () => {
      throw new Error('unused');
    },
    query: () => {
      throw new Error('unused');
    },
    all: () => {
      throw new Error('unused');
    },
    route: () => {
      throw new Error('unused');
    },
    redirect: () => {
      throw new Error('unused');
    },
    match: () => null,
    use: () => {
      throw new Error('unused');
    },
    mount(prefix: string | readonly string[], sub: Router) {
      const prefixes = Array.isArray(prefix) ? prefix : [prefix];
      const subRoutes = sub.compileRoutes ? sub.compileRoutes() : [];
      for (const p of prefixes) {
        const cleanPrefix = p === '/' ? '' : p;
        for (const sr of subRoutes) {
          const fullPattern = `${cleanPrefix}${sr.pattern === '/' ? '' : sr.pattern}` || '/';
          const newId =
            sr.id === UNMATCHED_ROUTE_ID || sr.id === DYNAMIC_OVERFLOW_ROUTE_ID
              ? sr.id
              : nextDynamicId++;
          specs.push({
            id: newId,
            method: sr.method,
            pattern: fullPattern,
            mountPrefix: cleanPrefix || '/',
            handler: sr.handler,
            middleware: sr.stages
              .filter((s) => s.kind !== StageKind.HANDLER)
              .map((s) => s.fn as Middleware),
            staticKey: fullPattern.includes(':') ? undefined : fullPattern,
          });
        }
      }
      routes = specs.map(makeRoute);
      return this;
    },
    routes: () => {
      const mw: Middleware = async (_ctx: Context, next?: () => Promise<void>) => {
        if (next) await next();
      };
      (mw as unknown as Record<symbol, boolean>)[Symbol.for('nextrush.directRouterDispatch')] = true;
      return mw;
    },
    allowedMethods: () => async (ctx: Context, next?: () => Promise<void>) => {
      if (next) await next();
      const info = defaultMatcher.findAllowed(ctx.path);
      if (ctx.status === 404 && info.allowed.length > 0 && !info.allowed.includes(ctx.method)) {
        ctx.set('Allow', info.allowHeader);
        ctx.status = 405;
      }
    },
    getRoutes: () => [],
    clear: () => {},
    compileRoutes: () => routes,
    compileMatcher: (compiledRoutes?: readonly CompiledRouteIR[]) =>
      compiledRoutes ? buildMatcher(compiledRoutes) : defaultMatcher,
  } as unknown as Router;
}

function makeTrackableCtx(
  method: HttpMethod,
  path: string,
  headers?: Record<string, string>
): Context {
  let currentNext: (() => Promise<void>) | undefined;
  return createMockContext({
    method,
    path,
    url: path,
    originalPath: path,
    ...(headers !== undefined
      ? {
          headers,
          get: (name: string) => headers[name.toLowerCase()],
        }
      : {}),
    setNext: (fn: () => Promise<void>) => {
      currentNext = fn;
    },
    next: () => (currentNext ? currentNext() : RESOLVED_PROMISE),
    set: (() => {}) as Context['set'],
  });
}

describe('Phase 0b-2 CompiledDispatchPlan single-shape routing & isolation', () => {
  it('exposes slotsById[0..1] permanently undefined and dispatches static, dynamic, overflow -3, dot-segment -2, and 405/404 cleanly', async () => {
    let postCalls = 0;
    const router = createDispatchRouterDouble(
      [
        {
          id: 2,
          method: 'GET',
          pattern: '/ping',
          staticKey: '/ping',
          handler: (ctx) => {
            ctx.status = 200;
            ctx.body = 'pong';
          },
        },
        {
          id: 3,
          method: 'GET',
          pattern: '/users/:id',
          handler: (ctx) => {
            ctx.status = 200;
            ctx.body = `user:${ctx.params.id}`;
          },
        },
        {
          id: DYNAMIC_OVERFLOW_ROUTE_ID,
          method: 'GET',
          pattern: '/overflow/:id',
          staticKey: '/overflow-static',
          handler: (ctx) => {
            ctx.status = 200;
            ctx.body = `overflow:${ctx.params.id}`;
          },
        },
        {
          id: UNMATCHED_ROUTE_ID,
          method: 'POST',
          pattern: '/zero-sentinel',
          staticKey: '/zero-sentinel',
          handler: (ctx) => {
            postCalls++;
            ctx.status = 201;
            ctx.body = 'zero-ok';
          },
        },
      ],
      { allowedByPath: { '/ping': ['GET'] } }
    );

    const zeroMwApp = createApp({ env: 'production', router });
    await zeroMwApp.ready();
    const zeroCompiled = zeroMwApp.compile();
    const zeroPingCtx = makeTrackableCtx('GET', '/ping');
    const zeroPingRes = zeroCompiled.dispatch!(zeroPingCtx);
    expect(zeroPingRes).toBe(RESOLVED_PROMISE);
    expect((zeroPingCtx as Context & DispatchMarkerCarrier)[DISPATCH_SETTLED_SYNC]).toBe(true);
    expect(zeroPingCtx.body).toBe('pong');

    const app = createApp({ env: 'production' });
    (app as unknown as { _segments: unknown[] })._segments.push({ kind: 'root', seq: 1 });
    let postMwRuns = 0;
    const allowHeaders: Record<string, string> = {};
    app.use(async (ctx, next) => {
      postMwRuns++;
      await next();
      if (ctx.status === 404 && ctx.path === '/ping' && ctx.method === 'POST') {
        allowHeaders['Allow'] = 'GET';
        ctx.status = 405;
      }
    });
    (app as unknown as { router: Router; _flags: number }).router = router;
    (app as unknown as { _flags: number })._flags |= FLAG_ROUTER_MOUNTED;
    await app.ready();

    const compiled = app.compile();
    expect(compiled.slotsById).toBeDefined();
    expect(compiled.slotsById![UNMATCHED_ROUTE_ID]).toBeUndefined();
    expect(compiled.slotsById![DYNAMIC_OVERFLOW_ROUTE_ID]).toBeUndefined();
    expect(compiled.slotsById![2]?.route.pattern).toBe('/ping');
    expect(typeof compiled.dispatch).toBe('function');

    const pingCtx = makeTrackableCtx('GET', '/ping');
    const pingRes = compiled.dispatch!(pingCtx);
    expect(pingRes).toBe(RESOLVED_PROMISE);
    expect((pingCtx as Context & DispatchMarkerCarrier)[DISPATCH_SETTLED_SYNC]).toBe(true);
    expect(pingCtx.body).toBe('pong');
    expect(postMwRuns).toBe(0);

    const userCtx = makeTrackableCtx('GET', '/users/42');
    await compiled.dispatch!(userCtx);
    expect(userCtx.body).toBe('user:42');

    const overflowCtx = makeTrackableCtx('GET', '/overflow/99');
    await compiled.dispatch!(overflowCtx);
    expect(overflowCtx.body).toBe('overflow:99');

    const zeroCtx = makeTrackableCtx('POST', '/zero-sentinel');
    await compiled.dispatch!(zeroCtx);
    expect(postCalls).toBe(1);
    expect(zeroCtx.status).toBe(201);
    expect(zeroCtx.body).toBe('zero-ok');

    const dotCtx = makeTrackableCtx('GET', '/users/%2e%2e/secret');
    await compiled.dispatch!(dotCtx);
    expect(dotCtx.status).toBe(400);
    expect(postMwRuns).toBe(0);

    const mnaCtx = makeTrackableCtx('POST', '/ping');
    await compiled.dispatch!(mnaCtx);
    expect(mnaCtx.status).toBe(405);
    expect(allowHeaders['Allow']).toBe('GET');
    expect(postMwRuns).toBe(1);

    const notFoundCtx = makeTrackableCtx('GET', '/missing');
    await compiled.dispatch!(notFoundCtx);
    expect(notFoundCtx.status).toBe(404);
    expect(postMwRuns).toBe(2);
  });

  it('skips SKIP_ON_BODYLESS pre-stages on GET, executes them on POST, preserves ctx.path rewrites, and isolates interleaved mounts', async () => {
    let bodyParserCalls = 0;
    let publicCalls = 0;
    let authCalls = 0;
    let adminCalls = 0;

    const main = createDispatchRouterDouble([]);
    const pub = createDispatchRouterDouble([
      {
        id: 2,
        method: 'GET',
        pattern: '/status',
        handler: (ctx) => {
          publicCalls++;
          ctx.status = 200;
          ctx.body = { path: ctx.path, originalPath: ctx.originalPath };
        },
      },
    ]);
    const admin = createDispatchRouterDouble([
      {
        id: 3,
        method: 'POST',
        pattern: '/items',
        handler: (ctx) => {
          adminCalls++;
          ctx.status = 200;
          ctx.body = { path: ctx.path, parsed: ctx.body };
        },
      },
    ]);

    const bodyParserMw: Middleware = async (ctx, next) => {
      bodyParserCalls++;
      ctx.body = { parsed: true };
      await next();
    };
    (bodyParserMw as unknown as Record<symbol, boolean>)[SKIP_ON_BODYLESS] = true;

    const authMw: Middleware = async (ctx, next) => {
      authCalls++;
      if (ctx.headers['authorization'] !== 'Bearer ok') {
        ctx.status = 401;
        return;
      }
      await next();
    };

    const guardedApp = createApp({ env: 'production', router: main });
    guardedApp.use(async (ctx, next) => {
      if (ctx.path === '/legacy-public') {
        (ctx as { path: string }).path = '/public/status';
      }
      await next();
    });
    guardedApp.use(bodyParserMw);
    guardedApp.route('/public', pub);
    guardedApp.use(authMw);
    guardedApp.route('/admin', admin);
    await guardedApp.ready();

    const guardedCompiled = guardedApp.compile();
    expect(guardedCompiled.ir.routes[0]!.caps & RouteCaps.HAS_ONION_WRAPPER).toBe(
      RouteCaps.HAS_ONION_WRAPPER
    );
    expect(typeof guardedCompiled.dispatch).toBe('function');

    const pubCtx = makeTrackableCtx('GET', '/legacy-public');
    await guardedCompiled.dispatch!(pubCtx);
    expect(pubCtx.status).toBe(200);
    expect(pubCtx.body).toEqual({ path: '/status', originalPath: '/public/status' });
    expect(pubCtx.path).toBe('/public/status');
    expect(publicCalls).toBe(1);
    expect(bodyParserCalls).toBe(0);
    expect(authCalls).toBe(0);

    const unauthAdminCtx = makeTrackableCtx('POST', '/admin/items');
    await guardedCompiled.dispatch!(unauthAdminCtx);
    expect(unauthAdminCtx.status).toBe(401);
    expect(authCalls).toBe(1);
    expect(bodyParserCalls).toBe(1);
    expect(adminCalls).toBe(0);

    const authAdminCtx = makeTrackableCtx('POST', '/admin/items');
    (authAdminCtx as { headers: Record<string, string> }).headers = {
      authorization: 'Bearer ok',
    };
    await guardedCompiled.dispatch!(authAdminCtx);
    expect(authAdminCtx.status).toBe(200);
    expect(authAdminCtx.body).toEqual({ path: '/items', parsed: { parsed: true } });
    expect(authCalls).toBe(2);
    expect(bodyParserCalls).toBe(2);
    expect(adminCalls).toBe(1);
  });

  it('always passes cursorNext as arg 2 on unrolled (len <= 4) and cursor (len >= 5) even for default-param fn.length === 1', async () => {
    expect(typeof createFourMiddlewareRunner).toBe('function');
    for (const len of [2, 4, 5, 8, 35]) {
      const trace: string[] = [];
      let defaultedCalled = false;
      const defaultFallback = async (): Promise<void> => {
        defaultedCalled = true;
      };

      const stack: Middleware[] = [];
      for (let i = 0; i < len; i++) {
        if (i === len - 2) {
          const mw = async (_ctx: Context, next = defaultFallback): Promise<void> => {
            trace.push(`pre-${i}`);
            await next();
            trace.push(`post-${i}`);
          };
          expect(mw.length).toBe(1);
          stack.push(mw as Middleware);
        } else {
          stack.push(async (_ctx, next) => {
            trace.push(`pre-${i}`);
            await next();
            trace.push(`post-${i}`);
          });
        }
      }

      const run = composePipeline(stack, false, false);
      const ctx = makeTrackableCtx('GET', '/arity');
      await run(ctx, async () => {
        trace.push('tail');
      });

      expect(defaultedCalled).toBe(false);
      expect(trace).toHaveLength(len * 2 + 1);
      expect(trace[len]).toBe('tail');
    }
  });

  it('isolates 50 concurrent uneven-delay requests mixing single-next, short-circuit double-next, Promise.all double-next, and stashed setTimeout next()', async () => {
    const delayedStashErrors: Error[] = [];

    const runLen4 = compose([
      async (ctx, next) => {
        const mode = ctx.state.mode as string;
        if (mode === 'double-shortcircuit') {
          await next();
          await next();
          return;
        }
        if (mode === 'stash-timeout') {
          const saved = next;
          setTimeout(() => {
            void saved().catch((err: unknown) => {
              delayedStashErrors.push(err as Error);
            });
          }, 5);
          await next();
          return;
        }
        await next();
      },
      async (ctx, next) => {
        const delay = (ctx.state.delay as number) ?? 0;
        if (delay > 0) await new Promise((r) => setTimeout(r, delay));
        if (ctx.state.mode === 'double-shortcircuit') {
          ctx.status = 204;
          return;
        }
        await next();
      },
      async (ctx, next) => {
        if (ctx.state.mode === 'concurrent-double') {
          await Promise.all([next(), next()]);
          return;
        }
        await next();
      },
      async (ctx) => {
        ctx.body = `ok:${String(ctx.state.reqId)}`;
      },
    ]);

    const runLen6 = compose([
      async (ctx, next) => {
        const mode = ctx.state.mode as string;
        if (mode === 'double-shortcircuit') {
          await next();
          await next();
          return;
        }
        if (mode === 'stash-timeout') {
          const saved = next;
          setTimeout(() => {
            void saved().catch((err: unknown) => {
              delayedStashErrors.push(err as Error);
            });
          }, 5);
          await next();
          return;
        }
        await next();
      },
      async (ctx, next) => {
        const delay = (ctx.state.delay as number) ?? 0;
        if (delay > 0) await new Promise((r) => setTimeout(r, delay));
        if (ctx.state.mode === 'double-shortcircuit') {
          ctx.status = 204;
          return;
        }
        await next();
      },
      async (_ctx, next) => next(),
      async (_ctx, next) => next(),
      async (ctx, next) => {
        if (ctx.state.mode === 'concurrent-double') {
          await Promise.all([next(), next()]);
          return;
        }
        await next();
      },
      async (ctx) => {
        ctx.body = `ok6:${String(ctx.state.reqId)}`;
      },
    ]);

    const modes = ['normal', 'normal', 'double-shortcircuit', 'concurrent-double', 'stash-timeout'];
    const tasks: Promise<void>[] = [];

    for (let i = 0; i < 50; i++) {
      const mode = modes[i % modes.length]!;
      const delay = (i * 3) % 9;
      for (const [tag, runner] of [
        ['4', runLen4],
        ['6', runLen6],
      ] as const) {
        const ctx = makeTrackableCtx('GET', `/req/${i}`);
        ctx.state = { reqId: `${tag}-${i}`, mode, delay };
        const p = runner(ctx).then(
          () => {
            if (mode === 'double-shortcircuit' || mode === 'concurrent-double') {
              throw new Error(`Expected double-next rejection for ${tag}-${i} (${mode})`);
            }
            expect(ctx.body).toBe(tag === '4' ? `ok:4-${i}` : `ok6:6-${i}`);
          },
          (err: unknown) => {
            if (mode !== 'double-shortcircuit' && mode !== 'concurrent-double') {
              throw err;
            }
            expect((err as Error).message).toBe(MULTIPLE_NEXT_MESSAGE);
          }
        );
        tasks.push(p);
      }
    }

    await Promise.all(tasks);
    await new Promise((r) => setTimeout(r, 25));

    expect(delayedStashErrors.length).toBe(20);
    for (const err of delayedStashErrors) {
      expect(err.message).toBe(MULTIPLE_NEXT_MESSAGE);
    }
  });

  it('covers staticOther (PUT/DELETE), hasUnsafeStatic, legacy match()-only double, matcher===null fallback, runnerManagedErrors, guarded dynamic/miss/-2, and cursor >= 32', async () => {
    const putRouter = createDispatchRouterDouble(
      [
        {
          id: 2,
          method: 'PUT',
          pattern: '/items',
          staticKey: '/items',
          handler: (ctx) => {
            ctx.status = 200;
            ctx.body = 'put-ok';
          },
        },
        {
          id: 3,
          method: 'DELETE',
          pattern: '/items',
          staticKey: '/items',
          handler: (ctx) => {
            ctx.status = 200;
            ctx.body = 'del-ok';
          },
        },
        {
          id: 4,
          method: 'GET',
          pattern: '/throw-sync',
          staticKey: '/throw-sync',
          handler: () => {
            throw new Error('sync-boom');
          },
        },
      ],
      { hasUnsafeStaticKey: true }
    );
    const unsafeApp = createApp({ env: 'production', router: putRouter });
    unsafeApp.setErrorHandler((err, ctx) => {
      ctx.status = 500;
      ctx.body = err.message;
    });
    await unsafeApp.ready();

    const unsafeCompiled = unsafeApp.compile();
    const putCtx = makeTrackableCtx('PUT', '/items');
    await unsafeCompiled.dispatch!(putCtx);
    expect(putCtx.body).toBe('put-ok');

    const delCtx = makeTrackableCtx('DELETE', '/items');
    await unsafeCompiled.dispatch!(delCtx);
    expect(delCtx.body).toBe('del-ok');

    const cleanPutRouter = createDispatchRouterDouble(
      [
        {
          id: 2,
          method: 'PUT',
          pattern: '/clean-items',
          staticKey: '/clean-items',
          handler: (ctx) => {
            ctx.status = 200;
            ctx.body = 'clean-put-ok';
          },
        },
        {
          id: 3,
          method: 'DELETE',
          pattern: '/clean-items',
          staticKey: '/clean-items',
          handler: (ctx) => {
            ctx.status = 200;
            ctx.body = 'clean-del-ok';
          },
        },
      ],
      { hasUnsafeStaticKey: false }
    );
    let cleanMatchRouteIdCalls = 0;
    const origCleanCompileMatcher = cleanPutRouter.compileMatcher!.bind(cleanPutRouter);
    cleanPutRouter.compileMatcher = (passedRoutes) => {
      const m = origCleanCompileMatcher(passedRoutes);
      return {
        ...m,
        matchRouteId(method, path, ctx, skipCleanStatic) {
          cleanMatchRouteIdCalls++;
          return m.matchRouteId!(method, path, ctx, skipCleanStatic);
        },
      };
    };
    const cleanPutApp = createApp({ env: 'production', router: cleanPutRouter });
    await cleanPutApp.ready();
    const cleanPutCompiled = cleanPutApp.compile();
    const cleanPutCtx = makeTrackableCtx('PUT', '/clean-items');
    await cleanPutCompiled.dispatch!(cleanPutCtx);
    expect(cleanPutCtx.body).toBe('clean-put-ok');
    const cleanDelCtx = makeTrackableCtx('DELETE', '/clean-items');
    await cleanPutCompiled.dispatch!(cleanDelCtx);
    expect(cleanDelCtx.body).toBe('clean-del-ok');
    expect(cleanMatchRouteIdCalls).toBe(0);

    const errCtx = makeTrackableCtx('GET', '/throw-sync');
    await unsafeCompiled.dispatch!(errCtx);
    expect(errCtx.status).toBe(500);
    expect(errCtx.body).toBe('sync-boom');

    const managedCompiled = compileApp(unsafeApp as never, { runnerManagedErrors: true });
    await expect(managedCompiled.dispatch!(makeTrackableCtx('GET', '/throw-sync'))).rejects.toThrow(
      'sync-boom'
    );

    const noMatcherApp = createApp({ env: 'production' });
    let mwOnlyRuns = 0;
    const bodySkipMw: Middleware = async (_ctx, next) => {
      mwOnlyRuns++;
      await next();
    };
    (bodySkipMw as unknown as Record<symbol, boolean>)[SKIP_ON_BODYLESS] = true;
    noMatcherApp.use(bodySkipMw);
    noMatcherApp.use((ctx) => {
      ctx.status = 200;
      ctx.body = 'mw-only';
    });
    await noMatcherApp.ready();
    const noMatcherCompiled = noMatcherApp.compile();
    const nmGet = makeTrackableCtx('GET', '/anything');
    await noMatcherCompiled.dispatch!(nmGet);
    expect(nmGet.body).toBe('mw-only');
    expect(mwOnlyRuns).toBe(0);
    const nmPost = makeTrackableCtx('POST', '/anything');
    await noMatcherCompiled.dispatch!(nmPost);
    expect(nmPost.body).toBe('mw-only');
    expect(mwOnlyRuns).toBe(1);

    const legacyMatcherRouter = createDispatchRouterDouble([
      {
        id: 2,
        method: 'GET',
        pattern: '/legacy/:id',
        handler: (ctx) => {
          ctx.status = 200;
          ctx.body = `legacy:${ctx.params.id}`;
        },
      },
    ]);
    const origCompileMatcher = legacyMatcherRouter.compileMatcher!.bind(legacyMatcherRouter);
    legacyMatcherRouter.compileMatcher = (passedRoutes) => {
      const m = origCompileMatcher(passedRoutes);
      return { match: m.match, findAllowed: m.findAllowed };
    };
    const legacyApp = createApp({ env: 'production', router: legacyMatcherRouter });
    await legacyApp.ready();
    const legacyHit = makeTrackableCtx('GET', '/legacy/77');
    await legacyApp.compile().dispatch!(legacyHit);
    expect(legacyHit.body).toBe('legacy:77');
    const legacyMiss = makeTrackableCtx('GET', '/nope');
    await legacyApp.compile().dispatch!(legacyMiss);
    expect(legacyMiss.status).toBe(404);

    const mainG = createDispatchRouterDouble([]);
    const pubG = createDispatchRouterDouble([
      {
        id: 2,
        method: 'GET',
        pattern: '/u/:id',
        handler: (ctx) => {
          ctx.body = `u:${ctx.params.id}`;
        },
      },
    ]);
    const admG = createDispatchRouterDouble([
      {
        id: 3,
        method: 'GET',
        pattern: '/panel',
        staticKey: '/panel',
        handler: (ctx) => {
          ctx.body = 'panel';
        },
      },
    ]);
    const gApp = createApp({ env: 'production', router: mainG });
    gApp.route('/pub', pubG);
    gApp.use(async (_ctx, next) => next());
    gApp.route('/adm', admG);
    await gApp.ready();
    const gCompiled = gApp.compile();

    const pubDyn = makeTrackableCtx('GET', '/pub/u/9');
    await gCompiled.dispatch!(pubDyn);
    expect(pubDyn.body).toBe('u:9');

    const gDot = makeTrackableCtx('GET', '/adm/%2e%2e/x');
    await gCompiled.dispatch!(gDot);
    expect(gDot.status).toBe(400);

    const gMiss = makeTrackableCtx('GET', '/not-anywhere');
    await gCompiled.dispatch!(gMiss);
    expect(gMiss.status).toBe(404);

    for (const failStep of [0, 1, 2, 3]) {
      const s4: Middleware[] = [0, 1, 2, 3].map((idx) => async (_ctx, next) => {
        await next();
        if (idx === failStep) await next();
      });
      await expect(composePipeline(s4, false, false)(makeTrackableCtx('GET', '/'))).rejects.toThrow(
        MULTIPLE_NEXT_MESSAGE
      );
    }

    const deep34: Middleware[] = [];
    for (let i = 0; i < 34; i++) {
      deep34.push(async (_ctx, next) => {
        await next();
        if (i === 32) await next();
      });
    }
    await expect(composePipeline(deep34, false, false)(makeTrackableCtx('GET', '/'))).rejects.toThrow(
      MULTIPLE_NEXT_MESSAGE
    );

    const noRouterApp = createApp({ env: 'production' });
    let mwSeen = 0;
    noRouterApp.use(async (_ctx, next) => {
      mwSeen++;
      await next();
    });
    const standalone = withCompileContract({
      routes: () => async (ctx: Context) => {
        ctx.status = 200;
        ctx.body = { ok: true };
      },
    });
    noRouterApp.route('/', standalone);
    await noRouterApp.ready();
    const fallbackHit = makeTrackableCtx('GET', '/standalone');
    await noRouterApp.compile().dispatch!(fallbackHit);
    expect(mwSeen).toBe(1);
    expect(fallbackHit.status).toBe(200);
    expect(fallbackHit.body).toEqual({ ok: true });

    const ovfCalls: string[] = [];
    const ovfRouter = createDispatchRouterDouble([
      {
        id: DYNAMIC_OVERFLOW_ROUTE_ID,
        method: 'GET',
        pattern: '/ovf/alpha',
        staticKey: '/ovf/alpha',
        handler: (ctx) => {
          ovfCalls.push('alpha');
          ctx.body = 'alpha';
        },
      },
      {
        id: DYNAMIC_OVERFLOW_ROUTE_ID,
        method: 'GET',
        pattern: '/ovf/beta',
        staticKey: '/ovf/beta',
        handler: (ctx) => {
          ovfCalls.push('beta');
          ctx.body = 'beta';
        },
      },
    ]);
    const origMatchRouteId = ovfRouter.compileMatcher;
    ovfRouter.compileMatcher = (passedRoutes) => {
      const m = origMatchRouteId!(passedRoutes);
      return {
        hasUnsafeStaticKey: false,
        forEachStaticKey: m.forEachStaticKey,
        findAllowed: m.findAllowed,
        match: m.match,
        matchRouteId(method, cleanPath, ctx, skipCleanStatic) {
          if (skipCleanStatic && cleanPath === cleanPath.toLowerCase()) {
            return -1;
          }
          return m.matchRouteId!(method, cleanPath, ctx, skipCleanStatic);
        },
      };
    };
    const ovfApp = createApp({ env: 'production', router: ovfRouter });
    await ovfApp.ready();
    const ovfCompiled = ovfApp.compile();

    const alphaCtx = makeTrackableCtx('GET', '/ovf/alpha');
    await ovfCompiled.dispatch!(alphaCtx);
    expect(alphaCtx.status).toBe(200);
    expect(alphaCtx.body).toBe('alpha');

    const betaCtx = makeTrackableCtx('GET', '/ovf/beta');
    await ovfCompiled.dispatch!(betaCtx);
    expect(betaCtx.status).toBe(200);
    expect(betaCtx.body).toBe('beta');

    const execAlphaCtx = makeTrackableCtx('GET', '/ovf/alpha');
    await ovfCompiled.executeRoute(ovfCompiled.ir.routes[0]!, execAlphaCtx);
    expect(execAlphaCtx.body).toBe('alpha');
    expect(ovfCalls).toEqual(['alpha', 'beta', 'alpha']);
  });

  it('seals entry i=0 ctx.next() and stashed next0() across sync, async, and throwing short-circuits', async () => {
    for (const len of [1, 2, 3, 4, 6]) {
      for (const mode of ['sync', 'sync-throw', 'async', 'async-throw'] as const) {
        let downstreamCalls = 0;
        let stashedNext0: (() => Promise<void>) | undefined;
        const entryMw: Middleware =
          mode === 'sync'
            ? (_ctx, next) => {
                stashedNext0 = next;
                return RESOLVED_PROMISE;
              }
            : mode === 'sync-throw'
              ? (_ctx, next) => {
                  stashedNext0 = next;
                  throw new Error('entry-boom');
                }
              : mode === 'async'
                ? async (_ctx, next) => {
                    stashedNext0 = next;
                    await Promise.resolve();
                  }
                : async (_ctx, next) => {
                    stashedNext0 = next;
                    await Promise.resolve();
                    throw new Error('entry-boom');
                  };
        const mws: Middleware[] = [entryMw];
        for (let i = 1; i < len; i++) {
          mws.push((ctx) => {
            downstreamCalls++;
            ctx.body = 'reached';
          });
        }
        const terminalLast = len > 1;
        const outerNext = len === 1 ? async () => { downstreamCalls++; } : undefined;
        const runner = composePipeline(mws, false, terminalLast);
        const ctx = makeTrackableCtx('GET', '/seal-entry');

        if (mode === 'sync-throw' || mode === 'async-throw') {
          await expect(runner(ctx, outerNext)).rejects.toThrow('entry-boom');
        } else {
          await runner(ctx, outerNext);
        }

        expect(downstreamCalls).toBe(0);
        await expect(ctx.next()).rejects.toThrow(MULTIPLE_NEXT_MESSAGE);
        await expect(stashedNext0!()).rejects.toThrow(MULTIPLE_NEXT_MESSAGE);
        expect(downstreamCalls).toBe(0);
      }
    }
  });

  it('covers CodeRabbit Phase 0 edge regressions (compileMatcher omission, missing forEachStaticKey, empty bodyless filter, guard+AFTER, outer next sync throw)', async () => {
    const noCompileMatcherRouter: Router = {
      routes: () => async (_ctx: Context, next: () => Promise<void>) => {
        await next();
      },
      compileRoutes: () => [],
    } as unknown as Router;
    expect(() => createApp({ env: 'production', router: noCompileMatcherRouter })).toThrowError(
      expect.objectContaining({ code: 'NR_CORE_UNCOMPILABLE_ROUTER' })
    );

    const partialIdRouter = createDispatchRouterDouble([
      {
        id: 2,
        method: 'GET',
        pattern: '/health',
        staticKey: '/health',
        handler: (ctx) => {
          ctx.status = 200;
          ctx.body = 'partial-health-ok';
        },
      },
    ]);
    const origPartialMatcher = partialIdRouter.compileMatcher!.bind(partialIdRouter);
    let partialLookupSawSkipClean = false;
    partialIdRouter.compileMatcher = (passedRoutes) => {
      const m = origPartialMatcher(passedRoutes);
      return {
        match: m.match,
        matchRouteId: (method, path, ctx, skipCleanStatic) => {
          if (skipCleanStatic === true) {
            partialLookupSawSkipClean = true;
            return -1;
          }
          return m.matchRouteId!(method, path, ctx, skipCleanStatic);
        },
        findAllowed: m.findAllowed,
      };
    };
    const partialApp = createApp({ env: 'production', router: partialIdRouter });
    await partialApp.ready();
    const partialCtx = makeTrackableCtx('GET', '/health');
    await partialApp.compile().dispatch!(partialCtx);
    expect(partialLookupSawSkipClean).toBe(false);
    expect(partialCtx.status).toBe(200);
    expect(partialCtx.body).toBe('partial-health-ok');

    const routerlessOnlySkipApp = createApp({ env: 'production' });
    let skippedRuns = 0;
    const onlyBodySkip: Middleware = async (ctx, next) => {
      skippedRuns++;
      ctx.body = 'bodyless-should-skip-this';
      await next();
    };
    (onlyBodySkip as unknown as Record<symbol, boolean>)[SKIP_ON_BODYLESS] = true;
    routerlessOnlySkipApp.use(onlyBodySkip);
    await routerlessOnlySkipApp.ready();
    const compiledOnlySkip = routerlessOnlySkipApp.compile();
    const skipGet = makeTrackableCtx('GET', '/empty-bodyless');
    await compiledOnlySkip.dispatch!(skipGet);
    expect(skippedRuns).toBe(0);
    expect(skipGet.body).toBeUndefined();
    const skipPost = makeTrackableCtx('POST', '/empty-bodyless');
    await compiledOnlySkip.dispatch!(skipPost);
    expect(skippedRuns).toBe(1);
    expect(skipPost.body).toBe('bodyless-should-skip-this');

    const events: string[] = [];
    const guardMw: Middleware = (ctx) => {
      events.push('guard-responded');
      ctx.body = 'blocked';
      (ctx as { responded: boolean }).responded = true;
    };
    (guardMw as unknown as Record<symbol, number>)[STAGE_KIND] = StageKind.GUARD;
    const afterMw: Middleware = () => {
      events.push('after-ran');
    };
    (afterMw as unknown as Record<symbol, number>)[STAGE_KIND] = StageKind.AFTER;
    const handlerExec = compileSlotWithPrefix(
      [
        { kind: StageKind.GUARD, name: 'guard', fn: guardMw },
        { kind: StageKind.AFTER, name: 'after', fn: afterMw },
      ],
      async () => {
        events.push('handler-should-not-run');
      },
      false
    );
    await handlerExec(makeTrackableCtx('GET', '/guard-after'));
    expect(events).toEqual(['guard-responded', 'after-ran']);

    const onionEvents: string[] = [];
    const respondedBeforeMw: Middleware = async (ctx, next) => {
      onionEvents.push('responded-before');
      ctx.body = 'early';
      (ctx as { responded: boolean }).responded = true;
      await next();
    };
    const onionWithAfter: Middleware = async (_ctx, next) => {
      onionEvents.push('onion-before');
      await next();
      onionEvents.push('onion-after');
    };
    (onionWithAfter as unknown as Record<symbol, number>)[STAGE_KIND] = StageKind.ONION;
    const tailAfterMw: Middleware = () => {
      onionEvents.push('tail-after');
    };
    (tailAfterMw as unknown as Record<symbol, number>)[STAGE_KIND] = StageKind.AFTER;
    const onionAfterExec = compileSlotWithPrefix(
      [
        { kind: StageKind.ONION, name: 'before', fn: respondedBeforeMw },
        { kind: StageKind.ONION, name: 'onion', fn: onionWithAfter },
        { kind: StageKind.AFTER, name: 'after', fn: tailAfterMw },
      ],
      async () => {
        onionEvents.push('handler-should-not-run');
      },
      false
    );
    await onionAfterExec(makeTrackableCtx('GET', '/onion-after'));
    expect(onionEvents).toEqual(['responded-before', 'onion-before', 'tail-after', 'onion-after']);

    const mountedEvents: string[] = [];
    let allowMountedPublic = false;
    const mountedMain = createDispatchRouterDouble([]);
    const mountedChild = createDispatchRouterDouble([
      {
        id: 2,
        method: 'GET',
        pattern: '/hello',
        handler: (ctx) => {
          mountedEvents.push('mounted-handler');
          ctx.body = 'hello';
        },
      },
    ]);
    const mountedGuardMw: Middleware = (ctx) => {
      if (allowMountedPublic) {
        mountedEvents.push('mounted-guard-pass');
        return;
      }
      mountedEvents.push('mounted-guard');
      ctx.body = 'stopped';
      (ctx as { responded: boolean }).responded = true;
    };
    (mountedGuardMw as unknown as Record<symbol, number>)[STAGE_KIND] = StageKind.GUARD;
    const mountedAfterMw: Middleware = () => {
      mountedEvents.push('mounted-after');
    };
    (mountedAfterMw as unknown as Record<symbol, number>)[STAGE_KIND] = StageKind.AFTER;
    const mountedAfterApp = createApp({ env: 'production', router: mountedMain });
    mountedAfterApp.use(mountedGuardMw);
    mountedAfterApp.route('/pub', mountedChild);
    mountedAfterApp.use(mountedAfterMw);
    await mountedAfterApp.ready();
    const mountedCompiled = mountedAfterApp.compile();
    await mountedCompiled.dispatch!(makeTrackableCtx('GET', '/pub/hello'));
    expect(mountedEvents).toEqual(['mounted-guard', 'mounted-after']);

    mountedEvents.length = 0;
    allowMountedPublic = true;
    const allowedMountedCtx = makeTrackableCtx('GET', '/pub/hello');
    await mountedCompiled.dispatch!(allowedMountedCtx);
    expect(mountedEvents).toEqual(['mounted-guard-pass', 'mounted-handler']);
    expect(allowedMountedCtx.body).toBe('hello');

    const sameSegEvents: string[] = [];
    const sameSegMain = createDispatchRouterDouble([]);
    const sameSegChild = createDispatchRouterDouble([
      {
        id: 2,
        method: 'GET',
        pattern: '/secret',
        handler: (ctx) => {
          sameSegEvents.push('same-seg-handler-leaked');
          ctx.body = 'leaked';
        },
      },
    ]);
    const segGuardRespond: Middleware = (ctx) => {
      sameSegEvents.push('seg0-guard');
      ctx.status = 403;
      ctx.body = 'forbidden';
      (ctx as { responded: boolean }).responded = true;
    };
    (segGuardRespond as unknown as Record<symbol, number>)[STAGE_KIND] = StageKind.GUARD;
    const segAfter: Middleware = () => {
      sameSegEvents.push('seg0-after');
    };
    (segAfter as unknown as Record<symbol, number>)[STAGE_KIND] = StageKind.AFTER;
    const sameSegApp = createApp({ env: 'production', router: sameSegMain });
    sameSegApp.use(segGuardRespond);
    sameSegApp.use(segAfter);
    sameSegApp.route('/sec', sameSegChild);
    await sameSegApp.ready();
    const sameSegCtx = makeTrackableCtx('GET', '/sec/secret');
    await sameSegApp.compile().dispatch!(sameSegCtx);
    expect(sameSegEvents).toEqual(['seg0-guard', 'seg0-after']);
    expect(sameSegCtx.status).toBe(403);
    expect(sameSegCtx.body).toBe('forbidden');

    let structuralRoutesCalls = 0;
    const structuralEvents: string[] = [];
    const structuralAdminRoutes: Array<{
      id: number;
      method: HttpMethod;
      pattern: string;
      mountPrefix?: string;
      handler: RouteHandler;
    }> = [];
    const structuralMain = {
      routes: () => async (ctx: Context, next: () => Promise<void>) => {
        structuralRoutesCalls++;
        const hit = structuralAdminRoutes.find(
          (r) => r.method === ctx.method && r.pattern === ctx.path
        );
        if (hit !== undefined) {
          hit.handler(ctx, next);
          return;
        }
        await next();
      },
      mount(prefix: string | readonly string[], sub: Router) {
        const raw = typeof prefix === 'string' ? prefix : prefix[0]!;
        const norm = raw.endsWith('/') && raw.length > 1 ? raw.slice(0, -1) : raw;
        for (const r of sub.compileRoutes?.() ?? []) {
          structuralAdminRoutes.push({
            id: r.id,
            method: r.method,
            pattern: `${norm}${r.pattern === '/' ? '' : r.pattern}`,
            mountPrefix: norm,
            handler: r.handler,
          });
        }
      },
      compileRoutes: (): CompiledRouteIR[] =>
        structuralAdminRoutes.map((r) => ({
          id: r.id,
          method: r.method,
          pattern: r.pattern,
          ...(r.mountPrefix !== undefined ? { mountPrefix: r.mountPrefix } : {}),
          staticSegments: [],
          params: [],
          isWildcard: false,
          allowHeader: r.method,
          caps: 0,
          executionTier: 'tier1-direct' as const,
          stages: [{ kind: StageKind.HANDLER, name: 'handler', fn: r.handler as Middleware }],
          handler: r.handler,
          autoHead: false,
        })),
      compileMatcher: (compiled: readonly CompiledRouteIR[] = []): CompiledMatcher => ({
        hasUnsafeStaticKey: false,
        match(method: HttpMethod, path: string) {
          const hit = compiled.find((r) => r.method === method && r.pattern === path);
          return hit !== undefined ? { route: hit, params: {} } : null;
        },
        findAllowed: () => ({ allowed: [], allowHeader: '' }),
      }),
    } as unknown as Router;
    const structuralSub = {
      compileRoutes: (): CompiledRouteIR[] => [
        {
          id: 2,
          method: 'GET',
          pattern: '/panel',
          staticSegments: ['panel'],
          params: [],
          isWildcard: false,
          allowHeader: 'GET',
          caps: 0,
          executionTier: 'tier1-direct' as const,
          stages: [
            {
              kind: StageKind.HANDLER,
              name: 'panel',
              fn: ((ctx: Context) => {
                structuralEvents.push('panel-handler');
                ctx.status = 200;
                ctx.body = 'panel-ok';
              }) as Middleware,
            },
          ],
          handler: (ctx: Context) => {
            structuralEvents.push('panel-handler');
            ctx.status = 200;
            ctx.body = 'panel-ok';
          },
          autoHead: false,
        },
      ],
      compileMatcher: (): CompiledMatcher => ({
        hasUnsafeStaticKey: false,
        match: () => null,
        findAllowed: () => ({ allowed: [], allowHeader: '' }),
      }),
      routes: () => async (_ctx: Context, next: () => Promise<void>) => next(),
    } as unknown as Router;
    const structuralApp = createApp({ env: 'production', router: structuralMain });
    structuralApp.use(async (_ctx, next) => {
      structuralEvents.push('pre-mw');
      await next();
    });
    structuralApp.use(async (ctx, next) => {
      if (ctx.get('authorization') !== 'Bearer admin') {
        ctx.status = 401;
        ctx.body = 'denied';
        return;
      }
      await next();
    });
    structuralApp.route('/admin', structuralSub);
    await structuralApp.ready();
    const compiledStructural = structuralApp.compile();

    const deniedStructCtx = makeTrackableCtx('GET', '/admin/panel');
    await compiledStructural.dispatch!(deniedStructCtx);
    expect(deniedStructCtx.status).toBe(401);
    expect(deniedStructCtx.body).toBe('denied');
    expect(structuralEvents).toEqual(['pre-mw']);

    structuralEvents.length = 0;
    structuralRoutesCalls = 0;
    const allowedStructCtx = makeTrackableCtx('GET', '/admin/panel', {
      authorization: 'Bearer admin',
    });
    await compiledStructural.dispatch!(allowedStructCtx);
    expect(allowedStructCtx.status).toBe(200);
    expect(allowedStructCtx.body).toBe('panel-ok');
    expect(structuralEvents).toEqual(['pre-mw', 'panel-handler']);
    expect(structuralRoutesCalls).toBe(0);

    structuralEvents.length = 0;
    structuralRoutesCalls = 0;
    const directRoute = compiledStructural.ir.routes[0]!;
    const directExecCtx = makeTrackableCtx('GET', '/admin/panel', {
      authorization: 'Bearer admin',
    });
    await compiledStructural.executeRoute(directRoute, directExecCtx);
    expect(directExecCtx.status).toBe(200);
    expect(directExecCtx.body).toBe('panel-ok');
    expect(structuralEvents).toEqual(['pre-mw', 'panel-handler']);
    expect(structuralRoutesCalls).toBe(0);

    const fourRunner = createFourMiddlewareRunner(
      (_ctx, next) => next(),
      (_ctx, next) => next(),
      (_ctx, next) => next(),
      async (_ctx, next) => {
        await next().catch((err: unknown) => {
          expect((err as Error).message).toBe('outer-sync-boom');
        });
      },
      false,
      false
    );
    await expect(
      fourRunner(makeTrackableCtx('GET', '/outer-throw'), () => {
        throw new Error('outer-sync-boom');
      })
    ).resolves.toBeUndefined();

    const directStagesEvents: string[] = [];
    const directGuardRespond: Middleware = (ctx) => {
      directStagesEvents.push('direct-guard');
      ctx.status = 403;
      ctx.body = 'denied';
      (ctx as { responded: boolean }).responded = true;
    };
    (directGuardRespond as unknown as Record<symbol, number>)[STAGE_KIND] = StageKind.GUARD;
    const directAfterSync: Middleware = () => {
      directStagesEvents.push('direct-after-sync');
    };
    (directAfterSync as unknown as Record<symbol, number>)[STAGE_KIND] = StageKind.AFTER;
    const directAsyncPrefix: Middleware = async () => {
      directStagesEvents.push('direct-before-async');
      await Promise.resolve();
    };
    (directAsyncPrefix as unknown as Record<symbol, number>)[STAGE_KIND] = StageKind.BEFORE;

    const syncDirectAfterExec = compileSlotWithPrefix(
      [
        { kind: StageKind.GUARD, name: 'g', fn: directGuardRespond },
        { kind: StageKind.AFTER, name: 'a', fn: directAfterSync },
      ],
      async () => {
        directStagesEvents.push('handler-skipped');
      },
      false
    );
    await syncDirectAfterExec(makeTrackableCtx('GET', '/direct-after'));
    expect(directStagesEvents).toEqual(['direct-guard', 'direct-after-sync']);

    directStagesEvents.length = 0;
    const asyncDirectAfterExec = compileSlotWithPrefix(
      [
        { kind: StageKind.BEFORE, name: 'b', fn: directAsyncPrefix },
        { kind: StageKind.GUARD, name: 'g', fn: directGuardRespond },
        { kind: StageKind.AFTER, name: 'a', fn: directAfterSync },
      ],
      async () => {
        directStagesEvents.push('handler-skipped');
      },
      false
    );
    await asyncDirectAfterExec(makeTrackableCtx('GET', '/direct-async-after'));
    expect(directStagesEvents).toEqual([
      'direct-before-async',
      'direct-guard',
      'direct-after-sync',
    ]);

    let matchOnlySpyCount = 0;
    let observedStripPath = '';
    let observedOriginalPath = '';
    const matchOnlyRouter = {
      mount: () => matchOnlyRouter,
      compileRoutes: (): CompiledRouteIR[] => [
        {
          id: 2,
          method: 'GET',
          pattern: '/api/users',
          mountPrefix: '/api',
          staticSegments: ['api', 'users'],
          params: [],
          isWildcard: false,
          allowHeader: 'GET',
          caps: 0,
          executionTier: 'tier1-direct' as const,
          stages: [
            {
              kind: StageKind.HANDLER,
              name: 'users',
              fn: ((ctx: Context) => {
                observedStripPath = ctx.path;
                observedOriginalPath = ctx.originalPath ?? '';
                ctx.status = 200;
                ctx.body = 'users-ok';
              }) as Middleware,
            },
          ],
          handler: (ctx: Context) => {
            observedStripPath = ctx.path;
            observedOriginalPath = ctx.originalPath ?? '';
            ctx.status = 200;
            ctx.body = 'users-ok';
          },
          autoHead: false,
        },
      ],
      compileMatcher: (compiled: readonly CompiledRouteIR[]): CompiledMatcher => ({
        hasUnsafeStaticKey: true,
        match(method: HttpMethod, path: string) {
          matchOnlySpyCount++;
          const hit = compiled.find((r) => r.method === method && r.pattern === path);
          return hit !== undefined ? { route: hit, params: {} } : null;
        },
        findAllowed: () => ({ allowed: [], allowHeader: '' }),
      }),
      routes: () => async (_ctx: Context, next: () => Promise<void>) => next(),
    } as unknown as Router;
    const matchOnlyApp = createApp({ env: 'production', router: matchOnlyRouter });
    matchOnlyApp.route('/api', withCompileContract({ routes: () => async (_c: Context, n: () => Promise<void>) => n() }) as unknown as Router);
    await matchOnlyApp.ready();
    const matchOnlyCompiled = matchOnlyApp.compile();

    const slashCaseCtx = makeTrackableCtx('GET', '//api//users');
    await matchOnlyCompiled.dispatch!(slashCaseCtx);
    expect(slashCaseCtx.status).toBe(200);
    expect(observedStripPath).toBe('/users');
    expect(observedOriginalPath).toBe('//api//users');
    expect(matchOnlySpyCount).toBe(1);

    const dotCtx = makeTrackableCtx('GET', '/api/../secret');
    await matchOnlyCompiled.dispatch!(dotCtx);
    expect(dotCtx.status).toBe(400);

    const throwHandler: Middleware = () => {
      throw new Error('sync-root-boom');
    };
    const throwRoute: CompiledRouteIR = {
      id: 2,
      method: 'GET',
      pattern: '/',
      staticSegments: [],
      params: [],
      isWildcard: false,
      allowHeader: 'GET',
      caps: 0,
      executionTier: 'tier1-direct',
      stages: [{ kind: StageKind.HANDLER, name: 'throwHandler', fn: throwHandler }],
      handler: throwHandler,
      autoHead: false,
    };
    const syncThrowRouter = {
      compileRoutes: () => [throwRoute],
      compileMatcher: (): CompiledMatcher => ({
        hasUnsafeStaticKey: false,
        match: (m, p) => (m === 'GET' && p === '/' ? { route: throwRoute, params: {} } : null),
        findAllowed: () => ({ allowed: ['GET'], allowHeader: 'GET' }),
      }),
      routes: () => throwHandler,
    } as unknown as Router;
    const runnerErrApp = createApp({ env: 'production', router: syncThrowRouter });
    let appErrHandlerRan = 0;
    runnerErrApp.setErrorHandler((err, ctx) => {
      appErrHandlerRan++;
      ctx.status = 502;
      ctx.body = err.message;
      (ctx as { responded: boolean }).responded = true;
    });
    await runnerErrApp.ready();
    await expect(runnerErrApp.compileRunnerCallback()(makeTrackableCtx('GET', '/'))).rejects.toThrow(
      'sync-root-boom'
    );
    expect(appErrHandlerRan).toBe(0);
    const unmanagedCtx = makeTrackableCtx('GET', '/');
    await expect(runnerErrApp.callback()(unmanagedCtx)).resolves.toBeUndefined();
    expect(appErrHandlerRan).toBe(1);
    expect(unmanagedCtx.status).toBe(502);
  });

  it('property: stage continuation preserves AFTER, ONION symmetry, and handler suppression across arbitrary GUARD/ONION/AFTER sequences', async () => {
    type StageOp = 'guard-pass' | 'guard-respond' | 'onion' | 'after';
    await fc.assert(
      fc.asyncProperty(
        fc.array(fc.constantFrom<StageOp>('guard-pass', 'guard-respond', 'onion', 'after'), {
          minLength: 1,
          maxLength: 6,
        }),
        fc.boolean(),
        fc.integer({ min: 0, max: 6 }),
        async (ops, hasMountGuard, rawSplit) => {
          const splitAt = hasMountGuard ? rawSplit % (ops.length + 1) : ops.length;
          const hasAfterAtOrAfter = (idx: number): boolean =>
            ops.slice(idx).some((o) => o === 'after');

          const oracleTrace: string[] = [];
          const simulateFrom = (i: number, responded: boolean): boolean => {
            if (hasMountGuard && i === splitAt) {
              if (responded) {
                if (!hasAfterAtOrAfter(splitAt)) return responded;
              } else {
                oracleTrace.push('handler');
                return true;
              }
            }
            if (i >= ops.length) {
              if (!hasMountGuard && !responded) {
                oracleTrace.push('handler');
                return true;
              }
              return responded;
            }
            const op = ops[i]!;
            if (op === 'onion') {
              oracleTrace.push(`onion-in:${i}`);
              const nextResponded = simulateFrom(i + 1, responded);
              oracleTrace.push(`onion-out:${i}`);
              return nextResponded;
            }
            if (op === 'after') {
              oracleTrace.push(`after:${i}`);
              return simulateFrom(i + 1, responded);
            }
            if (responded) {
              if (!hasAfterAtOrAfter(i + 1)) return true;
              return simulateFrom(i + 1, true);
            }
            if (op === 'guard-respond') {
              oracleTrace.push(`guard-respond:${i}`);
              if (!hasAfterAtOrAfter(i + 1)) return true;
              return simulateFrom(i + 1, true);
            }
            oracleTrace.push(`guard-pass:${i}`);
            return simulateFrom(i + 1, false);
          };
          simulateFrom(0, false);

          const actualTrace: string[] = [];
          const makeOpMiddleware = (
            op: StageOp,
            idx: number
          ): { kind: StageIR['kind']; mw: Middleware } => {
            if (op === 'onion') {
              const mw: Middleware = async (_ctx, next) => {
                actualTrace.push(`onion-in:${idx}`);
                await next();
                actualTrace.push(`onion-out:${idx}`);
              };
              (mw as unknown as Record<symbol, number>)[STAGE_KIND] = StageKind.ONION;
              return { kind: StageKind.ONION, mw };
            }
            if (op === 'after') {
              const mw: Middleware = () => {
                actualTrace.push(`after:${idx}`);
              };
              (mw as unknown as Record<symbol, number>)[STAGE_KIND] = StageKind.AFTER;
              return { kind: StageKind.AFTER, mw };
            }
            const mw: Middleware = (ctx) => {
              actualTrace.push(`${op}:${idx}`);
              if (op === 'guard-respond') {
                ctx.body = 'stopped';
                (ctx as { responded: boolean }).responded = true;
              }
            };
            (mw as unknown as Record<symbol, number>)[STAGE_KIND] = StageKind.GUARD;
            return { kind: StageKind.GUARD, mw };
          };

          if (hasMountGuard) {
            const main = createDispatchRouterDouble([]);
            const child = createDispatchRouterDouble([
              {
                id: 2,
                method: 'GET',
                pattern: '/hit',
                mountPrefix: '/p',
                handler: (ctx) => {
                  actualTrace.push('handler');
                  ctx.body = 'ok';
                },
              },
            ]);
            const app = createApp({ env: 'production', router: main });
            for (let i = 0; i < ops.length; i++) {
              if (i === splitAt) app.route('/p', child);
              app.use(makeOpMiddleware(ops[i]!, i).mw);
            }
            if (splitAt === ops.length) app.route('/p', child);
            await app.ready();
            await app.compile().dispatch!(makeTrackableCtx('GET', '/p/hit'));
          } else {
            const stages = ops.map((op, idx) => {
              const { kind, mw } = makeOpMiddleware(op, idx);
              return { kind, name: `s${idx}`, fn: mw };
            });
            const exec = compileSlotWithPrefix(
              stages,
              async (ctx) => {
                actualTrace.push('handler');
                ctx.body = 'ok';
              },
              false
            );
            await exec(makeTrackableCtx('GET', '/unguarded'));
          }

          expect(actualTrace).toEqual(oracleTrace);
        }
      ),
      { numRuns: 300, seed: 20261214 }
    );
  });

  it('resolveMatchOnly queries original collapsed path before lowercase fallback so case-sensitive matchers and param casing stay intact', async () => {
    const calls: string[] = [];
    const caseSensitiveRoute: CompiledRouteIR = {
      id: 2,
      method: 'GET',
      pattern: '/Users/:id',
      staticSegments: ['Users', null],
      params: [{ name: 'id', segmentIndex: 1 }],
      isWildcard: false,
      allowHeader: 'GET',
      caps: 0,
      executionTier: 'tier1-direct',
      stages: [
        {
          kind: StageKind.HANDLER,
          name: 'user',
          fn: ((ctx: Context) => {
            ctx.status = 200;
            ctx.body = { id: ctx.params['id'], path: ctx.path };
          }) as Middleware,
        },
      ],
      handler: (ctx: Context) => {
        ctx.status = 200;
        ctx.body = { id: ctx.params['id'], path: ctx.path };
      },
      autoHead: false,
    };

    const matchOnlyCaseRouter = {
      compileRoutes: (): CompiledRouteIR[] => [caseSensitiveRoute],
      compileMatcher: (): CompiledMatcher => ({
        hasUnsafeStaticKey: false,
        match(method: HttpMethod, path: string) {
          calls.push(path);
          if (method !== 'GET' || !path.startsWith('/Users/')) return null;
          const id = path.slice('/Users/'.length);
          return { route: caseSensitiveRoute, params: { id } };
        },
        findAllowed: () => ({ allowed: ['GET'], allowHeader: 'GET' }),
      }),
      routes: () => async (_ctx: Context, next: () => Promise<void>) => next(),
    } as unknown as Router;

    const app = createApp({ env: 'production', router: matchOnlyCaseRouter });
    await app.ready();
    const compiled = app.compile();

    const hitCtx = makeTrackableCtx('GET', '//Users//Alice');
    await compiled.dispatch!(hitCtx);
    expect(calls[0]).toBe('/Users/Alice');
    expect(hitCtx.status).toBe(200);
    expect(hitCtx.body).toEqual({ id: 'Alice', path: '/Users/Alice' });
  });

  it('resolveMatchOnly does not fall back to lowercase when router is caseSensitive: true (SEC-001)', async () => {
    const adminRoute: CompiledRouteIR = {
      id: 2,
      method: 'GET',
      pattern: '/admin',
      staticSegments: ['admin'],
      params: [],
      isWildcard: false,
      allowHeader: 'GET',
      caps: 0,
      executionTier: 'tier1-direct',
      stages: [
        {
          kind: StageKind.HANDLER,
          name: 'admin',
          fn: ((ctx: Context) => {
            ctx.status = 200;
            ctx.body = 'secret-admin';
          }) as Middleware,
        },
      ],
      handler: (ctx: Context) => {
        ctx.status = 200;
        ctx.body = 'secret-admin';
      },
      autoHead: false,
    };

    const strictCaseRouter = {
      compileRoutes: (): CompiledRouteIR[] => [adminRoute],
      compileMatcher: (): CompiledMatcher => ({
        hasUnsafeStaticKey: false,
        match(method: HttpMethod, path: string) {
          return method === 'GET' && path === '/admin' ? { route: adminRoute, params: {} } : null;
        },
        findAllowed: () => ({ allowed: [], allowHeader: '' }),
      }),
      routes: () => async (_ctx: Context, next: () => Promise<void>) => next(),
      [INSPECT_PROVIDER]: () => ({ data: { caseSensitive: true } }),
    } as unknown as Router;

    const app = createApp({ env: 'production', router: strictCaseRouter });
    await app.ready();
    const compiled = app.compile();

    const upperCtx = makeTrackableCtx('GET', '/ADMIN');
    await compiled.dispatch!(upperCtx);
    expect(upperCtx.status).toBe(404);
    expect(upperCtx.body).not.toBe('secret-admin');

    const exactCtx = makeTrackableCtx('GET', '/admin');
    await compiled.dispatch!(exactCtx);
    expect(exactCtx.status).toBe(200);
    expect(exactCtx.body).toBe('secret-admin');
  });

  it('dispatches interleaved dynamic mounts in one matchRouteId pass, restores context on unowned routes, and fails closed on -2 dot segments', async () => {
    let matchCalls = 0;
    let matchRouteIdCalls = 0;
    let inspectAuthCalls = 0;
    let adminHandlerCalls = 0;
    let overflowHandlerCalls = 0;
    const observedAtAuth: Array<{ path: string; orig: string | undefined; paramKeys: string[] }> = [];

    const makeDynamicRoute = (
      id: number,
      pattern: string,
      mountPrefix: string,
      paramName: string | undefined,
      handler: RouteHandler
    ): CompiledRouteIR => ({
      id,
      method: 'GET',
      pattern,
      mountPrefix,
      staticSegments: pattern.slice(1).split('/').map((s) => (s.startsWith(':') ? null : s)),
      params: paramName !== undefined ? [{ name: paramName, segmentIndex: 2 }] : [],
      isWildcard: false,
      allowHeader: 'GET',
      caps: 0,
      executionTier: 'tier1-direct',
      stages: [{ kind: StageKind.HANDLER, name: 'handler', fn: handler as Middleware }],
      handler,
      autoHead: false,
    });

    const pubRoute = makeDynamicRoute(2, '/public/items/:id', '/public', 'id', (ctx) => {
      ctx.status = 200;
      ctx.body = { kind: 'pub', id: ctx.params['id'], path: ctx.path, orig: ctx.originalPath };
    });
    const adminRoute = makeDynamicRoute(3, '/admin/users/:userId', '/admin', 'userId', (ctx) => {
      adminHandlerCalls++;
      ctx.status = 200;
      ctx.body = { kind: 'admin', userId: ctx.params['userId'], path: ctx.path, orig: ctx.originalPath };
    });
    const adminSecretRoute = makeDynamicRoute(4, '/admin/secret', '/admin', undefined, (ctx) => {
      adminHandlerCalls++;
      ctx.status = 200;
      ctx.body = { kind: 'secret' };
    });
    const pubOverflowRoute = makeDynamicRoute(
      DYNAMIC_OVERFLOW_ROUTE_ID,
      '/public/overflow/:slug',
      '/public',
      'slug',
      (ctx) => {
        overflowHandlerCalls++;
        ctx.status = 200;
        ctx.body = { kind: 'pub-overflow', slug: ctx.params['slug'], path: ctx.path };
      }
    );
    const adminOverflowRoute = makeDynamicRoute(
      DYNAMIC_OVERFLOW_ROUTE_ID,
      '/admin/overflow/:slug',
      '/admin',
      'slug',
      (ctx) => {
        overflowHandlerCalls++;
        ctx.status = 200;
        ctx.body = { kind: 'admin-overflow', slug: ctx.params['slug'], path: ctx.path };
      }
    );

    const allRoutes: CompiledRouteIR[] = [];

    const matchEntry = (
      method: HttpMethod,
      path: string
    ): { route: CompiledRouteIR; params: Record<string, string>; canonicalPath: string } | 'dot' | null => {
      if (path.includes('..') || path.toLowerCase().includes('%2e%2e')) return 'dot';
      if (method !== 'GET') return null;
      const lower = path.toLowerCase();
      for (const candidate of [
        { route: pubRoute, prefix: '/public/items/', param: 'id' },
        { route: adminRoute, prefix: '/admin/users/', param: 'userId' },
        { route: pubOverflowRoute, prefix: '/public/overflow/', param: 'slug' },
        { route: adminOverflowRoute, prefix: '/admin/overflow/', param: 'slug' },
      ]) {
        if (lower.startsWith(candidate.prefix)) {
          return {
            route: candidate.route,
            params: { [candidate.param]: path.slice(candidate.prefix.length) },
            canonicalPath: lower,
          };
        }
      }
      if (lower === '/admin/secret') {
        return { route: adminSecretRoute, params: {}, canonicalPath: lower };
      }
      return null;
    };

    const subWith = (routesSlice: readonly CompiledRouteIR[]) =>
      ({
        compileRoutes: () => routesSlice,
        compileMatcher: (): CompiledMatcher => ({
          hasUnsafeStaticKey: false,
          match: () => null,
          findAllowed: () => ({ allowed: [], allowHeader: '' }),
        }),
        routes: () => async (_ctx: Context, n: () => Promise<void>) => n(),
      }) as unknown as Router;

    const mainRouter = {
      mount(_prefix: string | readonly string[], child: Router) {
        for (const r of child.compileRoutes?.() ?? []) {
          allRoutes.push(r);
        }
        return mainRouter;
      },
      compileRoutes: () => allRoutes,
      compileMatcher: (): CompiledMatcher => ({
        hasUnsafeStaticKey: false,
        matchRouteId(method, cleanPath, ctx) {
          matchRouteIdCalls++;
          const res = matchEntry(method, cleanPath);
          if (res === 'dot') return -2;
          if (res === null) return -1;
          (ctx as { originalPath: string }).originalPath = cleanPath;
          if (ctx.path !== res.canonicalPath) (ctx as { path: string }).path = res.canonicalPath;
          ctx.params = res.params;
          return res.route.id >= 2 ? res.route.id : -3;
        },
        match(method, rawPath) {
          matchCalls++;
          const res = matchEntry(method, rawPath);
          if (res === 'dot' || res === null) return null;
          return { route: res.route, params: res.params };
        },
        findAllowed: () => ({ allowed: [], allowHeader: '' }),
      }),
      routes: () => async (_ctx: Context, n: () => Promise<void>) => n(),
    } as unknown as Router;

    const app = createApp({ env: 'production', router: mainRouter });
    app.route('/public', subWith([pubRoute, pubOverflowRoute]));
    app.use(async (ctx, next) => {
      inspectAuthCalls++;
      observedAtAuth.push({
        path: ctx.path,
        orig: ctx.originalPath,
        paramKeys: Object.keys(ctx.params),
      });
      await next();
    });
    app.route('/admin', subWith([adminRoute, adminSecretRoute, adminOverflowRoute]));
    await app.ready();

    const compiled = app.compile();

    matchCalls = 0;
    matchRouteIdCalls = 0;
    const pubCtx = makeTrackableCtx('GET', '/public/items/42');
    await compiled.dispatch!(pubCtx);
    expect(pubCtx.status).toBe(200);
    expect(pubCtx.body).toEqual({ kind: 'pub', id: '42', path: '/items/42', orig: '/public/items/42' });
    expect(matchCalls).toBe(0);
    expect(matchRouteIdCalls).toBe(1);

    matchCalls = 0;
    matchRouteIdCalls = 0;
    const adminCtx = makeTrackableCtx('GET', '/ADMIN/Users/Alice');
    await compiled.dispatch!(adminCtx);
    expect(adminCtx.status).toBe(200);
    expect(adminCtx.body).toEqual({
      kind: 'admin',
      userId: 'Alice',
      path: '/users/alice',
      orig: '/ADMIN/Users/Alice',
    });
    expect(matchCalls).toBe(0);
    expect(observedAtAuth[0]).toEqual({
      path: '/ADMIN/Users/Alice',
      orig: '/ADMIN/Users/Alice',
      paramKeys: [],
    });

    inspectAuthCalls = 0;
    adminHandlerCalls = 0;
    for (const badPath of ['/public/../admin/secret', '/public/%2e%2e/admin/secret']) {
      const dotCtx = makeTrackableCtx('GET', badPath);
      await compiled.dispatch!(dotCtx);
      expect(dotCtx.status).toBe(400);
      expect(inspectAuthCalls).toBe(0);
      expect(adminHandlerCalls).toBe(0);
    }

    overflowHandlerCalls = 0;
    const pubOvCtx = makeTrackableCtx('GET', '/public/overflow/itemA');
    await compiled.dispatch!(pubOvCtx);
    expect(pubOvCtx.status).toBe(200);
    expect(pubOvCtx.body).toEqual({ kind: 'pub-overflow', slug: 'itemA', path: '/overflow/itema' });
    expect(inspectAuthCalls).toBe(0);

    const adminOvCtx = makeTrackableCtx('GET', '/ADMIN/Overflow/SecretX');
    await compiled.dispatch!(adminOvCtx);
    expect(adminOvCtx.status).toBe(200);
    expect(adminOvCtx.body).toEqual({
      kind: 'admin-overflow',
      slug: 'SecretX',
      path: '/overflow/secretx',
    });
    expect(inspectAuthCalls).toBe(1);
    expect(overflowHandlerCalls).toBe(2);
    expect(observedAtAuth[1]).toEqual({
      path: '/ADMIN/Overflow/SecretX',
      orig: '/ADMIN/Overflow/SecretX',
      paramKeys: [],
    });

    const concurrent = await Promise.all(
      Array.from({ length: 50 }, async (_, idx) => {
        const isPub = idx % 2 === 0;
        const reqPath = isPub ? `/Public/Items/P${idx}` : `/ADMIN/Users/U${idx}`;
        const ctx = makeTrackableCtx('GET', reqPath);
        await new Promise((r) => setTimeout(r, (50 - idx) % 7));
        await compiled.dispatch!(ctx);
        return { isPub, idx, status: ctx.status, body: ctx.body };
      })
    );
    for (const item of concurrent) {
      expect(item.status).toBe(200);
      if (item.isPub) {
        expect(item.body).toEqual({
          kind: 'pub',
          id: `P${item.idx}`,
          path: `/items/p${item.idx}`,
          orig: `/Public/Items/P${item.idx}`,
        });
      } else {
        expect(item.body).toEqual({
          kind: 'admin',
          userId: `U${item.idx}`,
          path: `/users/u${item.idx}`,
          orig: `/ADMIN/Users/U${item.idx}`,
        });
      }
    }
  });

  it('marks directHandlerOnly accurately and preserves static GET/POST/PUT parity across mod-32 length collisions', async () => {
    const mw: Middleware = (_ctx, next) => next();
    const longStatic40 = '/' + 's'.repeat(39);
    const makeStaticIr = (
      id: number,
      method: HttpMethod,
      pattern: string,
      opts: { mw?: boolean; mountPrefix?: string; handler?: RouteHandler } = {}
    ): CompiledRouteIR => {
      const h: RouteHandler =
        opts.handler ??
        ((ctx) => {
          ctx.status = 200;
          ctx.body = { method, pattern, len: pattern.length };
        });
      const stages: StageIR[] = opts.mw
        ? [
            { kind: StageKind.ONION, name: 'mw', fn: mw },
            { kind: StageKind.HANDLER, name: 'handler', fn: h },
          ]
        : [{ kind: StageKind.HANDLER, name: 'handler', fn: h }];
      return {
        id,
        method,
        pattern,
        ...(opts.mountPrefix !== undefined ? { mountPrefix: opts.mountPrefix } : {}),
        staticSegments: pattern === '/' ? [] : pattern.slice(1).split('/'),
        params: [],
        isWildcard: false,
        allowHeader: method,
        caps: opts.mw ? RouteCaps.HAS_ONION_WRAPPER : RouteCaps.NONE,
        executionTier: opts.mw ? 'tier1-onion' : 'tier1-direct',
        stages,
        handler: h,
        autoHead: false,
      };
    };

    const routes: CompiledRouteIR[] = [
      makeStaticIr(2, 'GET', '/'),
      makeStaticIr(3, 'GET', '/static/bench.txt'),
      makeStaticIr(4, 'GET', longStatic40),
      makeStaticIr(5, 'POST', '/items/create'),
      makeStaticIr(6, 'PUT', '/items/replace'),
      makeStaticIr(7, 'GET', '/api/v1/tenants/:tenantId/orders/:orderId', { mw: true }),
      makeStaticIr(8, 'GET', '/sub/ping', { mountPrefix: '/sub' }),
    ];

    const dynFallbackRoute: CompiledRouteIR = {
      id: 9,
      method: 'GET',
      pattern: '/wrap/:slug',
      staticSegments: ['wrap', null],
      params: [{ name: 'slug', segmentIndex: 1 }],
      isWildcard: false,
      allowHeader: 'GET',
      caps: RouteCaps.NEEDS_PARAMS,
      executionTier: 'tier1-direct',
      stages: [
        {
          kind: StageKind.HANDLER,
          name: 'handler',
          fn: (ctx) => {
            ctx.status = 200;
            ctx.body = { wrap: ctx.params['slug'] };
          },
        },
      ],
      handler: (ctx) => {
        ctx.status = 200;
        ctx.body = { wrap: ctx.params['slug'] };
      },
      autoHead: false,
    };
    routes.push(dynFallbackRoute);

    const staticEntries: Array<[HttpMethod, string, number]> = [
      ['GET', '/', 2],
      ['GET', '/static/bench.txt', 3],
      ['GET', longStatic40, 4],
      ['POST', '/items/create', 5],
      ['PUT', '/items/replace', 6],
      ['GET', '/sub/ping', 8],
    ];

    const router = {
      compileRoutes: () => routes,
      routes: () => async (_ctx: Context, next: () => Promise<void>) => next(),
      compileMatcher: (): CompiledMatcher => ({
        hasUnsafeStaticKey: false,
        forEachStaticKey(cb) {
          for (const [m, k, id] of staticEntries) cb(m, k, id);
        },
        matchRouteId(method, cleanPath, ctx, skipCleanStatic) {
          if (!skipCleanStatic) {
            for (const [m, k, id] of staticEntries) {
              if (m === method && k === cleanPath) return id;
            }
          }
          if (method === 'GET' && cleanPath.startsWith('/api/v1/tenants/')) {
            ctx.params = { tenantId: 't1', orderId: 'o99' };
            return 7;
          }
          if (method === 'GET' && cleanPath.startsWith('/wrap/')) {
            ctx.params = { slug: cleanPath.slice('/wrap/'.length) };
            return 9;
          }
          return -1;
        },
        match() {
          return null;
        },
        findAllowed: () => ({ allowed: [], allowHeader: '' }),
      }),
    } as unknown as Router;

    const app = createApp({ router });
    await app.ready();
    const compiled = app.compile();

    expect(compiled.slotsById?.[2]?.directHandlerOnly).toBe(true);
    expect(compiled.slotsById?.[3]?.directHandlerOnly).toBe(true);
    expect(compiled.slotsById?.[4]?.directHandlerOnly).toBe(true);
    expect(compiled.slotsById?.[5]?.directHandlerOnly).toBe(true);
    expect(compiled.slotsById?.[6]?.directHandlerOnly).toBe(true);
    expect(compiled.slotsById?.[7]?.directHandlerOnly).toBeUndefined();
    expect(compiled.slotsById?.[8]?.directHandlerOnly).toBeUndefined();

    const hit40 = createMockContext({ method: 'GET', path: longStatic40 });
    await compiled.dispatch!(hit40);
    expect(hit40.status).toBe(200);
    expect(hit40.body).toEqual({ method: 'GET', pattern: longStatic40, len: 40 });

    const len8Col = createMockContext({ method: 'GET', path: '/wrap/ab' });
    await compiled.dispatch!(len8Col);
    expect(len8Col.status).toBe(200);
    expect(len8Col.body).toEqual({ wrap: 'ab' });

    const miss17 = createMockContext({ method: 'GET', path: '/static/other.tx' });
    await compiled.dispatch!(miss17);
    expect(miss17.status).toBe(404);

    const dyn29 = createMockContext({ method: 'GET', path: '/api/v1/tenants/t1/orders/o99' });
    await compiled.dispatch!(dyn29);
    expect(dyn29.status).toBe(200);

    const postHit = createMockContext({ method: 'POST', path: '/items/create' });
    await compiled.dispatch!(postHit);
    expect(postHit.status).toBe(200);

    const putHit = createMockContext({ method: 'PUT', path: '/items/replace' });
    await compiled.dispatch!(putHit);
    expect(putHit.status).toBe(200);
  });
});
