import { afterEach, describe, expect, it, vi } from 'vitest';
import type { Context } from '@nextrush/types';
import {
  buildSpanRecord,
  createMetricsHandler,
  createTelemetry,
  createTraceStreamHub,
  type EndpointAuthOptions,
  type SpanExportRecord,
} from '../index';

afterEach(() => {
  vi.restoreAllMocks();
});

function span(overrides: {
  traceId?: string;
  spanId?: string;
  name?: string;
  kind?: 'SERVER' | 'CLIENT' | 'INTERNAL';
  parentSpanId?: string;
  startTimeMs?: number;
  durationMs?: number;
  statusCode?: number;
}): SpanExportRecord {
  return buildSpanRecord({
    traceId: overrides.traceId ?? 'a'.repeat(32),
    spanId: overrides.spanId ?? 'b'.repeat(16),
    name: overrides.name ?? 'root',
    kind: overrides.kind ?? 'SERVER',
    startTimeMs: overrides.startTimeMs ?? 1,
    durationMs: overrides.durationMs ?? 2,
    statusCode: overrides.statusCode ?? 200,
    ...(overrides.parentSpanId !== undefined ? { parentSpanId: overrides.parentSpanId } : {}),
  });
}

function fakeCtx(
  init: {
    path?: string;
    headers?: Record<string, string>;
    query?: Record<string, string | string[]>;
    params?: Record<string, string>;
    abort?: AbortController;
  } = {},
): {
  ctx: Context;
  json: ReturnType<typeof vi.fn>;
  jsonCalls: { payload: unknown; status: number | undefined }[];
  stream: () => ReadableStream<Uint8Array> | undefined;
} {
  const headers = new Map<string, string>();
  for (const [k, v] of Object.entries(init.headers ?? {})) headers.set(k.toLowerCase(), v);
  const jsonCalls: { payload: unknown; status: number | undefined }[] = [];
  const json = vi.fn((payload: unknown, status?: number) => {
    jsonCalls.push({ payload, status });
  });
  let captured: ReadableStream<Uint8Array> | undefined;
  const ctx = {
    path: init.path ?? '/_nextrush/traces/stream',
    method: 'GET',
    status: 200,
    query: init.query ?? {},
    params: init.params ?? {},
    signal: init.abort?.signal ?? new AbortController().signal,
    get: (name: string) => headers.get(name.toLowerCase()),
    set: (name: string, value: string) => headers.set(name.toLowerCase(), value),
    json,
    sendStream: async (stream: ReadableStream<Uint8Array>) => {
      captured = stream;
    },
  } as unknown as Context;
  return { ctx, json, jsonCalls, stream: () => captured };
}

async function readFirstChunk(stream: ReadableStream<Uint8Array>): Promise<string> {
  const reader = stream.getReader();
  const chunk = await reader.read();
  await reader.cancel().catch(() => undefined);
  return chunk.value === undefined ? '' : new TextDecoder().decode(chunk.value);
}

describe('trace stream hub buffering', () => {
  it('bounds the ring and evicts the oldest replay trace', () => {
    const hub = createTraceStreamHub({ ringSize: 4, replayBufferSize: 2 });
    for (let i = 0; i < 6; i++) {
      hub.push(span({ traceId: String(i).padStart(32, '0'), name: `s${String(i)}` }), true);
    }
    expect(hub.bufferedCount).toBe(4);
    expect(hub.recent().map((s) => s.name)).toEqual(['s2', 's3', 's4', 's5']);
    expect(hub.getRecentTraces().length).toBe(2);
    expect(hub.getTraceById(String(4).padStart(32, '0'))?.spans.map((s) => s.name)).toEqual(['s4']);
    expect(hub.getTraceById(String(0).padStart(32, '0'))).toBeUndefined();
  });

  it('captures root span metadata and honours a localTraceKey', () => {
    const hub = createTraceStreamHub({ ringSize: 2, replayBufferSize: 4 });
    const root = span({ traceId: 'c'.repeat(32), name: '/api', statusCode: 201, durationMs: 9 });
    const child = span({
      traceId: 'c'.repeat(32),
      spanId: 'd'.repeat(16),
      name: 'db.find',
      kind: 'INTERNAL',
      parentSpanId: 'b'.repeat(16),
    });
    hub.push(root, true, 'local-key');
    hub.push(child, true, 'local-key');
    const frame = hub.getTraceById('unused', 'local-key');
    expect(frame?.rootSpanName).toBe('/api');
    expect(frame?.statusCode).toBe(201);
    expect(frame?.durationMs).toBe(9);
    expect(frame?.spans).toHaveLength(2);
    expect(hub.getRecentTraces(1)[0]?.spans).toHaveLength(2);
  });

  it('caps stored spans per trace at 256', () => {
    const hub = createTraceStreamHub({ ringSize: 2, replayBufferSize: 2 });
    for (let i = 0; i < 300; i++) {
      hub.push(span({ traceId: 'e'.repeat(32), spanId: String(i).padStart(16, '0') }), true);
    }
    expect(hub.getTraceById('e'.repeat(32))?.spans).toHaveLength(256);
  });

  it('does nothing when the ring and replay buffer are disabled', () => {
    const hub = createTraceStreamHub({ ringSize: 0, replayBufferSize: 0 });
    hub.push(span({ name: 'ignored' }), true);
    expect(hub.bufferedCount).toBe(0);
    expect(hub.recent()).toEqual([]);
    expect(hub.getRecentTraces()).toEqual([]);
  });
});

