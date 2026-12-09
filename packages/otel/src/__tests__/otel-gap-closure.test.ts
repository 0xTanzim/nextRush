import http from 'node:http';
import { gunzipSync } from 'node:zlib';
import { describe, expect, it } from 'vitest';
import {
  createOtelSink,
  createResourceIR,
  mapLogRecordsToBatchIR,
  mapSpanRecordToIR,
  otlpJsonCodec,
  otlpProtobufCodec,
} from '../index';

describe('RFC-056 v3.1 Gap-Closure (@nextrush/otel)', () => {
  it('encodes SpanLink (field 14), SERVER 4xx -> UNSET vs CLIENT 4xx -> ERROR, and resource identity fields', () => {
    const resource = createResourceIR({
      serviceName: 'billing-api',
      serviceNamespace: 'payments',
      serviceVersion: '2.1.0',
      serviceInstanceId: 'pod-01',
      commitSha: 'abc1234',
      environment: 'staging',
    });

    const attrKeys = new Set(resource.attributes.map((a) => a.key));
    expect(attrKeys.has('service.namespace')).toBe(true);
    expect(attrKeys.has('service.instance.id')).toBe(true);
    expect(attrKeys.has('vcs.commit.sha')).toBe(true);
    const sdkLang = resource.attributes.find((a) => a.key === 'telemetry.sdk.language');
    expect(sdkLang?.value).toBe('nodejs');

    const server404 = mapSpanRecordToIR({
      traceId: '11111111111111111111111111111111',
      spanId: '2222222222222222',
      name: 'GET /missing',
      kind: 'SERVER',
      startTimeMs: 1_700_000_000_000,
      durationMs: 2,
      statusCode: 404,
      error: false,
      links: [
        {
          traceId: 'aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa',
          spanId: 'bbbbbbbbbbbbbbbb',
          traceState: 'rojo=00f067aa0ba902b7',
          attributes: { 'link.reason': 'batch' },
        },
      ],
    });
    expect(server404.status.code).toBe('UNSET');
    expect(server404.links?.length).toBe(1);

    const client404 = mapSpanRecordToIR({
      traceId: '11111111111111111111111111111111',
      spanId: '3333333333333333',
      name: 'HTTP GET',
      kind: 'CLIENT',
      startTimeMs: 1_700_000_000_000,
      durationMs: 5,
      statusCode: 404,
      error: true,
    });
    expect(client404.status.code).toBe('ERROR');

    const batch = {
      resource,
      scope: { name: 'nextrush', version: '1.0.0' },
      spans: [server404, client404],
    };

    const jsonEncoded = otlpJsonCodec.encodeTraces(batch);
    const parsed = JSON.parse(new TextDecoder().decode(jsonEncoded.bytes)) as {
      resourceSpans: Array<{
        scopeSpans: Array<{
          spans: Array<{
            links?: Array<{ traceId: string; spanId: string }>;
            status: { code: number };
          }>;
        }>;
      }>;
    };
    const jsonSpans = parsed.resourceSpans[0]!.scopeSpans[0]!.spans;
    expect(jsonSpans[0]!.status.code).toBe(0);
    expect(jsonSpans[0]!.links?.[0]?.traceId).toBe('aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa');
    expect(jsonSpans[1]!.status.code).toBe(2);

    const pbEncoded = otlpProtobufCodec.encodeTraces(batch);
    expect(pbEncoded.bytes.byteLength).toBeGreaterThan(20);
    const linkTraceBytes = Buffer.from('aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa', 'hex');
    expect(Buffer.from(pbEncoded.bytes).includes(linkTraceBytes)).toBe(true);
  });

  it('delivers /v1/logs via OTLP HTTP sink to a real collector', async () => {
    const receivedPaths: string[] = [];
    const receivedBodies: Buffer[] = [];

    const server = http.createServer((req, res) => {
      const chunks: Buffer[] = [];
      req.on('data', (c: Buffer) => chunks.push(c));
      req.on('end', () => {
        receivedPaths.push(req.url ?? '');
        receivedBodies.push(Buffer.concat(chunks));
        res.statusCode = 200;
        res.end('{}');
      });
    });

    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    const addr = server.address();
    const port = typeof addr === 'object' && addr ? addr.port : 0;

    try {
      const sink = createOtelSink({
        serviceName: 'logs-e2e',
        logsUrl: `http://127.0.0.1:${String(port)}/v1/logs`,
        protocol: 'http/json',
        compression: 'none',
      });

      const logBatch = mapLogRecordsToBatchIR(
        [
          {
            timeMs: Date.now(),
            severityNumber: 9,
            severityText: 'INFO',
            body: 'hello-otlp-log',
            traceId: '11111111111111111111111111111111',
            spanId: '2222222222222222',
            traceFlags: 1,
          },
        ],
        createResourceIR({ serviceName: 'logs-e2e' }),
      );
      expect(logBatch.logs.length).toBe(1);

      sink.onLog({
        timeMs: Date.now(),
        severityNumber: 9,
        severityText: 'INFO',
        body: 'hello-otlp-log',
        traceId: '11111111111111111111111111111111',
        spanId: '2222222222222222',
        traceFlags: 1,
      });

      await sink.flush(2000);
      await sink.shutdown(2000);

      expect(receivedPaths).toContain('/v1/logs');
      const payload = JSON.parse(receivedBodies[0]!.toString('utf8')) as {
        resourceLogs: Array<{ scopeLogs: Array<{ logRecords: Array<{ body: { stringValue: string } }> }> }>;
      };
      expect(payload.resourceLogs[0]!.scopeLogs[0]!.logRecords[0]!.body.stringValue).toBe('hello-otlp-log');
    } finally {
      await new Promise<void>((resolve) => server.close(() => resolve()));
    }
  });

  it('coalesces concurrent flush() calls without duplicating batches and counts droppedSpans/droppedLogs on collector failure', async () => {
    let traceRequests = 0;
    let exportedSpanCount = 0;
    const server = http.createServer((req, res) => {
      const chunks: Buffer[] = [];
      req.on('data', (c: Buffer) => chunks.push(c));
      req.on('end', () => {
        setTimeout(() => {
          traceRequests += 1;
          const payload = JSON.parse(Buffer.concat(chunks).toString('utf8')) as {
            resourceSpans: Array<{ scopeSpans: Array<{ spans: unknown[] }> }>;
          };
          exportedSpanCount += payload.resourceSpans[0]!.scopeSpans[0]!.spans.length;
          res.statusCode = 200;
          res.end('{}');
        }, 20);
      });
    });

    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    const addr = server.address();
    const port = typeof addr === 'object' && addr ? addr.port : 0;

    try {
      const sink = createOtelSink({
        serviceName: 'coalesce-test',
        tracesUrl: `http://127.0.0.1:${String(port)}/v1/traces`,
        protocol: 'http/json',
        compression: 'none',
        maxBatchSize: 2,
      });

      for (let i = 0; i < 4; i++) {
        sink.onSpan?.({
          traceId: '11111111111111111111111111111111',
          spanId: `000000000000000${String(i + 1)}`,
          name: `span-${String(i)}`,
          kind: 'SERVER',
          startTimeMs: Date.now(),
          durationMs: 1,
          statusCode: 200,
        });
      }

      await Promise.all([sink.flush(2000), sink.flush(2000), sink.flush(2000)]);
      expect(exportedSpanCount).toBe(4);
      expect(traceRequests).toBe(2);
      await sink.shutdown(2000);
    } finally {
      await new Promise<void>((resolve) => server.close(() => resolve()));
    }

    const failingSink = createOtelSink({
      serviceName: 'drop-count-test',
      endpoint: 'http://127.0.0.1:1',
      protocol: 'http/json',
      compression: 'none',
      maxRetries: 0,
      timeoutMs: 200,
    });
    failingSink.onSpan?.({
      traceId: '11111111111111111111111111111111',
      spanId: '2222222222222222',
      name: 'lost-span',
      kind: 'SERVER',
      startTimeMs: Date.now(),
      durationMs: 1,
      statusCode: 500,
    });
    failingSink.onLog?.({
      timeMs: Date.now(),
      severityNumber: 17,
      severityText: 'ERROR',
      body: 'lost-log',
    });
    await failingSink.flush(1000);
    const stats = failingSink.stats();
    expect(stats.droppedSpans).toBe(1);
    expect(stats.droppedLogs).toBe(1);
    await failingSink.shutdown(500);
  });

  it('awaits lazy @nextrush/otel load inside TELEMETRY_FLUSH_KEY so cold-start Edge/Serverless requests do not drop spans', async () => {
    const { observe } = await import('../../../telemetry/src/index');
    const { createApp } = await import('../../../core/src/index.js');
    const { createRouter } = await import('../../../router/src/index.js');

    let deliveredSpans = 0;
    const server = http.createServer((req, res) => {
      const chunks: Buffer[] = [];
      req.on('data', (c: Buffer) => chunks.push(c));
      req.on('end', () => {
        if (req.url === '/v1/traces') {
          const raw = Buffer.concat(chunks);
          const body = req.headers['content-encoding'] === 'gzip' ? gunzipSync(raw) : raw;
          const payload = JSON.parse(body.toString('utf8')) as {
            resourceSpans: Array<{ scopeSpans: Array<{ spans: unknown[] }> }>;
          };
          deliveredSpans += payload.resourceSpans[0]!.scopeSpans[0]!.spans.length;
        }
        res.statusCode = 200;
        res.end('{}');
      });
    });

    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    const addr = server.address();
    const port = typeof addr === 'object' && addr ? addr.port : 0;

    try {
      const obs = observe({
        service: 'cold-edge-race',
        sample: 1,
        endpoints: false,
        protocol: 'http/json',
        exportTo: `http://127.0.0.1:${String(port)}`,
      });
      const app = createApp({ router: createRouter(), telemetry: obs.telemetry });
      app.get('/cold', () => ({ ok: true }));
      await app.ready();

      const res = await app.fetch(new Request('http://localhost/cold'));
      expect(res.status).toBe(200);

      const flushKey = Symbol.for('nr.telemetryFlush');
      const flushFn = (obs.observer as unknown as Record<symbol, () => Promise<unknown>>)[flushKey];
      await flushFn();

      expect(deliveredSpans).toBeGreaterThanOrEqual(1);
      await app.close();
    } finally {
      await new Promise<void>((resolve) => server.close(() => resolve()));
    }
  });
});
