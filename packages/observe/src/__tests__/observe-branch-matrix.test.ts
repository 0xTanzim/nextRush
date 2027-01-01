import { appFetch } from './_test-fetch';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createApp } from '@nextrush/core';
import { createRouter } from '@nextrush/router';
import {
  assertEndpointAuth,
  TelemetryConfigError,
  type CorrelatedLogRecord,
  type SpanExportRecord,
} from '@nextrush/telemetry';
import {
  ObserveModule,
  createNoopTracer,
  createTelemetry,
  observe,
  parseOtelEnv,
} from '../index';

const MODULE_HANDLE_KEY = Symbol.for('nr.observeModuleHandle');
const OTEL_FACTORY_KEY = Symbol.for('nr.otelSinkFactory');

function expectErrorEnvelope(value: unknown, status: number, code: string): void {
  expect(value).toMatchObject({
    schema: 'nextrush.error.v1',
    error: expect.any(String),
    message: expect.any(String),
    code,
    status,
  });
}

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
  it('maps OTEL env vars across headers, sampler, protocol, budgets and endpoints', () => {
    {
    const parsed = parseOtelEnv(envReader({}));
    expect(parsed).toEqual({});
    }
    {
    const parsed = parseOtelEnv(
      envReader({
        OTEL_EXPORTER_OTLP_HEADERS: 'no-equals,=drop-me,good=value',
        OTEL_RESOURCE_ATTRIBUTES: '   ',
      }),
    );
    expect(parsed.headers).toEqual({ good: 'value' });
    expect(parsed.resourceAttributes).toBeUndefined();
    }
    {
    const parsed = parseOtelEnv(
      envReader({
        OTEL_EXPORTER_OTLP_HEADERS: '__proto__=polluted,constructor=x,good=ok',
        OTEL_RESOURCE_ATTRIBUTES: 'prototype=nope,service.name=demo',
      }),
    );
    expect(parsed.headers).toEqual({ good: 'ok' });
    expect(Object.getPrototypeOf(parsed.headers)).toBeNull();
    expect(parsed.resourceAttributes).toEqual({ 'service.name': 'demo' });
    expect(Object.getPrototypeOf(parsed.resourceAttributes)).toBeNull();
    }
    {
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
    }
    {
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
    }
    {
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
    }
    {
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
    }
  });

  it('throws TELEMETRY_INVALID_CONFIG on a malformed percent escape in headers', () => {
    expect(() => parseOtelEnv(envReader({ OTEL_EXPORTER_OTLP_HEADERS: 'a=%ZZ' }))).toThrow(
      TelemetryConfigError,
    );
    expect(() => parseOtelEnv(envReader({ OTEL_EXPORTER_OTLP_HEADERS: 'a=%ZZ' }))).toThrow(
      /Invalid percent-encoding in OTLP header\/attribute value for key "a"/,
    );
  });

});

describe('observe() configuration validation', () => {
  it('rejects invalid observe configuration values', () => {
    {
    expect(() => observe({ service: 'x', version: '1.0.0', release: '2.0.0' })).toThrow(
      /Conflicting version \("1.0.0"\) and release \("2.0.0"\)/,
    );
    const ok = observe({ service: 'x', version: '1.0.0', release: '1.0.0', endpoints: false });
    expect(ok.doctor().service).toBe('x');
    }
    {
    expect(() => observe({ sample: 1.5 })).toThrow(/Invalid sample ratio "1.5"/);
    expect(() => observe({ sample: Number.NaN })).toThrow(/Invalid sample ratio/);
    expect(() => observe({ slowMs: -1 })).toThrow(/Invalid slowMs "-1"/);
    expect(() => observe({ slowMs: Number.POSITIVE_INFINITY })).toThrow(/Invalid slowMs/);
    expect(() => observe({ metricsIntervalMs: -5 })).toThrow(/Invalid metricsIntervalMs "-5"/);
    expect(() => observe({ errorSampleCapPerSec: -2 })).toThrow(/Invalid errorSampleCapPerSec "-2"/);
    }
    {
    expect(() => observe({ exportTo: 'not-a-url' })).toThrow(/Invalid exportTo URL "not-a-url"/);
    expect(() => observe({ exportTo: 'ftp://collector/v1' })).toThrow(
      /Unsupported exportTo protocol "ftp:"/,
    );
    expect(() => observe({ tracesUrl: 'file:///tmp/traces' })).toThrow(/Unsupported tracesUrl protocol "file:"/);
    }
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
    expect(captured).toHaveLength(1);
    expect(captured[0]?.serviceName).toBe('s');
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
    expect(captured).toHaveLength(1);
    expect(captured[0]?.serviceName).toBe('no-uuid');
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
    expect((await appFetch(app, new Request('http://localhost/w'))).status).toBe(200);
    await app.close();

    expect(spans.map((s) => s.name)).toEqual(['repo.find', '/w']);
    const child = spans[0]!;
    const root = spans[1]!;
    expect([child.kind, child.statusCode, child.error]).toEqual(['INTERNAL', 200, false]);
    expect(child.attributes).toEqual({ 'code.function.name': 'repo.find' });
    expect(child.parentSpanId).toBe(root.spanId);
    expect(child.traceId).toBe(root.traceId);
    expect([root.kind, root.statusCode, root.error]).toEqual(['SERVER', 200, false]);
    expect(Object.keys(root.attributes ?? {}).sort()).toEqual(['http.request.method', 'http.response.status_code', 'http.route', 'nextrush.diag.db_span_count', 'nextrush.diag.http_span_count', 'nextrush.diag.self_time_ms', 'nextrush.diag.slowest_span', 'nextrush.diag.slowest_span_ms', 'nextrush.diag.span_count', 'nextrush.sampling.reason', 'nextrush.schema.version']);
    const rootAttrs: Record<string, unknown> = { ...(root.attributes ?? {}) };
    const selfTime = rootAttrs['nextrush.diag.self_time_ms'];
    const slowestMs = rootAttrs['nextrush.diag.slowest_span_ms'];
    delete rootAttrs['nextrush.diag.self_time_ms'];
    delete rootAttrs['nextrush.diag.slowest_span_ms'];
    expect(rootAttrs).toEqual({
      'nextrush.schema.version': '1',
      'http.request.method': 'GET',
      'http.route': '/w',
      'http.response.status_code': 200,
      'nextrush.sampling.reason': 'head',
      'nextrush.diag.span_count': 2,
      'nextrush.diag.db_span_count': 0,
      'nextrush.diag.http_span_count': 0,
      'nextrush.diag.slowest_span': 'repo.find',
    });
    expect(typeof selfTime).toBe('number');
    expect(typeof slowestMs).toBe('number');
  });
});

