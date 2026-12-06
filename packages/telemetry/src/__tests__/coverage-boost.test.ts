import { gunzipSync } from 'node:zlib';
import {
  MIDDLEWARE_NAME_KEY,
  RESOLVED_PROMISE,
  STREAM_OBSERVER_KEY,
  TELEMETRY_CONTEXT_KEY,
  type Context,
  type Middleware,
  type TelemetryObserver,
} from '@nextrush/types';
import { afterEach, describe, expect, it, vi } from 'vitest';

import {
  compileInstrumentedApplicationCallback,
  type CoreCompilerHelpers,
  type StreamTelemetryBridge,
} from '../core/core-compiler';
import {
  assertEndpointAuth,
  createMetricsHandler,
  createTracedFetch,
  getLogCorrelation,
  getTraceContext,
  injectTraceHeaders,
  nameMiddleware,
  setTraceContext,
} from '../core/endpoints';
import { TelemetryConfigError } from '../core/errors';
import { CardinalityGuard } from '../core/cardinality-guard';
import { formatPrometheusText } from '../core/formatters';
import { HistogramBank } from '../core/histogram-bank';
import { createTelemetry } from '../core/telemetry';
import {
  MAX_ATTRIBUTE_LENGTH,
  REDACTED_ERROR_VALUE,
  REDACTED_VALUE,
  createRedactor,
} from '../core/redactor';
import { createSampler } from '../core/sampler';
import { buildSpanRecord, executeWithSpan } from '../core/span-record';
import { createTraceStreamHub } from '../core/trace-stream';
import type { SpanExportRecord, TelemetryInstance, TelemetrySink, TraceContext } from '../core/types';
import { BoundedSlabPool, TRANSFERABLE_THRESHOLD_BYTES, postPayloadWithTransfer } from '../worker/slab-pool';
import { SpscRingBuffer } from '../worker/spsc-ring';
import { TelemetryWorkerSupervisor, type WorkerLike } from '../worker/supervisor';
import { createSharedTelemetryHub } from '../worker/worker-hub';
import { createTelemetryWorkerRuntime } from '../worker/worker-entry';
import { parseBaggage, parseTraceparent, serializeBaggage } from '../core/w3c-codec';

function createMockContext(opts: {
  method?: string;
  query?: Record<string, string>;
  headers?: Record<string, string>;
  signal?: AbortSignal;
} = {}): {
  ctx: Context;
  responseHeaders: Record<string, string>;
  jsonCalls: Array<{ body: unknown; status: number }>;
  sendCalls: Array<{ body: unknown; status: number }>;
  streamCalls: ReadableStream<Uint8Array>[];
} {
  const responseHeaders: Record<string, string> = {};
  const jsonCalls: Array<{ body: unknown; status: number }> = [];
  const sendCalls: Array<{ body: unknown; status: number }> = [];
  const streamCalls: ReadableStream<Uint8Array>[] = [];
  const reqHeaders = opts.headers ?? {};

  const ctxObj: Record<string | symbol, unknown> = {
    method: opts.method ?? 'GET',
    status: 200,
    state: {},
    query: opts.query ?? {},
    signal: opts.signal ?? new AbortController().signal,
    get(name: string) {
      return reqHeaders[name.toLowerCase()];
    },
    set(name: string, value: string) {
      responseHeaders[name.toLowerCase()] = value;
    },
    json(body: unknown, status = 200) {
      ctxObj.status = status;
      jsonCalls.push({ body, status });
    },
    send(body: unknown, status = 200) {
      ctxObj.status = status;
      sendCalls.push({ body, status });
    },
    async sendStream(stream: ReadableStream<Uint8Array>) {
      streamCalls.push(stream);
    },
  };

  return {
    ctx: ctxObj as unknown as Context,
    responseHeaders,
    jsonCalls,
    sendCalls,
    streamCalls,
  };
}

function makeSpan(id = '1'): SpanExportRecord {
  return {
    traceId: '0123456789abcdef0123456789abcdef',
    spanId: id.padStart(16, '0'),
    name: `span-${id}`,
    kind: 'SERVER',
    startTimeMs: 1000,
    durationMs: 12,
    statusCode: 200,
  };
}

describe('redactor coverage', () => {
  it('redacts denied headers, custom denyHeaders, query strings, and request body', () => {
    const redactor = createRedactor({
      denyHeaders: ['X-Custom-Secret'],
      captureQueryString: false,
    });

    expect(redactor.isDeniedHeader('Authorization')).toBe(true);
    expect(redactor.isDeniedHeader('x-custom-secret')).toBe(true);
    expect(redactor.isDeniedHeader('content-type')).toBe(false);

    expect(redactor.redactHeader('X-Custom-Secret', 'abc')).toBe(REDACTED_VALUE);
    expect(redactor.redactHeader('Content-Type', 'application/json')).toBe('application/json');

    expect(
      redactor.redactHeaders({
        Authorization: 'Bearer secret',
        'X-Custom-Secret': 'hidden',
        'X-Request-Id': 'req-1',
        'X-Optional': undefined,
      }),
    ).toEqual({
      authorization: REDACTED_VALUE,
      'x-custom-secret': REDACTED_VALUE,
      'x-request-id': 'req-1',
    });

    expect(redactor.redactUrl('https://api.example.com/users?token=123')).toBe(
      'https://api.example.com/users',
    );
    expect(redactor.redactUrl('https://api.example.com/users')).toBe('https://api.example.com/users');

    expect(redactor.redactAttributeValue('http.request.header.authorization', 'Bearer x')).toBe(
      REDACTED_VALUE,
    );
    expect(redactor.redactAttributeValue('http.response.header.set-cookie', 'a=b')).toBe(
      REDACTED_VALUE,
    );
    expect(redactor.redactAttributeValue('http.request.header.x-trace', 'ok')).toBe('ok');
    expect(redactor.redactAttributeValue('url.query', 'a=1')).toBe(REDACTED_VALUE);
    expect(redactor.redactAttributeValue('http.request.body', '{"pw":"1"}')).toBe(REDACTED_VALUE);
    expect(redactor.redactAttributeValue('http.request.body', undefined)).toBeUndefined();
  });

  it('preserves query strings when captureQueryString is true and truncates >1024 char values', () => {
    const redactor = createRedactor({ captureQueryString: true });
    expect(redactor.redactUrl('https://api.example.com/users?page=2')).toBe(
      'https://api.example.com/users?page=2',
    );
    expect(redactor.redactAttributeValue('url.query', 'page=2')).toBe('page=2');

    const longStr = 'x'.repeat(MAX_ATTRIBUTE_LENGTH + 50);
    const clamped = redactor.redactAttributeValue('custom.long', longStr) as string;
    expect(clamped.length).toBe(MAX_ATTRIBUTE_LENGTH);
    expect(clamped.endsWith('...')).toBe(true);
  });

  it('handles non-string/object/circular/non-finite attribute values and custom redactAttribute errors', () => {
    const circular: Record<string, unknown> = {};
    circular.self = circular;

    const redactor = createRedactor({
      redactAttribute(key, value) {
        if (key === 'boom') throw new Error('redactor failed');
        if (key === 'drop') return undefined;
        return value;
      },
    });

    expect(redactor.redactAttributes(undefined)).toBeUndefined();
    expect(redactor.redactAttributes({ drop: 'x', nil: null, undef: undefined })).toBeUndefined();

    const attrs = redactor.redactAttributes({
      boom: 'secret',
      num: 42,
      inf: Number.POSITIVE_INFINITY,
      nan: Number.NaN,
      flag: true,
      big: 99n,
      sym: Symbol('s'),
      fn: function named() {},
      obj: { nested: 1 },
      circ: circular,
    });

    expect(attrs).toEqual({
      boom: REDACTED_ERROR_VALUE,
      num: 42,
      inf: 'Infinity',
      nan: 'NaN',
      flag: true,
      big: '99',
      sym: 'Symbol(s)',
      fn: expect.stringContaining('function named'),
      obj: '{"nested":1}',
      circ: REDACTED_ERROR_VALUE,
    });
  });
});

