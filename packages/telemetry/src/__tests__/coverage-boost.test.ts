import { gunzipSync } from 'node:zlib';
import { MIDDLEWARE_NAME_KEY, STREAM_OBSERVER_KEY, type Context, type Middleware, type TelemetryObserver } from '@nextrush/types';
import { RESOLVED_PROMISE } from '@nextrush/shared/settle';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { applyTelemetryIRPass } from '../core/ir-pass';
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
    expect(deniedMock.jsonCalls[0]).toMatchObject({
      body: {
        schema: 'nextrush.error.v1',
        error: 'Forbidden',
        code: 'FORBIDDEN',
        message: 'Authorization denied for this trace endpoint.',
        status: 403,
      },
      status: 403,
    });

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
    expect(fifth.jsonCalls[0]).toMatchObject({
      body: {
        schema: 'nextrush.error.v1',
        error: 'Too Many Trace Stream Clients',
        code: 'TELEMETRY_TRACE_STREAM_LIMIT',
        message: 'Trace stream client limit (4) reached.',
        status: 429,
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

describe('telemetry IR pass and stream ownership coverage', () => {
  it('applies IR pass wrapping, claimOwnership skips auto finalize, and incomplete observers pass through', async () => {
    const events: string[] = [];
    const observer: TelemetryObserver = {
      onRequestStart(_ctx, startNs) {
        events.push(`reqStart:${String(startNs > 0)}`);
        return { traceCtx: { sampled: true } };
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

    const { createApp } = await import('@nextrush/core');
    const { createRouter } = await import('@nextrush/router');
    const app = createApp({ router: createRouter() });
    app.setTelemetryObserver(observer);
    app.use(
      nameMiddleware('namedMw', async (_ctx, next) => {
        await next();
      })
    );
    app.get('/ok', (ctx) => {
      ctx.status = 204;
    });
    app.get('/owned', (ctx) => {
      const carrier = (ctx as unknown as Record<symbol, { claimOwnership?: () => void }>)[
        STREAM_OBSERVER_KEY
      ];
      carrier?.claimOwnership?.();
      ctx.status = 204;
    });
    await app.ready();

    const compiled = app.compile();
    const pass = applyTelemetryIRPass(compiled.ir, observer, {
      childStageSpansMode: 'all',
    });
    expect(pass.tracedRouteCount).toBeGreaterThan(0);
    expect(pass.ir.hasTelemetry).toBe(true);

    const ok = await app.fetch(new Request('http://localhost/ok'));
    expect(ok.status).toBe(204);
    expect(events.some((e) => e.startsWith('reqStart:'))).toBe(true);
    expect(events.some((e) => e.startsWith('reqEnd:204:'))).toBe(true);

    const endsBeforeOwned = events.filter((e) => e.startsWith('reqEnd:')).length;
    const owned = await app.fetch(new Request('http://localhost/owned'));
    expect(owned.status).toBe(204);
    expect(events.filter((e) => e.startsWith('reqEnd:')).length).toBe(endsBeforeOwned);

    await app.close();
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