describe('handle tracing, context and background work', () => {
  it('trace() bypasses to the callback when unsampled and prefers SpanOptions', () => {
    const droppedSpans: SpanExportRecord[] = [];
    const obs = observe({
      service: 'trace-test',
      sample: 0,
      endpoints: false,
      sinks: [{ onSpan: (s) => droppedSpans.push(s) }],
    });
    let called = 0;
    const result = obs.trace('work', () => {
      called += 1;
      return 'done';
    });
    expect(result).toBe('done');
    expect(called).toBe(1);
    expect(droppedSpans).toEqual([]);

    const withOpts = obs.trace('work2', () => 'opts', { kind: 'INTERNAL' });
    expect(withOpts).toBe('opts');
    expect(droppedSpans.map((s) => [s.name, s.kind, s.statusCode, s.error])).toEqual([
      ['work2', 'INTERNAL', 200, false],
    ]);

    const sampledSpans: SpanExportRecord[] = [];
    const sampledObs = observe({
      service: 'trace-sampled',
      sample: 1,
      endpoints: false,
      sinks: [{ onSpan: (s) => sampledSpans.push(s) }],
    });
    const sampledResult = sampledObs.trace('work2', () => 'opts', { kind: 'INTERNAL' });
    expect(sampledResult).toBe('opts');
    expect(sampledSpans.map((s) => [s.name, s.kind, s.statusCode, s.error])).toEqual([
      ['work2', 'INTERNAL', 200, false],
    ]);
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
    expect(fpWithStack).toHaveLength(12);
    expect(fpPlain).toHaveLength(12);
    expect(fpWithStack === fpPlain).toBe(false);
    expect(spans.map((s) => s.name)).toEqual(['error:Error', 'error:string']);
    expect(spans.map((s) => [s.kind, s.statusCode, s.error])).toEqual([
      ['INTERNAL', 500, true],
      ['INTERNAL', 500, true],
    ]);
    const span = spans[0]!;
    expect(span.attributes).toMatchObject({
      tag: 'a',
      'code.stack_first_line': 'Error: boom',
      'error.type': 'Error',
      'error.handled': true,
      'nextrush.error.fingerprint': fpWithStack,
      'nextrush.error.code': 'INTERNAL_ERROR',
      'exception.message': 'boom',
    });
    expect(span.attributes?.['nextrush.error.operator_fingerprint']).toMatch(/^[0-9a-f]{8}$/);
    const ev0 = span.events?.[0];
    expect(span.events?.map((e) => e.name)).toEqual(['exception']);
    expect([ev0?.attributes?.['exception.type'], ev0?.attributes?.['exception.message'], String(ev0?.attributes?.['exception.stacktrace']).split('\n')[0]]).toEqual(['Error', 'boom', 'Error: boom']);
    const plainSpan = spans[1]!;
    expect(plainSpan.attributes).toMatchObject({
      'error.type': 'string',
      'error.handled': true,
      'nextrush.error.fingerprint': fpPlain,
      'nextrush.error.code': 'INTERNAL_ERROR',
      'exception.message': 'a plain string',
    });
    expect(plainSpan.attributes?.['nextrush.error.operator_fingerprint']).toMatch(/^[0-9a-f]{8}$/);
    expect(Object.prototype.hasOwnProperty.call(plainSpan.attributes, 'code.stack_first_line')).toBe(false);
    expect([plainSpan.events?.[0]?.attributes?.['exception.type'], String(plainSpan.events?.[0]?.attributes?.['exception.stacktrace']).split('\n')[0]]).toEqual(['string', 'string: a plain string']);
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
    expect((await appFetch(app, new Request('http://localhost/bg'))).status).toBe(200);
    await app.close();

    expect(spans.map((s) => s.name)).toEqual(['bg.sync', 'bg.async', '/bg']);
    const syncSpan = spans[0]!;
    const asyncSpan = spans[1]!;
    const rootSpan = spans[2]!;
    expect([syncSpan.kind, syncSpan.statusCode, syncSpan.error]).toEqual(['INTERNAL', 200, false]);
    expect([asyncSpan.kind, asyncSpan.statusCode, asyncSpan.error]).toEqual(['INTERNAL', 200, false]);
    expect([rootSpan.kind, rootSpan.statusCode, rootSpan.error]).toEqual(['SERVER', 200, false]);
    for (const bgSpan of [syncSpan, asyncSpan]) {
      expect(bgSpan.links).toHaveLength(1);
      expect(Object.keys(bgSpan.links![0]!).sort()).toEqual(['spanId', 'traceId', 'traceState']);
      expect(bgSpan.links![0]!.traceId).toBe(rootSpan.traceId);
      expect(bgSpan.links![0]!.spanId).toBe(rootSpan.spanId);
      expect(bgSpan.links![0]!.traceState).toBeUndefined();
      expect(bgSpan.parentSpanId).toMatch(/^[0-9a-f]{16}$/);
      expect(typeof bgSpan.durationMs).toBe('number');
    }
  });

  it('exposes middleware, snapshot, prometheus, configure and count/timing', () => {
    const obs = observe({ service: 'surface', sample: 1, endpoints: false });
    expect(typeof obs.middleware()).toBe('function');
    obs.count('requests.total', 2, { route: '/x' });
    obs.timing('request.duration', 12, { route: '/x' });
    const prom = obs.toPrometheus();
    const promLines = prom.split('\n');
    expect(promLines).toHaveLength(26);
    expect(promLines[25]).toBe('');
    expect(promLines.slice(0, 2)).toEqual(['# HELP nextrush_http_request_duration_ms HTTP request duration in milliseconds', '# TYPE nextrush_http_request_duration_ms histogram']);
    expect(promLines.slice(-6, -1)).toEqual(['# TYPE requests_total counter', 'requests_total{route="/x"} 2', '# TYPE request_duration summary', 'request_duration_sum{route="/x"} 12', 'request_duration_count{route="/x"} 1']);
    expect(prom).toContain('nextrush_http_requests_in_flight 0\n');
    const snapshot = obs.snapshot();
    expect(Object.keys(snapshot)).toEqual(['schemaVersion', 'service', 'capturedAt', 'uptimeSeconds', 'inFlight', 'bucketBoundsMs', 'routes', 'customMetrics', 'selfTelemetry']);
    expect(snapshot.selfTelemetry).toEqual({ droppedSpans: 0, droppedLogs: 0, sinkErrors: 0, errorStormThrottled: 0, cardinalityOverflows: 0, activeSeries: 2, maxSeries: 1000, activeRoutes: 0 });
    expect([snapshot.inFlight, snapshot.routes]).toEqual([0, []]);
    expect(snapshot.service).toEqual({ name: 'surface', version: '0.0.0', environment: 'test', clockClamped: false });
    expect(obs.doctor()).toEqual({ schema: 'nextrush.doctor.v1', status: 'healthy', service: 'surface', environment: 'test', runtime: 'long-lived', checks: [] });
    obs.configure({ paused: true });
    obs.configure({ paused: false });
    expect(obs.snapshot().service.name).toBe('surface');
  });
});

