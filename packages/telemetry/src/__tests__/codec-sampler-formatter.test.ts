import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  DEFAULT_BAGGAGE_MAX_ENTRIES,
  createRedactor,
  createSampler,
  createTelemetry,
  createTracedFetch,
  executeWithSpan,
  extractTraceContextFromHeaders,
  formatPrometheusText,
  getLogCorrelation,
  getTraceContext,
  injectTraceHeaders,
  nameMiddleware,
  parseBaggage,
  parseTraceparent,
  parseTracestate,
  randomHexBytes,
  serializeBaggage,
  setTraceContext,
  buildSpanRecord,
  type SpanExportRecord,
  type TelemetrySnapshot,
  type TraceContext,
  type WithSpanRuntime,
} from '../index';
import { describeThrownRecord, unwrapErrorChain } from '../core/span-record';
import { traceIdRatioSample } from '../core/sampler';

afterEach(() => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

function traceCtx(overrides: Partial<TraceContext> = {}): TraceContext {
  return {
    traceId: '0af7651916cd43dd8448eb211c80319c',
    spanId: 'b7ad6b7169203331',
    traceFlags: 1,
    sampled: true,
    ...overrides,
  };
}

describe('w3c-codec random and bag codecs', () => {
  it('produces hex of the requested length and never an all-zero id', () => {
    expect(randomHexBytes(16)).toMatch(/^[0-9a-f]{32}$/);
    expect(randomHexBytes(8)).toMatch(/^[0-9a-f]{16}$/);
    expect(randomHexBytes(4)).toMatch(/^[0-9a-f]{8}$/);
    expect(randomHexBytes(64)).toMatch(/^[0-9a-f]{128}$/);
    expect(randomHexBytes(65)).toMatch(/^[0-9a-f]{130}$/);
  });

  it('substitutes a trailing 1 when the CSPRNG returns all zero bytes', async () => {
    vi.resetModules();
    vi.stubGlobal('crypto', {
      getRandomValues: (arr: Uint8Array): Uint8Array => {
        arr.fill(0);
        return arr;
      },
    });
    const fresh = await import('../core/w3c-codec');
    expect(fresh.randomHexBytes(16)).toBe('00000000000000000000000000000001');
    expect(fresh.randomHexBytes(8)).toBe('0000000000000001');
    expect(fresh.randomHexBytes(4)).toBe('00000001');
    expect(fresh.randomHexBytes(65)).toBe(`${'0'.repeat(129)}1`);
  });

  it('rejects malformed traceparent and tracestate values', () => {
    expect(parseTraceparent(undefined)).toBeUndefined();
    expect(parseTraceparent('')).toBeUndefined();
    expect(
      parseTraceparent('00-00000000000000000000000000000000-b7ad6b7169203331-01'),
    ).toBeUndefined();
    expect(parseTraceparent('01-0af7651916cd43dd8448eb211c80319c-b7ad6b7169203331-01')).toEqual({
      version: '01',
      traceId: '0af7651916cd43dd8448eb211c80319c',
      parentId: 'b7ad6b7169203331',
      traceFlags: 1,
      sampled: true,
    });
    expect(parseTraceparent('01-0af7651916cd43dd8448eb211c80319c-b7ad6b7169203331-00')).toEqual({
      version: '01',
      traceId: '0af7651916cd43dd8448eb211c80319c',
      parentId: 'b7ad6b7169203331',
      traceFlags: 0,
      sampled: false,
    });
    expect(parseTraceparent('00-0af7651916cd43dd8448eb211c80319c-b7ad6b7169203331-00')).toEqual({
      version: '00',
      traceId: '0af7651916cd43dd8448eb211c80319c',
      parentId: 'b7ad6b7169203331',
      traceFlags: 0,
      sampled: false,
    });
    expect(parseTraceparent('ff-0af7651916cd43dd8448eb211c80319c-b7ad6b7169203331-01')).toBeUndefined();
    expect(parseTracestate('')).toBeUndefined();
    expect(parseTracestate('a=b,c=d')).toBe('a=b,c=d');
  });

  it('gates baggage on the policy, size, control characters and entry cap', () => {
    const ctx = {} as never;
    expect(parseBaggage(undefined, undefined, ctx)).toBeUndefined();
    expect(parseBaggage('', { acceptInbound: true, maxBytes: 64 }, ctx)).toBeUndefined();
    expect(
      parseBaggage('a=b', { acceptInbound: true, isTrustedRequest: () => false, maxBytes: 10, maxEntries: 2 }, ctx),
    ).toBeUndefined();
    expect(parseBaggage('a=b', { acceptInbound: true, maxBytes: 2 }, ctx)).toBeUndefined();
    expect(parseBaggage('a=b\r\n', { acceptInbound: true, maxBytes: 64 }, ctx)).toBeUndefined();
    expect(parseBaggage('no-equals', { acceptInbound: true, maxBytes: 64 }, ctx)).toBeUndefined();
    expect(parseBaggage('=bad,,good=1', { acceptInbound: true, maxBytes: 64 }, ctx)).toEqual(
      new Map([['good', '1']]),
    );

    const capped = parseBaggage('a=1,b=2,c=3', { acceptInbound: true, maxBytes: 64, maxEntries: 2 }, ctx);
    expect(capped).toEqual(
      new Map([
        ['a', '1'],
        ['b', '2'],
      ]),
    );
    expect([...(capped?.keys() ?? [])]).toEqual(['a', 'b']);
    expect(parseBaggage('a=1', { acceptInbound: true, maxBytes: 64, maxEntries: 1 }, ctx)).toEqual(
      new Map([['a', '1']]),
    );
    expect(DEFAULT_BAGGAGE_MAX_ENTRIES).toBe(8);

    const allowListed = parseBaggage(
      'keep=1,drop=2',
      { acceptInbound: true, maxBytes: 64, allowKeys: ['keep'] },
      ctx,
    );
    expect(allowListed).toEqual(new Map([['keep', '1']]));
  });

  it('serializes baggage with allow-lists and byte budgets', () => {
    expect(serializeBaggage(undefined)).toBeUndefined();
    expect(serializeBaggage(new Map())).toBeUndefined();
    expect(serializeBaggage(new Map([['a', '1']]))).toBe('a=1');
    expect(serializeBaggage(new Map([['a', '1'], ['b', '2']]), ['b'])).toBe('b=2');
    expect(serializeBaggage(new Map([['a', '1'], ['b', 'xyz']]), undefined, 6)).toBe('a=1');
    expect(serializeBaggage(new Map([['a', 'xyz']]), undefined, 4)).toBeUndefined();

    const huge = new Map<string, string>();
    for (let i = 0; i < 300; i++) {
      huge.set(`key_${String(i)}`, 'v'.repeat(50));
    }
    const serializedHuge = serializeBaggage(huge);
    expect(serializedHuge?.startsWith(`key_0=${'v'.repeat(50)}`)).toBe(true);
    expect(serializedHuge!.length).toBeLessThanOrEqual(8192);
  });

  it('extracts trace context from headers with and without baggage', () => {
    const bare = extractTraceContextFromHeaders(undefined, undefined, undefined, undefined);
    expect(bare.traceId).toMatch(/^[0-9a-f]{32}$/);
    expect(bare.parentSpanId).toBeUndefined();

    const parent = '00-0af7651916cd43dd8448eb211c80319c-b7ad6b7169203331-00';
    const withParent = extractTraceContextFromHeaders(parent, 'a=b', 'k=v', {
      acceptInbound: true,
      maxBytes: 64,
    });
    expect(withParent.parentSpanId).toBe('b7ad6b7169203331');
    expect(withParent.traceState).toBe('a=b');
    expect(withParent.baggage?.get('k')).toBe('v');
  });
});

describe('sampler decision matrix', () => {
  it('decides head sampling across parent, tier, ratio and random paths', () => {
    const paused = createSampler({ ratio: 1 });
    paused.updateConfig({ paused: true });
    expect(paused.shouldSampleHead(traceCtx())).toEqual({ sampled: false, reason: 'dropped' });

    const tiered = createSampler({ ratio: 0, alwaysSampleTiers: ['gold'] });
    expect(tiered.shouldSampleHead(traceCtx(), 'gold')).toEqual({ sampled: true, reason: 'tier' });

    const parented = createSampler({ ratio: 0 });
    expect(parented.shouldSampleHead(traceCtx({ parentSpanId: 'abc', sampled: true }))).toEqual({
      sampled: true,
      reason: 'parent',
    });
    expect(parented.shouldSampleHead(traceCtx({ parentSpanId: 'abc', sampled: false }))).toEqual({
      sampled: false,
      reason: 'dropped',
    });

    expect(createSampler({ ratio: 1 }).shouldSampleHead(traceCtx())).toEqual({ sampled: true, reason: 'head' });
    expect(createSampler({ ratio: 0 }).shouldSampleHead(traceCtx())).toEqual({
      sampled: false,
      reason: 'dropped',
    });

    const forced = createSampler({ ratio: 0.5, random: () => 0.1 });
    expect(forced.shouldSampleHead(traceCtx())).toEqual({ sampled: true, reason: 'head' });
    const forcedOut = createSampler({ ratio: 0.5, random: () => 0.9 });
    expect(forcedOut.shouldSampleHead(traceCtx())).toEqual({ sampled: false, reason: 'dropped' });

    for (const random of [0.5, 0.9, 1]) {
      expect(createSampler({ ratio: 0.5, random: () => random }).shouldSampleHead(traceCtx())).toEqual({ sampled: false, reason: 'dropped' });
    }
    for (const random of [0, 0.1, 0.499999999999]) {
      expect(createSampler({ ratio: 0.5, random: () => random }).shouldSampleHead(traceCtx())).toEqual({ sampled: true, reason: 'head' });
    }
    let randomCalls = 0;
    const counting = createSampler({ ratio: 0.25, random: () => { randomCalls += 1; return 0.1; } });
    counting.shouldSampleHead(traceCtx());
    counting.shouldSampleHead(traceCtx());
    expect(randomCalls).toBe(2);

    const shortTrace = createSampler({ ratio: 0.5 });
    const randomSpy = vi.spyOn(Math, 'random');
    randomSpy.mockReturnValue(0.9);
    expect(shortTrace.shouldSampleHead(traceCtx({ traceId: 'abc' }))).toEqual({
      sampled: false,
      reason: 'dropped',
    });
    randomSpy.mockReturnValue(0.1);
    expect(shortTrace.shouldSampleHead(traceCtx({ traceId: 'abc' }))).toEqual({
      sampled: true,
      reason: 'head',
    });
    expect(shortTrace.shouldSampleHead(traceCtx({ traceId: '0af7651916cd43dd8448eb211c8031fffffffffffff' }))).toEqual({
      sampled: false,
      reason: 'dropped',
    });
  });

  it('promotes tail samples by tier, error budget and latency', () => {
    let now = 0;
    const sampler = createSampler({
      ratio: 0,
      environment: 'test',
      errorSampleCapPerSec: 2,
      slowRequestThresholdMs: 100,
      alwaysSampleTiers: ['gold'],
      nowMs: () => now,
    });

    expect(
      sampler.shouldPromoteTail({ alreadySampled: true, isError: false, durationMs: 0 }),
    ).toEqual({ sampled: true, reason: 'head' });
    expect(
      sampler.shouldPromoteTail({ alreadySampled: false, isError: false, durationMs: 0, tier: 'gold' }),
    ).toEqual({ sampled: true, reason: 'tier' });
    expect(
      sampler.shouldPromoteTail({ alreadySampled: false, isError: true, durationMs: 0, tier: 'gold' }),
    ).toEqual({ sampled: true, reason: 'tier' });
    expect(
      sampler.shouldPromoteTail({ alreadySampled: false, isError: true, durationMs: 0 }),
    ).toEqual({ sampled: true, reason: 'error' });
    expect(
      sampler.shouldPromoteTail({ alreadySampled: false, isError: false, durationMs: 150 }),
    ).toEqual({ sampled: true, reason: 'slow' });
    expect(
      sampler.shouldPromoteTail({ alreadySampled: false, isError: false, durationMs: 1 }),
    ).toEqual({ sampled: false, reason: 'dropped' });

    now += 1000;
    const throttled = createSampler({ ratio: 0, errorSampleCapPerSec: 1, nowMs: () => now });
    expect(throttled.shouldPromoteTail({ alreadySampled: false, isError: true, durationMs: 0 })).toEqual({
      sampled: true,
      reason: 'error',
    });
    expect(throttled.shouldPromoteTail({ alreadySampled: false, isError: true, durationMs: 0 })).toEqual({
      sampled: false,
      reason: 'throttled',
    });
    expect(throttled.errorStormThrottled).toBe(1);
    throttled.reset();
    expect(throttled.errorStormThrottled).toBe(0);

    sampler.updateConfig({ ratio: 0.25, slowRequestThresholdMs: 5, paused: true });
    expect(sampler.ratio).toBe(0.25);
    expect(sampler.slowRequestThresholdMs).toBe(5);
    expect(sampler.paused).toBe(true);
    sampler.updateConfig({ slowRequestThresholdMs: Number.NaN });
    expect(sampler.slowRequestThresholdMs).toBe(5);

    const noErrorSampling = createSampler({ ratio: 0, alwaysSampleErrors: false, slowRequestThresholdMs: 300 });
    expect(
      noErrorSampling.shouldPromoteTail({ alreadySampled: false, isError: true, durationMs: 10 }),
    ).toEqual({ sampled: false, reason: 'dropped' });
    expect(
      noErrorSampling.shouldPromoteTail({ alreadySampled: false, isError: false, durationMs: 300 }),
    ).toEqual({ sampled: true, reason: 'slow' });
  });

  it('traceIdRatioSample handles ratio bounds and unparsable ids', () => {
    const cases: [string, number, boolean][] = [
      ['0af7651916cd43dd8448eb211c80319c', 1, true],
      ['0af7651916cd43dd8448eb211c80319c', 0, false],
      ['abc', 0.5, false],
      ['abc', 1, true],
      ['abc', 0, false],
      ['zzzzzzzzzzzzz', 0.5, false],
      ['000000000000', 0.99, false],
      ['0000000000000', 0.000001, true],
      [`${'0'.repeat(19)}7ffffffffffff`, 0.5, true],
      [`${'0'.repeat(19)}8000000000000`, 0.5, false],
      [`${'0'.repeat(19)}8000000000001`, 0.5, false],
      [`${'0'.repeat(19)}3ffffffffffff`, 0.25, true],
      [`${'0'.repeat(19)}4000000000000`, 0.25, false],
      ['f'.repeat(32), 0.5, false],
      ['0'.repeat(32), 0.5, true],
    ];
    for (const [traceId, ratio, expected] of cases) {
      expect(traceIdRatioSample(traceId, ratio)).toBe(expected);
    }
  });
});

describe('span-record building and exception handling', () => {
  it('describes every hostile thrown value', () => {
    const primitives: [unknown, string, string][] = [
      [null, 'object', 'null'],
      [undefined, 'undefined', 'undefined'],
      [42, 'number', '42'],
      [true, 'boolean', 'true'],
      [10n, 'bigint', '10'],
    ];
    for (const [input, name, message] of primitives) {
      expect(describeThrownRecord(input)).toEqual({ name, message });
    }
    const fnDescribed = describeThrownRecord(function named(): void {
      return;
    });
    expect(fnDescribed.name).toBe('function');
    expect(fnDescribed.message.startsWith('function named()')).toBe(true);
    expect(describeThrownRecord({ toString: () => 'custom' })).toEqual({
      name: 'NonErrorObject',
      message: '[object Object]',
      stack: undefined,
      status: undefined,
      code: undefined,
    });
    const errDescribed = describeThrownRecord(new Error('e'));
    expect(errDescribed.name).toBe('Error');
    expect(errDescribed.message).toBe('e');
    expect(errDescribed.status).toBeUndefined();
    expect(errDescribed.code).toBeUndefined();
    expect(typeof errDescribed.stack).toBe('string');
    expect(errDescribed.stack?.startsWith('Error: e\n')).toBe(true);
  });

  it('unwraps AggregateError, SuppressedError and cyclic chains safely', () => {
    const agg = new AggregateError([new Error('a'), new Error('b')], 'aggregate');
    expect(unwrapErrorChain(agg).map((e) => [e.name, e.message])).toEqual([
      ['AggregateError', 'aggregate'],
      ['Error', 'a'],
      ['Error', 'b'],
    ]);
    expect(unwrapErrorChain(null)).toEqual([]);
    expect(unwrapErrorChain(undefined)).toEqual([]);

    const cycle: Error & { cause?: unknown } = new Error('root');
    cycle.cause = cycle;
    expect(unwrapErrorChain(cycle).map((e) => e.message)).toEqual(['root']);
    expect(unwrapErrorChain(new Error('deep'), 1).map((e) => e.message)).toEqual(['deep']);

    const chained = new Error('outer', { cause: new Error('inner') });
    expect(unwrapErrorChain(chained).map((e) => e.message)).toEqual(['outer', 'inner']);
  });

  it('buildSpanRecord caps attributes and events and redacts secrets', () => {
    const redactor = createRedactor({ denyHeaders: ['authorization'], scrubSecrets: true });
    const events = Array.from({ length: 5 }, (_, i) => ({ name: `e${String(i)}`, timeMs: i }));
    const span = buildSpanRecord({
      traceId: 'a'.repeat(32),
      spanId: 'b'.repeat(16),
      name: 'cap',
      kind: 'INTERNAL',
      startTimeMs: 1,
      durationMs: 2,
      statusCode: 200,
      attributes: { a: 1, b: 2, c: 3, authorization: 'Bearer abc' },
      maxAttributesPerSpan: 2,
      maxEventsPerSpan: 2,
      events,
      redactor,
    });
    expect(span).toEqual({
      traceId: 'a'.repeat(32),
      spanId: 'b'.repeat(16),
      name: 'cap',
      kind: 'INTERNAL',
      startTimeMs: 1,
      durationMs: 2,
      statusCode: 200,
      attributes: { a: 1, b: 2 },
      events: [{ name: 'e0', timeMs: 0 }, { name: 'e1', timeMs: 1 }],
      droppedAttributesCount: 2,
      droppedEventsCount: 3,
    });
    expect(Object.prototype.hasOwnProperty.call(span.attributes, 'authorization')).toBe(false);
  });

  it('buildSpanRecord keeps untrusted attributes when a redactor is absent', () => {
    const span = buildSpanRecord({
      traceId: 'a'.repeat(32),
      spanId: 'b'.repeat(16),
      name: 'plain',
      kind: 'INTERNAL',
      startTimeMs: 1,
      durationMs: 2,
      statusCode: 200,
      attributes: { keep: 'yes' },
      trustedStaticAttrs: true,
      events: [{ name: 'one', timeMs: 1 }],
    });
    expect(span).toEqual({
      traceId: 'a'.repeat(32),
      spanId: 'b'.repeat(16),
      name: 'plain',
      kind: 'INTERNAL',
      startTimeMs: 1,
      durationMs: 2,
      statusCode: 200,
      attributes: { keep: 'yes' },
      events: [{ name: 'one', timeMs: 1 }],
    });
  });

  it('executeWithSpanSync bounds attributes, blocks proto keys and caps events', async () => {
    const sinks: SpanExportRecord[] = [];
    const runtime: WithSpanRuntime = {
      sinks: [{ onSpan: (s) => sinks.push(s) }],
      nowMs: () => performance.now(),
      maxAttributesPerSpan: 2,
      maxEventsPerSpan: 1,
      captureSampledCpuTime: true,
      readCpuTimeUs: () => 10,
    };
    const result = await executeWithSpan(
      'bounded',
      (span) => {
        span.setAttribute('__proto__', 'nope');
        span.setAttribute('constructor', 'nope');
        span.setAttribute('a', 1);
        span.setAttribute('b', 2);
        span.setAttribute('c', 3);
        span.addEvent('first');
        span.addEvent('second');
        span.setStatus(200);
        span.recordException(new Error('boom'));
        return 'done';
      },
      { attributes: { 'code.function.name': 'bounded' } },
      runtime,
    );
    expect(result).toBe('done');
    expect(sinks.map((s) => s.name)).toEqual(['bounded']);
    const emitted = sinks[0]!;
    expect([emitted.kind, emitted.statusCode, emitted.error]).toEqual(['INTERNAL', 200, true]);
    expect(emitted.traceId).toMatch(/^[0-9a-f]{32}$/);
    expect(emitted.spanId).toMatch(/^[0-9a-f]{16}$/);
    expect(emitted.attributes).toEqual({ 'code.function.name': 'bounded', a: 1 });
    expect(Object.prototype.hasOwnProperty.call(emitted.attributes, '__proto__')).toBe(false);
    expect(Object.prototype.hasOwnProperty.call(emitted.attributes, 'constructor')).toBe(false);
    expect(emitted.events?.map((e) => e.name)).toEqual(['first']);
    expect(typeof emitted.events?.[0]?.timeMs).toBe('number');
    expect(emitted.events![0]!.timeMs).toBeGreaterThanOrEqual(emitted.startTimeMs);
    expect(emitted.droppedAttributesCount).toBe(5);
    expect(emitted.droppedEventsCount).toBe(2);
    expect(typeof emitted.durationMs).toBe('number');
    expect(Object.getPrototypeOf(emitted.attributes)).toBeNull();
  });
});

describe('prometheus formatter', () => {
  function sampleSnapshot(): TelemetrySnapshot {
    return {
      schemaVersion: '1.0',
      service: { name: 'fmt', version: '1.0.0', environment: 'test', clockClamped: false },
      capturedAt: new Date(0).toISOString(),
      uptimeSeconds: 1,
      inFlight: 0,
      bucketBoundsMs: [1, 5, 10],
      routes: [
        {
          routeId: 0,
          routePattern: '/a"b\\c',
          statusClass: '2xx',
          tier: 'default',
          count: 2,
          sumMs: 4,
          maxMs: 3,
          reqBytes: 0,
          resBytes: 0,
          buckets: [1, 1, 0],
        },
      ],
      customMetrics: {
        counters: { 'odd-metric': [{ labels: { 'a-b': 'v\nx', ok: 'yes' }, value: 2 }] },
        gauges: { 'g one': [{ labels: {}, value: 3 }] },
        histograms: { 'h.one': [{ labels: {}, count: 2, sum: 5, max: 3 }] },
      },
      selfTelemetry: {
        droppedSpans: 0,
        droppedLogs: 0,
        sinkErrors: 0,
        errorStormThrottled: 0,
        cardinalityOverflows: 0,
        activeSeries: 1,
        maxSeries: 1000,
        activeRoutes: 1,
      },
    } as unknown as TelemetrySnapshot;
  }

  const expectedPrometheusLines = (): string[] => [
    '# HELP nextrush_http_request_duration_ms HTTP request duration in milliseconds',
    '# TYPE nextrush_http_request_duration_ms histogram',
    'nextrush_http_request_duration_ms_bucket{route="/a\\"b\\\\c",status_class="2xx",tier="default",le="1"} 1',
    'nextrush_http_request_duration_ms_bucket{route="/a\\"b\\\\c",status_class="2xx",tier="default",le="5"} 2',
    'nextrush_http_request_duration_ms_bucket{route="/a\\"b\\\\c",status_class="2xx",tier="default",le="10"} 2',
    'nextrush_http_request_duration_ms_sum{route="/a\\"b\\\\c",status_class="2xx",tier="default"} 4',
    'nextrush_http_request_duration_ms_count{route="/a\\"b\\\\c",status_class="2xx",tier="default"} 2',
    '# HELP nextrush_http_requests_in_flight Current in-flight HTTP requests',
    '# TYPE nextrush_http_requests_in_flight gauge',
    'nextrush_http_requests_in_flight 0',
    '# HELP nextrush_telemetry_dropped_spans_total Dropped spans due to queue bounds',
    '# TYPE nextrush_telemetry_dropped_spans_total counter',
    'nextrush_telemetry_dropped_spans_total 0',
    '# HELP nextrush_telemetry_dropped_logs_total Dropped logs due to queue bounds',
    '# TYPE nextrush_telemetry_dropped_logs_total counter',
    'nextrush_telemetry_dropped_logs_total 0',
    '# HELP nextrush_telemetry_sink_errors_total Sink errors observed during telemetry export',
    '# TYPE nextrush_telemetry_sink_errors_total counter',
    'nextrush_telemetry_sink_errors_total 0',
    '# HELP nextrush_telemetry_error_storm_throttled_total Error spans throttled by error storm cap',
    '# TYPE nextrush_telemetry_error_storm_throttled_total counter',
    'nextrush_telemetry_error_storm_throttled_total 0',
    '# HELP nextrush_telemetry_cardinality_overflow_total Metric series routed to overflow bucket',
    '# TYPE nextrush_telemetry_cardinality_overflow_total counter',
    'nextrush_telemetry_cardinality_overflow_total 0',
    '# TYPE odd_metric counter',
    'odd_metric{a_b="v\\nx",ok="yes"} 2',
    '# TYPE g_one gauge',
    'g_one 3',
    '# TYPE h_one summary',
    'h_one_sum 5',
    'h_one_count 2',
  ];

  it('escapes label values and sanitizes names in prometheus output', () => {
    const out = formatPrometheusText({ snapshot: sampleSnapshot() });
    expect(out).toBe(`${expectedPrometheusLines().join('\n')}\n`);
    expect(out.endsWith('\n')).toBe(true);
    expect(out.split('\n')).toHaveLength(expectedPrometheusLines().length + 1);
  });

  it('emits openmetrics exemplars when requested', () => {
    const out = formatPrometheusText({
      snapshot: sampleSnapshot(),
      options: { openMetrics: true, exemplars: true },
      getExemplars: () => [
        { slotIndex: 0, traceId: 'a'.repeat(32), spanId: 'b'.repeat(16), valueMs: 2, timestampMs: 1 },
      ],
    });
    const lines = out.split('\n');
    expect(lines).toHaveLength(expectedPrometheusLines().length + 2);
    expect(lines[lines.length - 2]).toBe('# EOF');
    expect(lines[lines.length - 1]).toBe('');
    expect(lines[3]).toBe(
      `nextrush_http_request_duration_ms_bucket{route="/a\\"b\\\\c",status_class="2xx",tier="default",le="5"} 2 # {trace_id="${'a'.repeat(32)}",span_id="${'b'.repeat(16)}"} 2.000 0.001`,
    );
  });
});

describe('endpoints helpers and traced fetch', () => {
  it('stores and reads trace context, correlation and middleware names', () => {
    const ctx = {} as never;
    expect(getTraceContext(undefined)).toBeUndefined();
    expect(getLogCorrelation(undefined)).toBeUndefined();
    expect(getTraceContext(ctx)).toBeUndefined();
    setTraceContext(ctx, traceCtx({ traceFlags: 1 }));
    expect(getTraceContext(ctx)?.traceId).toBe('0af7651916cd43dd8448eb211c80319c');
    expect(getLogCorrelation(ctx)?.trace_flags).toBe('01');

    const mw = nameMiddleware('auth', async () => undefined);
    expect((mw as unknown as Record<symbol, string>)[Symbol.for('nr.mwName')]).toBe('auth');
  });

  it('materializes a lazy trace context once', () => {
    const ctx = {} as never;
    let calls = 0;
    const lazy = {
      materialize: () => {
        calls += 1;
        return traceCtx();
      },
    };
    (ctx as unknown as Record<symbol, unknown>)[Symbol.for('nr.telemetryCarrier')] = {
      token: { traceCtx: lazy },
    };
    expect(getTraceContext(ctx)?.traceId).toHaveLength(32);
    expect(getTraceContext(ctx)?.traceId).toHaveLength(32);
    expect(calls).toBe(1);
  });

  it('injects traceparent, tracestate and baggage into Headers and plain records', () => {
    const headers = new Headers();
    const ctx = {} as never;
    setTraceContext(ctx, traceCtx({ traceState: 'a=b', baggage: new Map([['k', 'v']]) }));
    injectTraceHeaders(headers, ctx);
    expect(headers.get('traceparent')).toBe('00-0af7651916cd43dd8448eb211c80319c-b7ad6b7169203331-01');
    expect(headers.get('tracestate')).toBe('a=b');
    expect(headers.get('baggage')).toBe('k=v');

    const record: Record<string, string> = {};
    injectTraceHeaders(record, undefined);
    expect(record.traceparent).toMatch(/^00-[0-9a-f]{32}-[0-9a-f]{16}-00$/);
  });

  it('blocks private and metadata hosts and allows them explicitly', async () => {
    const fetchFn = vi.fn(async () => new Response('ok', { status: 200 }));
    const guarded = createTracedFetch(fetchFn, {});
    for (const target of [
      'http://localhost/x',
      'http://127.0.0.1/x',
      'http://10.0.0.5/x',
      'http://192.168.1.10/x',
      'http://169.254.169.254/latest/meta-data',
      'http://[::1]/x',
      'http://0.0.0.0/x',
    ]) {
      await expect(guarded(target)).rejects.toThrow(/SSRF guard blocked/);
    }

    const allowed = createTracedFetch(fetchFn, { allowPrivateTargets: true });
    const res = await allowed('http://127.0.0.1/x');
    expect(res.status).toBe(200);
  });

  it('throws when no fetch implementation exists', () => {
    vi.stubGlobal('fetch', undefined);
    expect(() => createTracedFetch(undefined, {})).toThrow(/No fetch implementation/);
  });

});