describe('trace-stream coverage', () => {
  it('enforces prod auth, maxClients rejection, ring overflow, redaction, disconnect cleanup, and closeAll', async () => {
    expect(() =>
      createTraceStreamHub().handler({ environment: 'production' }),
    ).toThrowError(TelemetryConfigError);

    const redactor = createRedactor();
    const hub = createTraceStreamHub({ maxClients: 4, ringSize: 2, redactor });

    hub.push({ ...makeSpan('1'), attributes: { 'http.request.header.cookie': 's=1' } });
    hub.push({ ...makeSpan('2'), attributes: { empty: undefined as unknown as string } });
    hub.push(makeSpan('3'));

    expect(hub.bufferedCount).toBe(2);
    expect(hub.recent().map((s) => s.name)).toEqual(['span-2', 'span-3']);

    const deniedHandler = hub.handler({
      environment: 'production',
      authorize: async () => false,
    });
    const deniedMock = createMockContext();
    await deniedHandler(deniedMock.ctx);
    expect(deniedMock.jsonCalls[0]).toEqual({ body: { error: 'Forbidden' }, status: 403 });

    const handler = hub.handler({
      environment: 'production',
      authorize: () => true,
    });

    const controllers: AbortController[] = [];
    const readers: ReadableStreamDefaultReader<Uint8Array>[] = [];

    for (let i = 0; i < 4; i++) {
      const ac = new AbortController();
      controllers.push(ac);
      const mock = createMockContext({ signal: ac.signal });
      await handler(mock.ctx);
      expect(mock.responseHeaders['content-type']).toBe('text/event-stream; charset=utf-8');
      expect(mock.streamCalls.length).toBe(1);
      readers.push(mock.streamCalls[0]!.getReader());
    }
    expect(hub.clientCount).toBe(4);

    // 5th client should be rejected with 429
    const fifth = createMockContext();
    await handler(fifth.ctx);
    expect(fifth.jsonCalls[0]).toEqual({
      body: {
        error: 'Too Many Trace Stream Clients',
        code: 'TELEMETRY_TRACE_STREAM_LIMIT',
        maxClients: 4,
      },
      status: 429,
    });

    // Live push goes to all 4 connected clients
    hub.push(makeSpan('4'));
    const decoder = new TextDecoder();
    const firstChunk = await readers[0]!.read();
    const secondChunk = await readers[0]!.read();
    const thirdChunk = await readers[0]!.read();
    expect(decoder.decode(firstChunk.value)).toContain('"span-2"');
    expect(decoder.decode(secondChunk.value)).toContain('"span-3"');
    expect(decoder.decode(thirdChunk.value)).toContain('"span-4"');

    // Client disconnect via AbortController
    controllers[0]!.abort();
    expect(hub.clientCount).toBe(3);

    // Client disconnect via stream.cancel()
    await readers[1]!.cancel();
    expect(hub.clientCount).toBe(2);

    // Pre-aborted signal removes client immediately on start
    const preAborted = new AbortController();
    preAborted.abort();
    const preAbortedMock = createMockContext({ signal: preAborted.signal });
    await handler(preAbortedMock.ctx);
    expect(hub.clientCount).toBe(2);

    // closeAll cleans up remaining clients
    hub.closeAll();
    expect(hub.clientCount).toBe(0);
  });
});

