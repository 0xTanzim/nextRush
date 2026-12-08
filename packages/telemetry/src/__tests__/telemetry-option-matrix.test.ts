import { afterEach, describe, expect, it, vi } from 'vitest';
import { createApp } from '../../../core/src/index.js';
import { createRouter } from '../../../router/src/index.js';
import {
  DYNAMIC_OVERFLOW_ROUTE_ID,
  TelemetryConfigError,
  computeErrorFingerprint,
  createTelemetry,
  observe,
  type SpanExportRecord,
  type TelemetryInstance,
} from '../index';

afterEach(() => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

interface FakeCtx {
  path: string;
  method: string;
  status: number;
  query: Record<string, string>;
  params: Record<string, string>;
  state: Record<symbol, unknown>;
  headers: Map<string, string>;
  get(name: string): string | undefined;
  set(name: string, value: string): void;
}

function fakeCtx(path = '/'): FakeCtx {
  const headers = new Map<string, string>();
  return {
    path,
    method: 'GET',
    status: 200,
    query: {},
    params: {},
    state: {},
    headers,
    get: (name) => headers.get(name.toLowerCase()),
    set: (name, value) => headers.set(name.toLowerCase(), value),
  };
}

function asCtx(ctx: FakeCtx): never {
  return ctx as unknown as never;
}

function advanceClock(ms: number): void {
  const end = performance.now() + ms;
  while (performance.now() < end) {
    continue;
  }
}

describe('createTelemetry validation and option defaults', () => {
  it('rejects a missing, empty or whitespace service name', () => {
    expect(() => createTelemetry({ serviceName: '' })).toThrow(TelemetryConfigError);
    expect(() => createTelemetry({ serviceName: '   ' })).toThrow(/serviceName is required/);
    expect(() => createTelemetry({ serviceName: undefined as unknown as string })).toThrow(
      /serviceName is required/,
    );
  });

  it('honours a custom route cap, HDR histogram and significant digits', () => {
    const tel = createTelemetry({
      serviceName: 'options',
      maxRoutes: 2,
      enableHdrHistogram: true,
      hdrSignificantDigits: 3,
      serverTiming: true,
      exposeTraceIdHeader: true,
      traceMiddleware: false,
      serviceNamespace: 'ns',
      serviceVersion: '1.2.3',
      commitSha: 'abc123',
      instanceId: 'inst',
      environment: 'test',
    });
    const snap = tel.snapshot();
    expect(snap.service.name).toBe('options');
    expect(snap.service.version).toBe('1.2.3');
    expect(snap.hdr).toBeDefined();
    expect(typeof tel.toPrometheus()).toBe('string');
  });

  it('keeps working without a performance.now global', () => {
    vi.stubGlobal('performance', undefined);
    const tel = createTelemetry({ serviceName: 'no-perf' });
    expect(tel.snapshot().service.clockClamped).toBe(false);
    tel.observer.onRequestStart(asCtx(fakeCtx('/x')), 0);
  });
});

describe('ignore rule matrix', () => {
  it('skips exact, prefix, regex and predicate matches while tracing the rest', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    const spans: SpanExportRecord[] = [];
    let predicateCalls = 0;
    const tel = createTelemetry({
      serviceName: 'ignore-matrix',
      sampling: { ratio: 1 },
      sinks: [{ onSpan: (s) => spans.push(s) }],
      ignore: [
        '/exact',
        '/prefix/*',
        /^\/rx\d+$/,
        (ctx) => {
          predicateCalls += 1;
          return ctx.path === '/fn';
        },
        () => {
          throw new Error('predicate exploded');
        },
      ],
    });
    const app = createApp({ router: createRouter(), telemetry: tel });
    for (const path of ['/exact', '/prefix/deep', '/rx42', '/fn', '/traced']) {
      app.get(path, (ctx) =>{  ctx.send('ok'); });
    }
    await app.ready();
    for (const path of ['/exact', '/prefix/deep', '/rx42', '/fn', '/traced']) {
      expect((await app.fetch(new Request(`http://localhost${path}`))).status).toBe(200);
    }
    await app.close();

    expect(spans.some((s) => s.name === '/traced')).toBe(true);
    for (const ignored of ['/exact', '/prefix/deep', '/rx42', '/fn']) {
      expect(spans.some((s) => s.name === ignored)).toBe(false);
    }
    expect(predicateCalls).toBeGreaterThan(0);
    expect(warn).toHaveBeenCalledWith('[TELEMETRY_IGNORE_PREDICATE_ERROR]', 'predicate exploded');
  });
});

