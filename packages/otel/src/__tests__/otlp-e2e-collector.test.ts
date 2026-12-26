import { createServer, type IncomingMessage, type ServerResponse } from 'node:http';
import { gunzipSync } from 'node:zlib';
import { afterEach, describe, expect, it } from 'vitest';
import { createTelemetry, extractTraceContextFromHeaders } from '@nextrush/telemetry';
import { createOtelSink, isDenoNativeOtelEnabled, resetOtelApiCacheForTests } from '../index';

interface CapturedRequest {
  readonly url: string;
  readonly contentType: string;
  readonly contentEncoding: string;
  readonly body: Uint8Array;
}

async function startMockCollector(
  handler: (req: CapturedRequest, res: ServerResponse) => void,
): Promise<{ url: string; close: () => Promise<void> }> {
  const server = createServer((req: IncomingMessage, res: ServerResponse) => {
    const chunks: Buffer[] = [];
    req.on('data', (chunk: Buffer) => chunks.push(chunk));
    req.on('end', () => {
      const body = new Uint8Array(Buffer.concat(chunks));
      handler(
        {
          url: req.url ?? '/',
          contentType: req.headers['content-type'] ?? '',
          contentEncoding: req.headers['content-encoding'] ?? '',
          body,
        },
        res,
      );
    });
  });

  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const addr = server.address() as { port: number };
  return {
    url: `http://127.0.0.1:${addr.port}`,
    close: () => new Promise<void>((resolve) => server.close(() => resolve())),
  };
}