describe('sampler coverage', () => {
  it('handles head sampling, parent propagation, alwaysSampleTiers, slow threshold, and error-storm throttling', () => {
    let clockMs = 1000;
    const sampler = createSampler({
      environment: 'production',
      ratio: 0.5,
      errorSampleCapPerSec: 100,
      slowRequestThresholdMs: 250,
      alwaysSampleTiers: ['enterprise'],
      nowMs: () => clockMs,
      random: () => 0.25,
    });

    const baseCtx: TraceContext = {
      traceId: '0123456789abcdef0123456789abcdef',
      spanId: '0123456789abcdef',
      traceFlags: 1,
      sampled: true,
    };

    expect(sampler.shouldSampleHead(baseCtx, 'enterprise')).toEqual({ sampled: true, reason: 'tier' });
    expect(
      sampler.shouldSampleHead({ ...baseCtx, parentSpanId: '1111111111111111', sampled: true }),
    ).toEqual({ sampled: true, reason: 'parent' });
    expect(
      sampler.shouldSampleHead({ ...baseCtx, parentSpanId: '1111111111111111', sampled: false }),
    ).toEqual({ sampled: false, reason: 'dropped' });
    expect(sampler.shouldSampleHead(baseCtx)).toEqual({ sampled: true, reason: 'head' });

    const droppedSampler = createSampler({
      ratio: 0,
      alwaysSampleErrors: false,
      slowRequestThresholdMs: 300,
    });
    expect(droppedSampler.shouldSampleHead(baseCtx)).toEqual({ sampled: false, reason: 'dropped' });
    expect(
      droppedSampler.shouldPromoteTail({ alreadySampled: false, isError: true, durationMs: 10 }),
    ).toEqual({ sampled: false, reason: 'dropped' });
    expect(
      droppedSampler.shouldPromoteTail({ alreadySampled: false, isError: false, durationMs: 300 }),
    ).toEqual({ sampled: true, reason: 'slow' });

    const fullSampler = createSampler({ ratio: 1 });
    expect(fullSampler.shouldSampleHead(baseCtx)).toEqual({ sampled: true, reason: 'head' });

    // Error storm throttling with tier quota reservation:
    // total cap = 100/s, 1 reserved tier ('vip') => reserved = 20, shared = 80
    const stormSampler = createSampler({
      ratio: 0,
      errorSampleCapPerSec: 100,
      alwaysSampleTiers: ['vip'],
      nowMs: () => clockMs,
    });

    // 'vip' is always sampled by tier check
    expect(
      stormSampler.shouldPromoteTail({ alreadySampled: false, isError: true, durationMs: 1, tier: 'vip' }),
    ).toEqual({ sampled: true, reason: 'tier' });

    // Non-vip errors consume the 80 shared tokens, then throttle
    let sampledErrors = 0;
    for (let i = 0; i < 95; i++) {
      const dec = stormSampler.shouldPromoteTail({
        alreadySampled: false,
        isError: true,
        durationMs: 1,
        tier: 'free',
      });
      if (dec.sampled) sampledErrors++;
    }
    expect(sampledErrors).toBe(80);
    expect(stormSampler.errorStormThrottled).toBe(15);

    // Advance clock by 500ms -> refills 40 tokens in shared bucket (80/sec * 0.5s)
    clockMs += 500;
    expect(
      stormSampler.shouldPromoteTail({ alreadySampled: false, isError: true, durationMs: 1, tier: 'free' }),
    ).toEqual({ sampled: true, reason: 'error' });

    stormSampler.reset();
    expect(stormSampler.errorStormThrottled).toBe(0);

    // Zero error cap throttles immediately
    const zeroCap = createSampler({ ratio: 0, errorSampleCapPerSec: 0, nowMs: () => clockMs });
    expect(
      zeroCap.shouldPromoteTail({ alreadySampled: false, isError: true, durationMs: 1 }),
    ).toEqual({ sampled: false, reason: 'throttled' });
  });
});

describe('span-record coverage', () => {
  it('builds span records, executes sync/async spans, captures CPU time, handles non-Error throws and sink drops', async () => {
    const redactor = createRedactor();
    const rec = buildSpanRecord({
      traceId: '0123456789abcdef0123456789abcdef',
      spanId: '0123456789abcdef',
      parentSpanId: '1111111111111111',
      name: 'db.query',
      kind: 'CLIENT',
      startTimeMs: 100,
      durationMs: 5,
      statusCode: 200,
      error: false,
      attributes: { 'http.request.header.cookie': 'secret', table: 'users' },
      redactor,
    });
    expect(rec.parentSpanId).toBe('1111111111111111');
    expect(rec.attributes).toEqual({ 'http.request.header.cookie': REDACTED_VALUE, table: 'users' });

    const emitted: SpanExportRecord[] = [];
    let drops = 0;
    let cpuTick = 1000;
    const throwingSink: TelemetrySink = {
      onSpan() {
        throw new Error('sink failure');
      },
    };

    const result = await executeWithSpan(
      'sync-op',
      (span) => {
        span.setAttribute('custom', 'val');
        span.end(); // second end() in finally should be a no-op
        return 42;
      },
      undefined,
      {
        sinks: [throwingSink],
        nowMs: () => 50,
        captureSampledCpuTime: true,
        readCpuTimeUs: () => {
          cpuTick += 250;
          return cpuTick;
        },
        onSpan: (s) => emitted.push(s),
        onDrop: () => {
          drops++;
        },
      },
    );

    expect(result).toBe(42);
    expect(drops).toBe(1);
    expect(emitted[0]?.attributes?.['thread.cpu_time_us']).toBe(250);
    expect(emitted[0]?.attributes?.custom).toBe('val');

    // Non-Error primitive throw
    await expect(
      executeWithSpan(
        'fail-primitive',
        () => {
          throw 'string-failure';
        },
        undefined,
        {
          sinks: [],
          nowMs: () => 10,
          onSpan: (s) => emitted.push(s),
        },
      ),
    ).rejects.toBe('string-failure');

    expect(emitted[1]?.error).toBe(true);
    expect(emitted[1]?.statusCode).toBe(500);
    expect(emitted[1]?.attributes?.['exception.message']).toBe('string-failure');
  });
});

