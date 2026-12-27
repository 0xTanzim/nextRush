import { createTelemetry } from '@nextrush/telemetry';
import { describe, expect, it } from 'vitest';
import {
  createOtelSink,
  mapTelemetrySnapshotToMetricBatchIR,
  createResourceIR,
  otlpJsonCodec,
} from '../index';

describe('M3 Adversarial: OTLP Histogram Math, Custom Histograms, Timer Flush & RangeError Safety', () => {
  it('maps non-cumulative HistogramBank buckets accurately with finite explicitBounds and exports custom histograms', () => {
    const tel = createTelemetry({ serviceName: 'm3-hist', sampling: { ratio: 1 } });
    const customHist = tel.histogram('db.query.ms', { unit: 'ms', description: 'DB query latency' });
    customHist.observe(42, { db: 'pg' });
    customHist.observe(120, { db: 'pg' });

    const obs = tel.observer;
    const mockCtx = { headers: {}, params: {}, get: () => undefined, set: () => {} } as never;
    // Record two requests in two distinct latency buckets
    const t1 = obs.onRequestStart(mockCtx, 1_000_000);
    obs.onRouteMatched?.(t1, 2, '/a', 0);
    obs.onRequestEnd(t1, 200, 0, 10, false);

    const t2 = obs.onRequestStart(mockCtx, 1_000_000);
    obs.onRouteMatched?.(t2, 2, '/a', 0);
    obs.onRequestEnd(t2, 200, 0, 10, false);

    const snap = tel.snapshot();
    // Inject synthetic non-cumulative bucket counts [0, 1, 1, 0..., 2] (count=2, buckets 1 & 2 each = 1)
    const fakeSnap = {
      ...snap,
      routes: [
        {
          ...snap.routes[0]!,
          count: 3,
          buckets: [0, 1, 1, ...new Array(20).fill(0), 3],
        },
      ],
    };

    const batch = mapTelemetrySnapshotToMetricBatchIR(fakeSnap, createResourceIR({ serviceName: 'm3-hist' }));
    const duration = batch.metrics.find((m) => m.name === 'http.server.request.duration')!;
    const pt = duration.histogramPoints![0]!;
    expect(pt.explicitBounds.every((b) => Number.isFinite(b))).toBe(true);
    expect(pt.bucketCounts.length).toBe(pt.explicitBounds.length + 1);
    const bucketSum = pt.bucketCounts.reduce((a, b) => a + b, 0);
    expect(bucketSum).toBe(3);
    expect(pt.bucketCounts[1]).toBe(1);
    expect(pt.bucketCounts[2]).toBe(1);
    expect(pt.bucketCounts[pt.bucketCounts.length - 1]).toBe(1);

    const customExported = batch.metrics.find((m) => m.name === 'db.query.ms');
    expect(customExported).toBeDefined();
    expect(customExported?.type).toBe('histogram');

    // Verify JSON encoding produces zero null entries in explicitBounds
    const jsonEncoded = otlpJsonCodec.encodeMetrics(batch);
    const parsed = JSON.parse(new TextDecoder().decode(jsonEncoded.bytes));
    const jsonBounds = parsed.resourceMetrics[0].scopeMetrics[0].metrics[0].histogram.dataPoints[0].explicitBounds;
    expect(jsonBounds.every((x: unknown) => typeof x === 'number' && Number.isFinite(x))).toBe(true);
    jsonEncoded.release();
  });

  it('automatically drains spanQueue on batch threshold / periodic interval without requiring manual flush', async () => {
    let sentBatches = 0;
    let sentSpans = 0;
    const sink = createOtelSink({
      serviceName: 'm3-autoflush',
      endpoint: 'http://127.0.0.1:4318',
      protocol: 'http/json',
      compression: 'none',
      maxBatchSize: 10,
      flushIntervalMs: 30,
      fetch: async (_url, init) => {
        sentBatches++;
        const parsed = JSON.parse(new TextDecoder().decode(init?.body as Uint8Array)) as {
          resourceSpans: { scopeSpans: { spans: unknown[] }[] }[];
        };
        sentSpans += parsed.resourceSpans[0]!.scopeSpans[0]!.spans.length;
        return new Response('{}', { status: 200 });
      },
    });

    for (let i = 0; i < 25; i++) {
      sink.onSpan?.({
        traceId: '0123456789abcdef0123456789abcdef',
        spanId: i.toString(16).padStart(16, '0'),
        name: '/auto',
        kind: 'SERVER',
        startTimeMs: 1000 + i,
        durationMs: 1,
        statusCode: 200,
      });
    }

    await new Promise((r) => setTimeout(r, 80));
    expect(sentBatches).toBeGreaterThanOrEqual(2);
    expect(sentSpans).toBe(25);
    expect(sink.stats!().droppedSpans).toBe(0);
    await sink.shutdown!(200);
  });

  it('catches RangeError in encodeFn without aborting shutdown or losing failedBatches accounting', async () => {
    let closedCalled = false;
    const sink = createOtelSink({
      serviceName: 'm3-range-err',
      endpoint: 'http://127.0.0.1:4318',
      maxRetries: 0,
      flushIntervalMs: 0,
      codec: {
        id: 'fail-codec',
        contentType: 'application/x-protobuf',
        schemaUrl: 'https://opentelemetry.io/schemas/1.31.0',
        encodeTraces() {
          throw new RangeError('Exceeds 4 MiB slab');
        },
        encodeMetrics() {
          throw new RangeError('Exceeds 4 MiB slab');
        },
      },
      transport: {
        id: 'mock',
        async send() {
          return { status: 200 };
        },
        async close() {
          closedCalled = true;
        },
      },
    });

    sink.onSpan?.({
      traceId: '0123456789abcdef0123456789abcdef',
      spanId: '1122334455667788',
      name: '/huge',
      kind: 'SERVER',
      startTimeMs: 1000,
      durationMs: 1,
      statusCode: 200,
    });

    await expect(sink.shutdown!(200)).resolves.toBeUndefined();
    expect(closedCalled).toBe(true);
    expect(sink.stats!().failedBatches).toBe(1);
    expect(sink.stats!().droppedSpans).toBe(1);
  });
});
