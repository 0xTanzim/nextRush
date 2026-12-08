import { afterEach, describe, expect, it, vi } from 'vitest';
import { createApp } from '../../../core/src/index.js';
import { createRouter } from '../../../router/src/index.js';
import {
  ObserveModule,
  TelemetryConfigError,
  assertEndpointAuth,
  createNoopTracer,
  createTelemetry,
  observe,
  parseOtelEnv,
  type CorrelatedLogRecord,
  type SpanExportRecord,
} from '../index';

const MOUNT_KEY = Symbol.for('nr.telemetryMountEndpoints');
const MODULE_HANDLE_KEY = Symbol.for('nr.observeModuleHandle');
const OTEL_FACTORY_KEY = Symbol.for('nr.otelSinkFactory');

function envReader(env: Record<string, string>): (key: string) => string | undefined {
  return (key) => env[key];
}

async function settle(): Promise<void> {
  for (let i = 0; i < 20; i++) {
    await new Promise<void>((resolve) => {
      setTimeout(resolve, 0);
    });
  }
}

afterEach(() => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
  Reflect.deleteProperty(globalThis, Symbol.for('nr.otelSinkFactory'));
});

describe('parseOtelEnv option matrix', () => {
  it('returns an empty result for an empty environment', () => {
    const parsed = parseOtelEnv(envReader({}));
    expect(parsed).toEqual({});
  });

  it('skips header parts without "=" and parts with an empty key', () => {
    const parsed = parseOtelEnv(
      envReader({
        OTEL_EXPORTER_OTLP_HEADERS: 'no-equals,=drop-me,good=value',
        OTEL_RESOURCE_ATTRIBUTES: '   ',
      }),
    );
    expect(parsed.headers).toEqual({ good: 'value' });
    expect(parsed.resourceAttributes).toBeUndefined();
  });

  it('throws TELEMETRY_INVALID_CONFIG on a malformed percent escape in headers', () => {
    expect(() => parseOtelEnv(envReader({ OTEL_EXPORTER_OTLP_HEADERS: 'a=%ZZ' }))).toThrow(
      TelemetryConfigError,
    );
    expect(() => parseOtelEnv(envReader({ OTEL_EXPORTER_OTLP_HEADERS: 'a=%ZZ' }))).toThrow(
      /Invalid percent-encoding in OTLP header\/attribute value for key "a"/,
    );
  });

  it('maps sampler names to a ratio and ignores an unparsable ratio argument', () => {
    expect(parseOtelEnv(envReader({ OTEL_TRACES_SAMPLER: 'always_on' })).sampleRatio).toBe(1);
    expect(parseOtelEnv(envReader({ OTEL_TRACES_SAMPLER: 'parentbased_always_on' })).sampleRatio).toBe(1);
    expect(parseOtelEnv(envReader({ OTEL_TRACES_SAMPLER: 'always_off' })).sampleRatio).toBe(0);
    expect(parseOtelEnv(envReader({ OTEL_TRACES_SAMPLER: 'parentbased_always_off' })).sampleRatio).toBe(0);
    expect(
      parseOtelEnv(envReader({ OTEL_TRACES_SAMPLER: 'traceidratio', OTEL_TRACES_SAMPLER_ARG: '0.4' }))
        .sampleRatio,
    ).toBe(0.4);
    expect(
      parseOtelEnv(envReader({ OTEL_TRACES_SAMPLER: 'traceidratio', OTEL_TRACES_SAMPLER_ARG: 'abc' }))
        .sampleRatio,
    ).toBeUndefined();
    expect(parseOtelEnv(envReader({ OTEL_TRACES_SAMPLER: 'traceidratio' })).sampleRatio).toBeUndefined();
  });

  it('normalises protocol, compression and propagators, rejecting unknown values', () => {
    const parsed = parseOtelEnv(
      envReader({
        OTEL_EXPORTER_OTLP_PROTOCOL: ' HTTP/JSON ',
        OTEL_EXPORTER_OTLP_COMPRESSION: ' GZIP ',
        OTEL_PROPAGATORS: ' tracecontext , baggage ,, ',
      }),
    );
    expect(parsed.protocol).toBe('http/json');
    expect(parsed.compression).toBe('gzip');
    expect(parsed.propagators).toEqual(['tracecontext', 'baggage']);

    const proto = parseOtelEnv(envReader({ OTEL_EXPORTER_OTLP_PROTOCOL: 'http/protobuf' }));
    expect(proto.protocol).toBe('http/protobuf');
    const none = parseOtelEnv(envReader({ OTEL_EXPORTER_OTLP_COMPRESSION: 'none' }));
    expect(none.compression).toBe('none');
    const unknown = parseOtelEnv(
      envReader({ OTEL_EXPORTER_OTLP_PROTOCOL: 'grpc', OTEL_EXPORTER_OTLP_COMPRESSION: 'deflate' }),
    );
    expect(unknown.protocol).toBeUndefined();
    expect(unknown.compression).toBeUndefined();
    expect(parseOtelEnv(envReader({ OTEL_PROPAGATORS: '   ' })).propagators).toBeUndefined();
  });

  it('parses bounded positive integers and drops invalid or empty values', () => {
    const parsed = parseOtelEnv(
      envReader({
        OTEL_EXPORTER_OTLP_TIMEOUT: '5000',
        OTEL_BSP_SCHEDULE_DELAY: ' 250 ',
        OTEL_BSP_MAX_EXPORT_BATCH_SIZE: '-1',
        OTEL_BSP_MAX_QUEUE_SIZE: 'not-a-number',
        OTEL_METRIC_EXPORT_INTERVAL: '60000',
        OTEL_SEMCONV_STABILITY_OPT_IN: 'http',
      }),
    );
    expect(parsed.timeoutMs).toBe(5000);
    expect(parsed.bspScheduleDelayMs).toBe(250);
    expect(parsed.bspMaxExportBatchSize).toBeUndefined();
    expect(parsed.bspMaxQueueSize).toBeUndefined();
    expect(parsed.metricExportIntervalMs).toBe(60000);
    expect(parsed.semconvStabilityOptIn).toBe('http');
  });

  it('carries service, endpoint URLs, disabled and deno-native flags', () => {
    const parsed = parseOtelEnv(
      envReader({
        OTEL_SERVICE_NAME: 'orders',
        OTEL_EXPORTER_OTLP_ENDPOINT: 'https://otlp.example.com',
        OTEL_EXPORTER_OTLP_TRACES_ENDPOINT: 'https://otlp.example.com/v1/traces',
        OTEL_EXPORTER_OTLP_METRICS_ENDPOINT: 'https://otlp.example.com/v1/metrics',
        OTEL_EXPORTER_OTLP_LOGS_ENDPOINT: 'https://otlp.example.com/v1/logs',
        OTEL_SDK_DISABLED: 'TRUE',
        OTEL_DENO: 'true',
      }),
    );
    expect(parsed.serviceName).toBe('orders');
    expect(parsed.endpoint).toBe('https://otlp.example.com');
    expect(parsed.tracesUrl).toBe('https://otlp.example.com/v1/traces');
    expect(parsed.metricsUrl).toBe('https://otlp.example.com/v1/metrics');
    expect(parsed.logsUrl).toBe('https://otlp.example.com/v1/logs');
    expect(parsed.disabled).toBe(true);
    expect(parsed.denoNativeOtel).toBe(true);
  });
});

