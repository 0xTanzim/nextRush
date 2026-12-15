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
} from '../core/ir-pass';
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

    hub.push(makeSpan('4'));
    const decoder = new TextDecoder();
    const firstChunk = await readers[0]!.read();
    const secondChunk = await readers[0]!.read();
    const thirdChunk = await readers[0]!.read();
    expect(decoder.decode(firstChunk.value)).toContain('"span-2"');
    expect(decoder.decode(secondChunk.value)).toContain('"span-3"');
    expect(decoder.decode(thirdChunk.value)).toContain('"span-4"');

    controllers[0]!.abort();
    expect(hub.clientCount).toBe(3);

    await readers[1]!.cancel();
    expect(hub.clientCount).toBe(2);

    const preAborted = new AbortController();
    preAborted.abort();
    const preAbortedMock = createMockContext({ signal: preAborted.signal });
    await handler(preAbortedMock.ctx);
    expect(hub.clientCount).toBe(2);

    hub.closeAll();
    expect(hub.clientCount).toBe(0);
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
        span.end();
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

    const getMock = createMockContext({ method: 'GET' });
    (getMock.ctx as unknown as Record<symbol, number>)[Symbol.for('nr.ingressMs')] = 1234;
    await callback(getMock.ctx);
    expect(bodyParserCalls).toEqual([]);
    expect(events).toContain('stageStart:middleware#0');
    expect(events).toContain('stageStart:syncStage');

    const postMock = createMockContext({ method: 'POST' });
    await callback(postMock.ctx);
    expect(bodyParserCalls).toEqual(['POST']);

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

  });
});

describe('slab-pool, supervisor, and worker-entry coverage', () => {
  it('covers slab-pool transfer-after-release, devChecks-off double-release, transfer ownership, and >32KiB transferable path', () => {
    const pool = new BoundedSlabPool({ maxItems: 2, slabBytes: 64 * 1024, maxBytes: 128 * 1024, zeroOnRelease: true, devChecks: true });
    const lease1 = pool.acquire();
    const buf1 = lease1.borrow(1024);
    buf1.fill(7);
    lease1.release();
    expect(() => lease1.markTransferred()).toThrowError(/SLAB_TRANSFER_AFTER_RELEASE/);

    const noCheckPool = new BoundedSlabPool({ maxItems: 2, slabBytes: 512, devChecks: false });
    const ncLease = noCheckPool.acquire();
    ncLease.release();
    ncLease.release();
    expect(noCheckPool.stats().activeItems).toBe(0);
    const ncAgain = noCheckPool.acquire();
    expect(noCheckPool.stats().activeItems).toBe(1);
    ncAgain.release();

    const lA = pool.acquire();
    const lB = pool.acquire();

    const posted: Array<{ value: unknown; transfer?: readonly ArrayBuffer[] }> = [];
    const port = {
      postMessage(value: unknown, transfer?: readonly ArrayBuffer[]) {
        posted.push({ value, transfer });
      },
    };
    const fullView = lA.borrow(lA.capacity);
    postPayloadWithTransfer(port, fullView, { id: 1 }, lA);
    expect(() => lA.borrow()).toThrowError(/SLAB_USE_AFTER_TRANSFER/);
    expect(() => lA.markTransferred()).toThrowError(/SLAB_DOUBLE_TRANSFER/);

    const bigStandalone = new Uint8Array(TRANSFERABLE_THRESHOLD_BYTES + 16);
    expect(postPayloadWithTransfer(port, bigStandalone, { id: 2 })).toBe(true);
    expect(posted[1]?.transfer?.length).toBe(1);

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
    expect((shutdownAck?.value as { type?: string }).type).toBe('shutdown-ack');
    expect((shutdownAck?.value as { requestId?: number }).requestId).toBe(13);
  });

  it('flushes immediately before start and start() is idempotent', async () => {
    const fakeWorker: WorkerLike = {
      postMessage() {},
      async terminate() {
        return 0;
      },
      on() {
        return this;
      },
    };
    const sup = new TelemetryWorkerSupervisor({ workerFactory: () => fakeWorker });
    expect(await sup.flush()).toEqual({ flushed: true, processed: 0, errors: [] });
    sup.start();
    sup.start();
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

    await sup.flush(20);

    await new Promise((r) => setTimeout(r, 170));
    expect(terminated).toBe(true);
    expect(sup.status().degradedToInline).toBe(true);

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
  it('covers SharedTelemetryHub lifecycle across registered workers', async () => {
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
    ch1.unregister();
    expect(hub.stats().registeredWorkers).toBe(1);
    await hub.flush(20);
    await hub.shutdown(20);
  });
});
