import { StageKind, type CompiledRouteIR, type Context, type Middleware } from '@nextrush/types';
import { describe, expect, it, vi } from 'vitest';
import { createApp } from '../application';

function routeIR(
  id: number,
  method: CompiledRouteIR['method'],
  pattern: string,
  handler: Middleware,
  mountPrefix?: string
): CompiledRouteIR {
  const segments = pattern.split('/').filter((s) => s.length > 0);
  return {
    id,
    method,
    pattern,
    ...(mountPrefix !== undefined ? { mountPrefix } : {}),
    staticSegments: segments.map((s) => (s.startsWith(':') ? null : s)),
    params: segments.flatMap((s, i) =>
      s.startsWith(':') ? [{ name: s.slice(1), segmentIndex: i }] : []
    ),
    isWildcard: false,
    allowHeader: method,
    caps: 0 as CompiledRouteIR['caps'],
    executionTier: 'tier1-direct',
    stages: [{ kind: StageKind.HANDLER, name: 'handler', fn: handler }],
    handler,
    autoHead: false,
  };
}

function stubMatcher(routes: readonly CompiledRouteIR[]) {
  return {
    match(method: string, rawPath: string) {
      const path = rawPath.split('?')[0]!;
      for (const route of routes) {
        if (route.method !== method) continue;
        const want = route.pattern.split('/').filter((s) => s.length > 0);
        const got = path.split('/').filter((s) => s.length > 0);
        if (want.length !== got.length) continue;
        const params: Record<string, string> = {};
        let ok = true;
        for (let i = 0; i < want.length; i++) {
          const w = want[i]!;
          if (w.startsWith(':')) params[w.slice(1)] = got[i]!;
          else if (w !== got[i]) {
            ok = false;
            break;
          }
        }
        if (ok) return { route, params, path };
      }
      return null;
    },
    findAllowed: () => ({ allowed: [], allowHeader: '' }),
    isRejectedPath: (rawPath: string) =>
      rawPath.split('/').some((seg) => seg === '..' || seg === '.'),
  };
}

function stubRouter(routes: readonly CompiledRouteIR[]): unknown {
  const fake: Record<string, unknown> = {
    compileRoutes: () => routes,
    compileMatcher: (compiled: readonly CompiledRouteIR[]) => stubMatcher(compiled),
    routes: () => async (_ctx: Context, next: () => Promise<void>) => next(),
    seal: () => fake,
    mount: () => fake,
  };
  return fake;
}

interface ShimProbeApp {
  _tryCompiledDispatch: () => unknown;
  _telemetryObserver: unknown;
}

describe('compiled universal dispatch eligibility', () => {
  it('engages for a pure-router app and dispatches matched params through fetch', async () => {
    const routes = [
      routeIR(1, 'GET', '/users/:id', (ctx: Context) =>
        ctx.json({ id: ctx.params['id'], path: ctx.path })
      ),
    ];
    const app = createApp({ router: stubRouter(routes) as never });
    await app.ready();
    expect((app as unknown as ShimProbeApp)._tryCompiledDispatch()).toBeTypeOf('function');
    const res = await app.fetch(new Request('http://localhost/users/42'));
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ id: '42', path: '/users/42' });
    await app.close();
  });

  it('strips the baked mount prefix for handler-visible ctx.path', async () => {
    const routes = [
      routeIR(
        1,
        'POST',
        '/api/users/:id',
        (ctx: Context) => ctx.json({ path: ctx.path, original: ctx.originalPath, id: ctx.params['id'] }),
        '/api'
      ),
    ];
    const app = createApp({ router: stubRouter(routes) as never });
    await app.ready();
    const res = await app.fetch(new Request('http://localhost/api/users/7', { method: 'POST' }));
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ path: '/users/7', original: '/api/users/7', id: '7' });
    await app.close();
  });

  it('answers 404 through the fallback miss stage for unmatched paths', async () => {
    const routes = [routeIR(1, 'GET', '/x', (ctx: Context) => ctx.json({ ok: true }))];
    const app = createApp({ router: stubRouter(routes) as never });
    await app.ready();
    const res = await app.fetch(new Request('http://localhost/missing'));
    expect(res.status).toBe(404);
    await app.close();
  });

  it('rejects dot-segment paths through the miss stage with 400', async () => {
    const routes = [routeIR(1, 'GET', '/x', (ctx: Context) => ctx.json({ ok: true }))];
    const app = createApp({ router: stubRouter(routes) as never });
    await app.ready();
    const dispatch = app.compileRunnerCallback();
    const ctx = {
      method: 'GET',
      path: '/a/../b',
      status: 200,
      responded: false,
      params: {},
      setNext: vi.fn(),
    } as unknown as Context;
    await dispatch(ctx);
    expect(ctx.status).toBe(400);
    await app.close();
  });

  it('stays on legacy dispatch when a telemetry observer is registered', async () => {
    const routes = [routeIR(1, 'GET', '/x', (ctx: Context) => ctx.json({ ok: true }))];
    const app = createApp({ router: stubRouter(routes) as never });
    (app as unknown as ShimProbeApp)._telemetryObserver = {};
    await app.ready();
    expect((app as unknown as ShimProbeApp)._tryCompiledDispatch()).toBeUndefined();
    await app.close();
  });

  it('stays on legacy dispatch for an empty IR', async () => {
    const app = createApp({ router: stubRouter([]) as never });
    await app.ready();
    expect((app as unknown as ShimProbeApp)._tryCompiledDispatch()).toBeUndefined();
    await app.close();
  });

  it('falls back when compilation is not yet available', async () => {
    const routes = [routeIR(1, 'GET', '/x', (ctx: Context) => ctx.json({ ok: true }))];
    const app = createApp({ router: stubRouter(routes) as never });
    expect((app as unknown as ShimProbeApp)._tryCompiledDispatch()).toBeUndefined();
    await app.close();
  });
});