describe('observe() configuration validation', () => {
  it('rejects conflicting version and release values', () => {
    expect(() => observe({ service: 'x', version: '1.0.0', release: '2.0.0' })).toThrow(
      /Conflicting version \("1.0.0"\) and release \("2.0.0"\)/,
    );
    const ok = observe({ service: 'x', version: '1.0.0', release: '1.0.0', endpoints: false });
    expect(ok.doctor().service).toBe('x');
  });

  it('rejects out-of-range and non-finite numeric options', () => {
    expect(() => observe({ sample: 1.5 })).toThrow(/Invalid sample ratio "1.5"/);
    expect(() => observe({ sample: Number.NaN })).toThrow(/Invalid sample ratio/);
    expect(() => observe({ slowMs: -1 })).toThrow(/Invalid slowMs "-1"/);
    expect(() => observe({ slowMs: Number.POSITIVE_INFINITY })).toThrow(/Invalid slowMs/);
    expect(() => observe({ metricsIntervalMs: -5 })).toThrow(/Invalid metricsIntervalMs "-5"/);
    expect(() => observe({ errorSampleCapPerSec: -2 })).toThrow(/Invalid errorSampleCapPerSec "-2"/);
  });

  it('validates OTLP URLs and rejects unsupported protocols', () => {
    expect(() => observe({ exportTo: 'not-a-url' })).toThrow(/Invalid exportTo URL "not-a-url"/);
    expect(() => observe({ exportTo: 'ftp://collector/v1' })).toThrow(
      /Unsupported exportTo protocol "ftp:"/,
    );
    expect(() => observe({ tracesUrl: 'file:///tmp/traces' })).toThrow(/Unsupported tracesUrl protocol "file:"/);
  });

  it('accepts a bare service string and an omitted argument', () => {
    const fromString = observe('billing');
    expect(fromString.doctor().service).toBe('billing');
    expect(fromString.snapshot().service.name).toBe('billing');

    const fromNothing = observe();
    expect(fromNothing.doctor().service).toBe('nextrush-app');
  });

  it('passes an explicit instanceId to the OTLP sink without generating one', async () => {
    const captured: Record<string, unknown>[] = [];
    (globalThis as unknown as Record<symbol, unknown>)[OTEL_FACTORY_KEY] = (cfg: Record<string, unknown>) => {
      captured.push(cfg);
      return { onSpan() { return; } };
    };
    const obs = observe({
      service: 's',
      instanceId: 'inst-fixed',
      exportTo: 'http://127.0.0.1:4318/v1/traces',
      endpoints: false,
    });
    await settle();
    expect(captured[0]?.serviceInstanceId).toBe('inst-fixed');
    await obs.shutdown();
  });

  it('falls back to generateTraceId when crypto.randomUUID is unavailable', async () => {
    const getRandomValues = (arr: Uint8Array): Uint8Array => {
      arr.fill(7);
      return arr;
    };
    vi.stubGlobal('crypto', { getRandomValues });
    const captured: Record<string, unknown>[] = [];
    (globalThis as unknown as Record<symbol, unknown>)[OTEL_FACTORY_KEY] = (cfg: Record<string, unknown>) => {
      captured.push(cfg);
      return { onSpan() { return; } };
    };
    const obs = observe({
      service: 'no-uuid',
      exportTo: 'http://127.0.0.1:4318/v1/traces',
      endpoints: false,
    });
    await settle();
    expect(captured[0]?.serviceInstanceId).toMatch(/^inst_[0-9a-f]{16}$/);
    await obs.shutdown();
  });
});