describe('doctor() check matrix', () => {
  function checkTuples(doctor: {
    checks: readonly {
      id: string;
      code: string;
      severity: string;
      target: string;
      message: string;
      fix: string;
      retryable: boolean;
    }[];
  }): [string, string, string, string, string, string, boolean][] {
    return doctor.checks.map((c) => [c.id, c.code, c.severity, c.target, c.message, c.fix, c.retryable]);
  }

  it('reports doctor checks across OTLP failure, circuit, drops, clock and runtime', async () => {
    {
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
    expect([doctor.schema, doctor.status, doctor.service, doctor.environment, doctor.runtime]).toEqual(['nextrush.doctor.v1', 'unhealthy', 'otel-fail', 'test', 'long-lived']);
    expect(checkTuples(doctor)).toEqual([
      [
        'NR_TEL_OTEL_INIT_FAILED',
        'OTEL_INIT_FAILED',
        'error',
        '@nextrush/otel',
        'OTLP exporter initialization failed: OBSERVE_OTEL_PACKAGE_MISSING',
        'Install `@nextrush/otel` (`pnpm add @nextrush/otel`) and verify OTLP endpoint configuration.',
        true,
      ],
    ]);
    expect(obs.snapshot().selfTelemetry.lastOtelInitError).toBe('OBSERVE_OTEL_PACKAGE_MISSING');
    expect(warn.mock.calls).toEqual([
      [
        '[OBSERVE_OTEL_PACKAGE_MISSING] OTLP endpoint configured, but `@nextrush/otel` is not installed. Run `pnpm add @nextrush/otel` to enable OTLP export.',
      ],
    ]);
    await obs.shutdown();
    }
    {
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
    expect([doctor.status, doctor.service, doctor.runtime]).toEqual(['unhealthy', 'otel-open', 'long-lived']);
    expect(checkTuples(doctor)).toEqual([
      [
        'NR_TEL_OTEL_CIRCUIT_OPEN',
        'OTEL_CIRCUIT_OPEN',
        'error',
        'otel-sink',
        'OTLP exporter circuit breaker is open (connect ECONNREFUSED).',
        'Verify collector availability and network connectivity; circuit will half-open automatically.',
        true,
      ],
    ]);
    expect(obs.snapshot().selfTelemetry.otelStats).toEqual({
      circuitState: 'open',
      lastError: 'connect ECONNREFUSED',
    });
    await obs.shutdown();
    }
    {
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
    expect([doctor.status, doctor.service]).toEqual(['degraded', 'doctor-degraded']);
    expect(checkTuples(doctor)).toEqual([
      ['NR_TEL_DROPPED_TELEMETRY', 'DROPPED_TELEMETRY', 'warning', 'telemetry-sinks', 'Dropped 4 spans and 2 logs.', 'Increase maxSpansPerTrace or inspect failing sinks.', false],
      ['NR_TEL_CARDINALITY_OVERFLOW', 'CARDINALITY_OVERFLOW', 'warning', 'cardinality-guard', 'Cardinality series cap (1000) reached.', 'Avoid unbounded IDs in custom metric labels.', false],
    ]);
    }
    {
    const obs = observe({ service: 'doctor-clock', endpoints: false });
    const base = obs.snapshot();
    vi.spyOn(obs, 'snapshot').mockReturnValue({
      ...base,
      service: { ...base.service, clockClamped: true },
    });
    const doctor = obs.doctor();
    expect([doctor.status, doctor.service]).toEqual(['healthy', 'doctor-clock']);
    expect(checkTuples(doctor)).toEqual([
      ['NR_TEL_CLOCK_CLAMPED', 'CLOCK_CLAMPED', 'info', 'performance.now', 'High-resolution monotonic clock appears clamped or coarse.', 'Sub-millisecond durations may quantize to 0ms in this isolate.', false],
    ]);
    }
    {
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
    }
  });

});