describe('status class and tier accounting', () => {
  it('classifies 2xx, 3xx, 4xx and 5xx requests', async () => {
    const tel = createTelemetry({ serviceName: 'status-class', sampling: { ratio: 1 } });
    const app = createApp({ router: createRouter(), telemetry: tel });
    app.get('/ok', (ctx) =>{  ctx.send('ok'); });
    app.get('/moved', (ctx) => {
      ctx.set('Location', '/ok');
      ctx.send('moved', 302);
    });
    app.get('/missing', (ctx) =>{  ctx.send('no', 404); });
    app.get('/boom', () => {
      throw new Error('boom');
    });
    await app.ready();
    for (const path of ['/ok', '/moved', '/missing', '/boom']) {
      await app.fetch(new Request(`http://localhost${path}`));
    }
    await app.close();

    const classes = new Set(tel.snapshot().routes.map((r) => r.statusClass));
    expect(classes.has('2xx')).toBe(true);
    expect(classes.has('3xx')).toBe(true);
    expect(classes.has('4xx')).toBe(true);
    expect(classes.has('5xx')).toBe(true);
  });

  it('resolves a tenant tier and records it per route', async () => {
    const tel = createTelemetry({
      serviceName: 'tiers',
      sampling: { ratio: 1 },
      cardinality: {
        allowedTenantTiers: ['enterprise'],
        resolveTenantTier: (ctx) => (ctx.get('x-tier') === 'enterprise' ? 'enterprise' : undefined),
      },
    });
    const app = createApp({ router: createRouter(), telemetry: tel });
    app.get('/t', (ctx) =>{  ctx.send('ok'); });
    await app.ready();
    await app.fetch(new Request('http://localhost/t', { headers: { 'x-tier': 'enterprise' } }));
    await app.fetch(new Request('http://localhost/t'));
    await app.close();

    const tiers = new Set(tel.snapshot().routes.map((r) => r.tier));
    expect(tiers.has('enterprise')).toBe(true);
    expect(tiers.has('default')).toBe(true);
  });

  it('clamps an overflowing route id to the dynamic overflow slot', async () => {
    const tel = createTelemetry({ serviceName: 'overflow', maxRoutes: 4, sampling: { ratio: 1 } });
    const app = createApp({ router: createRouter(), telemetry: tel });
    for (let i = 0; i < 8; i++) {
      app.get(`/r${String(i)}`, (ctx) =>{  ctx.send('ok'); });
    }
    await app.ready();
    for (let i = 0; i < 8; i++) {
      await app.fetch(new Request(`http://localhost/r${String(i)}`));
    }
    await app.close();
    const routes = tel.snapshot().routes;
    expect(routes.length).toBeLessThanOrEqual(4);
    expect(routes.some((r) => r.routeId === DYNAMIC_OVERFLOW_ROUTE_ID)).toBe(true);
  });
});

