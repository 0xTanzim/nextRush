import { appFetch } from './_shared/test-fetch';
import { StageKind } from '@nextrush/stage-meta';
import type {
  CompiledMatcher,
  CompiledRouteIR,
  Context,
  HttpMethod,
  Middleware,
  RouteHandler,
} from '@nextrush/types';
import { RESOLVED_PROMISE } from '@nextrush/http-codec/thenable';
import { describe, expect, it } from 'vitest';
import { createApp } from '../application';
import type { Routable } from '../application-types';

interface BakedRouteSpec {
  id: number;
  method: HttpMethod;
  pattern: string;
  handler: RouteHandler;
  mountPrefix?: string;
  mountOrdinal?: number;
}

function createBakedMountRouter(includeOrdinals = true): Routable & {
  _routes: BakedRouteSpec[];
  _ordinal: number;
  get(path: string, handler: RouteHandler): void;
  mount(prefix: string | readonly string[], child: ReturnType<typeof createBakedMountRouter>): void;
  compileRoutes(): readonly CompiledRouteIR[];
  compileMatcher(compiled: readonly CompiledRouteIR[]): CompiledMatcher;
  seal(): unknown;
} {
  let nextId = 2;
  const router = {
    _routes: [] as BakedRouteSpec[],
    _ordinal: 0,
    get(path: string, handler: RouteHandler) {
      const idx = router._routes.findIndex((r) => r.method === 'GET' && r.pattern === path);
      const entry: BakedRouteSpec = {
        id: idx !== -1 ? router._routes[idx]!.id : nextId++,
        method: 'GET',
        pattern: path,
        handler,
      };
      if (idx !== -1) router._routes[idx] = entry;
      else router._routes.push(entry);
    },
    mount(prefix: string | readonly string[], child: ReturnType<typeof createBakedMountRouter>) {
      const prefixes = Array.isArray(prefix) ? prefix : [prefix];
      for (const p of prefixes) {
        const ordinal = router._ordinal++;
        for (const r of child._routes) {
          const fullPattern = p === '/' ? r.pattern : `${p}${r.pattern}`;
          router._routes.push({
            id: nextId++,
            method: r.method,
            pattern: fullPattern,
            handler: r.handler,
            mountPrefix: p,
            ...(includeOrdinals ? { mountOrdinal: ordinal } : {}),
          });
        }
      }
    },
    compileRoutes(): readonly CompiledRouteIR[] {
      return router._routes.map((r) => ({
        id: r.id,
        method: r.method,
        pattern: r.pattern,
        ...(r.mountPrefix !== undefined ? { mountPrefix: r.mountPrefix } : {}),
        ...(r.mountOrdinal !== undefined ? { mountOrdinal: r.mountOrdinal } : {}),
        staticSegments: r.pattern.split('/').filter(Boolean),
        params: [],
        isWildcard: false,
        allowHeader: r.method,
        caps: 0 as CompiledRouteIR['caps'],
        executionTier: 'tier1-direct',
        stages: [
          {
            kind: StageKind.HANDLER,
            name: r.handler.name || 'handler',
            fn: r.handler as unknown as Middleware,
          },
        ],
        handler: r.handler,
        autoHead: false,
      }));
    },
    compileMatcher(compiled: readonly CompiledRouteIR[]): CompiledMatcher {
      return {
        match(method: HttpMethod, path: string) {
          const hit = compiled.find((r) => r.method === method && r.pattern === path);
          return hit !== undefined ? { route: hit, params: {} } : null;
        },
        findAllowed: () => ({ allowed: [], allowHeader: '' }),
      };
    },
    routes(): Middleware {
      return (ctx: Context, next?: () => Promise<void>): Promise<void> => {
        const hit = router._routes.find((r) => r.method === ctx.method && r.pattern === ctx.path);
        if (hit === undefined) {
          return next !== undefined ? next() : RESOLVED_PROMISE;
        }
        const outerPath = ctx.path;
        if (hit.mountPrefix !== undefined && hit.mountPrefix !== '/') {
          (ctx as { path: string }).path = outerPath.slice(hit.mountPrefix.length) || '/';
        }
        const restore = () => {
          (ctx as { path: string }).path = outerPath;
        };
        const out = hit.handler(ctx, () => RESOLVED_PROMISE);
        if (out instanceof Promise) {
          return out.then(restore, (err: unknown) => {
            restore();
            throw err;
          });
        }
        restore();
        return RESOLVED_PROMISE;
      };
    },
    seal() {
      return router;
    },
  };
  return router;
}

