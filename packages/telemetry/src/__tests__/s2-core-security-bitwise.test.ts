import { describe, expect, it } from 'vitest';

import {
  DEFAULT_HISTOGRAM_BOUNDS_MS,
  HistogramBank,
  bucketIndexForMs,
} from '../core/histogram-bank';
import {
  REDACTED_VALUE,
  createRedactor,
} from '../core/redactor';
import {
  TelemetryConfigError,
  isProductionEnvironment,
} from '../core/errors';
import {
  parseBaggage,
  parseTraceparent,
  parseTracestate,
  randomHexBytes,
  validateBaggagePolicy,
} from '../core/w3c-codec';
import {
  buildSpanRecord,
  describeThrown,
  executeWithSpanSync,
  toError,
  unwrapErrorChain,
} from '../core/span-record';
import { createTraceStreamHub } from '../core/trace-stream';
import { formatPrometheusText } from '../core/formatters';
import type { Context } from '@nextrush/types';
import type { SpanExportRecord, TelemetrySnapshot } from '../core/types';

function makeMockCtx(overrides: {
  headers?: Record<string, string>;
  query?: Record<string, string | string[]>;
  params?: Record<string, string>;
} = {}): {
  ctx: Context;
  status: number;
  body: unknown;
  headers: Record<string, string>;
} {
  const reqHeaders = new Map<string, string>();
  for (const [k, v] of Object.entries(overrides.headers ?? {})) {
    reqHeaders.set(k.toLowerCase(), v);
  }
  const state = {
    status: 200,
    body: undefined as unknown,
    headers: {} as Record<string, string>,
  };
  const ac = new AbortController();
  const ctx = {
    method: 'GET',
    path: '/_nextrush/traces/stream',
    query: overrides.query ?? {},
    params: overrides.params ?? {},
    signal: ac.signal,
    get(name: string): string | undefined {
      return reqHeaders.get(name.toLowerCase());
    },
    set(name: string, value: string): void {
      state.headers[name.toLowerCase()] = value;
    },
    json(data: unknown, statusCode?: number): void {
      if (statusCode !== undefined) state.status = statusCode;
      state.body = data;
    },
    send(data: unknown, statusCode?: number): void {
      if (statusCode !== undefined) state.status = statusCode;
      state.body = data;
    },
    async sendStream(_stream: ReadableStream<Uint8Array>): Promise<void> {
      state.body = 'STREAM';
    },
  } as unknown as Context;

  Object.defineProperty(ctx, 'status', {
    get: () => state.status,
    set: (v: number) => {
      state.status = v;
    },
  });

  return {
    ctx,
    get status() {
      return state.status;
    },
    get body() {
      return state.body;
    },
    get headers() {
      return state.headers;
    },
  };
}

function makeSampleSpan(overrides: Partial<SpanExportRecord> = {}): SpanExportRecord {
  return {
    traceId: '4bf92f3577b34da6a3ce929d0e0e4736',
    spanId: '00f067aa0ba902b7',
    parentSpanId: undefined,
    traceState: undefined,
    name: 'GET /test',
    kind: 'SERVER',
    startTimeMs: 1_700_000_000_000,
    durationMs: 12.5,
    statusCode: 200,
    error: false,
    attributes: undefined,
    events: undefined,
    links: undefined,
    droppedAttributesCount: undefined,
    droppedEventsCount: undefined,
    ...overrides,
  };
}

