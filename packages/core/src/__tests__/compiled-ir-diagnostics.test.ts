import {
  RouteCaps,
  StageKind,
  type CompiledMatcher,
  type CompiledRouteIR,
  type Middleware,
  type RouteHandler,
  type Router,
} from '@nextrush/types';
import { describe, expect, it } from 'vitest';
import { createApp } from '../application';
import { inspectCompiledIR } from '../ax/compiled-ir';

const passthrough: Middleware = async (_ctx, next) => {
  await next();
};

interface DoubleRouteSpec {
  readonly pattern: string;
  readonly handler: RouteHandler;
  readonly middleware?: readonly Middleware[];
  readonly metadata?: { readonly trace?: false | string };
  readonly caps?: number;
}

function createRouterDouble(specs: readonly DoubleRouteSpec[]): Router {
  const routes: CompiledRouteIR[] = specs.map((spec, index) => ({
    id: index + 2,
    method: 'GET',
    pattern: spec.pattern,
    handler: spec.handler,
    staticSegments: spec.pattern === '/' ? [] : spec.pattern.slice(1).split('/'),
    params: [],
    isWildcard: false,
    autoHead: false,
    caps: spec.caps ?? 0,
    executionTier: 'route-first-lean',
    allowHeader: 'GET',
    ...(spec.metadata !== undefined ? { metadata: spec.metadata } : {}),
    stages: [
      ...(spec.middleware ?? []).map((fn) => ({
        kind: StageKind.ONION,
        name: fn.name || 'mw',
        fn,
      })),
      { kind: StageKind.HANDLER, name: spec.handler.name || 'handler', fn: spec.handler },
    ],
  }));

  const buildMatcher = (): CompiledMatcher => ({
    match(method, cleanPath) {
      const hit = routes.find((r) => r.method === method && r.pattern === cleanPath);
      return hit ? { route: hit, params: {} } : null;
    },
    findAllowed() {
      return { allowed: [], allowHeader: '' };
    },
  });

  return {
    stack: [],
    routes() {
      return [];
    },
    compileRoutes: () => routes.map((r) => ({ ...r })),
    compileMatcher: buildMatcher,
  } as unknown as Router;
}

const okHandler: RouteHandler = (ctx) => ctx.json({ ok: true });

describe('compiled IR diagnostics name the deopt reasons behind each route tier', () => {
  it('reports no deopt reasons for a plain lean route', async () => {
    const app = createApp({ router: createRouterDouble([{ pattern: '/plain', handler: okHandler }]) });
    await app.ready();
    const diag = inspectCompiledIR(app);
    expect(diag.routeCount).toBe(1);
    expect(diag.routes[0]?.executionTier).toBe('route-first-lean');
    expect(diag.routes[0]?.deoptReasons).toEqual([]);
    await app.close();
  });

  it('names the onion wrapper when route middleware is present', async () => {
    const app = createApp({
      router: createRouterDouble([
        { pattern: '/onion', handler: okHandler, middleware: [passthrough] },
      ]),
    });
    await app.ready();
    const diag = inspectCompiledIR(app);
    expect(diag.routes[0]?.executionTier).toBe('tier1-onion');
    expect(diag.routes[0]?.deoptReasons).toContain('HAS_ONION_WRAPPER');
    await app.close();
  });

  it('names the global fallback when app-level middleware wraps compiled routes', async () => {
    const app = createApp({ router: createRouterDouble([{ pattern: '/global', handler: okHandler }]) });
    app.use(passthrough);
    await app.ready();
    const diag = inspectCompiledIR(app);
    expect(diag.routes[0]?.deoptReasons).toContain('HAS_GLOBAL_MIDDLEWARE');
    await app.close();
  });

  it('names telemetry caps carried on the compiled route IR', async () => {
    const app = createApp({
      router: createRouterDouble([
        { pattern: '/traced', handler: okHandler, caps: RouteCaps.HAS_TELEMETRY },
      ]),
    });
    await app.ready();
    const diag = inspectCompiledIR(app);
    expect(diag.routes[0]?.deoptReasons).toContain('HAS_TELEMETRY');
    await app.close();
  });
});
