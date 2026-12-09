import { RESOLVED_PROMISE, type Context } from '@nextrush/types';
import { describe, expect, it, vi } from 'vitest';

import {
  CardinalityGuard,
  DEFAULT_MAX_SERIES,
  OVERFLOW_SERIES_KEY,
  TelemetryConfigError,
  UNMATCHED_ROUTE_ID,
  UNMATCHED_ROUTE_PATTERN,
  createTelemetry,
  createTracedFetch,
  formatTraceparent,
  getLogCorrelation,
  getTraceContext,
  injectTraceHeaders,
  nameMiddleware,
  parseBaggage,
  parseTraceparent,
  parseTracestate,
  serializeBaggage,
  telemetry,
} from '../index';

function createMockContext(overrides: Partial<{
  method: string;
  path: string;
  routePattern: string;
  headers: Record<string, string>;
  query: Record<string, string>;
  status: number;
}> = {}): {
  ctx: Context;
  resHeaders: Record<string, string>;
  sentBody: unknown;
  sentStatus: number | undefined;
} {
  const reqHeaders = new Map<string, string>();
  for (const [k, v] of Object.entries(overrides.headers ?? {})) {
    reqHeaders.set(k.toLowerCase(), v);
  }
  const resHeaders: Record<string, string> = {};
  let sentBody: unknown;
  let sentStatus: number | undefined;

  const ctx = {
    method: overrides.method ?? 'GET',
    url: overrides.path ?? '/test',
    path: overrides.path ?? '/test',
    routePattern: overrides.routePattern,
    query: overrides.query ?? {},
    headers: overrides.headers ?? {},
    ip: '127.0.0.1',
    params: {},
    status: overrides.status ?? 200,
    state: {},
    get(name: string) {
      return reqHeaders.get(name.toLowerCase());
    },
    set(name: string, value: string) {
      resHeaders[name] = value;
    },
    json(data: unknown, statusOrOpts?: number) {
      sentBody = data;
      sentStatus = typeof statusOrOpts === 'number' ? statusOrOpts : ctx.status;
    },
    send(data: unknown, statusOrOpts?: number) {
      sentBody = data;
      sentStatus = typeof statusOrOpts === 'number' ? statusOrOpts : ctx.status;
    },
    next: () => RESOLVED_PROMISE,
  } as unknown as Context;

  return {
    ctx,
    resHeaders,
    get sentBody() {
      return sentBody;
    },
    get sentStatus() {
      return sentStatus;
    },
  };
}

describe('Adversarial Cardinality & Prototype Pollution', () => {
  it('defaults maxSeries to 1000 and routes 10k dynamic tenantIds into overflow bucket', () => {
    const warnings: string[] = [];
    const guard = new CardinalityGuard({
      onWarn: (code, msg) => warnings.push(`${code}:${msg}`),
    });

    expect(guard.maxSeries).toBe(DEFAULT_MAX_SERIES);
    expect(guard.maxSeries).toBe(1000);

    for (let i = 0; i < 10_000; i++) {
      const res = guard.resolve('http_custom_requests', { tenantId: `tenant_${i}` });
      if (i < 1000) {
        expect(res.overflowed).toBe(false);
      } else {
        expect(res.overflowed).toBe(true);
        expect(res.labels[OVERFLOW_SERIES_KEY]).toBe('true');
      }
    }

    expect(guard.size).toBe(1001);
    expect(guard.overflowCount).toBe(9000);
    expect(warnings.length).toBe(1);
    expect(warnings[0]).toContain('TELEMETRY_CARDINALITY_SUSPECT_KEY');

    guard.reset();
    expect(guard.size).toBe(0);
    expect(guard.overflowCount).toBe(0);
  });

  it('strips prototype-pollution keys (__proto__, constructor, prototype, toString) safely', () => {
    const guard = new CardinalityGuard({ warnHighCardinalityKeys: false });
    const malicious = JSON.parse(
      '{"__proto__":"polluted","constructor":"bad","prototype":"x","toString":"y","tier":"pro"}',
    ) as Record<string, string>;

    const resolved = guard.resolve('safe_metric', malicious);
    expect(Object.getPrototypeOf(resolved.labels)).toBeNull();
    expect(resolved.labels['tier']).toBe('pro');
    expect('__proto__' in resolved.labels).toBe(false);
    expect('constructor' in resolved.labels).toBe(false);
    expect('prototype' in resolved.labels).toBe(false);
    expect('toString' in resolved.labels).toBe(false);
    expect(({} as Record<string, unknown>)['polluted']).toBeUndefined();
  });

  it('collapses 100k random 404 flood into 1 UNMATCHED route series', () => {
    const tel = createTelemetry({ serviceName: 'flood-test' });
    for (let i = 0; i < 100_000; i++) {
      const { ctx } = createMockContext({ path: `/nonexistent/${i}`, status: 404 });
      const token = tel.observer.onRequestStart(ctx, 1_000_000);
      tel.observer.onRequestEnd(token, 404, 0, 0, false);
    }

    const snap = tel.snapshot();
    expect(snap.routes.length).toBe(1);
    expect(snap.routes[0]!.routeId).toBe(UNMATCHED_ROUTE_ID);
    expect(snap.routes[0]!.routePattern).toBe(UNMATCHED_ROUTE_PATTERN);
    expect(snap.routes[0]!.statusClass).toBe('4xx');
    expect(snap.routes[0]!.count).toBe(100_000);
    expect(snap.selfTelemetry.activeRoutes).toBe(1);
  });
});