describe('M0.1 + BIT-02: HistogramBank exact clz32 bucketing & SoA exemplars', () => {
  it('maps every boundary (bound - eps, bound, bound + eps) across all 24 DEFAULT_HISTOGRAM_BOUNDS_MS buckets', () => {
    const referenceBucket = (ms: number): number => {
      if (!(ms > 0)) return 0;
      for (let i = 0; i < DEFAULT_HISTOGRAM_BOUNDS_MS.length; i++) {
        if (ms <= DEFAULT_HISTOGRAM_BOUNDS_MS[i]!) return i;
      }
      return DEFAULT_HISTOGRAM_BOUNDS_MS.length - 1;
    };

    const probes: number[] = [-5, 0, Number.NaN, Number.NEGATIVE_INFINITY, Number.POSITIVE_INFINITY];
    for (let i = 0; i < DEFAULT_HISTOGRAM_BOUNDS_MS.length - 1; i++) {
      const b = DEFAULT_HISTOGRAM_BOUNDS_MS[i]!;
      probes.push(b - 0.001, b - 0.00001, b, b + 0.00001, b + 0.001, b + 0.5);
    }

    for (const p of probes) {
      expect(bucketIndexForMs(p), `durationMs=${String(p)}`).toBe(referenceBucket(p));
    }
  });

  it('stores exemplars in SoA TypedArrays, wraps power-of-2 ring, and resets cleanly', () => {
    const bank = new HistogramBank({ slotCount: 2, maxExemplars: 4 });
    for (let i = 0; i < 6; i++) {
      bank.record(i % 2, 10 + i, 100, 200, `trace-${String(i)}`, `span-${String(i)}`, 1000 + i);
    }
    const slot0 = bank.getExemplarsForSlot(0);
    const slot1 = bank.getExemplarsForSlot(1);
    expect(slot0.map((e) => e.traceId)).toEqual(['trace-4', 'trace-2']);
    expect(slot1.map((e) => e.traceId)).toEqual(['trace-5', 'trace-3']);

    const data = bank.readSlot(0);
    expect(data.count).toBe(3);
    expect(data.sumMs).toBe(10 + 12 + 14);
    expect(data.maxMs).toBe(14);

    bank.reset();
    expect(bank.readSlot(0).count).toBe(0);
    expect(bank.getExemplarsForSlot(0)).toEqual([]);
  });
});

describe('A2 + BIT-04 + BIT-10: W3C codec LUT, CSPRNG pool, CTL/CRLF & fail-closed baggage', () => {
  it('generates valid lowercase non-zero hex IDs for 16B and 8B', () => {
    for (let i = 0; i < 300; i++) {
      const tid = randomHexBytes(16);
      const sid = randomHexBytes(8);
      expect(tid).toMatch(/^[0-9a-f]{32}$/);
      expect(sid).toMatch(/^[0-9a-f]{16}$/);
      expect(tid).not.toBe('0'.repeat(32));
      expect(sid).not.toBe('0'.repeat(16));
    }
  });

  it('parses traceparent with and without whitespace and rejects invalid hex', () => {
    const valid = '00-4bf92f3577b34da6a3ce929d0e0e4736-00f067aa0ba902b7-01';
    expect(parseTraceparent(valid)?.traceId).toBe('4bf92f3577b34da6a3ce929d0e0e4736');
    expect(parseTraceparent(`  ${valid}  `)?.sampled).toBe(true);
    expect(parseTraceparent('00-4bf92f3577b34da6a3ce929d0e0e4736-00f067aa0ba902b7-00')?.sampled).toBe(false);
    expect(parseTraceparent('00-00000000000000000000000000000000-00f067aa0ba902b7-01')).toBeUndefined();
    expect(parseTraceparent('00-4bf92f3577b34da6a3ce929d0e0e4736-0000000000000000-01')).toBeUndefined();
    expect(parseTraceparent('00-4bf92f3577b34da6a3ce929d0e0e473g-00f067aa0ba902b7-01')).toBeUndefined();
  });

  it('rejects CTL/CRLF in tracestate and post-decode CTL/CRLF or non-tchar keys in baggage', () => {
    expect(parseTracestate('vendor=1\r\nx-evil=2')).toBeUndefined();
    expect(parseTracestate('vendor=1\x00')).toBeUndefined();
    expect(parseTracestate('vendor=1\x7f')).toBeUndefined();

    const bag = parseBaggage(
      'good_key=ok,bad key=1,crlf=val%0d%0ax-inj:1,nul=a%00b,valid2=hello%20world',
      { acceptInbound: true, allowKeys: ['good_key', 'bad key', 'crlf', 'nul', 'valid2'] },
    );
    expect(bag?.get('good_key')).toBe('ok');
    expect(bag?.get('valid2')).toBe('hello world');
    expect(bag?.has('bad key')).toBe(false);
    expect(bag?.has('crlf')).toBe(false);
    expect(bag?.has('nul')).toBe(false);
  });

  it('enforces validateBaggagePolicy even when NODE_ENV is test or development', () => {
    expect(() => validateBaggagePolicy({ acceptInbound: true }, 'development')).toThrowError(
      TelemetryConfigError,
    );
    expect(() => validateBaggagePolicy({ acceptInbound: true }, 'test')).toThrowError(
      TelemetryConfigError,
    );
    expect(() => validateBaggagePolicy({ acceptInbound: true, allowKeys: ['tenant'] }, 'development')).not.toThrow();
  });
});

