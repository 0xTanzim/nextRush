import { sse as streamSse } from '@nextrush/stream';
import { describe, expect, it } from 'vitest';
import { errorHandler } from '@nextrush/errors';
import { INSPECT_PROVIDER, MIDDLEWARE_META } from '@nextrush/stage-meta';
import type { Context, Next } from '@nextrush/types';
import type { Routable } from '@nextrush/core';
import { createApp } from '@nextrush/core';
import { batch, doctor, explain, inspect, trace } from '../index';
import { withCompileContract } from './_shared/compilable-test-router';

function createInspectableRouter(routes: readonly { method: string; path: string }[]): Routable {
  return withCompileContract({
    routes: () => async (_ctx: Context, next: Next) => {
      await next();
    },
    [INSPECT_PROVIDER]: () => ({
      routes: routes.map((r) => ({ method: r.method, path: r.path, state: 'declared' as const })),
    }),
  }) as unknown as Routable;
}

describe('@nextrush/ax explain() and doctor() regressions', () => {
  it('detects DOUBLE_PREFIX_SUSPECT when a router repeats its mount prefix', () => {
    const app = createApp();
    const users = createInspectableRouter([{ method: 'GET', path: '/users/list' }]);
    app.route('/users', users);

    const report = explain(app, 'GET', '/users/list');
    expect(report.matched).toBe(false);
    expect(report.reason).toBe('DOUBLE_PREFIX_SUSPECT');
    expect(report.candidates).toContain('GET /users/users/list');
  });

  it('detects PREFIX_NOT_MOUNTED when the caller omits the mount prefix', () => {
    const app = createApp();
    const users = createInspectableRouter([{ method: 'GET', path: '/profile' }]);
    app.route('/api/v1', users);

    const report = explain(app, 'GET', '/profile');
    expect(report.matched).toBe(false);
    expect(report.reason).toBe('PREFIX_NOT_MOUNTED');
    expect(report.candidates).toContain('GET /api/v1/profile');
  });

  it('flags ERROR_HANDLER_AFTER_ROUTES when errorHandler() is registered after app.route()', () => {
    const api = createInspectableRouter([{ method: 'GET', path: '/ping' }]);

    const badApp = createApp();
    badApp.route('/api', api);
    badApp.use(errorHandler());

    const badDoctor = doctor(badApp);
    expect(badDoctor.status).toBe('unhealthy');
    expect(badDoctor.checks.some((c) => c.code === 'ERROR_HANDLER_AFTER_ROUTES' && c.severity === 'error')).toBe(true);

    const goodApp = createApp();
    goodApp.use(errorHandler());
    goodApp.route('/api', api);

    const goodDoctor = doctor(goodApp);
    expect(goodDoctor.checks.some((c) => c.code === 'ERROR_HANDLER_AFTER_ROUTES')).toBe(false);
  });

  it('delegates explain() to live router.match() for case-insensitive, non-strict, and static-before-param parity', () => {
    const matchableRouter = withCompileContract({
      routes: () => async (_ctx: unknown, next: () => Promise<void>) => {
        await next();
      },
      match: (method: string, path: string) => {
        const norm = path.length > 1 && path.endsWith('/') ? path.slice(0, -1) : path;
        if (method === 'GET' && norm.toLowerCase() === '/users') {
          return { routePattern: '/users', params: {} };
        }
        if (method === 'GET' && norm === '/users/me') {
          return { routePattern: '/users/me', params: {} };
        }
        if (method === 'GET' && norm.startsWith('/users/')) {
          return { routePattern: '/users/:id', params: { id: norm.slice('/users/'.length) } };
        }
        return null;
      },
      [INSPECT_PROVIDER]: () => ({
        routes: [
          { method: 'GET', path: '/users', state: 'declared' as const },
          { method: 'GET', path: '/users/:id', state: 'declared' as const },
          { method: 'GET', path: '/users/me', state: 'declared' as const },
        ],
      }),
    });

    const app = createApp({ router: matchableRouter as never });

    const ci = explain(app, 'GET', '/Users');
    expect(ci.matched).toBe(true);
    expect(ci.state).toBe('observed');
    expect(ci.matchedRoute?.pattern).toBe('/users');

    const slash = explain(app, 'GET', '/users/');
    expect(slash.matched).toBe(true);
    expect(slash.matchedRoute?.pattern).toBe('/users');

    const staticWins = explain(app, 'GET', '/users/me');
    expect(staticWins.matched).toBe(true);
    expect(staticWins.matchedRoute?.pattern).toBe('/users/me');
    expect(staticWins.matchedRoute?.params).toEqual({});
  });

  it('surfaces DI inspection in inspect(app, { include: ["di"] }) and scope-bubbling checks in doctor(app)', () => {
    const containerMock = {
      inspect: () => ({
        requestSlotCount: 1,
        hasLifecycleHooks: false,
        hasRequestDisposers: false,
        providers: [
          {
            token: 'OrderService',
            declaredScope: 'singleton',
            effectiveScope: 'request',
            bubbled: true,
            bubbledFrom: 'RequestTenant',
            dependencies: ['RequestTenant'],
          },
        ],
      }),
    };
    const app = createApp({ container: containerMock as never });

    const filtered = inspect(app, { include: ['di'] });
    expect(filtered.di).toBeDefined();
    expect((filtered.di as { requestSlotCount: number }).requestSlotCount).toBe(1);

    const doc = doctor(app);
    expect(doc.status).toBe('degraded');
    expect(doc.checks.some((c) => c.code === 'NR_DI_SCOPE_BUBBLED')).toBe(true);
  });

  it('detects wildcard shadowing and cross-mount duplicate routes in doctor(app)', () => {
    const api = createInspectableRouter([
      { method: 'GET', path: '/files/*' },
      { method: 'GET', path: '/files/logo.png' },
      { method: 'GET', path: '/ping' },
    ]);
    const dup = createInspectableRouter([{ method: 'GET', path: '/ping' }]);

    const app = createApp();
    app.route('/api', api);
    app.route('/api', dup);

    const doc = doctor(app);
    expect(doc.checks.some((c) => c.code === 'NR_RTR_SHADOWED_ROUTE')).toBe(true);
    expect(doc.checks.some((c) => c.code === 'NR_RTR_DUPLICATE_ROUTE')).toBe(true);
  });

  it('records real middleware TraceHop entries in trace()', async () => {
    const app = createApp();
    const tagMw = Object.assign(
      async (ctx: { set: (k: string, v: string) => void }, next: () => Promise<void>) => {
        ctx.set('x-hop', '1');
        await next();
      },
      { [MIDDLEWARE_META]: { name: 'tagMw', category: 'custom' } },
    );
    app.use(tagMw as never);
    app.use(async (ctx) => {
      ctx.json({ ok: true });
    });

    const report = await trace(app, '/hop-check');
    expect(report.status).toBe(200);
    expect(report.hops.length).toBeGreaterThanOrEqual(2);
    expect(report.hops[0]?.name).toBe('tagMw');
    expect(report.hops[0]?.calledNext).toBe(true);
  });

  it('bounds infinite SSE streams in trace() without hanging and respects UTF-8 byte maxBytes', async () => {
    const app = createApp();
    let timer: ReturnType<typeof setInterval> | undefined;
    app.use(async (ctx) => {
      if (ctx.path === '/infinite-sse') {
        await streamSse(ctx, async (w) => {
          await w.write({ data: 'chunk-1' });
          await new Promise<void>((resolve) => {
            let n = 2;
            const onAbort = (): void => {
              if (timer !== undefined) clearInterval(timer);
              resolve();
            };
            w.signal.addEventListener('abort', onAbort, { once: true });
            timer = setInterval(() => {
              if (w.signal.aborted) {
                onAbort();
                return;
              }
              void w.write({ data: `chunk-${String(n++)}` }).catch(onAbort);
            }, 20);
          });
        });
        return;
      }
      ctx.send('🔥'.repeat(100));
    });

    const sse = await trace(app, '/infinite-sse', { maxBytes: 48 });
    if (timer !== undefined) clearInterval(timer);
    expect({ status: sse.status, body: sse.body, streaming: sse.streaming }).toMatchObject({ status: 200, streaming: true });
    expect(sse.truncated).toBe(true);
    expect(new TextEncoder().encode(String(sse.body)).byteLength).toBeLessThanOrEqual(48);

    const utf8 = await trace(app, '/utf8', { maxBytes: 50 });
    expect(utf8.truncated).toBe(true);
    expect(new TextEncoder().encode(String(utf8.body)).byteLength).toBeLessThanOrEqual(50);
  });

  it('interpolates {{var}} inside batch() request bodies and compares expect.body key-order-independently', async () => {
    const app = createApp();
    app.use(async (ctx) => {
      if (ctx.path === '/create') {
        ctx.json({ id: 'ord_99', meta: { b: 2, a: 1 } });
        return;
      }
      if (ctx.path === '/echo') {
        const raw = await ctx.bodySource.text();
        ctx.json(raw ? JSON.parse(raw) : {});
        return;
      }
      ctx.status = 404;
      ctx.send('not found');
    });

    const report = await batch(app, [
      {
        method: 'POST',
        path: '/create',
        save: { orderId: 'id' },
        expect: { status: 200, body: { meta: { a: 1, b: 2 }, id: 'ord_99' } },
      },
      {
        method: 'POST',
        path: '/echo',
        body: { nested: { ref: '{{orderId}}' }, list: ['item-{{orderId}}'] },
        expect: { status: 200, body: { list: ['item-ord_99'], nested: { ref: 'ord_99' } } },
      },
    ]);

    expect(report.ok).toBe(true);
    expect(report.steps[0]?.pass).toBe(true);
    expect(report.steps[1]?.pass).toBe(true);
  });

  it('normalizes full URLs and #fragments in explain() to match runtime request routing', () => {
    const app = createApp();
    app.route('/api', createInspectableRouter([{ method: 'GET', path: '/health' }]));

    const frag = explain(app, 'GET', '/api/health#section');
    expect(frag.matched).toBe(true);
    expect(frag.path).toBe('/api/health');

    const full = explain(app, 'GET', 'http://localhost:3000/api/health?verbose=1#top');
    expect(full.matched).toBe(true);
    expect(full.path).toBe('/api/health');
  });
});