describe('core-compiler coverage', () => {
  function createHelpers(): CoreCompilerHelpers<{ readonly isProduction: boolean }> & {
    lastTerminalLast: boolean | undefined;
    handledErrors: unknown[];
  } {
    const skipOnBodylessSymbol = Symbol('skipOnBodyless');
    const directRouterSym = Symbol('directRouter');
    const handledErrors: unknown[] = [];
    let lastTerminalLast: boolean | undefined;

    return {
      skipOnBodylessSymbol,
      get lastTerminalLast() {
        return lastTerminalLast;
      },
      handledErrors,
      handleError: async (_state, error, ctx) => {
        handledErrors.push(error);
        if (error === 'rethrow-me') {
          throw new Error('rethrow-failure');
        }
        ctx.status = 500;
      },
      isDirectRouter: (mw) => Boolean(mw && (mw as unknown as Record<symbol, boolean>)[directRouterSym]),
      composePipeline: (stack, _warn, terminalLast) => {
        lastTerminalLast = terminalLast;
        return async (ctx: Context) => {
          let idx = -1;
          const dispatch = async (i: number): Promise<void> => {
            if (i <= idx) throw new Error('next() called multiple times');
            idx = i;
            const fn = stack[i];
            if (!fn) return RESOLVED_PROMISE;
            return fn(ctx, () => dispatch(i + 1));
          };
          return dispatch(0);
        };
      },
      rejectSyncError: (err) => Promise.reject(err),
    };
  }

  it('handles bodyless GET/HEAD vs POST split, direct router fast path, middleware naming, sync/async throws, and aborts', async () => {
    const helpers = createHelpers();
    const events: string[] = [];

    const observer: TelemetryObserver = {
      onRequestStart(_ctx, startNs) {
        events.push(`reqStart:${String(startNs > 0)}`);
        return { id: 1 };
      },
      onStageStart(_token, _kind, name) {
        events.push(`stageStart:${name}`);
        return { stage: name };
      },
      onStageEnd(_token, stageToken, err) {
        const s = (stageToken as { stage: string }).stage;
        events.push(`stageEnd:${s}:${err !== undefined ? 'err' : 'ok'}`);
      },
      onRequestEnd(_token, status, _reqBytes, _resBytes, aborted, err) {
        events.push(`reqEnd:${String(status)}:${String(aborted)}:${err !== undefined ? 'err' : 'ok'}`);
      },
    };

    const bodyParserCalls: string[] = [];
    const bodyParserMw: Middleware = nameMiddleware('bodyParser', async (ctx, next) => {
      bodyParserCalls.push(ctx.method);
      await next();
    });
    (bodyParserMw as unknown as Record<symbol, boolean>)[helpers.skipOnBodylessSymbol] = true;

    const syncMw: Middleware = function syncStage() {
      return RESOLVED_PROMISE;
    };

    const directRouter: Middleware = async (ctx) => {
      ctx.status = 201;
    };

    const customHelpers: CoreCompilerHelpers<{ readonly isProduction: boolean }> = {
      ...helpers,
      isDirectRouter: (mw) => mw === directRouter,
    };

    const callback = compileInstrumentedApplicationCallback(
      [bodyParserMw, (_ctx, next) => next(), syncMw, directRouter],
      directRouter,
      { isProduction: false },
      observer,
      customHelpers,
    );

    expect(helpers.lastTerminalLast).toBe(true);

    // GET skips bodyParserMw so anonymous middleware is at index 0
    const getMock = createMockContext({ method: 'GET' });
    (getMock.ctx as unknown as Record<symbol, number>)[Symbol.for('nr.ingressMs')] = 1234;
    await callback(getMock.ctx);
    expect(bodyParserCalls).toEqual([]);
    expect(events).toContain('stageStart:middleware#0');
    expect(events).toContain('stageStart:syncStage');

    // POST runs bodyParserMw
    const postMock = createMockContext({ method: 'POST' });
    await callback(postMock.ctx);
    expect(bodyParserCalls).toEqual(['POST']);

    // Abort during pending async middleware
    const ac = new AbortController();
    let resolvePending!: () => void;
    const pendingMw: Middleware = () =>
      new Promise<void>((r) => {
        resolvePending = r;
      });
    const abortCallback = compileInstrumentedApplicationCallback(
      [pendingMw],
      undefined,
      { isProduction: true },
      observer,
      customHelpers,
    );
    const abortMock = createMockContext({ method: 'GET', signal: ac.signal });
    const pendingRun = abortCallback(abortMock.ctx);
    ac.abort();
    resolvePending();
    await pendingRun;
    expect(events.some((e) => e.startsWith('reqEnd:') && e.includes(':true:ok'))).toBe(true);

    // Pre-aborted signal before async middleware settles
    const preAc = new AbortController();
    preAc.abort();
    const preAbortMock = createMockContext({ method: 'GET', signal: preAc.signal });
    const prePendingRun = abortCallback(preAbortMock.ctx);
    resolvePending();
    await prePendingRun;

    // Sync throw inside middleware & handleError rethrowing
    const syncThrowMw: Middleware = () => {
      throw 'rethrow-me';
    };
    const throwCallback = compileInstrumentedApplicationCallback(
      [syncThrowMw],
      undefined,
      { isProduction: true },
      observer,
      customHelpers,
    );
    const throwMock = createMockContext({ method: 'GET' });
    await expect(throwCallback(throwMock.ctx)).rejects.toThrow('rethrow-failure');

    // Stream ownership claim prevents duplicate onRequestEnd
    const streamMw: Middleware = async (ctx) => {
      const bridge = (ctx as unknown as Record<symbol, StreamTelemetryBridge>)[STREAM_OBSERVER_KEY];
      bridge?.claimOwnership();
    };
    const endEventsBefore = events.filter((e) => e.startsWith('reqEnd:')).length;
    const streamCallback = compileInstrumentedApplicationCallback(
      [streamMw],
      undefined,
      { isProduction: true },
      observer,
      customHelpers,
    );
    await streamCallback(createMockContext().ctx);
    const endEventsAfter = events.filter((e) => e.startsWith('reqEnd:')).length;
    expect(endEventsAfter).toBe(endEventsBefore);
  });
});