describe('trace stream endpoint security', () => {
  it('rejects cross-site requests and mismatched origins', async () => {
    const hub = createTraceStreamHub({ ringSize: 2 });
    const handler = hub.handler({ environment: 'test' });

    const crossSite = fakeCtx({ headers: { 'sec-fetch-site': 'cross-site' } });
    await handler(crossSite.ctx, async () => undefined);
    expect(crossSite.ctx.status).toBe(403);
    expect(crossSite.json).toHaveBeenCalledWith(
      expect.objectContaining({ code: 'TELEMETRY_CROSS_ORIGIN_FORBIDDEN' }),
      403,
    );

    const badOrigin = fakeCtx({ headers: { origin: 'https://evil.example', host: 'app.example' } });
    await handler(badOrigin.ctx, async () => undefined);
    expect(badOrigin.ctx.status).toBe(403);

    const invalidOrigin = fakeCtx({ headers: { origin: 'not-a-url' } });
    await handler(invalidOrigin.ctx, async () => undefined);
    expect(invalidOrigin.ctx.status).toBe(403);

    const matched = fakeCtx({ headers: { origin: 'https://app.example', host: 'app.example' } });
    await handler(matched.ctx, async () => undefined);
    expect(matched.ctx.status).toBe(200);
    expect(matched.stream()).toBeInstanceOf(ReadableStream);
    hub.closeAll();
  });

  it('enforces the authorize guard and the client cap', async () => {
    const hub = createTraceStreamHub({ ringSize: 2, maxClients: 1 });
    const denyAll: EndpointAuthOptions = { environment: 'test', authorize: () => false };
    const denied = fakeCtx();
    await hub.handler(denyAll)(denied.ctx, async () => undefined);
    expect(denied.ctx.status).toBe(403);

    const open: EndpointAuthOptions = { environment: 'test' };
    const first = fakeCtx();
    await hub.handler(open)(first.ctx, async () => undefined);
    expect(hub.clientCount).toBe(1);
    expect(first.stream()).toBeInstanceOf(ReadableStream);

    hub.closeAll();
    expect(hub.clientCount).toBe(0);
  });

  it('replays buffered spans for numeric, array and absent replay params', async () => {
    const hub = createTraceStreamHub({ ringSize: 3 });
    for (let i = 0; i < 3; i++) {
      hub.push(span({ name: `r${String(i)}` }), true);
    }

    const numeric = fakeCtx({ query: { replay: '2' } });
    await hub.handler({ environment: 'test' })(numeric.ctx, async () => undefined);
    const numericStream = numeric.stream();
    expect(numericStream).toBeInstanceOf(ReadableStream);
    if (numericStream === undefined) throw new Error('expected a trace stream');
    const numericChunk = await readFirstChunk(numericStream);
    expect(numericChunk).toContain('data: ');

    expect(numericChunk).toContain('"name":"r1"');
    expect(numericChunk).not.toContain('"name":"r0"');

    const asArray = fakeCtx({ query: { replay: ['1'] } });
    await hub.handler({ environment: 'test' })(asArray.ctx, async () => undefined);
    const arrayStream = asArray.stream();
    if (arrayStream === undefined) throw new Error('expected a trace stream');
    const arrayChunk = await readFirstChunk(arrayStream);
    expect(arrayChunk).toContain('"name":"r2"');
    expect(arrayChunk).not.toContain('"name":"r1"');

    const absent = fakeCtx();
    await hub.handler({ environment: 'test' })(absent.ctx, async () => undefined);
    const absentStream = absent.stream();
    if (absentStream === undefined) throw new Error('expected a trace stream');
    const absentChunk = await readFirstChunk(absentStream);
    expect(absentChunk).toContain('"name":"r0"');
    hub.closeAll();
  });

  it('removes a client when the request signal aborts', async () => {
    const hub = createTraceStreamHub({ ringSize: 2 });
    const ctrl = new AbortController();
    const client = fakeCtx({ abort: ctrl });
    await hub.handler({ environment: 'test' })(client.ctx, async () => undefined);
    expect(hub.clientCount).toBe(1);
    ctrl.abort();
    expect(hub.clientCount).toBe(0);
  });

  it('serves recent traces and a single trace with query limits', async () => {
    const hub = createTraceStreamHub({ ringSize: 4, replayBufferSize: 4 });
    hub.push(span({ traceId: 'f'.repeat(32), name: '/one' }), true);

    const recent = fakeCtx({ path: '/_nextrush/traces/recent', query: { limit: '5' } });
    await hub.recentTracesHandler({ environment: 'test' })(recent.ctx, async () => undefined);
    expect(recent.ctx.status).toBe(200);
    expect(recent.jsonCalls).toHaveLength(1);
    const recentCall = recent.jsonCalls[0]!;
    expect(recentCall.status).toBe(200);
    const recentPayload = recentCall.payload as { traces: unknown[] };
    expect(Array.isArray(recentPayload.traces)).toBe(true);

    const byId = fakeCtx({ path: '/_nextrush/traces/f', params: { traceId: 'f'.repeat(32) } });
    await hub.traceByIdHandler({ environment: 'test' })(byId.ctx, async () => undefined);
    expect(byId.ctx.status).toBe(200);

    const missing = fakeCtx({ path: '/_nextrush/traces/missing', params: { traceId: '0'.repeat(32) } });
    await hub.traceByIdHandler({ environment: 'test' })(missing.ctx, async () => undefined);
    expect(missing.ctx.status).toBe(404);
  });

  it('honors ?limit=0 without falling back to replayBufferSize and derives HTTP scheme from raw socket', async () => {
    const hub = createTraceStreamHub({ ringSize: 4, replayBufferSize: 4 });
    hub.push(span({ traceId: 'a'.repeat(32), name: '/one' }), true);
    hub.push(span({ traceId: 'b'.repeat(32), name: '/two' }), true);

    const zero = fakeCtx({ path: '/_nextrush/traces/recent', query: { limit: '0' } });
    await hub.recentTracesHandler({ environment: 'test' })(zero.ctx, async () => undefined);
    expect(zero.ctx.status).toBe(200);
    expect(zero.jsonCalls[0]?.payload).toEqual({ traces: [] });

    const schemeMismatch = fakeCtx({
      path: '/_nextrush/traces/recent',
      headers: { host: 'app.example', origin: 'https://app.example' },
    });
    (schemeMismatch.ctx as unknown as { raw: unknown }).raw = {
      req: { socket: { encrypted: false } },
    };
    await hub.recentTracesHandler({ environment: 'test' })(schemeMismatch.ctx, async () => undefined);
    expect(schemeMismatch.ctx.status).toBe(403);
    hub.closeAll();
  });
});

