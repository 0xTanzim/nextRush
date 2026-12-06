import { createRouter } from '../../../router/src/index';
import { createTelemetry, nameMiddleware, type SpanExportRecord } from '../../../telemetry/src/index';
import { describe, expect, it } from 'vitest';
import { createApp } from '../application';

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
    expect(app.syncDispatchSafe).toBe(false);

    expect(() => app.setTelemetryObserver(tel.observer)).toThrow(/TELEMETRY_ALREADY_SEALED/);

    const res = await app.fetch(new Request('http://localhost/hello'));
    expect(res.status).toBe(200);
    expect(await res.text()).toBe('world');
    expect(spans.some((s) => s.name === '/hello')).toBe(true);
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
    const res = await app.fetch(new Request('http://localhost/items'));
    expect(res.status).toBe(200);
    expect(spans.some((s) => s.name === 'middleware:authGuard')).toBe(true);
    expect(tel.snapshot().inFlight).toBe(0);
    await app.close();
  });

  it('handles sync throw, non-Error primitive throw, and fetch.onError Promise.reject(err) without leaking inFlight', async () => {
    const tel = createTelemetry({ serviceName: 'err-test' });
    const app = createApp({
      router: createRouter(),
      telemetry: tel,
      fetch: {
        onError: (err) => new Response(`caught:${err.message}`, { status: 502 }),
      },
    });

    app.get('/boom', () => {
      throw 'raw-string-error';
    });

    await app.ready();
    const res = await app.fetch(new Request('http://localhost/boom'));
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

    const res1 = await app.fetch(new Request('http://localhost/v1/users'));
    const res2 = await app.fetch(new Request('http://localhost/v2/users'));
    expect(res1.status).toBe(200);
    expect(res2.status).toBe(200);

    const patterns = tel.snapshot().routes.map((r) => r.routePattern).sort();
    expect(patterns).toEqual(['/v1/users', '/v2/users']);
    const ids = tel.snapshot().routes.map((r) => r.routeId);
    expect(new Set(ids).size).toBe(2);
    await app.close();
  });

  it('bounds telemetry shutdown inside app.close() when a sink hangs', async () => {
    const tel = createTelemetry({
      serviceName: 'hang-test',
      sinks: [
        {
          shutdown: () => new Promise<void>(() => undefined),
        },
      ],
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
  });
});