describe('endpoints coverage', () => {
  const originalFetch = globalThis.fetch;

  afterEach(() => {
    globalThis.fetch = originalFetch;
  });

  it('covers getLogCorrelation, injectTraceHeaders, createTracedFetch, and createMetricsHandler formats/auth', async () => {
    expect(getLogCorrelation(undefined)).toBeUndefined();
    expect(getTraceContext(undefined)).toBeUndefined();

    const mock = createMockContext();
    setTraceContext(mock.ctx, {
      traceId: '0123456789abcdef0123456789abcdef',
      spanId: '0123456789abcdef',
      traceFlags: 1,
      sampled: true,
      traceState: 'congo=t61rcWkgMzE',
      baggage: new Map([
        ['tenant', 'acme'],
        ['secret', 'drop'],
      ]),
    });

    expect(getLogCorrelation(mock.ctx)).toEqual({
      trace_id: '0123456789abcdef0123456789abcdef',
      span_id: '0123456789abcdef',
      trace_flags: '01',
    });

    const plainHeaders: Record<string, string> = {};
    injectTraceHeaders(plainHeaders, mock.ctx, ['tenant']);
    expect(plainHeaders.traceparent).toBe('00-0123456789abcdef0123456789abcdef-0123456789abcdef-01');
    expect(plainHeaders.tracestate).toBe('congo=t61rcWkgMzE');
    expect(plainHeaders.baggage).toBe('tenant=acme');

    const freshHeaders = new Headers();
    injectTraceHeaders(freshHeaders);
    expect(freshHeaders.get('traceparent')).toMatch(/^00-[0-9a-f]{32}-[0-9a-f]{16}-01$/);

    // createTracedFetch throws when no fetch exists
    (globalThis as unknown as Record<string, unknown>).fetch = undefined;
    expect(() => createTracedFetch()).toThrowError(TelemetryConfigError);

    // createTracedFetch with and without telemetry.withSpan
    const calls: Array<{ url: string; traceparent: string | null }> = [];
    const fakeFetch = async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
      calls.push({ url, traceparent: new Headers(init?.headers).get('traceparent') });
      return new Response('ok', { status: 200 });
    };

    const tracedNoTel = createTracedFetch(fakeFetch, { ctx: mock.ctx });
    await tracedNoTel('https://example.com/no-tel');
    expect(calls[0]?.traceparent).toBe('00-0123456789abcdef0123456789abcdef-0123456789abcdef-01');

    const withSpanSpy = vi.fn(async (_name, fn: (span: unknown) => Promise<Response>) => fn({}));
    const fakeTel = {
      withSpan: withSpanSpy,
      snapshot: () => ({ ok: true }),
      toPrometheus: (opts?: { openMetrics?: boolean }) =>
        opts?.openMetrics ? '# EOF\n' : '# TYPE test counter\n',
    } as unknown as TelemetryInstance;

    const tracedWithTel = createTracedFetch(fakeFetch, { ctx: mock.ctx, telemetry: fakeTel });
    await tracedWithTel(new URL('https://example.com/url'), { method: 'POST' });
    await tracedWithTel(new Request('https://example.com/req'));
    expect(withSpanSpy).toHaveBeenCalledTimes(2);

    // assertEndpointAuth & createMetricsHandler
    expect(() => assertEndpointAuth('/_nextrush/metrics', { environment: 'production' })).toThrowError(
      TelemetryConfigError,
    );

    const metricsDenied = createMetricsHandler(fakeTel, {
      environment: 'production',
      authorize: () => false,
    });
    const mDeniedMock = createMockContext();
    await metricsDenied(mDeniedMock.ctx);
    expect(mDeniedMock.jsonCalls[0]).toEqual({ body: { error: 'Forbidden' }, status: 403 });

    const metricsHandler = createMetricsHandler(fakeTel, {
      environment: 'production',
      allowUnauthenticatedInProduction: true,
    });

    const jsonMock = createMockContext({ headers: { accept: 'application/json' } });
    await metricsHandler(jsonMock.ctx);
    expect(jsonMock.jsonCalls[0]).toEqual({ body: { ok: true }, status: 200 });

    const promMock = createMockContext({
      query: { format: 'prometheus' },
      headers: { accept: 'application/json' },
    });
    await metricsHandler(promMock.ctx);
    expect(promMock.responseHeaders['content-type']).toBe('text/plain; version=0.0.4; charset=utf-8');
    expect(promMock.sendCalls[0]?.body).toBe('# TYPE test counter\n');

    const omMock = createMockContext({ query: { format: 'openmetrics' } });
    await metricsHandler(omMock.ctx);
    expect(omMock.responseHeaders['content-type']).toBe(
      'application/openmetrics-text; version=1.0.0; charset=utf-8',
    );
    expect(omMock.sendCalls[0]?.body).toBe('# EOF\n');
  });
});