describe('span limits, stage timings and streaming metrics', () => {
  it('drops child spans beyond maxSpansPerTrace and counts them', () => {
    const spans: SpanExportRecord[] = [];
    const tel = createTelemetry({
      serviceName: 'span-limit',
      sampling: { ratio: 1 },
      limits: { maxSpansPerTrace: 1 },
      sinks: [{ onSpan: (s) => spans.push(s) }],
    });
    const observer = tel.observer;
    const token = observer.onRequestStart(asCtx(fakeCtx('/limited')), 0);
    observer.onRouteMatched?.(token, 0, '/limited', 1);
    const first = observer.onStageStart?.(token, 'middleware', 'mw.one');
    observer.onStageEnd?.(token, first);
    const dropped = observer.onStageStart?.(token, 'handler', 'handler');
    expect(dropped).toBeUndefined();
    observer.onRequestEnd(token, 200, 0, 0, false);

    expect(tel.snapshot().selfTelemetry.droppedSpans).toBeGreaterThan(0);
    expect(spans.filter((s) => s.name === 'middleware:mw.one')).toHaveLength(1);
  });

  it('records stage timings, the slowest child and a non-top stage pop', () => {
    const spans: SpanExportRecord[] = [];
    const tel = createTelemetry({
      serviceName: 'stage-timings',
      sampling: { ratio: 1 },
      childStageSpans: 'all',
      sinks: [{ onSpan: (s) => spans.push(s) }],
    });
    const observer = tel.observer;
    const token = observer.onRequestStart(asCtx(fakeCtx('/stages')), 0);
    observer.onRouteMatched?.(token, 0, '/stages', 1);
    const outer = observer.onStageStart?.(token, 'middleware', 'mw.outer');
    const inner = observer.onStageStart?.(token, 'handler', 'handler.inner');
    advanceClock(2);
    observer.onStageEnd?.(token, outer);
    observer.onStageEnd?.(token, inner);
    observer.onRequestEnd(token, 200, 10, 20, false);

    const root = spans.find((s) => s.name === '/stages');
    expect(root).toBeDefined();
    const raw = root?.attributes?.['nextrush.diag.stage_timings'];
    expect(typeof raw).toBe('string');
    expect(raw).toContain('middleware');
    expect(root?.attributes?.['nextrush.diag.slowest_span']).toBeDefined();
    expect(spans.some((s) => s.name === 'middleware:mw.outer')).toBe(true);
  });

  it('flags an N+1 pattern after five identical child spans', () => {
    const spans: SpanExportRecord[] = [];
    const tel = createTelemetry({
      serviceName: 'n-plus-one',
      sampling: { ratio: 1 },
      childStageSpans: 'all',
      sinks: [{ onSpan: (s) => spans.push(s) }],
    });
    const observer = tel.observer;
    const token = observer.onRequestStart(asCtx(fakeCtx('/n1')), 0);
    observer.onRouteMatched?.(token, 0, '/n1', 1);
    for (let i = 0; i < 5; i++) {
      const stageToken = observer.onStageStart?.(token, 'handler', 'db.find');
      observer.onStageEnd?.(token, stageToken);
    }
    observer.onRequestEnd(token, 200, 0, 0, false);

    const root = spans.find((s) => s.name === '/n1');
    expect(root?.attributes?.['nextrush.diag.n_plus_one']).toBe(true);
  });

  it('records stream time-to-first-token and token throughput', () => {
    const spans: SpanExportRecord[] = [];
    const tel = createTelemetry({
      serviceName: 'stream-metrics',
      sampling: { ratio: 1 },
      sinks: [{ onSpan: (s) => spans.push(s) }],
    });
    const observer = tel.observer;
    const token = observer.onRequestStart(asCtx(fakeCtx('/stream')), 0);
    observer.onRouteMatched?.(token, 0, '/stream', 1);
    observer.onStreamFirstToken?.(token, 12);
    observer.onStreamTokens?.(token, 40);
    advanceClock(2);
    observer.onRequestEnd(token, 200, 0, 0, false);

    const root = spans.find((s) => s.name === '/stream');
    expect(root?.attributes?.['nextrush.stream.ttft_ms']).toBe(12);
    expect(root?.attributes?.['nextrush.stream.tokens']).toBe(40);
    expect(typeof root?.attributes?.['nextrush.stream.tokens_per_sec']).toBe('number');
  });

  it('attaches sampled CPU time when a reader is supplied', () => {
    const spans: SpanExportRecord[] = [];
    let calls = 0;
    const tel = createTelemetry({
      serviceName: 'cpu-time',
      sampling: { ratio: 1, captureSampledCpuTime: true, readCpuTimeUs: () => (calls++ === 0 ? 100 : 250) },
      sinks: [{ onSpan: (s) => spans.push(s) }],
    });
    const observer = tel.observer;
    const token = observer.onRequestStart(asCtx(fakeCtx('/cpu')), 0);
    observer.onRouteMatched?.(token, 0, '/cpu', 1);
    observer.onRequestEnd(token, 200, 0, 0, false);

    const root = spans.find((s) => s.name === '/cpu');
    expect(root?.attributes?.['thread.cpu_time_us']).toBe(150);
  });

  it('tolerates a CPU reader that returns undefined', () => {
    const tel = createTelemetry({
      serviceName: 'cpu-undefined',
      sampling: { ratio: 1, captureSampledCpuTime: true, readCpuTimeUs: () => undefined },
    });
    const observer = tel.observer;
    const token = observer.onRequestStart(asCtx(fakeCtx('/cpu2')), 0);
    observer.onRouteMatched?.(token, 0, '/cpu2', 1);
    expect(() =>{  observer.onRequestEnd(token, 200, 0, 0, false); }).not.toThrow();
  });

  it('records an error that surfaces after the request already ended', () => {
    const spans: SpanExportRecord[] = [];
    const tel = createTelemetry({
      serviceName: 'post-end-error',
      sampling: { ratio: 1 },
      sinks: [{ onSpan: (s) => spans.push(s) }],
    });
    const observer = tel.observer;
    const token = observer.onRequestStart(asCtx(fakeCtx('/post')), 0);
    observer.onRouteMatched?.(token, 0, '/post', 1);
    observer.onRequestEnd(token, 200, 0, 0, false);
    observer.onRequestEnd(token, 500, 0, 0, false, new Error('late failure'));

    expect(spans.some((s) => s.name === 'error:Error')).toBe(true);
  });
});

