import { appFetch } from './_test-fetch';
import { describe, expect, it } from 'vitest';
import { createApp } from '@nextrush/core';
import { createRouter, endpoint } from '@nextrush/router';
import {
  captureError,
  createTracedFetch,
  isSampledTraceActive,
  logContext,
  observe,
  parseOtelEnv,
  runBackground,
  setContext,
  trace,
  wrap,
  type CorrelatedLogRecord,
  type SpanExportRecord,
} from '../index';

describe('RFC-056 v3.0 Adversarial Observability Suite (Functional, Security, Wide Events, Playback)', () => {
  it('fixes createTracedFetch traceparent propagation, SemConv attributes, URL redaction, and CLIENT 4xx/5xx errors', async () => {
    const spans: SpanExportRecord[] = [];
    const obs = observe({
      service: 'fetch-test',
      sample: 1,
      endpoints: false,
      sinks: [{ onSpan: (s) => spans.push(s) }],
    });

    let capturedTraceparent = '';
    let capturedHeaders: Headers | undefined;
    const mockFetch = createTracedFetch(
      async (_input, init) => {
        capturedHeaders = new Headers(init?.headers);
        capturedTraceparent = capturedHeaders.get('traceparent') ?? '';
        return new Response('unavailable', { status: 503 });
      },
      { telemetry: obs.telemetry },
    );

    const res = await mockFetch('https://payments.internal:8443/v1/charge?api_key=sk_live_secret123', {
      method: 'POST',
    });
    expect(res.status).toBe(503);

    const clientSpan = spans.find((s) => s.kind === 'CLIENT');
    expect(clientSpan?.traceId).toMatch(/^[0-9a-f]{32}$/);
    expect(clientSpan?.spanId).toMatch(/^[0-9a-f]{16}$/);
    expect(capturedTraceparent).toBe(`00-${clientSpan!.traceId}-${clientSpan!.spanId}-01`);
    expect(clientSpan!.name).toBe('POST payments.internal');
    expect(clientSpan!.attributes?.['http.request.method']).toBe('POST');
    expect(clientSpan!.attributes?.['url.full']).toBe('https://payments.internal:8443/v1/charge');
    expect(clientSpan!.attributes?.['server.address']).toBe('payments.internal');
    expect(clientSpan!.attributes?.['server.port']).toBe(8443);
    expect(clientSpan!.attributes?.['http.response.status_code']).toBe(503);
    expect(clientSpan!.statusCode).toBe(503);
    expect(clientSpan!.error).toBe(true);
    expect(capturedHeaders?.get('tracestate')).toBeNull();
    expect(capturedHeaders?.get('baggage')).toBeNull();
    await obs.shutdown();
  });

  it('instruments Functional per-route middlewares & handlers, honors endpoint({ trace: false }), and preserves sync wrap/trace', async () => {
    const spans: SpanExportRecord[] = [];
    const logs: CorrelatedLogRecord[] = [];
    const obs = observe({
      service: 'func-parity',
      sample: 1,
      endpoints: 'dev',
      sinks: [{ onSpan: (s) => spans.push(s), onLog: (l) => logs.push(l) }],
    });

    const ordersRepo = wrap('ordersRepo', {
      findItem: (id: string) => ({ id, price: 100 }),
      calcDiscount: (total: number) => total * 0.9,
    });

    const app = createApp({ router: createRouter(), telemetry: obs });
    app.get('/ping', endpoint({ trace: false }), (ctx) => ctx.send('pong'));
    app.get(
      '/orders/:id',
      endpoint({ trace: 'orders.get' }),
      async function authMw(_ctx, next) {
        await next();
      },
      async (ctx) => {
        setContext({ userId: 'user-42', tenantId: 'acme', tier: 'enterprise' });
        for (let i = 0; i < 6; i++) {
          ordersRepo.findItem(String(i));
        }
        const discounted = ordersRepo.calcDiscount(100);
        expect(typeof discounted).toBe('number');
        const syncVal = trace('tax.calc', () => discounted * 0.1, { 'db.system': 'postgresql' });
        expect(syncVal).toBe(9);
        const lc = logContext();
        expect(lc?.trace_id).toHaveLength(32);
        captureError(new Error('handled warning'), { token: 'Bearer eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiIxIn0.sig' });
        void runBackground('email.receipt', () => 'sent');
        return ctx.json({ ok: true, discounted });
      },
    );
    await app.ready();

    const pingRes = await appFetch(app, new Request('http://localhost/ping'));
    expect(pingRes.status).toBe(200);
    expect(spans.some((s) => s.name === 'handler:/ping')).toBe(false);

    const res = await appFetch(app, new Request('http://localhost/orders/99'));
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ ok: true, discounted: 90 });

    const names = spans.map((s) => s.name);
    expect(names).toContain('middleware:authMw');
    expect(names).toContain('handler:orders.get');
    expect(names).toContain('ordersRepo.findItem');
    expect(names).toContain('ordersRepo.calcDiscount');
    expect(names).toContain('tax.calc');

    const rootSpan = spans.find((s) => s.kind === 'SERVER' && s.name === '/orders/:id');
    expect(rootSpan?.attributes?.['nextrush.diag.n_plus_one']).toBe(true);
    expect(rootSpan?.attributes?.['enduser.id']).toBe('user-42');
    expect(rootSpan?.attributes?.['nextrush.tenant.id']).toBe('acme');

    const errSpan = spans.find((s) => s.name === 'error:Error');
    expect(errSpan?.attributes?.token).toBe('Bearer [REDACTED]');

    const bgSpan = spans.find((s) => s.name === 'email.receipt');
    expect(bgSpan?.links?.[0]?.traceId).toBe(rootSpan?.traceId);

    const wideEvent = logs.find(
      (l) => l.body === 'nextrush.event.v1' && l.attributes?.['http.route'] === '/orders/:id',
    );
    expect(wideEvent?.body).toBe('nextrush.event.v1');
    expect(wideEvent?.attributes?.['nextrush.diag.n_plus_one']).toBe(true);

    const prom = obs.toPrometheus();
    expect(prom).not.toContain('user-42');
    expect(prom).not.toContain('acme');

    const recentRes = await appFetch(app, new Request('http://localhost/_nextrush/traces/recent?limit=5'));
    expect(recentRes.status).toBe(200);
    const recentBody = (await recentRes.json()) as { traces: { traceId: string }[] };
    expect(recentBody.traces.length).toBeGreaterThan(0);

    const byIdRes = await appFetch(app, new Request(`http://localhost/_nextrush/traces/${rootSpan!.traceId}`));
    expect(byIdRes.status).toBe(200);

    expect(isSampledTraceActive()).toBe(false);
    await app.close();
  });

  it('decodes OTEL header/resource values and ignores default health routes', async () => {
    const parsed = parseOtelEnv((k) => {
      const env: Record<string, string> = {
        OTEL_SERVICE_NAME: 'billing-api',
        OTEL_EXPORTER_OTLP_HEADERS: 'Authorization=Basic%20abc%3D%3D,x-team=core',
        OTEL_RESOURCE_ATTRIBUTES: 'deployment.region=us-east-1',
        OTEL_TRACES_SAMPLER: 'parentbased_traceidratio',
        OTEL_TRACES_SAMPLER_ARG: '0.25',
      };
      return env[k];
    });
    expect(parsed.serviceName).toBe('billing-api');
    expect(parsed.headers?.Authorization).toBe('Basic abc==');
    expect(parsed.resourceAttributes?.['deployment.region']).toBe('us-east-1');
    expect(parsed.sampleRatio).toBe(0.25);

    const spans: SpanExportRecord[] = [];
    const obs = observe({
      service: 'noise-test',
      sample: 1,
      endpoints: false,
      sinks: [{ onSpan: (s) => spans.push(s) }],
    });
    const app = createApp({ router: createRouter(), telemetry: obs });
    app.get('/healthz', (ctx) => ctx.send('ok'));
    await app.ready();
    const res = await appFetch(app, new Request('http://localhost/healthz'));
    expect(res.status).toBe(200);
    expect(spans.length).toBe(0);
    await app.close();
  });
});