describe('slab-pool, supervisor, and worker-entry coverage', () => {
  it('covers slab-pool dev double-release, transfer ownership, exhaustion, and >32KiB transferable path', () => {
    const pool = new BoundedSlabPool({ maxItems: 2, slabBytes: 64 * 1024, maxBytes: 128 * 1024, zeroOnRelease: true, devChecks: true });
    const lease1 = pool.acquire();
    const buf1 = lease1.borrow(1024);
    buf1.fill(7);
    lease1.release();
    expect(buf1[0]).toBe(0); // zeroOnRelease
    expect(() => lease1.release()).toThrowError(/SLAB_DOUBLE_RELEASE/);
    expect(() => lease1.borrow()).toThrowError(/SLAB_USE_AFTER_RELEASE/);
    expect(() => lease1.markTransferred()).toThrowError(/SLAB_TRANSFER_AFTER_RELEASE/);

    // Release without devChecks does not throw
    const noCheckPool = new BoundedSlabPool({ maxItems: 2, slabBytes: 512, devChecks: false });
    const ncLease = noCheckPool.acquire();
    ncLease.release();
    expect(() => ncLease.release()).not.toThrow();

    // Exhaustion
    const lA = pool.acquire();
    const lB = pool.acquire();
    expect(() => pool.acquire()).toThrowError(/BoundedSlabPool exhausted/);
    expect(pool.stats().activeItems).toBe(2);

    // >32KiB with lease transfers its backing ArrayBuffer
    const posted: Array<{ value: unknown; transfer?: readonly ArrayBuffer[] }> = [];
    const port = {
      postMessage(value: unknown, transfer?: readonly ArrayBuffer[]) {
        posted.push({ value, transfer });
      },
    };
    const fullView = lA.borrow(lA.capacity);
    const didTransfer = postPayloadWithTransfer(port, fullView, { id: 1 }, lA);
    expect(didTransfer).toBe(true);
    expect(lA.state).toBe('TRANSFERRED');
    expect(posted[0]?.transfer?.length).toBe(1);
    expect(() => lA.borrow()).toThrowError(/SLAB_USE_AFTER_TRANSFER/);
    expect(() => lA.markTransferred()).toThrowError(/SLAB_DOUBLE_TRANSFER/);
    expect(() => lA.release()).toThrowError(/SLAB_RELEASE_AFTER_TRANSFER/);

    // >32KiB without lease copies to standalone transferable buffer
    const bigStandalone = new Uint8Array(TRANSFERABLE_THRESHOLD_BYTES + 16);
    expect(postPayloadWithTransfer(port, bigStandalone, { id: 2 })).toBe(true);
    expect(posted[1]?.transfer?.length).toBe(1);

    // <=32KiB posts without transfer
    const small = new Uint8Array(128);
    expect(postPayloadWithTransfer(port, small, { id: 3 })).toBe(false);
    expect(posted[2]?.transfer).toBeUndefined();

    lB.release();
    pool.clear();
    expect(pool.stats().pooledFreeItems).toBe(0);
  });

  it('covers worker-entry register/unregister, metrics-request gzip/plain, aggregateSlot, flush errors/timeouts, and shutdown', async () => {
    const messages: Array<{ value: unknown; transfer?: readonly ArrayBuffer[] }> = [];
    const port = {
      postMessage(value: unknown, transfer?: readonly ArrayBuffer[]) {
        messages.push({ value, transfer });
      },
    };

    const delivered: SpanExportRecord[] = [];
    const runtime = createTelemetryWorkerRuntime(port, {
      heartbeatIntervalMs: 5000,
      sinks: [
        {
          onSpan: (s) => delivered.push(s),
          flush: async () => {
            throw new Error('sink flush boom');
          },
          shutdown: async () => {},
        },
        {
          onSpan: () => {},
          // no flush/shutdown hooks
        },
      ],
    });

    const ring = new SpscRingBuffer({ capacityBytes: 2048 });
    const ringBuf = ring.buffer;
    ring.push(new TextEncoder().encode(JSON.stringify(makeSpan('99'))));
    ring.push(new TextEncoder().encode('not-json'));

    const histBuf = new SharedArrayBuffer(2 * 128);
    const hist = new HistogramBank({ buffer: histBuf, slotCount: 2 });
    hist.record(0, 15, 100, 200);

    await runtime.handleMessage({
      type: 'register-ring',
      workerId: 1,
      ringBuffer: ringBuf,
      capacityBytes: 2048,
      histogramBuffer: histBuf,
      slotCount: 2,
    });

    const agg = runtime.aggregateSlot(0);
    expect(agg?.count).toBe(1);
    expect(agg?.maxMs).toBeGreaterThan(0);
    expect(runtime.aggregateSlot(99)).toBeUndefined();

    await runtime.handleMessage({ type: 'metrics-request', requestId: 10, compressGzip: false });
    await runtime.handleMessage({ type: 'metrics-request', requestId: 11, compressGzip: true });

    const plainResp = messages.find((m) => (m.value as { requestId?: number }).requestId === 10)!;
    const gzipResp = messages.find((m) => (m.value as { requestId?: number }).requestId === 11)!;
    expect((plainResp.value as { gzip: boolean }).gzip).toBe(false);
    expect((gzipResp.value as { gzip: boolean }).gzip).toBe(true);
    const unzipped = JSON.parse(
      new TextDecoder().decode(gunzipSync((gzipResp.value as { payload: Uint8Array }).payload)),
    );
    expect(unzipped.rings).toHaveLength(1);

    await runtime.handleMessage({ type: 'flush', requestId: 12, timeoutMs: 200 });
    const flushAck = messages.find((m) => (m.value as { type?: string }).type === 'flush-ack')!
      .value as { flushed: boolean; processed: number; errors: string[] };
    expect(flushAck.flushed).toBe(false);
    expect(flushAck.processed).toBe(2);
    expect(flushAck.errors).toEqual(['sink flush boom']);
    expect(delivered).toHaveLength(1);

    await runtime.handleMessage({ type: 'unregister-ring', workerId: 1 });
    await runtime.handleMessage({ type: 'shutdown', requestId: 13, timeoutMs: 200 });
    const shutdownAck = messages.find((m) => (m.value as { type?: string }).type === 'shutdown-ack');
    expect(shutdownAck).toBeDefined();
  });

  it('covers TelemetryWorkerSupervisor lifecycle, heartbeat, flush timeout, restart, and degradeToInline', async () => {
    const listeners = new Map<string, Array<(...args: unknown[]) => void>>();
    const posted: unknown[] = [];
    let throwOnPost = false;

    const fakeWorker: WorkerLike = {
      postMessage(val) {
        if (throwOnPost) throw new Error('post failed');
        posted.push(val);
      },
      async terminate() {
        return 0;
      },
      on(event: string, cb: (...args: unknown[]) => void) {
        const arr = listeners.get(event) ?? [];
        arr.push(cb);
        listeners.set(event, arr);
        return this;
      },
    };

    const degradedReasons: string[] = [];
    const restarts: number[] = [];

    const sup = new TelemetryWorkerSupervisor({
      maxRestarts: 1,
      baseBackoffMs: 5,
      maxBackoffMs: 10,
      heartbeatTimeoutMs: 5000,
      workerFactory: () => fakeWorker,
      onDegradeToInline: (r) => degradedReasons.push(r),
      onRestart: (a) => restarts.push(a),
    });

    // Not started yet -> flush returns immediate success
    expect(await sup.flush()).toEqual({ flushed: true, processed: 0, errors: [] });

    sup.start();
    sup.start(); // idempotent
    expect(sup.status().running).toBe(true);

    const ringBuf = new SharedArrayBuffer(2048);
    sup.registerRing({ type: 'register-ring', workerId: 1, ringBuffer: ringBuf });
    sup.unregisterRing(1);

    // Heartbeat message
    for (const cb of listeners.get('message') ?? []) {
      cb({ type: 'heartbeat', timestampMs: Date.now() });
    }

    // Flush timeout when postMessage throws
    throwOnPost = true;
    const failedFlush = await sup.flush(50);
    expect(failedFlush.flushed).toBe(false);
    throwOnPost = false;

    // Trigger error -> schedules restart (attempt 1)
    for (const cb of listeners.get('error') ?? []) {
      cb(new Error('worker crash'));
    }
    await new Promise((r) => setTimeout(r, 30));
    expect(restarts).toEqual([1]);

    // Second exit exceeds maxRestarts: 1 -> degrades to inline
    for (const cb of listeners.get('exit') ?? []) {
      cb(1);
    }
    expect(sup.status().degradedToInline).toBe(true);
    expect(sup.status().mode).toBe('inline');
    expect(degradedReasons).toHaveLength(1);

    await sup.shutdown();
  });

  it('covers supervisor shutdown ack and heartbeat stall detection', async () => {
    const listeners = new Map<string, Array<(...args: unknown[]) => void>>();
    let terminated = false;
    const fakeWorker: WorkerLike = {
      postMessage(val) {
        const msg = val as { type?: string; requestId?: number };
        if (msg.type === 'shutdown' && typeof msg.requestId === 'number') {
          for (const cb of listeners.get('message') ?? []) {
            cb({ type: 'shutdown-ack', requestId: msg.requestId });
          }
        }
      },
      async terminate() {
        terminated = true;
        return 0;
      },
      on(event: string, cb: (...args: unknown[]) => void) {
        const arr = listeners.get(event) ?? [];
        arr.push(cb);
        listeners.set(event, arr);
        return this;
      },
    };

    const sup = new TelemetryWorkerSupervisor({
      maxRestarts: 0,
      heartbeatTimeoutMs: 100,
      workerFactory: () => fakeWorker,
    });
    sup.start();

    // Flush times out when worker doesn't ack
    const flushRes = await sup.flush(20);
    expect(flushRes.flushed).toBe(false);

    // Wait for heartbeat monitor to detect stall (>100ms)
    await new Promise((r) => setTimeout(r, 170));
    expect(terminated).toBe(true);
    expect(sup.status().degradedToInline).toBe(true);

    // Fresh supervisor testing clean shutdown ack
    listeners.clear();
    terminated = false;
    const sup2 = new TelemetryWorkerSupervisor({
      heartbeatTimeoutMs: 5000,
      workerFactory: () => fakeWorker,
    });
    sup2.start();
    await sup2.shutdown(100);
    expect(terminated).toBe(true);
    expect(sup2.status().running).toBe(false);
  });
});