describe('Adversarial W3C Trace Context & Fail-Closed Baggage', () => {
  it('parses valid 55-char traceparent and rejects all malformed variants', () => {
    const valid = '00-4bf92f3577b34da6a3ce929d0e0e4736-00f067aa0ba902b7-01';
    const parsed = parseTraceparent(valid);
    expect(parsed).toEqual({
      version: '00',
      traceId: '4bf92f3577b34da6a3ce929d0e0e4736',
      parentId: '00f067aa0ba902b7',
      traceFlags: 1,
      sampled: true,
    });
    expect(formatTraceparent(parsed!.traceId, parsed!.parentId, parsed!.sampled)).toBe(valid);

    const invalidCases = [
      undefined,
      '',
      '00-4bf92f3577b34da6a3ce929d0e0e4736-00f067aa0ba902b7-0',
      '00-4bf92f3577b34da6a3ce929d0e0e4736-00f067aa0ba902b7-010',
      '00-4BF92F3577B34DA6A3CE929D0E0E4736-00f067aa0ba902b7-01',
      'ff-4bf92f3577b34da6a3ce929d0e0e4736-00f067aa0ba902b7-01',
      '00-00000000000000000000000000000000-00f067aa0ba902b7-01',
      '00-4bf92f3577b34da6a3ce929d0e0e4736-0000000000000000-01',
      '00_4bf92f3577b34da6a3ce929d0e0e4736-00f067aa0ba902b7-01',
      '00-4bf92f3577b34da6a3ce929d0e0e4736_00f067aa0ba902b7-01',
      '00-4bf92f3577b34da6a3ce929d0e0e4736-00f067aa0ba902b7_01',
      'zz-4bf92f3577b34da6a3ce929d0e0e4736-00f067aa0ba902b7-01',
      '00-4bf92f3577b34da6a3ce929d0e0e4736-00f067aa0ba902b7-gg',
    ];
    for (const bad of invalidCases) {
      expect(parseTraceparent(bad)).toBeUndefined();
    }
  });

  it('caps tracestate at 512 bytes', () => {
    expect(parseTracestate(undefined)).toBeUndefined();
    expect(parseTracestate('   ')).toBeUndefined();
    const longState = 'k=' + 'a'.repeat(700);
    expect(parseTracestate(longState)!.length).toBe(512);
  });

  it('enforces fail-closed baggage defaults, allowKeys, maxEntries=8, and 64 KiB bomb rejection', () => {
    expect(parseBaggage('tenant=evil,role=admin', undefined)).toBeUndefined();
    expect(parseBaggage('tenant=evil', { acceptInbound: false })).toBeUndefined();

    const bomb = 'a=1,'.repeat(16_384);
    expect(parseBaggage(bomb, { acceptInbound: true, allowKeys: ['a'] })).toBeUndefined();

    const many = Array.from({ length: 20 }, (_, i) => `k${i}=v${i}`).join(',');
    const parsedMany = parseBaggage(many, { acceptInbound: true });
    expect(parsedMany?.size).toBe(8);

    const allowFiltered = parseBaggage('a=1,secret=xyz,b=2%203', {
      acceptInbound: true,
      allowKeys: ['a', 'b'],
    });
    expect(allowFiltered?.get('a')).toBe('1');
    expect(allowFiltered?.get('b')).toBe('2 3');
    expect(allowFiltered?.has('secret')).toBe(false);

    expect(serializeBaggage(allowFiltered, ['b'])).toBe('b=2%203');
  });

  it('throws TELEMETRY_UNSAFE_BAGGAGE in production when acceptInbound=true without trust/allowKeys', () => {
    expect(() =>
      createTelemetry({
        serviceName: 'unsafe-baggage',
        environment: 'production',
        baggage: { acceptInbound: true },
      }),
    ).toThrowError(TelemetryConfigError);

    try {
      createTelemetry({
        serviceName: 'unsafe-baggage',
        environment: 'production',
        baggage: { acceptInbound: true },
      });
    } catch (err) {
      expect(err).toBeInstanceOf(TelemetryConfigError);
      expect((err as TelemetryConfigError).code).toBe('TELEMETRY_UNSAFE_BAGGAGE');
      expect((err as TelemetryConfigError).fix).toContain('acceptInbound');
    }
  });
});