describe('noop tracer and wrap composition', () => {
  it('createNoopTracer returns namespaces unchanged and functions unchanged', () => {
    const noop = createNoopTracer();
    const ns = { a: 1 };
    expect(noop.wrap('space', ns)).toBe(ns);
    const fn = () => 42;
    expect(noop.wrap(fn)).toBe(fn);
    expect(noop.trace('x', () => 7)).toBe(7);
    expect(noop.captureError(new Error('e'))).toMatch(/^err_[0-9a-f]{8}$/);
    expect(noop.logContext()).toBeUndefined();
    expect(noop.getRecentTraces()).toEqual([]);
    expect(noop.runBackground('bg', () => 'v')).toBe('v');
    const report = noop.toAgentReport();
    expect(report.schema).toBe('nextrush.agent-report.v2');
    expect(report.subsystemHealth.clsAvailable).toBe(false);
  });

  it('handle.wrap instruments namespace functions and passes non-functions through', async () => {
    const spans: SpanExportRecord[] = [];
    const obs = observe({
      service: 'wrap-test',
      sample: 1,
      endpoints: false,
      sinks: [{ onSpan: (s) => spans.push(s) }],
    });
    const repo = obs.wrap('repo', {
      find: (id: string) => id.toUpperCase(),
      limit: 10,
    });
    expect(repo.limit).toBe(10);

    const app = createApp({ router: createRouter(), telemetry: obs.telemetry });
    app.get('/w', (ctx) => {
      expect(repo.find('x')).toBe('X');
       ctx.send('ok');
    });
    await app.ready();
    expect((await app.fetch(new Request('http://localhost/w'))).status).toBe(200);
    await app.close();

    expect(spans.some((s) => s.name === 'repo.find')).toBe(true);
  });
});