describe('A5 + A6 + BIT-05: Redactor secret scrubbing, denylist & GenAI prompt redaction', () => {
  it('scrubs Basic, AKIA, PEM, DB URL userinfo, Bearer, JWT, and prefix secrets in attributes and headers', () => {
    const redactor = createRedactor();
    expect(redactor.redactHeader('authorization', 'Basic dXNlcjpwYXNz')).toBe(REDACTED_VALUE);
    expect(redactor.redactHeader('x-custom', 'Basic dXNlcjpwYXNz')).toBe(REDACTED_VALUE);
    expect(redactor.redactHeader('x-custom', 'postgres://admin:s3cr3t@db.internal:5432/app')).toContain(
      REDACTED_VALUE,
    );
    expect(redactor.redactHeader('x-custom', 'postgres://admin:s3cr3t@db.internal:5432/app')).not.toContain(
      's3cr3t',
    );

    const headers = redactor.redactHeaders({
      'X-Forward-Auth': 'Bearer my.secret.token',
      'X-Aws': 'AKIAIOSFODNN7EXAMPLE',
      'X-Pem': '-----BEGIN RSA PRIVATE KEY-----\nMIIE...',
    });
    expect(headers['x-forward-auth']).toContain(REDACTED_VALUE);
    expect(headers['x-aws']).toBe(REDACTED_VALUE);
    expect(headers['x-pem']).toBe(REDACTED_VALUE);

    const attrs = redactor.redactAttributes({
      'db.statement': 'SELECT * FROM users',
      'user.password': 'hunter2',
      'auth_token': 'tok_123456',
      'api_key': 'key_123456',
      'gen_ai.prompt': 'secret prompt',
      'gen_ai.completion': 'secret completion',
      'gen_ai.input.messages': '[{"role":"user","content":"hi"}]',
      'gen_ai.output.messages': '[{"role":"assistant","content":"hello"}]',
      'gen_ai.usage.input_tokens': 42,
      'http.request.method': 'POST',
    });

    expect(attrs?.['db.statement']).toBe(REDACTED_VALUE);
    expect(attrs?.['user.password']).toBe(REDACTED_VALUE);
    expect(attrs?.['auth_token']).toBe(REDACTED_VALUE);
    expect(attrs?.['api_key']).toBe(REDACTED_VALUE);
    expect(attrs?.['gen_ai.prompt']).toBe(REDACTED_VALUE);
    expect(attrs?.['gen_ai.completion']).toBe(REDACTED_VALUE);
    expect(attrs?.['gen_ai.input.messages']).toBe(REDACTED_VALUE);
    expect(attrs?.['gen_ai.output.messages']).toBe(REDACTED_VALUE);
    expect(attrs?.['gen_ai.usage.input_tokens']).toBe(42);
    expect(attrs?.['http.request.method']).toBe('POST');
  });

  it('allows gen_ai prompt/completion when capturePromptContent: true', () => {
    const redactor = createRedactor({ capturePromptContent: true });
    const attrs = redactor.redactAttributes({
      'gen_ai.prompt': 'hello',
      'gen_ai.completion': 'world',
    });
    expect(attrs?.['gen_ai.prompt']).toBe('hello');
    expect(attrs?.['gen_ai.completion']).toBe('world');
  });
});