describe('toAgentReport option and truncation matrix', () => {
  it('accepts a numeric limit and an options object', () => {
    const obs = observe({ service: 'report', sample: 1, endpoints: false });
    const numeric = obs.toAgentReport(3);
    expect(numeric.schema).toBe('nextrush.agent-report.v2');
    expect(numeric.recentTraces).toEqual([]);
    expect(numeric.routes).toEqual([]);
    expect(numeric.topRoutes).toEqual([]);

    const opts = obs.toAgentReport({ limit: 5, topRoutes: 2, includeSpans: false, maxBytes: 65_536 });
    expect(opts.recentTraces).toEqual([]);
    expect(opts.topRoutes).toEqual([]);
    expect(opts.routes).toEqual([]);
  });

  it('truncates progressively when the byte budget is tight', async () => {
    const obs = observe({ service: 'truncate', sample: 1, endpoints: false });
    const app = createApp({ router: createRouter(), telemetry: obs.telemetry });
    for (let i = 0; i < 40; i++) {
      app.get(`/route-${String(i)}/:id`, (ctx) =>{  ctx.json({ i }); });
    }
    await app.ready();
    for (let i = 0; i < 40; i++) {
      await appFetch(app, new Request(`http://localhost/route-${String(i)}/abc`));
    }
    await app.close();

    const report = obs.toAgentReport({ maxBytes: 512 });
    expect(report.routes).toHaveLength(0);
    expect(report.topRoutes).toHaveLength(3);
    expect(report.recentTraces).toEqual([]);
    expect(report.topRoutes.map((r) => r.count)).toEqual([1, 1, 1]);
    expect(new Set(report.topRoutes.map((r) => r.routePattern)).size).toBe(3);
    for (const route of report.topRoutes) {
      expect(route.routePattern).toMatch(/^\/route-\d+\/:id$/);
    }

    const full = obs.toAgentReport({ maxBytes: 65_536 });
    expect(full.routes).toHaveLength(40);
    expect(full.topRoutes).toHaveLength(10);
    expect(full.recentTraces).toEqual([]);
  });
});