describe('handle tracing, context and background work', () => {
  it('trace() bypasses to the callback when unsampled and prefers SpanOptions', () => {
    const obs = observe({ service: 'trace-test', sample: 0, endpoints: false });
    let called = 0;
    const result = obs.trace('work', () => {
      called += 1;
      return 'done';
    });
    expect(result).toBe('done');
    expect(called).toBe(1);

    const withOpts = obs.trace('work2', () => 'opts', { kind: 'INTERNAL' });
    expect(withOpts).toBe('opts');
  });

  it('captureError merges sourceContext attributes for Error values only', () => {
    const spans: SpanExportRecord[] = [];
    const obs = observe({
      service: 'capture',
      sample: 1,
      endpoints: false,
      sourceContext: (stack) => ({ 'code.stack_first_line': stack.split('\n')[0] ?? 'unknown' }),
      sinks: [{ onSpan: (s) => spans.push(s) }],
    });
    const fpWithStack = obs.captureError(new Error('boom'), { tag: 'a' });
    const fpPlain = obs.captureError('a plain string');
    expect(fpWithStack).toMatch(/^err_[0-9a-f]{8}$/);
    expect(fpPlain).toMatch(/^err_[0-9a-f]{8}$/);
    const span = spans.find((s) => s.name === 'error:Error');
    expect(span?.attributes?.['code.stack_first_line']).toBe('Error: boom');
  });

  it('logContext is undefined outside a traced span', () => {
    const obs = observe({ service: 'ctx', sample: 1, endpoints: false });
    expect(obs.logContext()).toBeUndefined();
  });

  it('runBackground propagates the parent link for sync and async callbacks', async () => {
    const spans: SpanExportRecord[] = [];
    const obs = observe({
      service: 'bg',
      sample: 1,
      endpoints: false,
      sinks: [{ onSpan: (s) => spans.push(s) }],
    });
    const app = createApp({ router: createRouter(), telemetry: obs.telemetry });
    app.get('/bg', async (ctx) => {
      expect(obs.runBackground('bg.sync', () => 1)).toBe(1);
      await obs.runBackground('bg.async', async () => {
        await Promise.resolve();
        return 2;
      });
       ctx.send('ok');
    });
    await app.ready();
    expect((await app.fetch(new Request('http://localhost/bg'))).status).toBe(200);
    await app.close();

    const syncSpan = spans.find((s) => s.name === 'bg.sync');
    const asyncSpan = spans.find((s) => s.name === 'bg.async');
    expect(syncSpan).toBeDefined();
    expect(asyncSpan).toBeDefined();
    expect(syncSpan?.links?.[0]?.traceId).toBeDefined();
  });

  it('exposes middleware, snapshot, prometheus, configure and count/timing', () => {
    const obs = observe({ service: 'surface', sample: 1, endpoints: false });
    expect(typeof obs.middleware()).toBe('function');
    obs.count('requests.total', 2, { route: '/x' });
    obs.timing('request.duration', 12, { route: '/x' });
    expect(obs.toPrometheus()).toContain('requests_total');
    expect(obs.snapshot().selfTelemetry.activeRoutes).toBeGreaterThanOrEqual(0);
    obs.configure({ paused: true });
    obs.configure({ paused: false });
    expect(obs.snapshot().service.name).toBe('surface');
  });
});