function makeCtx(path: string, headers: Record<string, string> = {}): Context & {
  body: unknown;
  status: number;
  responded: boolean;
} {
  const ctx: Record<string, unknown> = {
    method: 'GET',
    path,
    originalPath: path,
    status: 200,
    responded: false,
    body: undefined,
    params: {},
    state: {},
    headers,
    get(name: string) {
      return headers[name.toLowerCase()];
    },
    set() {},
    json(v: unknown) {
      ctx['body'] = v;
      ctx['responded'] = true;
    },
    send(v: unknown) {
      ctx['body'] = v;
      ctx['responded'] = true;
    },
  };
  return ctx as unknown as Context & { body: unknown; status: number; responded: boolean };
}

describe('Phase 0b-1 Security — Interleaved mount isolation and RB-03 ownership', () => {
  it('blocks unauthenticated access to /admin mounted after requireAuth while allowing /public without invoking auth', async () => {
    const main = createBakedMountRouter();
    const pub = createBakedMountRouter();
    const admin = createBakedMountRouter();

    let authCalls = 0;
    let adminHandlerCalls = 0;

    pub.get('/status', (ctx) => {
      ctx.json({ ok: true });
    });
    admin.get('/secret', (ctx) => {
      adminHandlerCalls++;
      ctx.json({ secret: 'classified' });
    });

    const requireAuth: Middleware = async (ctx, next) => {
      authCalls++;
      if (ctx.get('authorization') === 'Bearer valid') {
        await next();
        return;
      }
      ctx.status = 401;
      ctx.json({ error: 'unauthorized' });
    };

    const app = createApp({ router: main as never });
    app.route('/public', pub);
    app.use(requireAuth);
    app.route('/admin', admin);
    await app.ready();

    const compiled = app.compile();
    const pubRoute = compiled.ir.routes.find((r) => r.pattern === '/public/status')!;
    const adminRoute = compiled.ir.routes.find((r) => r.pattern === '/admin/secret')!;

    const unauthAdminCtx = makeCtx('/admin/secret');
    await compiled.executeRoute(adminRoute, unauthAdminCtx);
    expect(unauthAdminCtx.status).toBe(401);
    expect(adminHandlerCalls).toBe(0);
    expect(unauthAdminCtx.body).toEqual({ error: 'unauthorized' });

    const authAdminCtx = makeCtx('/admin/secret', { authorization: 'Bearer valid' });
    await compiled.executeRoute(adminRoute, authAdminCtx);
    expect(authAdminCtx.status).toBe(200);
    expect(adminHandlerCalls).toBe(1);
    expect(authAdminCtx.body).toEqual({ secret: 'classified' });

    const authCallsBeforePublic = authCalls;
    const pubCtx = makeCtx('/public/status');
    await compiled.executeRoute(pubRoute, pubCtx);
    expect(pubCtx.status).toBe(200);
    expect(pubCtx.body).toEqual({ ok: true });
    expect(authCalls).toBe(authCallsBeforePublic);

    const legacyDenied = await appFetch(app, new Request('http://localhost/admin/secret'));
    expect(legacyDenied.status).toBe(401);
    expect(adminHandlerCalls).toBe(1);
  });

  it('preserves RB-03 explicit-empty mount isolation before guarded /admin mount', async () => {
    const main = createBakedMountRouter();
    const emptyRouter = createBakedMountRouter();
    const admin = createBakedMountRouter();

    let adminCalls = 0;
    admin.get('/panel', (ctx) => {
      adminCalls++;
      ctx.json({ panel: true });
    });

    const requireAuth: Middleware = async (ctx, next) => {
      if (ctx.get('authorization') === 'Bearer ok') {
        await next();
        return;
      }
      ctx.status = 401;
      ctx.json({ error: 'unauthorized' });
    };

    const app = createApp({ router: main as never });
    app.route('/empty', emptyRouter);
    app.use(requireAuth);
    app.route('/admin', admin);
    await app.ready();

    const compiled = app.compile();
    const adminRoute = compiled.ir.routes.find((r) => r.pattern === '/admin/panel')!;

    const deniedCtx = makeCtx('/admin/panel');
    await compiled.executeRoute(adminRoute, deniedCtx);
    expect(deniedCtx.status).toBe(401);
    expect(adminCalls).toBe(0);

    const legacyDenied = await appFetch(app, new Request('http://localhost/admin/panel'));
    expect(legacyDenied.status).toBe(401);
    expect(adminCalls).toBe(0);
  });

  it('runs pre-routing ctx.path rewrite middleware before mounted route dispatch', async () => {
    const main = createBakedMountRouter();
    const v2 = createBakedMountRouter();
    const legacyCalls: number[] = [];
    const v2Calls: number[] = [];
    const legacy = createBakedMountRouter();
    legacy.get('/items', (ctx) => {
      legacyCalls.push(1);
      ctx.json({ version: 'legacy', path: ctx.path });
    });
    v2.get('/items', (ctx) => {
      v2Calls.push(1);
      ctx.json({ version: 'v2', path: ctx.path });
    });

    const app = createApp({ router: main as never });
    app.use(async (ctx, next) => {
      if (ctx.path === '/legacy/items') {
        (ctx as { path: string }).path = '/v2/items';
      }
      await next();
    });
    app.route('/legacy', legacy);
    app.route('/v2', v2);
    await app.ready();

    const compiled = app.compile();
    const dispatchCtx = makeCtx('/legacy/items');
    await compiled.dispatch!(dispatchCtx);
    expect(dispatchCtx.status).toBe(200);
    expect(dispatchCtx.body).toEqual({ version: 'v2', path: '/items' });
    expect(v2Calls).toHaveLength(1);
    expect(legacyCalls).toHaveLength(0);

    const fetchRes = await appFetch(app, new Request('http://localhost/legacy/items'));
    expect(fetchRes.status).toBe(200);
    expect(await fetchRes.json()).toEqual({ version: 'v2', path: '/items' });
    expect(v2Calls).toHaveLength(2);
    expect(legacyCalls).toHaveLength(0);
  });

  it('prevents an empty pre-auth root mount on a non-ordinal router from stealing unreserved post-auth /admin routes', async () => {
    const main = createBakedMountRouter(false);
    const emptyRoot = createBakedMountRouter(false);
    const admin = createBakedMountRouter(false);

    let authCalls = 0;
    let adminCalls = 0;
    admin.get('/secret', (ctx) => {
      adminCalls++;
      ctx.json({ secret: 'classified' });
    });

    const requireAuth: Middleware = async (ctx, next) => {
      authCalls++;
      if (ctx.get('authorization') === 'Bearer ok') {
        await next();
        return;
      }
      ctx.status = 401;
      ctx.json({ error: 'unauthorized' });
    };

    const app = createApp({ router: main as never });
    app.route('/', emptyRoot);
    app.use(requireAuth);
    main.mount('/admin', admin);
    await app.ready();

    const fetchDenied = await appFetch(app, new Request('http://localhost/admin/secret'));
    expect(fetchDenied.status).toBe(401);
    expect(authCalls).toBe(1);
    expect(adminCalls).toBe(0);

    const compiled = app.compile();
    const dispatchCtx = makeCtx('/admin/secret');
    await compiled.dispatch!(dispatchCtx);
    expect(dispatchCtx.status).toBe(401);
    expect(authCalls).toBe(2);
    expect(adminCalls).toBe(0);

    const dispatchAllowedCtx = makeCtx('/admin/secret', { authorization: 'Bearer ok' });
    await compiled.dispatch!(dispatchAllowedCtx);
    expect(dispatchAllowedCtx.status).toBe(200);
    expect(adminCalls).toBe(1);
    expect(dispatchAllowedCtx.body).toEqual({ secret: 'classified' });
  });

  it('assigns an explicit HEAD replacement to the later mount after intervening auth (with and without mountOrdinal)', async () => {
    for (const useOrdinals of [true, false]) {
      const routes: {
        id: number;
        method: HttpMethod;
        pattern: string;
        mountPrefix: string;
        mountOrdinal?: number;
        autoHead: boolean;
        handler: RouteHandler;
      }[] = [];
      let ordinalSeq = 0;
      let idSeq = 2;

      const headRouter = {
        mount: (
          prefix: string,
          subRouter: {
            _subRoutes: {
              method: HttpMethod;
              pattern: string;
              handler: (ctx: Context) => void | Promise<void>;
              autoHead?: boolean;
            }[];
          }
        ) => {
          const ordinal = useOrdinals ? ordinalSeq++ : undefined;
          for (const r of subRouter._subRoutes) {
            const fullPattern = `${prefix}${r.pattern}`;
            const existing = routes.find((e) => e.method === r.method && e.pattern === fullPattern);
            if (existing && r.method === 'HEAD' && existing.autoHead) {
              existing.autoHead = false;
              existing.handler = r.handler as RouteHandler;
              if (ordinal !== undefined) existing.mountOrdinal = ordinal;
              existing.mountPrefix = prefix;
            } else {
              routes.push({
                id: idSeq++,
                method: r.method,
                pattern: fullPattern,
                mountPrefix: prefix,
                ...(ordinal !== undefined ? { mountOrdinal: ordinal } : {}),
                autoHead: r.autoHead === true,
                handler: r.handler as RouteHandler,
              });
            }
          }
        },
        compileRoutes: (): CompiledRouteIR[] =>
          routes.map((r) => ({
            id: r.id,
            method: r.method,
            pattern: r.pattern,
            allowHeader: 'GET, HEAD',
            handler: r.handler,
            staticSegments: r.pattern.slice(1).split('/'),
            params: [],
            isWildcard: false,
            mountPrefix: r.mountPrefix,
            ...(r.mountOrdinal !== undefined ? { mountOrdinal: r.mountOrdinal } : {}),
            autoHead: r.autoHead,
            caps: 0,
            executionTier: 'tier1-direct',
            stages: [{ kind: StageKind.HANDLER, name: 'h', fn: r.handler }],
          })),
        compileMatcher: () => ({
          match: (method: HttpMethod, path: string) => {
            const hit = routes.find((r) => r.method === method && r.pattern === path);
            if (!hit) return null;
            return {
              route: {
                id: hit.id,
                method: hit.method,
                pattern: hit.pattern,
                allowHeader: 'GET, HEAD',
                handler: hit.handler,
                staticSegments: hit.pattern.slice(1).split('/'),
                params: [],
                isWildcard: false,
                mountPrefix: hit.mountPrefix,
                ...(hit.mountOrdinal !== undefined ? { mountOrdinal: hit.mountOrdinal } : {}),
                autoHead: hit.autoHead,
                caps: 0,
                executionTier: 'tier1-direct',
                stages: [{ kind: StageKind.HANDLER, name: 'h', fn: hit.handler }],
              },
              params: {},
            };
          },
          findAllowed: () => ({ allowed: [], allowHeader: '' }),
        }),
        routes: () => async (ctx: Context, next: () => Promise<void>) => {
          const hit = routes.find((r) => r.method === ctx.method && r.pattern === ctx.path);
          if (hit) {
            await (hit.handler as (c: Context) => void | Promise<void>)(ctx);
            return;
          }
          await next();
        },
      };

      let explicitHeadCalls = 0;
      const mount1Sub = {
        _subRoutes: [
          {
            method: 'GET' as HttpMethod,
            pattern: '/items',
            handler: (ctx: Context) => ctx.json({ get: true }),
          },
          {
            method: 'HEAD' as HttpMethod,
            pattern: '/items',
            autoHead: true,
            handler: (ctx: Context) => {
              ctx.status = 200;
            },
          },
        ],
        compileRoutes: () => [],
        compileMatcher: () => ({ match: () => null, findAllowed: () => ({ allowed: [], allowHeader: '' }) }),
        routes: () => async (_ctx: Context, next: () => Promise<void>) => next(),
      };
      const mount2Sub = {
        _subRoutes: [
          {
            method: 'HEAD' as HttpMethod,
            pattern: '/items',
            handler: (ctx: Context) => {
              explicitHeadCalls++;
              ctx.status = 204;
            },
          },
        ],
        compileRoutes: () => [],
        compileMatcher: () => ({ match: () => null, findAllowed: () => ({ allowed: [], allowHeader: '' }) }),
        routes: () => async (_ctx: Context, next: () => Promise<void>) => next(),
      };

      const app = createApp({ router: headRouter as never });
      app.route('/v1', mount1Sub as never);
      app.use(async (ctx, next) => {
        if (ctx.get('authorization') === 'Bearer head-ok') {
          await next();
          return;
        }
        ctx.status = 401;
        ctx.json({ error: 'unauthorized' });
      });
      app.route('/v1', mount2Sub as never);
      await app.ready();

      const deniedFetch = await appFetch(app, new Request('http://localhost/v1/items', { method: 'HEAD' }));
      expect(deniedFetch.status).toBe(401);
      expect(explicitHeadCalls).toBe(0);

      const compiled = app.compile();
      const deniedCompiled = makeCtx('/v1/items');
      (deniedCompiled as { method: HttpMethod }).method = 'HEAD';
      await compiled.dispatch!(deniedCompiled);
      expect(deniedCompiled.status).toBe(401);
      expect(explicitHeadCalls).toBe(0);

      const allowedCompiled = makeCtx('/v1/items', { authorization: 'Bearer head-ok' });
      (allowedCompiled as { method: HttpMethod }).method = 'HEAD';
      await compiled.dispatch!(allowedCompiled);
      expect(allowedCompiled.status).toBe(204);
      expect(explicitHeadCalls).toBe(1);
    }

    {
      let adminPanelCalls = 0;
      const preMountedMain = createBakedMountRouter(true);
      const preSub = createBakedMountRouter(true);
      preSub.get('/ping', (ctx) => ctx.json({ pre: true }));
      preMountedMain.mount('/pre', preSub);

      const pubSub = createBakedMountRouter(true);
      pubSub.get('/open', (ctx) => ctx.json({ public: true }));

      const adminSub = createBakedMountRouter(true);
      adminSub.get('/panel', (ctx) => {
        adminPanelCalls++;
        ctx.json({ secret: true });
      });

      const app = createApp({ router: preMountedMain as never });
      app.route('/public', pubSub);
      app.use(async (ctx, next) => {
        if (ctx.get('authorization') === 'Bearer secret') {
          await next();
          return;
        }
        ctx.status = 401;
        ctx.json({ error: 'unauthorized' });
      });
      app.route('/admin', adminSub);
      await app.ready();

      expect((await appFetch(app, new Request('http://localhost/public/open'))).status).toBe(200);
      expect((await appFetch(app, new Request('http://localhost/admin/panel'))).status).toBe(401);
      expect(adminPanelCalls).toBe(0);

      const compiled = app.compile();
      const deniedCompiled = makeCtx('/admin/panel');
      await compiled.dispatch!(deniedCompiled);
      expect(deniedCompiled.status).toBe(401);
      expect(adminPanelCalls).toBe(0);

      const allowedCompiled = makeCtx('/admin/panel', { authorization: 'Bearer secret' });
      await compiled.dispatch!(allowedCompiled);
      expect(allowedCompiled.status).toBe(200);
      expect(adminPanelCalls).toBe(1);
    }

    {
      let guardedPubCalls = 0;
      const entries: CompiledRouteIR[] = [];
      let nextId = 2;
      const inPlaceRouter = {
        mount(prefix: string, sub: { _subRoutes?: CompiledRouteIR[] }) {
          const pfx = prefix.endsWith('/') && prefix.length > 1 ? prefix.slice(0, -1) : prefix;
          for (const subRoute of sub._subRoutes ?? []) {
            const fullPattern = `${pfx}${subRoute.pattern === '/' ? '' : subRoute.pattern}`;
            const existing = entries.find(
              (e) => e.method === subRoute.method && e.pattern === fullPattern
            );
            if (existing !== undefined) {
              const mutable = existing as {
                handler: RouteHandler;
                autoHead: boolean;
                mountPrefix?: string;
                stages: CompiledRouteIR['stages'];
              };
              mutable.handler = subRoute.handler;
              mutable.autoHead = subRoute.autoHead;
              mutable.mountPrefix = pfx;
              mutable.stages = [{ kind: StageKind.HANDLER, name: 'handler', fn: subRoute.handler as Middleware }];
            } else {
              entries.push({
                id: nextId++,
                method: subRoute.method,
                pattern: fullPattern,
                mountPrefix: pfx,
                staticSegments: [],
                params: [],
                isWildcard: false,
                allowHeader: subRoute.method,
                caps: 0,
                executionTier: 'tier1-direct',
                stages: [{ kind: StageKind.HANDLER, name: 'handler', fn: subRoute.handler as Middleware }],
                handler: subRoute.handler,
                autoHead: subRoute.autoHead,
              });
            }
          }
        },
        compileRoutes: (): CompiledRouteIR[] => entries,
        compileMatcher: (compiled: readonly CompiledRouteIR[]): CompiledMatcher => ({
          match(method: HttpMethod, path: string) {
            const hit = compiled.find((r) => r.method === method && r.pattern === path);
            return hit !== undefined ? { route: hit, params: {} } : null;
          },
          findAllowed: () => ({ allowed: [], allowHeader: '' }),
        }),
        routes: () => async (ctx: Context, next: () => Promise<void>) => {
          const hit = entries.find((r) => r.method === ctx.method && r.pattern === ctx.path);
          if (hit === undefined) {
            await next();
            return;
          }
          await hit.handler(ctx, () => Promise.resolve());
        },
      };

      const emptyMatcher = () => ({ match: () => null, findAllowed: () => ({ allowed: [], allowHeader: '' }) });
      const emptyPublic = { _subRoutes: [], compileRoutes: () => [], compileMatcher: emptyMatcher, routes: () => async (_c: Context, n: () => Promise<void>) => n() };
      const guardedPublic = {
        _subRoutes: [
          {
            id: 0,
            method: 'GET' as HttpMethod,
            pattern: '/secret',
            handler: (ctx: Context) => {
              guardedPubCalls++;
              ctx.status = 200;
              ctx.json({ secret: 'pub-guarded' });
            },
            autoHead: false,
          },
        ],
        compileRoutes: () => [],
        compileMatcher: emptyMatcher,
        routes: () => async (_c: Context, n: () => Promise<void>) => n(),
      };
      const headV1First = {
        _subRoutes: [
          {
            id: 0,
            method: 'HEAD' as HttpMethod,
            pattern: '/item',
            handler: (ctx: Context) => {
              ctx.status = 200;
            },
            autoHead: true,
          },
        ],
        compileRoutes: () => [],
        compileMatcher: () => ({ match: () => null, findAllowed: () => ({ allowed: [], allowHeader: '' }) }),
        routes: () => async (_c: Context, n: () => Promise<void>) => n(),
      };
      const headV1Second = {
        _subRoutes: [
          {
            id: 0,
            method: 'HEAD' as HttpMethod,
            pattern: '/item',
            handler: (ctx: Context) => {
              guardedPubCalls++;
              ctx.status = 204;
            },
            autoHead: false,
          },
        ],
        compileRoutes: () => [],
        compileMatcher: () => ({ match: () => null, findAllowed: () => ({ allowed: [], allowHeader: '' }) }),
        routes: () => async (_c: Context, n: () => Promise<void>) => n(),
      };

      const app = createApp({ router: inPlaceRouter as never });
      app.route('/public', emptyPublic as never);
      app.route('/v1', headV1First as never);
      app.use(async (ctx, next) => {
        if (ctx.get('authorization') === 'Bearer ok') {
          await next();
          return;
        }
        ctx.status = 401;
        ctx.json({ error: 'unauthorized' });
      });
      app.route('/public', guardedPublic as never);
      app.route('/v1', headV1Second as never);
      await app.ready();

      const compiled = app.compile();
      const deniedEmptyPrefix = makeCtx('/public/secret');
      await compiled.dispatch!(deniedEmptyPrefix);
      expect(deniedEmptyPrefix.status).toBe(401);
      expect(guardedPubCalls).toBe(0);

      const deniedInPlaceHead = makeCtx('/v1/item');
      (deniedInPlaceHead as { method: HttpMethod }).method = 'HEAD';
      await compiled.dispatch!(deniedInPlaceHead);
      expect(deniedInPlaceHead.status).toBe(401);
      expect(guardedPubCalls).toBe(0);

      const allowedHead = makeCtx('/v1/item', { authorization: 'Bearer ok' });
      (allowedHead as { method: HttpMethod }).method = 'HEAD';
      await compiled.dispatch!(allowedHead);
      expect(allowedHead.status).toBe(204);
      expect(guardedPubCalls).toBe(1);
    }

    {
      let preAdminCalls = 0;
      let postAdminCalls = 0;
      const preRouter = createBakedMountRouter(true);
      preRouter.mount('/api', (() => {
        const s = createBakedMountRouter(true);
        s.get('/pre-secret', (ctx) => {
          preAdminCalls++;
          ctx.json({ secret: 'pre' });
        });
        return s;
      })());

      const emptySub = createBakedMountRouter(true);
      const authApp = createApp({ router: preRouter as never });
      authApp.route('/api', emptySub as never);
      authApp.use(async (ctx, next) => {
        if (ctx.get('authorization') === 'Bearer ok') {
          await next();
          return;
        }
        ctx.status = 401;
        ctx.json({ error: 'unauthorized' });
      });
      await authApp.ready();

      const deniedPreFetch = await appFetch(authApp, new Request('http://localhost/api/pre-secret'));
      expect(deniedPreFetch.status).toBe(401);
      expect(preAdminCalls).toBe(0);
      const compiledAuthApp = authApp.compile();
      const deniedPreCompiled = makeCtx('/api/pre-secret');
      await compiledAuthApp.dispatch!(deniedPreCompiled);
      expect(deniedPreCompiled.status).toBe(401);
      expect(preAdminCalls).toBe(0);

      const matcherlessMain = bakingMatcherlessRouter();
      const pubSub = createBakedMountRouter(false);
      pubSub.get('/open', (ctx) => ctx.json({ open: true }));
      const privSub = createBakedMountRouter(false);
      privSub.get('/secret', (ctx) => {
        postAdminCalls++;
        ctx.json({ secret: true });
      });
      const sharedApp = createApp({ router: matcherlessMain as never });
      sharedApp.route('/api', pubSub as never);
      sharedApp.use(async (ctx, next) => {
        if (ctx.get('authorization') === 'Bearer shared') {
          await next();
          return;
        }
        ctx.status = 401;
        ctx.json({ error: 'unauthorized' });
      });
      sharedApp.route('/api', privSub as never);
      await sharedApp.ready();

      expect((await appFetch(sharedApp, new Request('http://localhost/api/open'))).status).toBe(200);
      expect((await appFetch(sharedApp, new Request('http://localhost/api/secret'))).status).toBe(401);
      expect(postAdminCalls).toBe(0);
      const sharedCompiled = sharedApp.compile();
      const deniedShared = makeCtx('/api/secret');
      await sharedCompiled.dispatch!(deniedShared);
      expect(deniedShared.status).toBe(401);
      expect(postAdminCalls).toBe(0);
      const allowedShared = makeCtx('/api/secret', { authorization: 'Bearer shared' });
      await sharedCompiled.dispatch!(allowedShared);
      expect(allowedShared.status).toBe(200);
      expect(postAdminCalls).toBe(1);
    }

    for (const includeOrdinals of [true, false]) {
      let overwrittenSecretCalls = 0;
      const baseRouter = createBakedMountRouter(includeOrdinals);
      const pubSub = createBakedMountRouter(includeOrdinals);
      pubSub.get('/ping', (ctx) => ctx.json({ from: 'pub' }));
      pubSub.get('/health', (ctx) => ctx.json({ ok: true }));
      const app = createApp({ router: baseRouter as never });
      app.route('/api', pubSub as never);
      app.use(async (ctx, next) => {
        if (ctx.get('authorization') === 'Bearer overwrite') {
          await next();
          return;
        }
        ctx.status = 401;
        ctx.json({ error: 'unauthorized' });
      });
      baseRouter.get('/api/ping', (ctx) => {
        overwrittenSecretCalls++;
        ctx.json({ secret: 'overwritten' });
      });
      await app.ready();

      expect((await appFetch(app, new Request('http://localhost/api/health'))).status).toBe(200);
      expect((await appFetch(app, new Request('http://localhost/api/ping'))).status).toBe(401);
      expect(overwrittenSecretCalls).toBe(0);
      const compiled = app.compile();
      const deniedCtx = makeCtx('/api/ping');
      await compiled.dispatch!(deniedCtx);
      expect(deniedCtx.status).toBe(401);
      expect(overwrittenSecretCalls).toBe(0);
    }
  });
});