describe('telemetry endpoint mount matrix', () => {
  it('mounts metrics, traces, capabilities, agent-report, logs and control in dev', async () => {
    const obs = observe({ service: 'endpoints', sample: 1, endpoints: 'dev' });
    const app = createApp({ router: createRouter(), telemetry: obs.telemetry });
    app.get('/hit', (ctx) =>{  ctx.send('ok'); });
    await app.ready();
    await appFetch(app, new Request('http://localhost/hit'));

    const caps = await appFetch(app, new Request('http://localhost/_nextrush/capabilities'));
    expect(caps.status).toBe(200);
    const capsBody = (await caps.json()) as { endpoints: string[]; clsAvailable: boolean };
    expect(capsBody).toEqual({ schema: 'nextrush.capabilities.v1', service: 'endpoints', environment: 'test', ephemeralRuntime: false, clsAvailable: true, endpoints: ['/_nextrush/metrics', '/_nextrush/traces/stream', '/_nextrush/traces/recent', '/_nextrush/traces/:traceId', '/_nextrush/capabilities', '/_nextrush/agent-report', '/_nextrush/logs/stream', '/_nextrush/control'] });
    const metrics = await appFetch(app, new Request('http://localhost/_nextrush/metrics'));
    expect(metrics.status).toBe(200);
    expect(metrics.headers.get('content-type')).toBe('text/plain; version=0.0.4; charset=utf-8');
    const agent = await appFetch(app, new Request('http://localhost/_nextrush/agent-report?includeSpans=false'));
    expect(agent.status).toBe(200);
    expect(((await agent.json()) as { recentTraces: unknown[] }).recentTraces).toEqual([]);

    const control = await appFetch(app, 
      new Request('http://localhost/_nextrush/control', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ sample: 1 }),
      }),
    );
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
      const res = await appFetch(app, new Request(`http://localhost${path}`));
      expect(res.status).toBe(403);
      if (path !== '/_nextrush/metrics') {
        expectErrorEnvelope(await res.json(), 403, 'TELEMETRY_FORBIDDEN');
      }
    }
    const controlRes = await appFetch(app, 
      new Request('http://localhost/_nextrush/control', { method: 'POST' }),
    );
    expect(controlRes.status).toBe(403);
    expectErrorEnvelope(await controlRes.json(), 403, 'TELEMETRY_FORBIDDEN');
    await app.close();
  });

  it('omits metrics and trace routes when they are disabled', async () => {
    const obs = observe({ service: 'partial', sample: 1, endpoints: { metrics: false, traces: false } });
    const app = createApp({ router: createRouter(), telemetry: obs.telemetry });
    await app.ready();
    expect((await appFetch(app, new Request('http://localhost/_nextrush/metrics'))).status).toBe(404);
    expect((await appFetch(app, new Request('http://localhost/_nextrush/traces/recent'))).status).toBe(404);
    expect((await appFetch(app, new Request('http://localhost/_nextrush/capabilities'))).status).toBe(200);
    await app.close();
  });

  it('keeps a bounded replay buffer from the endpoints option', async () => {
    const obs = observe({ service: 'replay', sample: 1, endpoints: { replayBufferSize: 2 } });
    const app = createApp({ router: createRouter(), telemetry: obs.telemetry });
    app.get('/r', (ctx) =>{  ctx.send('ok'); });
    await app.ready();
    await appFetch(app, new Request('http://localhost/r'));
    const recent = await appFetch(app, new Request('http://localhost/_nextrush/traces/recent?limit=10'));
    expect(recent.status).toBe(200);
    const recentBody = (await recent.json()) as {
      traces: { rootSpanName: string; statusCode: number; spans: { name: string }[] }[];
    };
    expect(recentBody.traces).toHaveLength(1);
    expect(recentBody.traces.map((t) => [t.rootSpanName, t.statusCode])).toEqual([['/r', 200]]);
    expect(recentBody.traces[0]?.spans.map((s) => s.name)).toEqual(['/r']);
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

    const post = (): Promise<Response> | Response =>
      appFetch(app, 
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
    const badBody = await post();
    expect(badBody.status).toBe(400);
    expect(await badBody.json()).toMatchObject({
      schema: 'nextrush.error.v1',
      error: expect.any(String),
      code: 'TELEMETRY_INVALID_CONFIG',
      message: 'Invalid JSON body for /_nextrush/control.',
      status: 400,
      fix: 'Send a JSON object with { sample?, slowMs?, paused?, ttlMs? }.',
      severity: 'error',
      retryable: false,
    });

    override = { paused: true, ttlMs: 100 };
    const applied = await post();
    expect(applied.status).toBe(200);
    expect(await applied.json()).toEqual({ applied: true, expiresInMs: 1_000 });

    override = { sample: 0.25, slowMs: 50 };
    const applied2 = await post();
    expect(applied2.status).toBe(200);
    expect(await applied2.json()).toEqual({ applied: true, expiresInMs: 60_000 });

    hasOverride = false;
    const empty = await post();
    expect(empty.status).toBe(400);
    expect(((await empty.json()) as { code: string }).code).toBe('TELEMETRY_INVALID_CONFIG');

    await app.close();
  });

  it('refuses runtime control overrides on an ephemeral isolate', async () => {
    vi.stubGlobal('navigator', { userAgent: 'Mozilla/5.0 (Cloudflare-Workers)' });
    const obs = observe({ service: 'ephemeral-control', sample: 1, endpoints: 'dev' });
    const app = createApp({ router: createRouter(), telemetry: obs.telemetry });
    await app.ready();
    const res = await appFetch(app, 
      new Request('http://localhost/_nextrush/control', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ paused: true }),
      }),
    );
    expect(res.status).toBe(409);
    const body = await res.json();
    expect((body as { code: string }).code).toBe('EPHEMERAL_RUNTIME_UNSUPPORTED');
    expectErrorEnvelope(body, 409, 'EPHEMERAL_RUNTIME_UNSUPPORTED');
    await app.close();
  });

  it('does not mount twice and survives an app without post()', async () => {
    const obs = observe({ service: 'mount-once', sample: 1, endpoints: 'dev' });
    const mount = obs.telemetry.observer.mountEndpoints;
    expect(typeof mount).toBe('function');

    const getRoutes: string[] = [];
    const fakeApp = {
      get: (path: string) => {
        getRoutes.push(path);
      },
    };
    mount?.(fakeApp);
    const afterFirst = getRoutes.length;
    mount?.(fakeApp);
    expect(afterFirst).toBe(7);
    expect(getRoutes.length).toBe(afterFirst);
    expect(getRoutes).toEqual([
      '/_nextrush/metrics',
      '/_nextrush/traces/stream',
      '/_nextrush/traces/recent',
      '/_nextrush/traces/:traceId',
      '/_nextrush/capabilities',
      '/_nextrush/agent-report',
      '/_nextrush/logs/stream',
    ]);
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
    const getProfile = await appFetch(app, new Request('http://localhost/_nextrush/profile'));
    expect(getProfile.status).toBe(405);
    expect(getProfile.headers.get('allow')).toBe('POST');
    expectErrorEnvelope(await getProfile.json(), 405, 'TELEMETRY_METHOD_NOT_ALLOWED');
    expect(
      (await appFetch(app, new Request('http://localhost/_nextrush/profile', { method: 'POST' }))).status,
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
    const res = await appFetch(app, 
      new Request('http://localhost/_nextrush/logs/stream', { signal: ctrl.signal }),
    );
    expect(res.status).toBe(200);
    expect(res.headers.get('content-type')).toBe('text/event-stream; charset=utf-8');
    const reader = res.body?.getReader();
    expect(typeof reader?.read).toBe('function');
    if (reader) {
      const connected = await reader.read();
      expect(new TextDecoder().decode(connected.value)).toBe(': connected\n\n');
      obs.emitLog('INFO', 'stream-event');
      const event = await reader.read();
      const eventText = new TextDecoder().decode(event.value);
      expect(eventText.startsWith('data: ')).toBe(true);
      expect(eventText.endsWith('\n\n')).toBe(true);
      const eventJson = JSON.parse(eventText.slice('data: '.length, -2)) as Record<string, unknown>;
      expect({ ...eventJson, timeMs: 0 }).toEqual({
        timeMs: 0,
        severityNumber: 9,
        severityText: 'INFO',
        body: 'stream-event',
      });
      expect(typeof eventJson.timeMs).toBe('number');
      expect(eventText).toBe(`data: ${JSON.stringify(eventJson)}\n\n`);
      ctrl.abort();
      await reader.cancel().catch(() => undefined);
    }
    await app.close();
    const streamLogs = logs.filter((l) => l.body === 'stream-event');
    expect(streamLogs).toHaveLength(1);
    expect(Object.keys(streamLogs[0]!).sort()).toEqual(['body', 'severityNumber', 'severityText', 'timeMs']);
    expect([streamLogs[0]!.severityNumber, streamLogs[0]!.severityText, typeof streamLogs[0]!.timeMs]).toEqual([9, 'INFO', 'number']);
  });

  it('caps log stream clients and releases slow consumers on backpressure', async () => {
    const obs = observe({ service: 'logs-cap', sample: 1, endpoints: 'dev' });
    const app = createApp({ router: createRouter(), telemetry: obs.telemetry });
    await app.ready();
    const responses = await Promise.all(
      Array.from({ length: 5 }, () => Promise.resolve(appFetch(app, new Request('http://localhost/_nextrush/logs/stream')))),
    );
    expect(responses.slice(0, 4).map((response) => response.status)).toEqual([200, 200, 200, 200]);
    expect(responses[4]?.status).toBe(503);
    expect(responses[4]?.headers.get('retry-after')).toBe('1');
    expectErrorEnvelope(await responses[4]!.json(), 503, 'TELEMETRY_LOG_STREAM_LIMIT');

    const reader = responses[0]?.body?.getReader();
    expect(reader).toBeDefined();
    if (reader) {
      await reader.read();
      obs.emitLog('INFO', 'fills-buffer');
      obs.emitLog('INFO', 'triggers-backpressure-drop');
      const event = await reader.read();
      expect(new TextDecoder().decode(event.value)).toContain('fills-buffer');
      expect(await reader.read()).toEqual({ value: undefined, done: true });
      await reader.cancel();
    }

    for (const response of responses.slice(1, 4)) await response.body?.cancel();
    const replacement = await appFetch(app, new Request('http://localhost/_nextrush/logs/stream'));
    expect(replacement.status).toBe(200);
    await replacement.body?.cancel();
    await app.close();
  });
});

