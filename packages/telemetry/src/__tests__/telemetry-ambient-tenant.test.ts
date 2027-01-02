import { createApp as createBareApp } from '@nextrush/core';
import { createRouter } from '@nextrush/router';
import { TENANT_CONTEXT_KEY } from '@nextrush/stage-meta';
import { describe, expect, it } from 'vitest';
import { createTelemetry, getTelemetryInternal } from '../core/telemetry';
import type { CorrelatedLogRecord, SpanExportRecord, TelemetrySink } from '../core/types';
import { appRequest } from './_test-fetch';

function createCapturingSink(): {
  readonly sink: TelemetrySink;
  readonly spans: SpanExportRecord[];
  readonly logs: CorrelatedLogRecord[];
} {
  const spans: SpanExportRecord[] = [];
  const logs: CorrelatedLogRecord[] = [];
  return {
    spans,
    logs,
    sink: {
      onSpan(span) {
        spans.push(span);
      },
      onLog(record) {
        logs.push(record);
      },
    },
  };
}

function makeApp() {
  return createBareApp({ router: createRouter() });
}

describe('telemetry ambient tenant correlation', () => {
  it('populates ambient tenant id, region, and cell on sampled spans and wide events when readAmbientTenant is true', async () => {
    const capture = createCapturingSink();
    const telemetry = createTelemetry({
      serviceName: 'tenancy-test',
      readAmbientTenant: true,
      sampling: { ratio: 1 },
      wideEvents: 'sampled',
      sinks: [capture.sink],
    });

    const app = makeApp();
    app.use(telemetry.middleware());
    app.use(async (ctx, next) => {
      Object.defineProperty(ctx.state, TENANT_CONTEXT_KEY, {
        value: { tenantId: 'acme', path: [], region: 'eu-west', cell: 'c2' },
        enumerable: false,
        configurable: true,
      });
      await next();
    });
    app.get('/orders', (ctx) => ctx.json({ ok: true }));

    const res = await appRequest(app, '/orders');
    expect(res.status).toBe(200);

    const span = capture.spans.find((s) => s.kind === 'SERVER');
    const wide = capture.logs.find((l) => l.body === 'nextrush.event.v1');
    expect(span?.attributes?.['nextrush.tenant.id']).toBe('acme');
    expect(span?.attributes?.['nextrush.tenant.region']).toBe('eu-west');
    expect(span?.attributes?.['nextrush.tenant.cell']).toBe('c2');
    expect(wide?.attributes?.['nextrush.tenant.id']).toBe('acme');
    expect(wide?.attributes?.['nextrush.tenant.region']).toBe('eu-west');
    expect(wide?.attributes?.['nextrush.tenant.cell']).toBe('c2');
  });

  it('gives explicit setUserContext tenantId precedence without mixing ambient region or cell', async () => {
    const capture = createCapturingSink();
    const telemetry = createTelemetry({
      serviceName: 'tenancy-precedence',
      readAmbientTenant: true,
      sampling: { ratio: 1 },
      wideEvents: 'sampled',
      sinks: [capture.sink],
    });

    const app = makeApp();
    app.use(telemetry.middleware());
    app.use(async (ctx, next) => {
      Object.defineProperty(ctx.state, TENANT_CONTEXT_KEY, {
        value: { tenantId: 'tenant-a', path: [], region: 'eu-west', cell: 'c1' },
        enumerable: false,
        configurable: true,
      });
      await next();
    });
    app.get('/override', (ctx) => {
      getTelemetryInternal(telemetry)?.setUserContext({ tenantId: 'tenant-b' });
      ctx.json({ ok: true });
    });

    const res = await appRequest(app, '/override');
    expect(res.status).toBe(200);

    const span = capture.spans.find((s) => s.kind === 'SERVER');
    const wide = capture.logs.find((l) => l.body === 'nextrush.event.v1');
    expect(span?.attributes?.['nextrush.tenant.id']).toBe('tenant-b');
    expect(span?.attributes?.['nextrush.tenant.region']).toBeUndefined();
    expect(span?.attributes?.['nextrush.tenant.cell']).toBeUndefined();
    expect(wide?.attributes?.['nextrush.tenant.id']).toBe('tenant-b');
    expect(wide?.attributes?.['nextrush.tenant.region']).toBeUndefined();
    expect(wide?.attributes?.['nextrush.tenant.cell']).toBeUndefined();
  });

  it('never leaks ambient tenant ids into Prometheus metrics and runs redaction hooks', async () => {
    const capture = createCapturingSink();
    const telemetry = createTelemetry({
      serviceName: 'tenancy-cardinality',
      readAmbientTenant: true,
      cardinality: { allowedTenantTiers: ['pro'] },
      sampling: { ratio: 1 },
      redaction: {
        redactAttribute: (key, value) =>
          key === 'nextrush.tenant.id' ? `masked:${String(value)}` : value,
      },
      sinks: [capture.sink],
    });

    const app = makeApp();
    app.use(telemetry.middleware());
    app.use(async (ctx, next) => {
      const id = ctx.get('x-test-tenant') ?? 'tenant-0';
      Object.defineProperty(ctx.state, TENANT_CONTEXT_KEY, {
        value: { tenantId: id, path: [], region: `region-${id}`, cell: `cell-${id}` },
        enumerable: false,
        configurable: true,
      });
      await next();
    });
    app.get('/ping', (ctx) => ctx.json({ ok: true }));

    for (let i = 0; i < 500; i++) {
      const res = await appRequest(app, '/ping', {
        headers: { 'x-test-tenant': `tenant-unique-${String(i)}` },
      });
      expect(res.status).toBe(200);
    }

    const prom = telemetry.toPrometheus();
    expect(prom).not.toContain('tenant-unique-');
    expect(prom).not.toContain('region-tenant-unique-');
    expect(prom).not.toContain('cell-tenant-unique-');

    const serverSpans = capture.spans.filter((s) => s.kind === 'SERVER');
    expect(serverSpans.length).toBe(500);
    expect(serverSpans[0]?.attributes?.['nextrush.tenant.id']).toBe('masked:tenant-unique-0');
    expect(serverSpans[499]?.attributes?.['nextrush.tenant.id']).toBe('masked:tenant-unique-499');
  });

  it('keeps concurrent requests isolated with zero cross-request tenant bleed', async () => {
    const capture = createCapturingSink();
    const telemetry = createTelemetry({
      serviceName: 'tenancy-concurrency',
      readAmbientTenant: true,
      sampling: { ratio: 1 },
      sinks: [capture.sink],
    });

    const app = makeApp();
    app.use(telemetry.middleware());
    app.use(async (ctx, next) => {
      const id = ctx.get('x-test-tenant') ?? 'missing';
      Object.defineProperty(ctx.state, TENANT_CONTEXT_KEY, {
        value: { tenantId: id, path: [], region: `reg-${id}` },
        enumerable: false,
        configurable: true,
      });
      await new Promise((resolve) => setTimeout(resolve, 2));
      await next();
    });
    app.get('/work', (ctx) => ctx.json({ ok: true }));

    await Promise.all(
      Array.from({ length: 20 }, (_, i) =>
        appRequest(app, '/work', {
          headers: { 'x-test-tenant': `concurrent-${String(i)}` },
        }),
      ),
    );

    const serverSpans = capture.spans.filter((s) => s.kind === 'SERVER');
    expect(serverSpans.length).toBe(20);
    const seen = new Set(serverSpans.map((s) => s.attributes?.['nextrush.tenant.id']));
    expect(seen.size).toBe(20);
    for (const span of serverSpans) {
      const tid = span.attributes?.['nextrush.tenant.id'];
      expect(span.attributes?.['nextrush.tenant.region']).toBe(`reg-${String(tid)}`);
    }
  });

  it('omits ambient tenant attributes when readAmbientTenant is false or omitted', async () => {
    const capture = createCapturingSink();
    const telemetry = createTelemetry({
      serviceName: 'tenancy-default-off',
      sampling: { ratio: 1 },
      wideEvents: 'sampled',
      sinks: [capture.sink],
    });

    const app = makeApp();
    app.use(telemetry.middleware());
    app.use(async (ctx, next) => {
      Object.defineProperty(ctx.state, TENANT_CONTEXT_KEY, {
        value: { tenantId: 'acme', path: [], region: 'us-east', cell: 'c1' },
        enumerable: false,
        configurable: true,
      });
      await next();
    });
    app.get('/orders', (ctx) => ctx.json({ ok: true }));

    const res = await appRequest(app, '/orders');
    expect(res.status).toBe(200);

    const span = capture.spans.find((s) => s.kind === 'SERVER');
    const wide = capture.logs.find((l) => l.body === 'nextrush.event.v1');
    expect(span?.attributes?.['nextrush.tenant.id']).toBeUndefined();
    expect(span?.attributes?.['nextrush.tenant.region']).toBeUndefined();
    expect(span?.attributes?.['nextrush.tenant.cell']).toBeUndefined();
    expect(wide?.attributes?.['nextrush.tenant.id']).toBeUndefined();
  });
});