describe('doctor() check matrix', () => {
  it('reports unhealthy when the OTLP package fails to initialise and warns in non-production', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    const failingFactory = (): never => {
      throw Object.assign(new Error('module missing'), { code: 'ERR_MODULE_NOT_FOUND' });
    };
    (globalThis as unknown as Record<symbol, unknown>)[Symbol.for('nr.otelSinkFactory')] = failingFactory;

    const obs = observe({
      service: 'otel-fail',
      environment: 'test',
      exportTo: 'http://127.0.0.1:4318/v1/traces',
      endpoints: false,
    });
    await settle();
    await obs.flush(10);

    const doctor = obs.doctor();
    expect(doctor.status).toBe('unhealthy');
    expect(doctor.checks.some((c) => c.code === 'OTEL_INIT_FAILED')).toBe(true);
    expect(obs.snapshot().selfTelemetry.lastOtelInitError).toBe('OBSERVE_OTEL_PACKAGE_MISSING');
    expect(warn).toHaveBeenCalled();
    await obs.shutdown();
  });

  it('reports an open circuit breaker when the sink stats say so', async () => {
    (globalThis as unknown as Record<symbol, unknown>)[Symbol.for('nr.otelSinkFactory')] = () => ({
      onSpan() {
        return;
      },
      stats: () => ({ circuitState: 'open', lastError: 'connect ECONNREFUSED' }),
    });
    const obs = observe({
      service: 'otel-open',
      environment: 'test',
      exportTo: 'http://127.0.0.1:4318/v1/traces',
      endpoints: false,
    });
    await settle();
    await obs.flush(10);

    const doctor = obs.doctor();
    const circuit = doctor.checks.find((c) => c.code === 'OTEL_CIRCUIT_OPEN');
    expect(circuit).toBeDefined();
    expect(circuit?.message).toContain('connect ECONNREFUSED');
    expect(obs.snapshot().selfTelemetry.otelStats).toEqual({
      circuitState: 'open',
      lastError: 'connect ECONNREFUSED',
    });
    await obs.shutdown();
  });

  it('reports dropped telemetry and cardinality overflow from the snapshot', () => {
    const obs = observe({ service: 'doctor-degraded', sample: 1, endpoints: false });
    const base = obs.snapshot();
    vi.spyOn(obs, 'snapshot').mockReturnValue({
      ...base,
      selfTelemetry: {
        ...base.selfTelemetry,
        droppedSpans: 4,
        droppedLogs: 2,
        cardinalityOverflows: 1,
      },
    });

    const doctor = obs.doctor();
    expect(doctor.status).toBe('degraded');
    expect(doctor.checks.some((c) => c.code === 'DROPPED_TELEMETRY')).toBe(true);
    expect(doctor.checks.some((c) => c.code === 'CARDINALITY_OVERFLOW')).toBe(true);
  });

  it('reports a clamped clock as an info check', () => {
    const obs = observe({ service: 'doctor-clock', endpoints: false });
    const base = obs.snapshot();
    vi.spyOn(obs, 'snapshot').mockReturnValue({
      ...base,
      service: { ...base.service, clockClamped: true },
    });
    const doctor = obs.doctor();
    expect(doctor.checks.some((c) => c.code === 'CLOCK_CLAMPED')).toBe(true);
  });

  it('detects an ephemeral runtime from Cloudflare, EdgeRuntime and Deno signals', () => {
    vi.stubGlobal('navigator', { userAgent: 'Mozilla/5.0 (Cloudflare-Workers)' });
    expect(observe({ service: 'cf', endpoints: false }).doctor().runtime).toBe('ephemeral');

    vi.unstubAllGlobals();
    vi.stubGlobal('EdgeRuntime', 'edge-runtime');
    expect(observe({ service: 'edge', endpoints: false }).doctor().runtime).toBe('ephemeral');

    vi.unstubAllGlobals();
    vi.stubGlobal('Deno', { env: { get: (key: string) => (key === 'DENO_DEPLOYMENT_ID' ? 'dep' : undefined) } });
    expect(observe({ service: 'deno', endpoints: false }).doctor().runtime).toBe('ephemeral');

    vi.unstubAllGlobals();
    vi.stubGlobal('Deno', {
      env: {
        get: () => {
          throw new Error('deno env unavailable');
        },
      },
    });
    vi.stubEnv('AWS_LAMBDA_FUNCTION_NAME', 'fn');
    expect(observe({ service: 'lambda', endpoints: false }).doctor().runtime).toBe('ephemeral');

    vi.unstubAllGlobals();
    vi.unstubAllEnvs();
    expect(observe({ service: 'node', endpoints: false }).doctor().runtime).toBe('long-lived');
  });
});

describe('toAgentReport option and truncation matrix', () => {
  it('accepts a numeric limit and an options object', () => {
    const obs = observe({ service: 'report', sample: 1, endpoints: false });
    const numeric = obs.toAgentReport(3);
    expect(numeric.schema).toBe('nextrush.agent-report.v2');
    expect(numeric.recentTraces.length).toBeLessThanOrEqual(3);

    const opts = obs.toAgentReport({ limit: 5, topRoutes: 2, includeSpans: false, maxBytes: 65_536 });
    expect(opts.recentTraces).toEqual([]);
    expect(opts.topRoutes.length).toBeLessThanOrEqual(2);
  });

  it('truncates progressively when the byte budget is tight', async () => {
    const obs = observe({ service: 'truncate', sample: 1, endpoints: false });
    const app = createApp({ router: createRouter(), telemetry: obs.telemetry });
    for (let i = 0; i < 40; i++) {
      app.get(`/route-${String(i)}/:id`, (ctx) =>{  ctx.json({ i }); });
    }
    await app.ready();
    for (let i = 0; i < 40; i++) {
      await app.fetch(new Request(`http://localhost/route-${String(i)}/abc`));
    }
    await app.close();

    const report = obs.toAgentReport({ maxBytes: 512 });
    expect(report.routes.length).toBeLessThanOrEqual(3);
    expect(report.topRoutes.length).toBeLessThanOrEqual(3);
    expect(report.recentTraces.length).toBeLessThanOrEqual(5);
  });
});