describe('endpoint auth and metrics handler contract', () => {
  it('assertEndpointAuth refuses to mount unprotected endpoints in production', () => {
    expect(() => {
      assertEndpointAuth('/_nextrush/metrics', { environment: 'production' });
    }).toThrow(/cannot be mounted in production/);
    expect(
      assertEndpointAuth('/_nextrush/metrics', { environment: 'production', authorize: () => true }),
    ).toBeUndefined();
    expect(
      assertEndpointAuth('/_nextrush/metrics', {
        environment: 'production',
        allowUnauthenticatedInProduction: true,
      }),
    ).toBeUndefined();
    expect(assertEndpointAuth('/_nextrush/metrics', { environment: 'test' })).toBeUndefined();
    expect(assertEndpointAuth('/_nextrush/metrics', undefined)).toBeUndefined();
  });

  it('createMetricsHandler serves prometheus, openmetrics and json with auth', async () => {
    const { createMetricsHandler } = await import('@nextrush/telemetry');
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
    await guarded(deniedCtx as never, async () => {});
    expect(deniedCtx.status).toBe(403);
    expect(deniedCtx.json).toHaveBeenCalledTimes(1);
    expect(deniedCtx.json).toHaveBeenCalledWith(
      {
        schema: 'nextrush.error.v1',
        error: 'ForbiddenError',
        code: 'FORBIDDEN',
        message: 'Forbidden',
        status: 403,
      },
      403,
    );
    expect(deniedCtx.send).not.toHaveBeenCalled();

    const plain = {
      get: (name: string) => (name === 'accept' ? 'text/plain' : undefined),
      query: {},
      status: 200,
      json: vi.fn(),
      set: vi.fn(),
      send: vi.fn(),
    };
    await createMetricsHandler(tel)(plain as never, async () => {});
    expect(plain.set).toHaveBeenCalledWith('Content-Type', 'text/plain; version=0.0.4; charset=utf-8');

    const open = {
      get: (name: string) => (name === 'accept' ? 'application/openmetrics-text' : undefined),
      query: {},
      status: 200,
      json: vi.fn(),
      set: vi.fn(),
      send: vi.fn(),
    };
    await createMetricsHandler(tel)(open as never, async () => {});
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
    await createMetricsHandler(tel)(jsonAccept as never, async () => {});
    expect(jsonAccept.json).toHaveBeenCalledTimes(1);
    expect(jsonAccept.json.mock.calls[0]?.[1]).toBe(200);

    const jsonParam = {
      get: () => undefined,
      query: { format: 'json' },
      status: 200,
      json: vi.fn(),
      set: vi.fn(),
      send: vi.fn(),
    };
    await createMetricsHandler(tel)(jsonParam as never, async () => {});
    expect(jsonParam.json).toHaveBeenCalledTimes(1);
    expect(jsonParam.json.mock.calls[0]?.[1]).toBe(200);
    const snapshotArg = jsonParam.json.mock.calls[0]?.[0] as Record<string, unknown>;
    expect(Object.keys(snapshotArg).sort()).toEqual(['bucketBoundsMs', 'capturedAt', 'customMetrics', 'inFlight', 'routes', 'schemaVersion', 'selfTelemetry', 'service', 'uptimeSeconds']);
    expect([snapshotArg.schemaVersion, snapshotArg.inFlight, snapshotArg.routes]).toEqual(['1.0', 0, []]);
    expect(snapshotArg.service).toEqual({ name: 'mh', version: '0.0.0', environment: 'development', clockClamped: false });
    expect(snapshotArg.customMetrics).toEqual({ counters: {}, gauges: {}, histograms: {} });
    expect(snapshotArg.selfTelemetry).toEqual({ droppedSpans: 0, droppedLogs: 0, sinkErrors: 0, errorStormThrottled: 0, cardinalityOverflows: 0, activeSeries: 0, maxSeries: 1000, activeRoutes: 0 });
    expect(snapshotArg.bucketBoundsMs).toEqual([0.5, 1, 2, 4, 8, 12, 16, 24, 32, 48, 64, 96, 128, 256, 512, 1024, 2048, 4096, 8192, 16384, 24576, 30000, 60000, Infinity]);
  });
});