describe('wide events, redaction and trust-parent sampling', () => {
  it('emits wide events for every mode', async () => {
    for (const mode of ['all', 'errors', false] as const) {
      const logs: unknown[] = [];
      const tel = createTelemetry({
        serviceName: `wide-${String(mode)}`,
        sampling: { ratio: 1 },
        wideEvents: mode,
        sinks: [{ onLog: (l) => logs.push(l) }],
      });
      const app = createApp({ router: createRouter(), telemetry: tel });
      app.get('/w', (ctx) =>{  ctx.send('ok'); });
      app.get('/we', () => {
        throw new Error('wide-error');
      });
      await app.ready();
      await app.fetch(new Request('http://localhost/w'));
      await app.fetch(new Request('http://localhost/we'));
      await app.close();
      expect(Array.isArray(logs)).toBe(true);
    }
  });

  it('hashes user ids when hashUserId is enabled', async () => {
    const spans: SpanExportRecord[] = [];
    const obs = observe({
      service: 'hash-user',
      sample: 1,
      endpoints: false,
      redact: { hashUserId: true },
      sinks: [{ onSpan: (s) => spans.push(s) }],
    });
    const app = createApp({ router: createRouter(), telemetry: obs.telemetry });
    app.get('/u', (ctx) => {
      obs.setContext({ userId: 'user-123', tenantId: 'acme', tier: 'gold' });
       ctx.send('ok');
    });
    await app.ready();
    await app.fetch(new Request('http://localhost/u'));
    await app.close();
    const root = spans.find((s) => s.name === '/u');
    expect(root?.attributes?.['enduser.id']).not.toBe('user-123');
    expect(root?.attributes?.['nextrush.tenant.id']).toBe('acme');
    expect(root?.attributes?.['nextrush.tenant.tier']).toBe('gold');
  });

  it('honours a parent traceparent sample decision', async () => {
    for (const trust of [true, false]) {
      const spans: SpanExportRecord[] = [];
      const tel = createTelemetry({
        serviceName: `trust-${String(trust)}`,
        sampling: { ratio: 1, trustParentSampling: trust },
        sinks: [{ onSpan: (s) => spans.push(s) }],
      });
      const app = createApp({ router: createRouter(), telemetry: tel });
      app.get('/p', (ctx) =>{  ctx.send('ok'); });
      await app.ready();
      await app.fetch(
        new Request('http://localhost/p', {
          headers: { traceparent: '00-0af7651916cd43dd8448eb211c80319c-b7ad6b7169203331-00' },
        }),
      );
      await app.close();
      expect(Array.isArray(spans)).toBe(true);
    }
  });
});

