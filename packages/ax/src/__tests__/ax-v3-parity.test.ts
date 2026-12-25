import { INSPECT_PROVIDER, MIDDLEWARE_META } from '@nextrush/stage-meta';
import type { Middleware, Router } from '@nextrush/types';
import { describe, expect, it } from 'vitest';
import { createApp } from '@nextrush/core';
import { context, snapshot, trace, withOverrides } from '../index';
import { withCompileContract } from './_shared/compilable-test-router';

function createSchemaRouter(
  routes: readonly {
    method: string;
    path: string;
    schemas?: Record<string, unknown>;
    origin?: { file: string; line: number };
  }[],
): Router {
  const router: Record<string, unknown> = {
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
    use: () => router,
    group: () => router,
    mount: () => router,
    [INSPECT_PROVIDER]: () => ({
      id: 'router',
      schema: 'nextrush.router.v1',
      data: { routes },
    }),
  };
  return withCompileContract(router) as unknown as Router;
  return router as unknown as Router;
}

describe('AX v3 parity: withOverrides(state, di), context selectors, trace 4xx/SSE/secrets, snapshot stubs', () => {
  it('injects state and DI overrides via withOverrides() and stamps overridesUsed', async () => {
    const fakeContainer = {
      resolve: (token: string) => (token === 'AuthSvc' ? { role: 'guest' } : undefined),
    };
    const app = createApp({ container: fakeContainer as never });
    app.use(async (ctx) => {
      const state = ctx.state as Record<string, unknown>;
      const resolved = (app as unknown as { container: { resolve(t: string): unknown } }).container.resolve('AuthSvc');
      ctx.json({
        user: state.user,
        di: state.__axDiOverrides,
        orig: resolved,
      });
    });

    const overridden = withOverrides(app, {
      state: { user: { id: 'u1', role: 'admin' } },
      di: { AuthSvc: { role: 'superadmin' } },
    });
    expect(
      (overridden as unknown as { container: { resolve(t: string): unknown } }).container.resolve('AuthSvc'),
    ).toEqual({ role: 'superadmin' });
    expect(
      (overridden as unknown as { container: { resolve(t: unknown): unknown } }).container.resolve(class OtherSvc {}),
    ).toBeUndefined();

    const rep = await trace(overridden, '/me');
    expect(rep.overridesUsed).toBe(true);
    expect((rep.body as { user?: { role: string } }).user?.role).toBe('admin');
  });

  it('supports deterministic structural selectors and maxTokens budget trimming in context()', () => {
    const router = createSchemaRouter([
      { method: 'GET', path: '/users/:id', origin: { file: 'src/users.ts', line: 10 } },
      { method: 'POST', path: '/orders', schemas: { body: { type: 'object' } }, origin: { file: 'src/orders.ts', line: 20 } },
      { method: 'GET', path: '/health' },
    ]);
    const app = createApp({ router });
    const secMw: Middleware = async (_ctx, next) => next();
    (secMw as unknown as Record<symbol, unknown>)[MIDDLEWARE_META] = {
      name: 'helmet',
      category: 'security',
      origin: { file: 'packages/helmet/index.ts', line: 1 },
    };
    app.use(secMw);

    const byRoute = context(app, { route: 'POST /orders' });
    expect(byRoute.routes).toHaveLength(1);
    expect(byRoute.routes[0]?.path).toBe('/orders');
    expect(byRoute.omitted).toContain('routes:route!=POST /orders');

    const byMod = context(app, { module: 'users' });
    expect(byMod.routes).toHaveLength(1);
    expect(byMod.omitted).toContain('routes:module!=users');

    const byPkg = context(app, { pkg: 'helmet' });
    expect(byPkg.middleware).toHaveLength(1);

    const byCode = context(app, { errorCode: 'NON_EXISTENT_CODE' });
    expect(byCode.checks).toHaveLength(0);

    const byRouteOnlyPath = context(app, { route: '/orders' });
    expect(byRouteOnlyPath.routes).toHaveLength(1);

    const budgeted = context(app, { maxTokens: 1 });
    expect(budgeted.omitted.some((o) => o.startsWith('routes:budget-truncated'))).toBe(true);
    expect(budgeted.omitted.some((o) => o.startsWith('middleware:budget-truncated'))).toBe(true);
  });

  it('attributes 400 with ROUTE_METADATA schema, 401/403 with culprit hop + origin, respects showSecrets and maxEvents, and emits snapshot starterStubs', async () => {
    const router = createSchemaRouter([
      {
        method: 'POST',
        path: '/items',
        schemas: { body: { type: 'object', required: ['name'] } },
      },
      { method: 'GET', path: '/admin' },
    ]);
    const app = createApp({ router });

    const requireAdmin: Middleware = async (ctx, next) => {
      if (ctx.path === '/admin') {
        ctx.status = 403;
        ctx.set('set-cookie', 'session=secret123');
        ctx.json({ error: 'forbidden' });
        return;
      }
      await next();
    };
    (requireAdmin as unknown as Record<symbol, unknown>)[MIDDLEWARE_META] = {
      name: 'requireAdmin',
      category: 'security',
      origin: { file: 'src/guards/admin.ts', line: 12 },
    };
    app.use(requireAdmin);

    app.use(async (ctx) => {
      if (ctx.path === '/items' && ctx.method === 'POST') {
        ctx.status = 400;
        ctx.json({ error: 'invalid body' });
        return;
      }
      if (ctx.path === '/unauth') {
        ctx.status = 401;
        ctx.json({ error: 'unauthorized' });
        return;
      }
      if (ctx.path === '/stream') {
        ctx.set('content-type', 'text/event-stream');
        ctx.send('data: e1\ndata: e2\ndata: e3\ndata: e4\n');
        return;
      }
      ctx.status = 200;
      ctx.json({ ok: true });
    });

    const t400 = await trace(app, '/items', { method: 'POST', body: {} });
    expect(t400.attribution?.category).toBe('VALIDATION_400');
    expect(t400.attribution?.expectedSchema).toEqual({ body: { type: 'object', required: ['name'] } });

    const t403 = await trace(app, '/admin', { method: 'GET' });
    expect(t403.attribution?.category).toBe('AUTH_401_403');
    expect(t403.attribution?.culprit).toBe('requireAdmin');
    expect(t403.attribution?.origin).toEqual({ file: 'src/guards/admin.ts', line: 12 });
    expect(t403.secretsRedacted).toBe(true);
    expect(t403.headers['set-cookie']).toBe('[REDACTED]');

    const t403Secrets = await trace(app, '/admin', { method: 'GET', showSecrets: true });
    expect(t403Secrets.secretsRedacted).toBe(false);
    expect(t403Secrets.headers['set-cookie']).toBe('session=secret123');

    const t401 = await trace(app, '/unauth', { method: 'GET' });
    expect(t401.attribution?.category).toBe('AUTH_401_403');
    expect(t401.attribution?.fix).toContain('authentication credentials');

    const tStream = await trace(app, '/stream', { maxEvents: 2, timeoutMs: 2000 });
    expect(tStream.streaming).toBe(true);
    expect(tStream.eventsCaptured).toBe(2);
    expect(tStream.truncated).toBe(true);

    const snap = await snapshot(app, { probeGet: false });
    expect(snap.starterStubs).toHaveLength(1);
    expect(snap.starterStubs?.[0]?.method).toBe('POST');
    expect(snap.starterStubs?.[0]?.path).toBe('/items');
  });
});