describe('telemetry endpoint mount matrix', () => {
  it('mounts metrics, traces, capabilities, agent-report, logs and control in dev', async () => {
    const obs = observe({ service: 'endpoints', sample: 1, endpoints: 'dev' });
    const app = createApp({ router: createRouter(), telemetry: obs.telemetry });
    app.get('/hit', (ctx) =>{  ctx.send('ok'); });
    await app.ready();
    await app.fetch(new Request('http://localhost/hit'));

    const caps = await app.fetch(new Request('http://localhost/_nextrush/capabilities'));
    expect(caps.status).toBe(200);
    const capsBody = (await caps.json()) as { endpoints: string[]; clsAvailable: boolean };
    expect(capsBody.endpoints).toContain('/_nextrush/metrics');
    expect(capsBody.endpoints).toContain('/_nextrush/control');
    expect(typeof capsBody.clsAvailable).toBe('boolean');

    const metrics = await app.fetch(new Request('http://localhost/_nextrush/metrics'));
    expect(metrics.status).toBe(200);
    const agent = await app.fetch(new Request('http://localhost/_nextrush/agent-report?includeSpans=false'));
    expect(agent.status).toBe(200);
    expect(((await agent.json()) as { recentTraces: unknown[] }).recentTraces).toEqual([]);

    const control = await app.fetch(new Request('http://localhost/_nextrush/control', { method: 'POST' }));
    expect(control.status).toBe(200);
    expect(((await control.json()) as { applied: boolean }).applied).toBe(true);

    await app.close();
  });

  it('returns 403 for every guarded endpoint when authorize denies', async () => {
    const obs = observe({
      service: 'denied',
      sample: 1,
      endpoints: { authorize: () => false },
    });
    const app = createApp({ router: createRouter(), telemetry: obs.telemetry });
    await app.ready();

    for (const path of [
      '/_nextrush/capabilities',
      '/_nextrush/agent-report',
      '/_nextrush/logs/stream',
      '/_nextrush/metrics',
    ]) {
      const res = await app.fetch(new Request(`http://localhost${path}`));
      expect(res.status).toBe(403);
    }
    const controlRes = await app.fetch(
      new Request('http://localhost/_nextrush/control', { method: 'POST' }),
    );
    expect(controlRes.status).toBe(403);
    await app.close();
  });

  it('omits metrics and trace routes when they are disabled', async () => {
    const obs = observe({ service: 'partial', sample: 1, endpoints: { metrics: false, traces: false } });
    const app = createApp({ router: createRouter(), telemetry: obs.telemetry });
    await app.ready();
    expect((await app.fetch(new Request('http://localhost/_nextrush/metrics'))).status).toBe(404);
    expect((await app.fetch(new Request('http://localhost/_nextrush/traces/recent'))).status).toBe(404);
    expect((await app.fetch(new Request('http://localhost/_nextrush/capabilities'))).status).toBe(200);
    await app.close();
  });

  it('keeps a bounded replay buffer from the endpoints option', async () => {
    const obs = observe({ service: 'replay', sample: 1, endpoints: { replayBufferSize: 2 } });
    const app = createApp({ router: createRouter(), telemetry: obs.telemetry });
    app.get('/r', (ctx) =>{  ctx.send('ok'); });
    await app.ready();
    await app.fetch(new Request('http://localhost/r'));
    const recent = await app.fetch(new Request('http://localhost/_nextrush/traces/recent?limit=10'));
    expect(recent.status).toBe(200);
    expect(((await recent.json()) as { traces: unknown[] }).traces.length).toBeLessThanOrEqual(2);
    await app.close();
  });

  it('validates the control body across object, string and empty shapes', async () => {
    const obs = observe({
      service: 'control-body',
      sample: 1,
      endpoints: { authorizeControl: () => true },
    });
    const app = createApp({ router: createRouter(), telemetry: obs.telemetry });
    let override: unknown;
    let hasOverride = false;
    app.use(async (ctx, next) => {
      if (hasOverride && ctx.method === 'POST' && ctx.path === '/_nextrush/control') {
        ctx.body = override;
      }
      await next();
    });
    await app.ready();

    const post = (): Promise<Response> =>
      app.fetch(
        new Request('http://localhost/_nextrush/control', {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
        }),
      );

    const invalidSample = await (async () => {
      override = '{"sample":5}';
      hasOverride = true;
      return post();
    })();
    expect(invalidSample.status).toBe(400);
    expect(((await invalidSample.json()) as { code: string }).code).toBe('TELEMETRY_INVALID_CONFIG');

    override = 'not-json';
    expect((await post()).status).toBe(400);

    override = { paused: true, ttlMs: 100 };
    const applied = await post();
    expect(applied.status).toBe(200);
    expect(await applied.json()).toEqual({ applied: true, expiresInMs: 1_000 });

    override = { sample: 0.25, slowMs: 50 };
    const applied2 = await post();
    expect(applied2.status).toBe(200);

    hasOverride = false;
    const empty = await post();
    expect(empty.status).toBe(200);

    await app.close();
  });

  it('refuses runtime control overrides on an ephemeral isolate', async () => {
    vi.stubGlobal('navigator', { userAgent: 'Mozilla/5.0 (Cloudflare-Workers)' });
    const obs = observe({ service: 'ephemeral-control', sample: 1, endpoints: 'dev' });
    const app = createApp({ router: createRouter(), telemetry: obs.telemetry });
    await app.ready();
    const res = await app.fetch(
      new Request('http://localhost/_nextrush/control', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ paused: true }),
      }),
    );
    expect(res.status).toBe(409);
    expect(((await res.json()) as { code: string }).code).toBe('EPHEMERAL_RUNTIME_UNSUPPORTED');
    await app.close();
  });

  it('does not mount twice and survives an app without post()', async () => {
    const obs = observe({ service: 'mount-once', sample: 1, endpoints: 'dev' });
    const observer = obs.telemetry.observer as unknown as Record<symbol, unknown>;
    const mount = observer[MOUNT_KEY] as (app: unknown) => void;
    expect(typeof mount).toBe('function');

    const getRoutes: string[] = [];
    const fakeApp = {
      get: (path: string) => {
        getRoutes.push(path);
      },
    };
    mount(fakeApp);
    const afterFirst = getRoutes.length;
    mount(fakeApp);
    expect(getRoutes.length).toBe(afterFirst);
    expect(getRoutes).not.toContain('/_nextrush/profile');
    expect(getRoutes).toContain('/_nextrush/capabilities');
  });

  it('mounts the profiler routes only when a handler is configured', async () => {
    const obs = observe({
      service: 'profiler',
      sample: 1,
      endpoints: 'dev',
      profiler: {
        handler: () => (ctx) => {
          ctx.json({ ok: true });
        },
      },
    });
    const app = createApp({ router: createRouter(), telemetry: obs.telemetry });
    await app.ready();
    expect((await app.fetch(new Request('http://localhost/_nextrush/profile'))).status).toBe(405);
    expect(
      (await app.fetch(new Request('http://localhost/_nextrush/profile', { method: 'POST' }))).status,
    ).toBe(200);
    await app.close();
  });

  it('streams correlated logs over SSE and unsubscribes on cancel', async () => {
    const logs: CorrelatedLogRecord[] = [];
    const obs = observe({
      service: 'logs',
      sample: 1,
      endpoints: 'dev',
      sinks: [{ onLog: (l) => logs.push(l) }],
    });
    const app = createApp({ router: createRouter(), telemetry: obs.telemetry });
    await app.ready();
    const ctrl = new AbortController();
    const res = await app.fetch(
      new Request('http://localhost/_nextrush/logs/stream', { signal: ctrl.signal }),
    );
    expect(res.status).toBe(200);
    expect(res.headers.get('content-type')).toContain('text/event-stream');
    const reader = res.body?.getReader();
    expect(reader).toBeDefined();
    if (reader) {
      const connected = await reader.read();
      expect(new TextDecoder().decode(connected.value)).toContain(': connected');
      obs.emitLog('INFO', 'stream-event');
      const event = await reader.read();
      expect(new TextDecoder().decode(event.value)).toContain('stream-event');
      ctrl.abort();
      await reader.cancel().catch(() => undefined);
    }
    await app.close();
    expect(logs.some((l) => l.body === 'stream-event')).toBe(true);
  });
});

