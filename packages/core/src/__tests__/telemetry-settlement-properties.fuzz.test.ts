import { appFetch, fetchFor } from './_shared/test-fetch';
import { StageKind } from '@nextrush/stage-meta';
import type {
  CompiledMatcher,
  CompiledRouteIR,
  Context,
  HttpMethod,
  RouteHandler,
  Router,
  TelemetryObserver,
} from '@nextrush/types';
import * as fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { createApp } from '../application';
import { registerCompiler } from '../compiler/index';

registerCompiler();

type RouteKind = 'static' | 'param' | 'wildcard' | 'autoHead' | 'all';
type ThrowMode = 'none' | 'sync' | 'async';

interface DoubleRouteSpec {
  id: number;
  method: HttpMethod | 'ALL';
  pattern: string;
  handler: RouteHandler;
  autoHead?: boolean;
}

function createCompiledRouterDouble(specs: readonly DoubleRouteSpec[]): Router {
  const routes: CompiledRouteIR[] = specs.map((spec) => ({
    id: spec.id,
    method: (spec.method === 'ALL' ? 'GET' : spec.method) as HttpMethod,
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
    autoHead: spec.autoHead === true,
    caps: 0,
    executionTier: 'route-first-lean',
    allowHeader: spec.method === 'ALL' ? 'GET' : spec.method,
    stages: [{ kind: StageKind.HANDLER, name: 'handler', fn: spec.handler }],
  }));
  const allPatterns = new Set(specs.filter((s) => s.method === 'ALL').map((s) => s.pattern));

  const matchRoute = (method: HttpMethod, cleanPath: string): CompiledRouteIR | undefined => {
    const direct = routes.find((r) => {
      const isAll = allPatterns.has(r.pattern);
      if (r.method !== method && !isAll) return false;
      if (r.pattern === cleanPath) return true;
      if (r.pattern.endsWith('/:id')) {
        const base = r.pattern.slice(0, -3);
        return cleanPath.startsWith(base) && cleanPath.length > base.length;
      }
      if (r.pattern.endsWith('/*')) {
        const base = r.pattern.slice(0, -1);
        return cleanPath.startsWith(base);
      }
      return false;
    });
    if (direct) return direct;
    if (method === 'HEAD') {
      return routes.find((r) => r.method === 'GET' && r.autoHead && r.pattern === cleanPath);
    }
    return undefined;
  };

  const buildMatcher = (_active: readonly CompiledRouteIR[]): CompiledMatcher => ({
    match(method: HttpMethod, cleanPath: string) {
      const resolved = matchRoute(method, cleanPath);
      if (!resolved) return null;
      const params: Record<string, string> = {};
      if (resolved.pattern.endsWith('/:id')) {
        params.id = cleanPath.slice(resolved.pattern.slice(0, -3).length);
      }
      if (resolved.pattern.endsWith('/*')) {
        params['*'] = cleanPath.slice(resolved.pattern.slice(0, -1).length);
      }
      return { route: resolved, params };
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
    compileMatcher: (active: readonly CompiledRouteIR[]) => buildMatcher(active),
  } as unknown as Router;
}

function createCountingObserver(): TelemetryObserver & {
  starts: number;
  ends: number;
  endStatuses: number[];
  matched: { pattern: string; methodId: number }[];
} {
  const state = {
    starts: 0,
    ends: 0,
    endStatuses: [] as number[],
    matched: [] as { pattern: string; methodId: number }[],
  };
  return Object.assign(state, {
    onRequestStart(_ctx: Context, _startNs: number) {
      state.starts += 1;
      return { traceCtx: { sampled: true, traceId: 'a'.repeat(32), spanId: 'b'.repeat(16) } };
    },
    onRouteMatched(_token: unknown, _routeId: number, pattern: string, methodId: number) {
      state.matched.push({ pattern, methodId });
    },
    onRequestEnd(_token: unknown, statusCode: number) {
      state.ends += 1;
      state.endStatuses.push(statusCode);
    },
  });
}

describe('bare-observer telemetry settlement property fuzz', () => {
  it('keeps exact 1x onRequestEnd status parity and blocks onRouteMatched on auth-guard short-circuits', async () => {
    await fc.assert(
      fc.property(
        fc.record({
          routeKind: fc.constantFrom<RouteKind>(
            'static',
            'param',
            'wildcard',
            'autoHead',
            'all'
          ),
          guardBlocksAdmin: fc.boolean(),
          throwMode: fc.constantFrom<ThrowMode>('none', 'sync', 'async'),
          itemId: fc.integer({ min: 1, max: 500 }),
        }),
        async (cfg) => {
          const observer = createCountingObserver();
          const handle = async (ctx: Context): Promise<void> => {
            if (cfg.throwMode === 'sync') {
              throw new Error('core-fuzz-sync');
            }
            if (cfg.throwMode === 'async') {
              await Promise.resolve();
              throw new Error('core-fuzz-async');
            }
            ctx.status = 200;
            if (ctx.method !== 'HEAD') {
              ctx.json({ ok: true });
            } else {
              ctx.body = '';
            }
          };

          const specs: DoubleRouteSpec[] = [
            { id: 1, method: 'GET', pattern: '/static', handler: handle },
            { id: 2, method: 'GET', pattern: '/items/:id', handler: handle },
            { id: 3, method: 'GET', pattern: '/files/*', handler: handle },
            { id: 4, method: 'GET', pattern: '/headable', handler: handle, autoHead: true },
            { id: 5, method: 'ALL', pattern: '/any', handler: handle },
            { id: 6, method: 'GET', pattern: '/admin/secret', handler: handle },
          ];

          const app = createApp({ router: createCompiledRouterDouble(specs) });
          app.setTelemetryObserver(observer);
          app.use(async (ctx, next) => {
            if (cfg.guardBlocksAdmin && ctx.path.startsWith('/admin')) {
              ctx.status = 401;
              ctx.body = { error: 'unauthorized' };
              return;
            }
            await next();
          });
          app.setErrorHandler((err, ctx) => {
            ctx.status = 500;
            ctx.json({ err: err.message });
          });
          await app.ready();

          if (cfg.guardBlocksAdmin) {
            const denied = await appFetch(app, new Request('http://localhost/admin/secret'));
            expect(denied.status).toBe(401);
            expect(observer.matched.some((m) => m.pattern === '/admin/secret')).toBe(false);
            expect(observer.endStatuses.at(-1)).toBe(401);
          }

          const beforeEnds = observer.ends;
          const beforeMatched = observer.matched.length;

          let method = 'GET';
          let path = '/static';
          let pattern = '/static';
          switch (cfg.routeKind) {
            case 'param':
              path = `/items/${cfg.itemId}`;
              pattern = '/items/:id';
              break;
            case 'wildcard':
              path = `/files/x/${cfg.itemId}`;
              pattern = '/files/*';
              break;
            case 'autoHead':
              method = 'HEAD';
              path = '/headable';
              pattern = '/headable';
              break;
            case 'all':
              method = 'POST';
              path = '/any';
              pattern = '/any';
              break;
            default:
              break;
          }

          const res = await appFetch(app, new Request(`http://localhost${path}`, { method }));
          expect(observer.ends - beforeEnds).toBe(1);
          expect(observer.endStatuses.at(-1)).toBe(res.status);

          if (cfg.throwMode !== 'none') {
            expect(res.status).toBe(500);
            expect(observer.matched.slice(beforeMatched).some((m) => m.pattern === pattern)).toBe(
              true
            );
          } else {
            expect(res.status).toBe(200);
            const hit = observer.matched.slice(beforeMatched).find((m) => m.pattern === pattern);
            expect(hit).toBeDefined();
            if (cfg.routeKind === 'autoHead') {
              expect(hit?.methodId).toBe(5);
            }
            if (cfg.routeKind === 'all') {
              expect(hit?.methodId).toBe(1);
            }
          }

          await app.close();
        }
      ),
      { seed: 20260315, numRuns: 32 }
    );
  });

  it('finalizes armed fetch timeout exactly once with status 504 for bare observers', async () => {
    await fc.assert(
      fc.property(fc.integer({ min: 15, max: 25 }), async (timeoutMs) => {
        const observer = createCountingObserver();
        const handle = async (ctx: Context): Promise<void> => {
          await new Promise<void>((resolve) => setTimeout(resolve, timeoutMs + 60));
          ctx.status = 200;
          ctx.body = 'late';
        };
        const app = createApp({
          router: createCompiledRouterDouble([
            { id: 1, method: 'GET', pattern: '/hang', handler: handle },
          ]),
        });
        app.setTelemetryObserver(observer);
        await app.ready();
        const res = await fetchFor(app, { timeout: timeoutMs })(new Request('http://localhost/hang'));
        expect(res.status).toBe(504);
        expect(observer.ends).toBe(1);
        expect(observer.endStatuses).toEqual([504]);
        await app.close();
      }),
      { seed: 20260315, numRuns: 4 }
    );
  });
});