describe('ObserveModule integration', () => {
  it('forRoot returns a global module holding the handle', () => {
    const mod = ObserveModule.forRoot('module-svc');
    expect(mod.global).toBe(true);
    expect(Object.keys(mod).sort()).toEqual(['exports', 'global', 'module', 'providers']);
    expect(mod.providers).toEqual([]);
    expect(mod.exports).toEqual([]);
    expect(typeof mod.module).toBe('function');
    const handle = mod[MODULE_HANDLE_KEY] as { doctor: () => { service: string } };
    expect(handle.doctor().service).toBe('module-svc');
  });

  it('forRootAsync with inject returns an async factory descriptor', () => {
    const useFactory = () => 'svc';
    const descriptor = ObserveModule.forRootAsync({
      inject: ['CONFIG'],
      useFactory,
    }) as Record<PropertyKey, unknown>;
    expect(Object.keys(descriptor).sort()).toEqual(['exports', 'global', 'module', 'providers']);
    expect([descriptor.global, descriptor.providers, descriptor.exports, typeof descriptor.module]).toEqual([true, [], [], 'function']);
    const factory = descriptor[Symbol.for('nr.observeAsyncFactory')] as {
      inject: string[];
      useFactory: () => string;
      createHandle: (svc: string, opts?: { endpoints: boolean }) => { doctor: () => { service: string } };
    };
    expect(Object.keys(factory).sort()).toEqual(['createHandle', 'inject', 'useFactory']);
    expect(factory.inject).toEqual(['CONFIG']);
    expect(factory.useFactory).toBe(useFactory);
    expect(factory.useFactory()).toBe('svc');
    expect(typeof factory.createHandle).toBe('function');
    expect(factory.createHandle('factory-svc', { endpoints: false }).doctor().service).toBe(
      'factory-svc',
    );
  });

  it('forRootAsync without inject resolves lazily through the factory', async () => {
    const resolved = await (ObserveModule.forRootAsync({
      deps: ['ignored'],
      useFactory: () => ({ service: 'async-svc', endpoints: false }),
    }) as Promise<Record<PropertyKey, unknown>>);
    expect(Object.keys(resolved).sort()).toEqual(['exports', 'global', 'module', 'providers']);
    expect([resolved.global, resolved.providers, resolved.exports, typeof resolved.module]).toEqual([true, [], [], 'function']);
    const handle = resolved[MODULE_HANDLE_KEY] as { doctor: () => { service: string } };
    expect(handle.doctor().service).toBe('async-svc');
  });
});