describe('endpoint auth and metrics handler contract', () => {
  it('assertEndpointAuth refuses to mount unprotected endpoints in production', () => {
    expect(() => {
      assertEndpointAuth('/_nextrush/metrics', { environment: 'production' });
    }).toThrow(/cannot be mounted in production/);
    expect(() => {
      assertEndpointAuth('/_nextrush/metrics', { environment: 'production', authorize: () => true });
    }).not.toThrow();
    expect(() => {
      assertEndpointAuth('/_nextrush/metrics', {
        environment: 'production',
        allowUnauthenticatedInProduction: true,
      });
    }).not.toThrow();
    expect(() => {
      assertEndpointAuth('/_nextrush/metrics', { environment: 'test' });
    }).not.toThrow();
    expect(() => {
      assertEndpointAuth('/_nextrush/metrics', undefined);
    }).not.toThrow();
  });

  it('createMetricsHandler serves prometheus, openmetrics and json with auth', async () => {
    const { createMetricsHandler } = await import('../index');
    const tel = createTelemetry({ serviceName: 'mh' });
    const guarded = createMetricsHandler(tel, { authorize: () => false });
    const deniedCtx = {
      get: () => undefined,
      query: {},
      status: 200,
      json: vi.fn(),
      set: vi.fn(),
      send: vi.fn(),
    };
    await guarded(deniedCtx as never);
    expect(deniedCtx.status).toBe(403);

    const plain = {
      get: (name: string) => (name === 'accept' ? 'text/plain' : undefined),
      query: {},
      status: 200,
      json: vi.fn(),
      set: vi.fn(),
      send: vi.fn(),
    };
    await createMetricsHandler(tel)(plain as never);
    expect(plain.set).toHaveBeenCalledWith('Content-Type', 'text/plain; version=0.0.4; charset=utf-8');

    const open = {
      get: (name: string) => (name === 'accept' ? 'application/openmetrics-text' : undefined),
      query: {},
      status: 200,
      json: vi.fn(),
      set: vi.fn(),
      send: vi.fn(),
    };
    await createMetricsHandler(tel)(open as never);
    expect(open.set).toHaveBeenCalledWith(
      'Content-Type',
      'application/openmetrics-text; version=1.0.0; charset=utf-8',
    );

    const jsonAccept = {
      get: (name: string) => (name === 'accept' ? 'application/json' : undefined),
      query: {},
      status: 200,
      json: vi.fn(),
      set: vi.fn(),
      send: vi.fn(),
    };
    await createMetricsHandler(tel)(jsonAccept as never);
    expect(jsonAccept.json).toHaveBeenCalled();

    const jsonParam = {
      get: () => undefined,
      query: { format: 'json' },
      status: 200,
      json: vi.fn(),
      set: vi.fn(),
      send: vi.fn(),
    };
    await createMetricsHandler(tel)(jsonParam as never);
    expect(jsonParam.json).toHaveBeenCalled();
  });
});

describe('ObserveModule integration', () => {
  it('forRoot returns a global module holding the handle', () => {
    const mod = ObserveModule.forRoot('module-svc');
    expect(mod.global).toBe(true);
    const handle = mod[MODULE_HANDLE_KEY] as { doctor: () => { service: string } };
    expect(handle.doctor().service).toBe('module-svc');
  });

  it('forRootAsync with inject returns an async factory descriptor', () => {
    const descriptor = ObserveModule.forRootAsync({
      inject: ['CONFIG'],
      useFactory: () => 'svc',
    }) as Record<symbol, unknown>;
    expect(descriptor[Symbol.for('nr.observeAsyncFactory')]).toBeDefined();
  });

  it('forRootAsync without inject resolves lazily through the factory', async () => {
    const resolved = await (ObserveModule.forRootAsync({
      deps: ['ignored'],
      useFactory: () => ({ service: 'async-svc', endpoints: false }),
    }) as Promise<Record<symbol, unknown>>);
    const handle = resolved[MODULE_HANDLE_KEY] as { doctor: () => { service: string } };
    expect(handle.doctor().service).toBe('async-svc');
  });
});
