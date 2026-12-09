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
import { describeThrown, unwrapErrorChain } from '../core/span-record';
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
    expect(fresh.randomHexBytes(65)).toMatch(/^0+1$/);
  });

  it('rejects malformed traceparent and tracestate values', () => {
    expect(parseTraceparent(undefined)).toBeUndefined();
    expect(parseTraceparent('')).toBeUndefined();
    expect(
      parseTraceparent('00-00000000000000000000000000000000-b7ad6b7169203331-01'),
    ).toBeUndefined();
    expect(parseTraceparent('01-0af7651916cd43dd8448eb211c80319c-b7ad6b7169203331-01')).toBeDefined();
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
    expect(capped?.size).toBe(2);
    expect(parseBaggage('a=1', { acceptInbound: true, maxBytes: 64, maxEntries: 1 }, ctx)?.size).toBe(1);
    expect(DEFAULT_BAGGAGE_MAX_ENTRIES).toBeGreaterThan(0);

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
  it('uses dev and prod default ratios', () => {
    expect(createSampler({ environment: 'test' }).ratio).toBe(1);
    expect(createSampler({ environment: 'production' }).ratio).toBeCloseTo(0.01, 5);
  });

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
  });

  it('traceIdRatioSample handles ratio bounds and unparsable ids', () => {
    expect(traceIdRatioSample('0af7651916cd43dd8448eb211c80319c', 1)).toBe(true);
    expect(traceIdRatioSample('0af7651916cd43dd8448eb211c80319c', 0)).toBe(false);
    expect(traceIdRatioSample('abc', 0.5)).toBe(false);
    expect(traceIdRatioSample('zzzzzzzzzzzzz', 0.5)).toBe(false);
  });
});

describe('span-record building and exception handling', () => {
  it('describes every hostile thrown value', () => {
    expect(describeThrown(null).message).toBe('null');
    expect(describeThrown(undefined).message).toBe('undefined');
    expect(describeThrown(42).message).toBe('42');
    expect(describeThrown(true).message).toBe('true');
    expect(describeThrown(10n).message).toBe('10');
    expect(describeThrown(function named(): void {
      return;
    }).message).toContain('named');
    expect(describeThrown({ toString: () => 'custom' }).name).toBeDefined();
    expect(() => describeThrown(new Error('e'))).not.toThrow();
  });

  it('unwraps AggregateError, SuppressedError and cyclic chains safely', () => {
    const agg = new AggregateError([new Error('a'), new Error('b')], 'aggregate');
    expect(unwrapErrorChain(agg).length).toBeGreaterThanOrEqual(3);
    expect(unwrapErrorChain(null)).toEqual([]);
    expect(unwrapErrorChain(undefined)).toEqual([]);

    const cycle: Error & { cause?: unknown } = new Error('root');
    cycle.cause = cycle;
    expect(unwrapErrorChain(cycle).length).toBe(1);
    expect(unwrapErrorChain(new Error('deep'), 1).length).toBeLessThanOrEqual(3);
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
    expect(Object.keys(span.attributes ?? {}).length).toBeLessThanOrEqual(2);
    expect(span.droppedAttributesCount ?? 0).toBeGreaterThan(0);
    expect(span.droppedEventsCount).toBe(3);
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
    expect(span.attributes?.keep).toBe('yes');
    expect(span.droppedEventsCount).toBeUndefined();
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
    const emitted = sinks.find((s) => s.name === 'bounded');
    expect(emitted).toBeDefined();
    expect(emitted?.attributes?.__proto__).toBeUndefined();
    expect(emitted?.droppedAttributesCount ?? 0).toBeGreaterThan(0);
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

  it('escapes label values and sanitizes names in prometheus output', () => {
    const out = formatPrometheusText({ snapshot: sampleSnapshot() });
    expect(out).toContain('nextrush_http_request_duration_ms');
    expect(out).toContain('a_b');
    expect(out).toContain('v\\nx');
    expect(out).toContain('odd_metric');
  });

  it('emits openmetrics exemplars when requested', () => {
    const out = formatPrometheusText({
      snapshot: sampleSnapshot(),
      options: { openMetrics: true, exemplars: true },
      getExemplars: () => [
        { slotIndex: 0, traceId: 'a'.repeat(32), spanId: 'b'.repeat(16), valueMs: 2, timestampMs: 1 },
      ],
    });
    expect(out).toContain('# EOF');
    expect(out).toContain('trace_id');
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
    (ctx as unknown as Record<symbol, unknown>)[Symbol.for('nr.telemetry')] = lazy;
    expect(getTraceContext(ctx)?.traceId).toHaveLength(32);
    expect(getTraceContext(ctx)?.traceId).toHaveLength(32);
    expect(calls).toBe(1);
  });

  it('injects traceparent, tracestate and baggage into Headers and plain records', () => {
    const headers = new Headers();
    const ctx = {} as never;
    setTraceContext(ctx, traceCtx({ traceState: 'a=b', baggage: new Map([['k', 'v']]) }));
    injectTraceHeaders(headers, ctx);
    expect(headers.get('traceparent')).toContain('0af7651916cd43dd8448eb211c80319c');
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

  it('traces an outbound request with client span attributes and propagates headers', async () => {
    const spans: SpanExportRecord[] = [];
    const tel = createTelemetry({ serviceName: 'client', sinks: [{ onSpan: (s) => spans.push(s) }] });
    let sent: Headers | undefined;
    const fetchFn = async (_input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
      sent = new Headers(init?.headers);
      return new Response('ok', { status: 404 });
    };
    const traced = createTracedFetch(fetchFn, { telemetry: tel });
    const res = await traced('https://api.example.com/x');
    expect(res.status).toBe(404);
    expect(sent?.get('traceparent')).toBeDefined();
    const client = spans.find((s) => s.kind === 'CLIENT');
    expect(client?.attributes?.['http.response.status_code']).toBe(404);
    expect(client?.error).toBe(true);
  });
});