describe('OTLP E2E collector, retry & sticky downgrade', () => {
  const cleanups: (() => Promise<void>)[] = [];

  afterEach(async () => {
    while (cleanups.length > 0) {
      await cleanups.pop()!();
    }
    resetOtelApiCacheForTests();
  });

  it('propagates W3C traceparent across two services and decompresses gzip OTLP payloads', async () => {
    const received: CapturedRequest[] = [];
    const collector = await startMockCollector((req, res) => {
      received.push(req);
      res.writeHead(200, { 'content-type': 'application/json' });
      res.end('{}');
    });
    cleanups.push(collector.close);

    const sinkA = createOtelSink({
      serviceName: 'service-a',
      endpoint: collector.url,
      protocol: 'http/json',
      compression: 'gzip',
    });
    const sinkB = createOtelSink({
      serviceName: 'service-b',
      endpoint: collector.url,
      protocol: 'http/json',
      compression: 'gzip',
    });

    const parentTraceId = '11112222333344445555666677778888';
    const parentSpanId = 'aaaabbbbccccdddd';
    const incomingHeaders = new Headers({
      traceparent: `00-${parentTraceId}-${parentSpanId}-01`,
    });
    const extracted = extractTraceContextFromHeaders(
      incomingHeaders.get('traceparent') ?? undefined,
      incomingHeaders.get('tracestate') ?? undefined,
      incomingHeaders.get('baggage') ?? undefined,
      undefined,
    );
    expect(extracted.traceId).toBe(parentTraceId);
    expect(extracted.parentSpanId).toBe(parentSpanId);

    sinkA.onSpan?.({
      traceId: parentTraceId,
      spanId: parentSpanId,
      name: 'GET /gateway',
      kind: 'SERVER',
      startTimeMs: Date.now(),
      durationMs: 12,
      statusCode: 200,
    });

    sinkB.onSpan?.({
      traceId: extracted!.traceId,
      spanId: '1234123412341234',
      parentSpanId: extracted!.parentSpanId,
      name: 'GET /downstream',
      kind: 'SERVER',
      startTimeMs: Date.now(),
      durationMs: 5,
      statusCode: 200,
    });

    const tel = createTelemetry({ serviceName: 'service-b', environment: 'production' });
    await sinkA.flush!();
    await sinkB.flush!();
    await sinkB.exportMetrics(tel.snapshot());

    expect(received.length).toBe(3);
    for (const req of received) {
      expect(req.contentEncoding).toBe('gzip');
      const raw = gunzipSync(req.body);
      const parsed = JSON.parse(raw.toString('utf8')) as Record<string, unknown>;
      expect(parsed).toBeDefined();
    }

    const bodyB = JSON.parse(gunzipSync(received[1]!.body).toString('utf8')) as {
      resourceSpans: {
        scopeSpans: { spans: { traceId: string; parentSpanId: string }[] }[];
      }[];
    };
    const spanB = bodyB.resourceSpans[0]!.scopeSpans[0]!.spans[0]!;
    expect(spanB.traceId).toBe(parentTraceId);
    expect(spanB.parentSpanId).toBe(parentSpanId);
  });

  it('performs one-time sticky 415 downgrade from http/protobuf to http/json when protocol is auto', async () => {
    const contentTypes: string[] = [];
    const collector = await startMockCollector((req, res) => {
      contentTypes.push(req.contentType);
      if (req.contentType === 'application/x-protobuf') {
        res.writeHead(415);
        res.end();
        return;
      }
      res.writeHead(200);
      res.end('{}');
    });
    cleanups.push(collector.close);

    const sink = createOtelSink({
      serviceName: 'auto-svc',
      environment: 'production',
      endpoint: collector.url,
      protocol: 'auto',
      compression: 'none',
    });

    sink.onSpan?.({
      traceId: '0123456789abcdef0123456789abcdef',
      spanId: '1122334455667788',
      name: 'GET /one',
      kind: 'SERVER',
      startTimeMs: Date.now(),
      durationMs: 3,
      statusCode: 200,
    });
    await sink.flush!();

    sink.onSpan?.({
      traceId: '0123456789abcdef0123456789abcdef',
      spanId: '8877665544332211',
      name: 'GET /two',
      kind: 'SERVER',
      startTimeMs: Date.now(),
      durationMs: 4,
      statusCode: 200,
    });
    await sink.flush!();

    expect(contentTypes).toEqual([
      'application/x-protobuf',
      'application/json',
      'application/json',
    ]);
    expect(sink.stats!().downgradedToJson).toBe(true);
    expect(sink.stats!().codecFallbacks).toBe(1);
    expect(sink.stats!().exportedSpans).toBe(2);
  });

  it('retries 429 Retry-After, refuses retry on 400, bounds blackhole timeout, and tracks drops', async () => {
    let attempts = 0;
    const collector = await startMockCollector((_req, res) => {
      attempts++;
      if (attempts === 1) {
        res.writeHead(429, { 'retry-after': '0' });
        res.end();
        return;
      }
      if (attempts === 2) {
        res.writeHead(200);
        res.end('{}');
        return;
      }
      res.writeHead(400);
      res.end();
    });
    cleanups.push(collector.close);

    const sink = createOtelSink({
      serviceName: 'retry-svc',
      endpoint: collector.url,
      protocol: 'http/json',
      compression: 'none',
      maxQueueSize: 1,
      baseRetryDelayMs: 5,
    });

    sink.onSpan?.({
      traceId: '0123456789abcdef0123456789abcdef',
      spanId: '1122334455667788',
      name: 'GET /ok',
      kind: 'SERVER',
      startTimeMs: Date.now(),
      durationMs: 2,
      statusCode: 200,
    });
    sink.onSpan?.({
      traceId: '0123456789abcdef0123456789abcdef',
      spanId: '9999999999999999',
      name: 'GET /dropped',
      kind: 'SERVER',
      startTimeMs: Date.now(),
      durationMs: 2,
      statusCode: 200,
    });
    await sink.flush!();

    expect(attempts).toBe(2);
    expect(sink.stats!().droppedSpans).toBe(1);
    expect(sink.stats!().exportedSpans).toBe(1);

    sink.onSpan?.({
      traceId: '0123456789abcdef0123456789abcdef',
      spanId: '2222333344445555',
      name: 'GET /bad-req',
      kind: 'SERVER',
      startTimeMs: Date.now(),
      durationMs: 2,
      statusCode: 200,
    });
    await sink.flush!();
    expect(attempts).toBe(3);
    expect(sink.stats!().failedBatches).toBe(1);

    const blackhole = await startMockCollector(() => {
      // Never respond.
    });
    cleanups.push(blackhole.close);

    const blackholeSink = createOtelSink({
      serviceName: 'blackhole-svc',
      endpoint: blackhole.url,
      protocol: 'http/json',
      compression: 'none',
      timeoutMs: 40,
      maxRetries: 0,
    });
    blackholeSink.onSpan?.({
      traceId: '0123456789abcdef0123456789abcdef',
      spanId: '1122334455667788',
      name: 'GET /hang',
      kind: 'SERVER',
      startTimeMs: Date.now(),
      durationMs: 1,
      statusCode: 200,
    });
    await blackholeSink.shutdown!(100);
    expect(blackholeSink.stats().failedBatches).toBe(1);
  });

  it('handles network errors and post-shutdown drops', async () => {
    const errors: unknown[] = [];
    const sink = createOtelSink({
      serviceName: 'net-err-svc',
      endpoint: 'http://127.0.0.1:1',
      protocol: 'http/json',
      compression: 'none',
      maxRetries: 1,
      baseRetryDelayMs: 5,
      fetch: async () => {
        throw new Error('ECONNREFUSED');
      },
      onExportError: (err) => errors.push(err),
    });

    sink.onSpan?.({
      traceId: '0123456789abcdef0123456789abcdef',
      spanId: '1122334455667788',
      name: 'GET /err',
      kind: 'SERVER',
      startTimeMs: Date.now(),
      durationMs: 1,
      statusCode: 500,
      error: true,
    });
    await sink.shutdown!(100);
    sink.onSpan?.({
      traceId: '0123456789abcdef0123456789abcdef',
      spanId: '1122334455667788',
      name: 'GET /after-close',
      kind: 'SERVER',
      startTimeMs: Date.now(),
      durationMs: 1,
      statusCode: 200,
    });

    expect(errors.length).toBeGreaterThanOrEqual(1);
    expect(sink.stats!().failedBatches).toBe(1);
    expect(sink.stats!().droppedSpans).toBe(2);

    const prevEnv = process.env.OTEL_DENO;
    process.env.OTEL_DENO = 'true';
    try {
      expect(isDenoNativeOtelEnabled({ nativeOtelEnvCapable: true })).toBe(true);
    } finally {
      if (prevEnv === undefined) {
        delete process.env.OTEL_DENO;
      } else {
        process.env.OTEL_DENO = prevEnv;
      }
    }

    const seenUrls: string[] = [];
    const customTx = createOtelSink({
      serviceName: 'url-override',
      endpoint: 'http://127.0.0.1:4318/',
      tracesUrl: 'http://127.0.0.1:4318/custom/traces',
      metricsUrl: 'http://127.0.0.1:4318/custom/metrics',
      protocol: 'http/json',
      compression: 'none',
      fetch: async (input) => {
        seenUrls.push(typeof input === 'string' ? input : input instanceof URL ? input.href : input.url);
        return new Response('{}', { status: 200 });
      },
    });
    customTx.onSpan?.({
      traceId: '0123456789abcdef0123456789abcdef',
      spanId: '1122334455667788',
      name: 'GET /custom',
      kind: 'SERVER',
      startTimeMs: Date.now(),
      durationMs: 1,
      statusCode: 200,
    });
    await customTx.flush!();
    const tel = createTelemetry({ serviceName: 'url-override' });
    await customTx.exportMetrics!(tel.snapshot());
    expect(seenUrls).toEqual([
      'http://127.0.0.1:4318/custom/traces',
      'http://127.0.0.1:4318/custom/metrics',
    ]);
  });
});