describe('A7 + B3 + ERR-02/03: toError, unwrapErrorChain, monomorphic buildSpanRecord & links/stack redaction', () => {
  it('safely converts Symbol, null-proto objects, and throwing toString() without crashing', () => {
    const nullProto = Object.assign(Object.create(null), { code: 'E_NULL', status: 502 });
    const badToString = {
      toString() {
        throw new Error('boom toString');
      },
    };
    const e1 = toError(Symbol('sym'));
    expect(e1).toBeInstanceOf(Error);
    expect(e1.message).toContain('sym');

    const e2 = toError(nullProto);
    expect(e2).toBeInstanceOf(Error);
    expect((e2 as Error & { code?: string; status?: number }).code).toBe('E_NULL');
    expect((e2 as Error & { status?: number }).status).toBe(502);

    const e3 = toError(badToString);
    expect(e3).toBeInstanceOf(Error);
    expect(describeThrown(badToString).message).toBeTruthy();
  });

  it('unwraps SuppressedError, AggregateError, and .cause bounded to depth <= 5 with cycle detection', () => {
    const root = new Error('root-cause');
    const sup = new Error('suppressed-cause');
    const agg = new AggregateError([root], 'agg');
    const suppressedLike = Object.assign(new Error('outer'), {
      name: 'SuppressedError',
      error: agg,
      suppressed: sup,
    });
    const chain = unwrapErrorChain(suppressedLike, 5);
    expect(chain.map((e) => e.message)).toContain('root-cause');
    expect(chain.map((e) => e.message)).toContain('suppressed-cause');

    const cycA: Error & { cause?: unknown } = new Error('cycA');
    const cycB: Error & { cause?: unknown } = new Error('cycB', { cause: cycA });
    cycA.cause = cycB;
    const cycChain = unwrapErrorChain(cycA, 5);
    expect(cycChain.length).toBe(2);
  });

  it('produces monomorphic 15-field SpanExportRecord, respects trustedStaticAttrs, and redacts links[].attributes & exception stack', () => {
    const redactor = createRedactor();
    const span = buildSpanRecord({
      traceId: '4bf92f3577b34da6a3ce929d0e0e4736',
      spanId: '00f067aa0ba902b7',
      name: 'GET /',
      kind: 'SERVER',
      startTimeMs: 100,
      durationMs: 5,
      statusCode: 200,
      attributes: { 'http.request.method': 'GET', 'url.query': 'should-bypass-when-trusted' },
      trustedStaticAttrs: true,
      links: [
        {
          traceId: '4bf92f3577b34da6a3ce929d0e0e4736',
          spanId: '1111111111111111',
          attributes: { 'auth_token': 'secret-in-link', safe: 'ok' },
        },
      ],
      redactor,
    });

    expect(Object.keys(span)).toHaveLength(15);
    expect(span.attributes?.['url.query']).toBe('should-bypass-when-trusted');
    expect(span.links?.[0]?.attributes?.['auth_token']).toBe(REDACTED_VALUE);
    expect(span.links?.[0]?.attributes?.['safe']).toBe('ok');

    const captured: SpanExportRecord[] = [];
    expect(() =>
      executeWithSpanSync(
        'op',
        (s) => {
          const err = new Error('Bearer secret.jwt.token');
          err.stack = 'Error: Bearer secret.jwt.token\n    at postgres://u:p@host/db';
          s.recordException(err);
          throw err;
        },
        undefined,
        {
          sinks: [],
          redactor,
          nowMs: () => 10,
          onSpan: (rec) => captured.push(rec),
        },
      ),
    ).toThrow();

    expect(captured).toHaveLength(1);
    const ev = captured[0]?.events?.[0];
    expect(String(ev?.attributes?.['exception.stacktrace'])).not.toContain('u:p@host');
  });
});