describe('formatters, cardinality-guard, and telemetry instance coverage', () => {
  it('formats Prometheus & OpenMetrics output with route sorting, custom metrics, and exemplars', () => {
    const text = formatPrometheusText({
      snapshot: {
        timestampMs: 1000,
        uptimeMs: 500,
        inFlight: 2,
        bucketBoundsMs: [10, Number.POSITIVE_INFINITY],
        routes: [
          {
            routeId: 2,
            routePattern: '/b',
            statusClass: '2xx',
            tier: 'free',
            count: 1,
            sumMs: 5,
            maxMs: 5,
            reqBytes: 10,
            resBytes: 20,
            buckets: [1, 0],
          },
          {
            routeId: 1,
            routePattern: '/a',
            statusClass: '5xx',
            tier: 'free',
            count: 1,
            sumMs: 15,
            maxMs: 15,
            reqBytes: 10,
            resBytes: 20,
            buckets: [0, 1],
          },
          {
            routeId: 3,
            routePattern: '/a',
            statusClass: '2xx',
            tier: 'vip',
            count: 1,
            sumMs: 2,
            maxMs: 2,
            reqBytes: 10,
            resBytes: 20,
            buckets: [1, 0],
          },
          {
            routeId: 4,
            routePattern: '/a',
            statusClass: '2xx',
            tier: 'free',
            count: 1,
            sumMs: 3,
            maxMs: 3,
            reqBytes: 10,
            resBytes: 20,
            buckets: [1, 0],
          },
          {
            routeId: 5,
            routePattern: '/a',
            statusClass: '2xx',
            tier: 'free',
            count: 1,
            sumMs: 4,
            maxMs: 4,
            reqBytes: 10,
            resBytes: 20,
            buckets: [1, 0],
          },
        ],
        selfTelemetry: {
          droppedSpans: 1,
          errorStormThrottled: 2,
          cardinalityOverflows: 3,
        },
        customMetrics: {
          counters: {
            'app.jobs': [{ labels: {}, value: 7 }],
          },
          gauges: {
            'app.queue': [{ labels: { region: 'us"1\n' }, value: 3 }],
          },
          histograms: {
            'app.latency': [{ labels: { op: 'read' }, count: 2, sum: 12 }],
          },
        },
      },
      getExemplars: (r) =>
        r.routeId === 1
          ? [
              {
                slotIndex: 0,
                traceId: '0123456789abcdef0123456789abcdef',
                spanId: '0123456789abcdef',
                valueMs: 15,
                timestampMs: 2500,
              },
            ]
          : [],
      options: { openMetrics: true, exemplars: true },
    });

    expect(text).toContain('app_jobs 7');
    expect(text).toContain('app_queue{region="us\\"1\\n"} 3');
    expect(text).toContain('app_latency_sum{op="read"} 12');
    expect(text).toContain('# {trace_id="0123456789abcdef0123456789abcdef",span_id="0123456789abcdef"} 15.000 2.500');
    expect(text).toContain('# EOF');
  });

  it('warns via console.warn when CardinalityGuard has no onWarn callback and resets cleanly', () => {
    const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {});
    try {
      const guard = new CardinalityGuard({ maxSeries: 2 });
      guard.resolve('m', { userId: '1' });
      guard.resolve('m', { userId: '2' }); // same key shouldn't warn twice
      expect(warnSpy).toHaveBeenCalledTimes(1);
      guard.reset();
      expect(guard.overflowCount).toBe(0);
    } finally {
      warnSpy.mockRestore();
    }
  });

  it('exercises createTelemetry custom metrics, withSpan, metricsHandler, traceStreamHandler, flush, and shutdown', async () => {
    const tel = createTelemetry({ serviceName: 'cov-test' });
    tel.counter('jobs.total').inc(2, { kind: 'email' });
    const g = tel.gauge('queue.depth');
    g.set(5);
    g.inc(1);
    g.dec(1);
    tel.histogram('job.ms').observe(12);

    const out = await tel.withSpan('custom-work', async (span) => {
      span.setAttribute('step', 1);
      return 'done';
    });
    expect(out).toBe('done');

    const prom = tel.toPrometheus();
    expect(prom).toContain('jobs_total{kind="email"} 2');
    expect(prom).toContain('queue_depth 5');
    expect(prom).toContain('job_ms_count 1');

    const mHandler = tel.metricsHandler();
    const mMock = createMockContext({ query: { format: 'json' } });
    await mHandler(mMock.ctx);
    expect(mMock.jsonCalls[0]?.status).toBe(200);

    const tHandler = tel.traceStreamHandler();
    expect(typeof tHandler).toBe('function');

    await tel.flush(100);
    await tel.shutdown(100);
  });

  it('covers createTelemetry edge branches: serverTiming, non-finite metrics, throwing sinks, and disabled mode', async () => {
    const disabled = createTelemetry({ serviceName: 'off', enabled: false });
    const disabledMw = disabled.middleware();
    let nextCalled = false;
    const dMock = createMockContext();
    (dMock.ctx as unknown as Record<string, unknown>).next = async () => {
      nextCalled = true;
    };
    await disabledMw(dMock.ctx, async () => {
      nextCalled = true;
    });
    expect(nextCalled).toBe(true);

    const tel = createTelemetry({
      serviceName: 'srv',
      serverTiming: true,
      captureSampledCpuTime: true,
      sinks: [
        {
          onSpan() {
            throw new Error('span err');
          },
          async flush() {
            throw new Error('flush err');
          },
          async shutdown() {
            throw new Error('shutdown err');
          },
        },
      ],
    });

    // Non-finite custom metric values are ignored
    const c = tel.counter('c');
    c.inc(Number.NaN);
    c.inc(-1);
    const g = tel.gauge('g');
    g.set(Number.POSITIVE_INFINITY);
    g.inc(Number.NaN);
    g.dec(Number.NaN);
    const h = tel.histogram('h');
    h.observe(Number.NaN);

    const mw = tel.middleware();
    const mock = createMockContext({
      headers: { 'server-timing': 'existing;dur=1.00' },
    });
    await mw(mock.ctx, () => RESOLVED_PROMISE);
    expect(mock.responseHeaders['server-timing']).toContain('existing;dur=1.00, srv;dur=');

    // Sync throw and async reject inside middleware
    await expect(
      mw(createMockContext().ctx, () => {
        throw 'sync-err';
      }),
    ).rejects.toThrow('sync-err');

    await expect(
      mw(createMockContext().ctx, async () => {
        throw new Error('async-err');
      }),
    ).rejects.toThrow('async-err');

    const flushRes = await tel.flush(50);
    expect(flushRes.flushed).toBe(false);
    expect(flushRes.errors).toHaveLength(1);

    // Observer stage & stream hooks
    const reqTok = tel.observer.onRequestStart(createMockContext().ctx, 1_000_000);
    tel.observer.onRouteMatched(reqTok, 99999, '/overflow/:id', 1);
    const st1 = tel.observer.onStageStart?.(reqTok, 'middleware', 'auth');
    tel.observer.onStageEnd?.(reqTok, st1, new Error('stage boom'));
    const st2 = tel.observer.onStageStart?.(reqTok, 'handler', 'run');
    tel.observer.onStageEnd?.(reqTok, st2, 'stage-str-boom');
    tel.observer.onStreamFirstToken?.(reqTok, 12);
    tel.observer.onStreamFirstToken?.(reqTok, 99); // ignored on second call
    tel.observer.onStreamTokens?.(reqTok, 0); // ignored when <= 0
    tel.observer.onStreamTokens?.(reqTok, 5);
    tel.observer.onRequestEnd(reqTok, 500, 10, 20, true, { code: 'ECONNRESET' });

    await tel.shutdown(50);
  });

  it('covers w3c-codec invalid traceparent/baggage and SharedTelemetryHub lifecycle', async () => {
    expect(parseTraceparent(undefined)).toBeUndefined();
    expect(parseTraceparent('00-00000000000000000000000000000000-0123456789abcdef-01')).toBeUndefined();
    expect(parseTraceparent('00-0123456789abcdef0123456789abcdef-0000000000000000-01')).toBeUndefined();
    expect(parseTraceparent('ff-0123456789abcdef0123456789abcdef-0123456789abcdef-01')).toBeUndefined();
    expect(parseTraceparent('bad')).toBeUndefined();

    expect(parseBaggage(undefined, undefined)).toBeUndefined();
    expect(
      parseBaggage('a=1', { acceptInbound: true, isTrustedRequest: () => false }, createMockContext().ctx),
    ).toBeUndefined();
    expect(
      parseBaggage('invalid-no-eq, =empty, a=1;meta=2', { acceptInbound: true, allowKeys: ['a'] }),
    ).toEqual(new Map([['a', '1']]));
    const huge = new Map<string, string>();
    for (let i = 0; i < 300; i++) {
      huge.set(`key_${String(i)}`, 'v'.repeat(50));
    }
    const serialized = serializeBaggage(huge);
    expect(serialized).toBeDefined();
    expect(serialized!.length).toBeLessThanOrEqual(8192);

    const fakeWorker: WorkerLike = {
      postMessage() {},
      async terminate() {
        return 0;
      },
      on() {
        return this;
      },
    };
    const hub = createSharedTelemetryHub({
      workerFactory: () => fakeWorker,
      defaultRingBytes: 2048,
      defaultSlotCount: 2,
    });
    hub.start();
    const ch1 = hub.registerWorker(1, { slotCount: 2, capacityBytes: 2048 });
    const ch2 = hub.registerWorker(2, { slotCount: 2, capacityBytes: 2048 });
    ch1.histogramBank?.record(0, 10, 50, 100);
    ch2.histogramBank?.record(0, 20, 60, 120);
    const agg = hub.aggregateSlot(0);
    expect(agg?.count).toBe(2);
    expect(hub.aggregateSlot(99)).toBeUndefined();
    expect(hub.stats().registeredWorkers).toBe(2);
    ch1.unregister();
    ch1.unregister(); // idempotent
    expect(hub.stats().registeredWorkers).toBe(1);
    await hub.flush(20);
    await hub.shutdown(20);
  });
});