describe('concurrent observe under interleaved sync/async handlers', () => {
  it('emits exact per-trace span counts under concurrency, throw and mid-flight abort', async () => {
    const spans: SpanExportRecord[] = [];
    const obs = observe({ service: 'conc', sample: 1, endpoints: false, sinks: [{ onSpan: (s) => spans.push(s) }] });
    const app = createApp({ router: createRouter(), telemetry: obs.telemetry });
    const delay = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms));
    app.get('/work/:id', async (ctx) => {
      const id = Number(ctx.params.id);
      await obs.trace(`work.${id}`, async () => {
        await delay(id === 50 ? 50 : id % 3);
        if (id === 7) throw new Error('seven');
      });
      ctx.json({ id });
    });
    await app.ready();
    const results = await Promise.all(
      Array.from({ length: 20 }, (_, i) => Promise.resolve(appFetch(app, new Request(`http://localhost/work/${i}`)))),
    );
    expect(results.map((r) => r.status)).toEqual(Array.from({ length: 20 }, (_, i) => (i === 7 ? 500 : 200)));
    for (const r of results) await r.text();
    expect(spans).toHaveLength(40);
    expect([...spans.map((s) => s.name)].sort()).toEqual(
      [...Array.from({ length: 20 }, () => '/work/:id'), ...Array.from({ length: 20 }, (_, i) => `work.${i}`)].sort(),
    );
    expect(spans.map((s) => s.kind).sort()).toEqual([
      ...Array.from({ length: 20 }, () => 'INTERNAL'),
      ...Array.from({ length: 20 }, () => 'SERVER'),
    ]);
    expect(spans.filter((s) => s.error).map((s) => [s.name, s.statusCode]).sort()).toEqual([
      ['/work/:id', 500],
      ['work.7', 500],
    ]);
    const ctrl = new AbortController();
    const pending = appFetch(app, new Request('http://localhost/work/50', { signal: ctrl.signal }));
    await delay(5);
    ctrl.abort();
    const aborted = await pending;
    expect(aborted.status).toBe(499);
    expect(await aborted.text()).toBe('{"id":50}');
    await delay(10);
    expect(spans).toHaveLength(42);
    expect(spans.filter((s) => s.error).map((s) => s.name).sort()).toEqual(['/work/:id', '/work/:id', 'work.7']);
    await app.close();
  });
});
