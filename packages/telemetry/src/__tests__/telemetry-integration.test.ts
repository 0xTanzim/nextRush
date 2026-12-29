import { appFetch, fetchFor } from './_test-fetch';
import { createApp } from '@nextrush/core';
import { createRouter } from '@nextrush/router';
import { describe, expect, it, vi } from 'vitest';
import { createTelemetry, nameMiddleware, type SpanExportRecord } from '../index';

describe('Phase 2: Core TelemetryObserver Integration', () => {
  it('supports createApp({ telemetry }), middleware auto-detect, and throws TELEMETRY_ALREADY_SEALED after ready()', async () => {
    const spans: SpanExportRecord[] = [];
    const tel = createTelemetry({
      serviceName: 'core-test',
      sinks: [{ onSpan: (s) => spans.push(s) }],
    });

    const app = createApp({
      router: createRouter(),
      telemetry: tel,
    });
    expect(app.telemetryObserver).toBe(tel.observer);

    app.get('/hello', (ctx) => {
      ctx.send('world');
    });
    await app.ready();
    expect(app.compile().syncDispatchSafe).toBe(false);

    expect(() => app.setTelemetryObserver(tel.observer)).toThrow(/TELEMETRY_ALREADY_SEALED/);

    const res = await appFetch(app, new Request('http://localhost/hello'));
    expect(res.status).toBe(200);
    expect(await res.text()).toBe('world');
    expect(spans.map((s) => s.name)).toEqual(['/hello']);
    const helloSpan = spans[0]!;
    expect([helloSpan.kind, helloSpan.statusCode, helloSpan.error]).toEqual(['SERVER', 200, false]);
    expect(helloSpan.parentSpanId).toBeUndefined();
    expect(helloSpan.traceId).toMatch(/^[0-9a-f]{32}$/);
    expect(helloSpan.spanId).toMatch(/^[0-9a-f]{16}$/);
    expect(Object.keys(helloSpan.attributes ?? {}).sort()).toEqual(['http.request.method', 'http.response.status_code', 'http.route', 'nextrush.diag.db_span_count', 'nextrush.diag.http_span_count', 'nextrush.diag.self_time_ms', 'nextrush.diag.span_count', 'nextrush.sampling.reason', 'nextrush.schema.version']);
    expect({ ...helloSpan.attributes, 'nextrush.diag.self_time_ms': 0 }).toEqual({
      'nextrush.schema.version': '1',
      'http.request.method': 'GET',
      'http.route': '/hello',
      'http.response.status_code': 200,
      'nextrush.sampling.reason': 'head',
      'nextrush.diag.self_time_ms': 0,
      'nextrush.diag.span_count': 1,
      'nextrush.diag.db_span_count': 0,
      'nextrush.diag.http_span_count': 0,
    });
    expect(typeof helloSpan.attributes?.['nextrush.diag.self_time_ms']).toBe('number');
    await app.close();
  });

  it('auto-detects telemetry observer from app.use(tel.middleware()) and names middlewares', async () => {
    const spans: SpanExportRecord[] = [];
    const tel = createTelemetry({
      serviceName: 'mw-test',
      sinks: [{ onSpan: (s) => spans.push(s) }],
    });
    const app = createApp({ router: createRouter() });

    app.use(tel.middleware());
    app.use(
      nameMiddleware('authGuard', async (_ctx, next) => {
        await next();
      }),
    );
    app.get('/items', (ctx) => {
      ctx.json({ ok: true });
    });

    await app.ready();
    const res = await appFetch(app, new Request('http://localhost/items'));
    expect(res.status).toBe(200);
    expect(spans.map((s) => s.name)).toEqual([
      'handler:/items',
      'middleware:authGuard',
      '/items',
    ]);
    expect(spans.map((s) => s.kind)).toEqual(['INTERNAL', 'INTERNAL', 'SERVER']);
    expect(spans.map((s) => [s.statusCode, s.error])).toEqual(Array.from({ length: 3 }, () => [200, false]));
    expect(new Set(spans.map((s) => s.traceId)).size).toBe(1);
    expect(spans[0]?.parentSpanId).toBe(spans[1]?.spanId);
    expect(spans[1]?.parentSpanId).toBe(spans[2]?.spanId);
    expect(spans[2]?.parentSpanId).toBeUndefined();
    expect(tel.snapshot().inFlight).toBe(0);
    await app.close();
  });

  it('handles sync throw, non-Error primitive throw, and fetch.onError Promise.reject(err) without leaking inFlight', async () => {
    const tel = createTelemetry({ serviceName: 'err-test' });
    const app = createApp({
      router: createRouter(),
      telemetry: tel,
    });

    app.get('/boom', () => {
      throw 'raw-string-error';
    });

    await app.ready();
    const res = await fetchFor(app, {
      onError: (err) => new Response(`caught:${err.message}`, { status: 502 }),
    })(new Request('http://localhost/boom'));
    expect(res.status).toBe(502);
    expect(await res.text()).toBe('caught:raw-string-error');
    expect(tel.snapshot().inFlight).toBe(0);
    await app.close();
  });

  it('remaps sub-router routeIdOffset and prefixed routePattern at boot', async () => {
    const tel = createTelemetry({ serviceName: 'mount-test' });
    const app = createApp({ telemetry: tel });

    const r1 = createRouter();
    r1.get('/users', (ctx) => ctx.send('v1'));
    const r2 = createRouter();
    r2.get('/users', (ctx) => ctx.send('v2'));

    app.route('/v1', r1);
    app.route('/v2', r2);
    await app.ready();

    const res1 = await appFetch(app, new Request('http://localhost/v1/users'));
    const res2 = await appFetch(app, new Request('http://localhost/v2/users'));
    expect(res1.status).toBe(200);
    expect(res2.status).toBe(200);

    const routes = tel.snapshot().routes.map((r) => [r.routePattern, r.count] as const).sort();
    expect(routes).toEqual([
      ['/v1/users', 1],
      ['/v2/users', 1],
    ]);
    const ids = tel.snapshot().routes.map((r) => r.routeId);
    expect(ids).toHaveLength(2);
    expect(new Set(ids).size).toBe(2);
    expect(Math.abs(ids[0]! - ids[1]!)).toBe(1);
    await app.close();
  });

  it('records middleware-mounted route templates under unsampled production head ratio', async () => {
    const tel = createTelemetry({
      serviceName: 'mw-route-unsampled',
      environment: 'production',
      sampling: { ratio: 0 },
    });
    const configure = (app: ReturnType<typeof createApp>): void => {
      app.use(tel.middleware());
      const router = createRouter();
      router.get('/users/:id', (ctx) => {
        ctx.json({ id: ctx.params.id });
      });
      app.use(router.routes());
    };

    for (const path of ['/users/101', '/users/202', '/missing-alpha', '/missing-beta']) {
      const app = createApp();
      configure(app);
      await app.ready();
      const res = await appFetch(app, new Request(`http://localhost${path}`));
      expect(res.status).toBe(path.startsWith('/users/') ? 200 : 404);
      await app.close();
    }

    const snap = tel.snapshot();
    const matched = snap.routes.filter((r) => r.routePattern === '/users/:id');
    const unmatched = snap.routes.filter((r) => r.routePattern === 'UNMATCHED');
    expect(matched.reduce((sum, r) => sum + r.count, 0)).toBe(2);
    expect(unmatched.reduce((sum, r) => sum + r.count, 0)).toBe(2);
    expect(snap.routes.some((r) => r.routePattern === '/users/101')).toBe(false);
    await tel.shutdown();
  });

  it('bounds telemetry shutdown inside app.close() when a sink hangs', async () => {
    const shutdown = vi.fn(() => new Promise<void>(() => undefined));
    const tel = createTelemetry({
      serviceName: 'hang-test',
      sinks: [{ shutdown }],
    });
    const app = createApp({
      router: createRouter(),
      telemetry: tel,
    });
    await app.ready();

    const t0 = performance.now();
    await app.close();
    const elapsed = performance.now() - t0;
    expect(elapsed).toBeLessThan(3500);
    expect(elapsed).toBeGreaterThanOrEqual(2000);
    expect(shutdown).toHaveBeenCalledTimes(1);
    expect(shutdown.mock.calls).toEqual([[2500]]);
  });

  it('nests middleware -> withSpan(ctx) -> withSpan(no-ctx) under one traceId with unique spanIds', async () => {
    const spans: { name: string; kind: string; traceId: string; spanId: string; parentSpanId?: string }[] = [];
    const tel = createTelemetry({
      serviceName: 'nested-tree-test',
      sampling: { ratio: 1.0 },
      sinks: [
        {
          onSpan(span) {
            spans.push(span);
          },
        },
      ],
    });
    const app = createApp({ router: createRouter(), telemetry: tel });
    app.use(async (_ctx, next) => {
      await next();
    });
    app.get('/items', async (ctx) => {
      await tel.withSpan(
        'db.outer',
        async () => {
          await tel.withSpan('db.inner.no_ctx', async () => 'ok');
        },
        { ctx },
      );
      ctx.send('ok');
    });
    await app.ready();

    const res = await appFetch(app, new Request('http://localhost/items'));
    expect(res.status).toBe(200);
    await app.close();

    expect(spans.map((s) => s.name)).toEqual([
      'db.inner.no_ctx',
      'db.outer',
      'handler:/items',
      'middleware:middleware#0',
      '/items',
    ]);
    expect(spans.map((s) => s.kind)).toEqual(['INTERNAL', 'INTERNAL', 'INTERNAL', 'INTERNAL', 'SERVER']);
    expect(spans).toHaveLength(5);

    const root = spans.find((s) => s.name === '/items');
    const mw = spans.find((s) => s.name.startsWith('middleware:'));
    const handler = spans.find((s) => s.name.startsWith('handler:'));
    const outer = spans.find((s) => s.name === 'db.outer');
    const inner = spans.find((s) => s.name === 'db.inner.no_ctx');

    expect(root?.name).toBe('/items');
    expect(mw?.name).toBe('middleware:middleware#0');
    expect(handler?.name).toBe('handler:/items');
    expect(outer?.name).toBe('db.outer');
    expect(inner?.name).toBe('db.inner.no_ctx');

    const traceIds = new Set(spans.map((s) => s.traceId));
    expect(traceIds.size).toBe(1);
    expect(new Set(spans.map((s) => s.spanId)).size).toBe(5);

    expect(mw!.parentSpanId).toBe(root!.spanId);
    expect(handler!.parentSpanId).toBe(mw!.spanId);
    expect(outer!.parentSpanId).toBe(handler!.spanId);
    expect(inner!.parentSpanId).toBe(outer!.spanId);
  });
});