describe('A1 + A4 + BIT-09 + BIT-11: TraceStreamHub O(1) ring, zero-retention, Origin/Sec-Fetch-Site, localTraceKey & AX', () => {
  it('supports enabled: false and replayBufferSize: 0 zero-retention fast paths', () => {
    const disabledHub = createTraceStreamHub({ enabled: false });
    disabledHub.push(makeSampleSpan(), true);
    expect(disabledHub.bufferedCount).toBe(0);
    expect(disabledHub.getRecentTraces()).toEqual([]);

    const zeroReplayHub = createTraceStreamHub({ replayBufferSize: 0, ringSize: 4 });
    zeroReplayHub.push(makeSampleSpan(), true);
    expect(zeroReplayHub.bufferedCount).toBe(1);
    expect(zeroReplayHub.getRecentTraces()).toEqual([]);
    expect(zeroReplayHub.getTraceById('4bf92f3577b34da6a3ce929d0e0e4736')).toBeUndefined();
  });

  it('isolates traces via localTraceKey and evicts O(1) circular ring & traceMap', () => {
    const hub = createTraceStreamHub({ ringSize: 2, replayBufferSize: 2 });
    hub.push(makeSampleSpan({ traceId: 't1', name: 'tenant-a' }), true, 'tenantA:t1');
    hub.push(makeSampleSpan({ traceId: 't1', name: 'tenant-b' }), true, 'tenantB:t1');
    hub.push(makeSampleSpan({ traceId: 't2', name: 'tenant-c' }), true, 'tenantC:t2');

    expect(hub.bufferedCount).toBe(2);
    expect(hub.recent().map((s) => s.name)).toEqual(['tenant-b', 'tenant-c']);
    expect(hub.getTraceById('t1', 'tenantA:t1')).toBeUndefined();
    expect(hub.getTraceById('t1', 'tenantB:t1')?.rootSpanName).toBe('tenant-b');
  });

  it('rejects cross-site Sec-Fetch-Site / mismatched Origin, sets nosniff, and returns AX error envelope', async () => {
    const hub = createTraceStreamHub({ ringSize: 4, maxClients: 1 });
    const handler = hub.handler({ environment: 'development' });

    const crossSite = makeMockCtx({
      headers: { 'sec-fetch-site': 'cross-site', host: 'api.example.com' },
    });
    await handler(crossSite.ctx, async () => {});
    expect(crossSite.status).toBe(403);
    expect((crossSite.body as { schema?: string; code?: string; fix?: string }).schema).toBe(
      'nextrush.error.v1',
    );
    expect((crossSite.body as { code?: string }).code).toBe('TELEMETRY_CROSS_ORIGIN_FORBIDDEN');
    expect(crossSite.headers['x-content-type-options']).toBe('nosniff');

    const badOrigin = makeMockCtx({
      headers: { origin: 'https://evil.com', host: 'api.example.com' },
    });
    await handler(badOrigin.ctx, async () => {});
    expect(badOrigin.status).toBe(403);

    const notFound = makeMockCtx({ params: { traceId: 'missing' } });
    await hub.traceByIdHandler({ environment: 'development' })(notFound.ctx, async () => {});
    expect(notFound.status).toBe(404);
    expect((notFound.body as { schema?: string; code?: string }).schema).toBe('nextrush.error.v1');
    expect((notFound.body as { code?: string }).code).toBe('TELEMETRY_TRACE_NOT_FOUND');
  });
});