function bakingMatcherlessRouter() {
  const routes: CompiledRouteIR[] = [];
  let nextId = 2;
  return {
    mount(prefix: string, child: { _routes?: BakedRouteSpec[] }) {
      const pfx = prefix === '/' ? '' : prefix;
      for (const r of child._routes ?? []) {
        const pattern = `${pfx}${r.pattern === '/' ? '' : r.pattern}` || '/';
        routes.push({
          id: nextId++,
          method: r.method,
          pattern,
          mountPrefix: prefix,
          staticSegments: [],
          params: [],
          isWildcard: false,
          allowHeader: r.method,
          caps: 0,
          executionTier: 'tier1-direct',
          stages: [{ kind: StageKind.HANDLER, name: 'handler', fn: r.handler as Middleware }],
          handler: r.handler,
          autoHead: false,
        });
      }
    },
    compileRoutes: (): readonly CompiledRouteIR[] => routes,
    compileMatcher: (compiled = routes) => ({
      match(method: HttpMethod, path: string) {
        const hit = compiled.find((r) => r.method === method && r.pattern === path);
        return hit !== undefined ? { route: hit, params: {} } : null;
      },
      findAllowed: () => ({ allowed: [], allowHeader: '' }),
    }),
    routes: () => async (ctx: Context, next: () => Promise<void>) => {
      const hit = routes.find((r) => r.method === ctx.method && r.pattern === ctx.path);
      if (hit === undefined) {
        await next();
        return;
      }
      await hit.handler(ctx, () => RESOLVED_PROMISE);
    },
  };
}