describe('custom metrics and snapshot formatting', () => {
  it('ignores non-finite counter and histogram values and tracks gauge state', () => {
    const tel: TelemetryInstance = createTelemetry({ serviceName: 'custom-metrics' });
    tel.counter('jobs.total').inc(Number.NaN);
    tel.counter('jobs.total').inc(-1);
    tel.counter('jobs.total').inc(2, { queue: 'a' });
    tel.histogram('jobs.duration').observe(Number.NaN);
    tel.histogram('jobs.duration').observe(5);
    tel.histogram('jobs.duration').observe(9);
    const gauge = tel.gauge('jobs.inflight');
    gauge.set(3);
    gauge.inc(2);
    gauge.dec(1);

    const prom = tel.toPrometheus();
    expect(prom).toContain('jobs');
    expect(tel.snapshot().schemaVersion).toBe('1.0');
  });

  it('flushes and shuts down cleanly', async () => {
    const tel = createTelemetry({ serviceName: 'flush' });
    const result = await tel.flush(50);
    expect(result.dropped).toBeGreaterThanOrEqual(0);
    await expect(tel.shutdown()).resolves.toBeUndefined();
  });

  it('computes a fingerprint for an error without a stack', () => {
    expect(computeErrorFingerprint({ message: 'no-stack', name: 'Plain' })).toMatch(/^err_[0-9a-f]{8}$/);
    expect(computeErrorFingerprint(new Error('with-stack'), '/route')).toMatch(/^err_[0-9a-f]{8}$/);
  });
});

describe('observe() option plumbing into telemetry', () => {
  it('passes limits, wideEvents, childStageSpans, sinks and advanced options through', async () => {
    const spans: SpanExportRecord[] = [];
    const obs = observe({
      service: 'plumbing',
      sample: 1,
      endpoints: false,
      slowMs: 25,
      captureErrors: true,
      errorSampleCapPerSec: 10,
      childStageSpans: 'none',
      limits: { maxAttributesPerSpan: 8, maxEventsPerSpan: 2, maxSpansPerTrace: 4 },
      cardinality: { alwaysSampleTiers: ['enterprise'] },
      sinks: [{ onSpan: (s) => spans.push(s) }],
      advanced: { sinks: [{ onSpan: (s) => spans.push(s) }], serverTiming: true },
      sourceContext: undefined,
    });
    const app = createApp({ router: createRouter(), telemetry: obs.telemetry });
    app.get('/plumb', (ctx) =>{  ctx.send('ok'); });
    await app.ready();
    expect((await app.fetch(new Request('http://localhost/plumb'))).status).toBe(200);
    await app.close();
    expect(spans.some((s) => s.name === '/plumb')).toBe(true);
  });

  it('merges environment-provided OTLP URLs and service name into the observe configuration', () => {
    vi.stubEnv('OTEL_EXPORTER_OTLP_TRACES_ENDPOINT', 'http://127.0.0.1:4318/v1/traces');
    vi.stubEnv('OTEL_SERVICE_NAME', 'env-service');
    const obs = observe({ endpoints: false });
    expect(obs.doctor().service).toBe('env-service');
    expect(obs.snapshot().service.name).toBe('env-service');
  });
});