describe('A5 + C1 + C2: formatters Prom escaping, exemplar bucket match & self-telemetry', () => {
  it('escapes CR, validates label keys, emits cardinality_overflow_total + sink/worker stats, and matches exact le bucket for exemplars', () => {
    const snapshot: TelemetrySnapshot = {
      schemaVersion: '1.0',
      service: { name: 'svc', version: '1.0.0', environment: 'test', clockClamped: false },
      capturedAt: '2026-01-01T00:00:00.000Z',
      uptimeSeconds: 10,
      inFlight: 1,
      bucketBoundsMs: DEFAULT_HISTOGRAM_BOUNDS_MS,
      routes: [
        {
          routeId: 2,
          routePattern: '/hello\r\n',
          statusClass: '2xx',
          tier: 'free',
          count: 1,
          sumMs: 10,
          maxMs: 10,
          reqBytes: 0,
          resBytes: 0,
          buckets: DEFAULT_HISTOGRAM_BOUNDS_MS.map((_, idx) => (idx === 5 ? 1 : 0)),
        },
      ],
      customMetrics: {
        counters: {
          my_counter: [{ labels: { 'bad-key.1': 'val\r\n"x"' }, value: 3 }],
        },
        gauges: {},
        histograms: {},
      },
      selfTelemetry: {
        droppedSpans: 1,
        droppedLogs: 2,
        sinkErrors: 3,
        errorStormThrottled: 4,
        cardinalityOverflows: 5,
        activeSeries: 6,
        maxSeries: 100,
        activeRoutes: 1,
        otelStats: {
          codecFallbacks: 7,
          downgradedToJson: 8,
          failedBatches: 9,
        },
        workerStats: {
          workerRingDroppedBytes: 128,
        },
      },
    };

    const text = formatPrometheusText({
      snapshot,
      options: { openMetrics: true, exemplars: true },
      getExemplars: () => [
        {
          slotIndex: 0,
          traceId: '4bf92f3577b34da6a3ce929d0e0e4736',
          spanId: '00f067aa0ba902b7',
          valueMs: 10,
          timestampMs: 1_700_000_000_000,
        },
      ],
    });

    expect(text).toContain('route="/hello\\r\\n"');
    expect(text).toContain('bad_key_1="val\\r\\n\\"x\\""');
    expect(text).toContain('nextrush_telemetry_cardinality_overflow_total 5');
    expect(text).toContain('nextrush_telemetry_dropped_logs_total 2');
    expect(text).toContain('nextrush_telemetry_sink_errors_total 3');
    expect(text).toContain('nextrush_otel_codec_fallbacks_total 7');
    expect(text).toContain('nextrush_otel_downgraded_to_json_total 8');
    expect(text).toContain('nextrush_otel_failed_batches_total 9');
    expect(text).toContain('nextrush_worker_ring_dropped_bytes_total 128');

    const le12Line = text.split('\n').find((l) => l.includes('le="12"'));
    const leInfLine = text.split('\n').find((l) => l.includes('le="+Inf"'));
    expect(le12Line).toContain('# {trace_id="4bf92f3577b34da6a3ce929d0e0e4736"');
    expect(leInfLine).not.toContain('# {trace_id=');
  });
});

describe('A8 + AX-01: isProductionEnvironment fail-closed & TelemetryConfigError AX envelope', () => {
  it('fails closed for staging, empty, or unknown environments and only allows development/test', () => {
    expect(isProductionEnvironment('production')).toBe(true);
    expect(isProductionEnvironment('staging')).toBe(true);
    expect(isProductionEnvironment('')).toBe(true);
    expect(isProductionEnvironment('development')).toBe(false);
    expect(isProductionEnvironment('test')).toBe(false);
  });

  it('exposes AX fields and toJSON() on TelemetryConfigError', () => {
    const err = new TelemetryConfigError(
      'TELEMETRY_INVALID_CONFIG',
      'Bad sample rate',
      'Set sampling.ratio between 0 and 1.',
    );
    expect(err.schema).toBe('nextrush.error.v1');
    expect(err.severity).toBe('error');
    expect(err.retryable).toBe(false);
    const json = err.toJSON();
    expect(json.schema).toBe('nextrush.error.v1');
    expect(json.code).toBe('TELEMETRY_INVALID_CONFIG');
    expect(json.fix).toBe('Set sampling.ratio between 0 and 1.');
  });
});