describe('Telemetry Endpoints, Tracing, Formatters, and Lifecycle', () => {
  it('enforces mandatory authorize in production for metricsHandler', async () => {
    const tel = createTelemetry({ serviceName: 'prod-svc', environment: 'production' });
    expect(() => tel.metricsHandler()).toThrowError(TelemetryConfigError);

    try {
      tel.metricsHandler();
    } catch (err) {
      expect((err as TelemetryConfigError).code).toBe('TELEMETRY_ENDPOINT_UNPROTECTED');
    }

    const handler = tel.metricsHandler({
      authorize: (ctx) => ctx.get('authorization') === 'Bearer secret',
    });

    const denied = createMockContext();
    await handler(denied.ctx, () => RESOLVED_PROMISE);
    expect(denied.sentStatus).toBe(403);

    const allowed = createMockContext({
      headers: { authorization: 'Bearer secret', accept: 'application/json' },
    });
    await handler(allowed.ctx, () => RESOLVED_PROMISE);
    expect(allowed.sentStatus).toBe(200);
    expect((allowed.sentBody as { schemaVersion: string }).schemaVersion).toBe('1.0');
  });

  it('serves Prometheus 0.0.4 and OpenMetrics 1.0 with Exemplars', async () => {
    const tel = createTelemetry({
      serviceName: 'prom-svc',
      enableHdrHistogram: true,
      hdrSignificantDigits: 3,
      exposeTraceIdHeader: true,
      serverTiming: true,
      cardinality: {
        allowedTenantTiers: ['pro', 'enterprise'],
        resolveTenantTier: (ctx) => ctx.get('x-tier'),
      },
    });

    const mw = tel.middleware();
    const { ctx, resHeaders } = createMockContext({
      routePattern: '/orders/:id',
      headers: {
        traceparent: '00-4bf92f3577b34da6a3ce929d0e0e4736-00f067aa0ba902b7-01',
        'x-tier': 'enterprise',
      },
    });

    await mw(ctx, async () => {
      ctx.status = 201;
    });

    expect(resHeaders['X-Trace-Id']).toBe('4bf92f3577b34da6a3ce929d0e0e4736');
    expect(resHeaders['Server-Timing']).toContain('prom-svc;dur=');

    const logCorr = getLogCorrelation(ctx);
    expect(logCorr).toEqual({
      trace_id: '4bf92f3577b34da6a3ce929d0e0e4736',
      span_id: getTraceContext(ctx)!.spanId,
      trace_flags: '01',
    });

    const promText = tel.toPrometheus();
    expect(promText).toContain('nextrush_http_request_duration_ms_bucket{route="/orders/:id",status_class="2xx",tier="enterprise",le="+Inf"} 1');
    expect(promText).not.toContain('# EOF');

    const openMetrics = tel.toPrometheus({ openMetrics: true, exemplars: true });
    expect(openMetrics).toContain('# {trace_id="4bf92f3577b34da6a3ce929d0e0e4736"');
    expect(openMetrics).toContain('# EOF');

    const handler = tel.metricsHandler({ allowUnauthenticatedInProduction: true });
    const omReq = createMockContext({ query: { format: 'openmetrics' } });
    await handler(omReq.ctx, () => RESOLVED_PROMISE);
    expect(omReq.resHeaders['Content-Type']).toContain('application/openmetrics-text');
  });

  it('propagates traceparent in injectTraceHeaders & createTracedFetch and records custom metrics', async () => {
    const exportedSpans: unknown[] = [];
    const flushSpy = vi.fn(async () => {});
    const shutdownSpy = vi.fn(async () => {});

    const tel = createTelemetry({
      serviceName: 'client-svc',
      sinks: [
        {
          onSpan: (s) => exportedSpans.push(s),
          flush: flushSpy,
          shutdown: shutdownSpy,
        },
      ],
    });

    const mw = tel.middleware();
    const { ctx } = createMockContext({
      headers: {
        traceparent: '00-aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa-bbbbbbbbbbbbbbbb-01',
        tracestate: 'vendor=1',
      },
    });
    await mw(ctx, () => RESOLVED_PROMISE);

    const plainHeaders: Record<string, string> = {};
    injectTraceHeaders(plainHeaders, ctx);
    expect(plainHeaders['traceparent']).toMatch(/^00-aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa-[0-9a-f]{16}-01$/);
    expect(plainHeaders['tracestate']).toBe('vendor=1');

    const mockFetch = vi.fn(async (_input: RequestInfo | URL, init?: RequestInit) => {
      const h = new Headers(init?.headers);
      expect(h.get('traceparent')).toMatch(/^00-aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa-[0-9a-f]{16}-01$/);
      return new Response('ok', { status: 200 });
    });

    const tracedFetch = createTracedFetch(mockFetch, { ctx, telemetry: tel });
    const res = await tracedFetch('https://api.example.com/data');
    expect(res.status).toBe(200);
    expect(exportedSpans.length).toBe(2);

    const counter = tel.counter('jobs_processed');
    counter.inc(2, { queue: 'emails' });
    const hist = tel.histogram('job_duration_ms');
    hist.observe(42, { queue: 'emails' });
    const gauge = tel.gauge('queue_depth');
    gauge.set(5, { queue: 'emails' });
    gauge.inc(2, { queue: 'emails' });
    gauge.dec(1, { queue: 'emails' });

    const snap = tel.snapshot();
    expect(snap.customMetrics.counters['jobs_processed']![0]!.value).toBe(2);
    expect(snap.customMetrics.gauges['queue_depth']![0]!.value).toBe(6);
    expect(snap.customMetrics.histograms['job_duration_ms']![0]!.count).toBe(1);

    const prom = tel.toPrometheus();
    expect(prom).toContain('jobs_processed{queue="emails"} 2');
    expect(prom).toContain('queue_depth{queue="emails"} 6');
    expect(prom).toContain('job_duration_ms_sum{queue="emails"} 42');
    expect(prom).toContain('job_duration_ms_count{queue="emails"} 1');

    const flushRes = await tel.flush();
    expect(flushRes.flushed).toBe(true);
    expect(flushSpy).toHaveBeenCalledTimes(1);

    await tel.shutdown();
    expect(shutdownSpy).toHaveBeenCalledTimes(1);
  });

  it('supports telemetry() shorthand and nameMiddleware()', async () => {
    const inner = nameMiddleware('authGuard', (_ctx, next) => (next ? next() : RESOLVED_PROMISE));
    expect(typeof inner).toBe('function');

    const mw = telemetry({ serviceName: 'short-svc' });
    const { ctx } = createMockContext();
    await expect(
      mw(ctx, () => {
        throw new Error('boom');
      }),
    ).rejects.toThrow('boom');
  });
});