describe('metrics handler origin security', () => {
  it('rejects cross-site Sec-Fetch-Site and mismatched Origin requests directly', async () => {
    const telemetry = createTelemetry({ serviceName: 'metrics-origin-test' });
    const handler = createMetricsHandler(telemetry, { environment: 'test' });

    const crossSite = fakeCtx({
      path: '/_nextrush/metrics',
      headers: { 'sec-fetch-site': 'cross-site' },
    });
    await handler(crossSite.ctx, async () => undefined);
    expect(crossSite.ctx.status).toBe(403);
    expect(crossSite.json).toHaveBeenCalledWith(
      expect.objectContaining({ code: 'TELEMETRY_CROSS_ORIGIN_FORBIDDEN' }),
      403,
    );

    const badOrigin = fakeCtx({
      path: '/_nextrush/metrics',
      headers: { origin: 'https://evil.example', host: 'app.example' },
    });
    await handler(badOrigin.ctx, async () => undefined);
    expect(badOrigin.ctx.status).toBe(403);
    expect(badOrigin.json).toHaveBeenCalledWith(
      expect.objectContaining({ code: 'TELEMETRY_CROSS_ORIGIN_FORBIDDEN' }),
      403,
    );

    const send = vi.fn();
    const sameOrigin = fakeCtx({
      path: '/_nextrush/metrics',
      headers: { origin: 'https://app.example', host: 'app.example' },
    });
    (sameOrigin.ctx as unknown as { send: typeof send }).send = send;
    await handler(sameOrigin.ctx, async () => undefined);
    expect(sameOrigin.ctx.status).toBe(200);
    expect(send).toHaveBeenCalled();
  });
});
