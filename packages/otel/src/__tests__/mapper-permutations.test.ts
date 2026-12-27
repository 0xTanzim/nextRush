import { describe, expect, it } from 'vitest';
import type { SpanExportRecord, TelemetrySnapshot } from '@nextrush/telemetry';
import {
  createResourceIR,
  mapSpanRecordToIR,
  mapSpansToBatchIR,
  mapTelemetrySnapshotToMetricBatchIR,
} from '../index';

function snapshot(routes: TelemetrySnapshot['routes']): TelemetrySnapshot {
  return {
    schemaVersion: '1.0',
    service: { name: 'svc', version: '1.0.0', environment: 'test', clockClamped: false },
    capturedAt: new Date(1_700_000_000_000).toISOString(),
    uptimeSeconds: 5,
    inFlight: 2,
    bucketBoundsMs: [1, 5, 10],
    routes,
    customMetrics: {
      counters: { 'jobs.done': [{ labels: { queue: 'a' }, value: 4 }] },
      gauges: { 'jobs.pending': [{ labels: {}, value: 1 }] },
      histograms: {
        'jobs.duration': [
          { labels: {}, count: 0, sum: 0, max: 0 },
          { labels: {}, count: 2, sum: 4, max: 3 },
        ],
      },
    },
    selfTelemetry: {
      droppedSpans: 0,
      droppedLogs: 0,
      sinkErrors: 0,
      errorStormThrottled: 0,
      cardinalityOverflows: 0,
      activeSeries: 1,
      maxSeries: 1000,
      activeRoutes: routes.length,
    },
  };
}

function route(overrides: Record<string, unknown>): TelemetrySnapshot['routes'][number] {
  return {
    count: 1,
    sumMs: 2,
    maxMs: 2,
    reqBytes: 0,
    resBytes: 0,
    buckets: [1, 0, 0],
    ...overrides,
  } as unknown as TelemetrySnapshot['routes'][number];
}

function resource() {
  return createResourceIR({ serviceName: 'svc', environment: 'test' });
}

describe('metric mapper permutations', () => {
  it('maps every status class and tier into distinct points', () => {
    const batch = mapTelemetrySnapshotToMetricBatchIR(
      snapshot([
        route({ routeId: 0, routePattern: '/ok', statusClass: '2xx', tier: 'default' }),
        route({ routeId: 1, routePattern: '/moved', statusClass: '3xx', tier: 'default' }),
        route({ routeId: 2, routePattern: '/missing', statusClass: '4xx', tier: 'enterprise' }),
        route({ routeId: 3, routePattern: '/boom', statusClass: '5xx', tier: 'enterprise' }),
        route({ routeId: 4, routePattern: '/weird', statusClass: 'unknown', tier: 'other' }),
      ]),
      resource(),
    );
    const duration = batch.metrics.find((m) => m.name === 'http.server.request.duration');
    expect(duration?.histogramPoints).toHaveLength(5);
    const codes = duration?.histogramPoints?.map(
      (p) => p.attributes.find((a) => a.key === 'http.response.status_code')?.value,
    );
    expect(codes).toEqual([200, 300, 400, 500, 499]);
  });

  it('derives method, scheme and legacy duplicate attributes', () => {
    const batch = mapTelemetrySnapshotToMetricBatchIR(
      snapshot([
        route({
          routeId: 0,
          routePattern: 'POST /orders',
          statusClass: '2xx',
          tier: 'default',
          method: 'post',
          scheme: 'https',
          statusCode: 201,
        }),
      ]),
      resource(),
      { semconvStability: 'http/dup', tierNames: ['default'], serverAddress: 'api', serverPort: 8443 },
    );
    const point = batch.metrics.find((m) => m.name === 'http.server.request.duration')?.histogramPoints?.[0];
    const attrMap = new Map((point?.attributes ?? []).map((a) => [a.key, a.value]));
    expect(attrMap.get('http.request.method')).toBe('POST');
    expect(attrMap.get('url.scheme')).toBe('https');
    expect(attrMap.get('http.response.status_code')).toBe(201);
    expect(attrMap.get('http.method')).toBe('POST');
    expect(attrMap.get('http.status_code')).toBe(201);
    expect(attrMap.get('server.address')).toBe('api');
    expect(attrMap.get('server.port')).toBe(8443);
  });

  it('maps custom counters, gauges and histograms including an empty histogram', () => {
    const batch = mapTelemetrySnapshotToMetricBatchIR(
      snapshot([route({ routeId: 0, routePattern: '/x', statusClass: '2xx', tier: 'default' })]),
      resource(),
      {
        exemplars: [
          { slotIndex: 0, traceId: 'a'.repeat(32), spanId: 'b'.repeat(16), valueMs: 2, timestampMs: 1 },
          { slotIndex: 0, traceId: 'c'.repeat(32), spanId: 'd'.repeat(16), valueMs: 3, timestampMs: 0 },
        ],
      },
    );
    expect(batch.metrics.some((m) => m.name === 'jobs.done' && m.type === 'sum')).toBe(true);
    expect(batch.metrics.some((m) => m.name === 'jobs.pending' && m.type === 'gauge')).toBe(true);
    const custom = batch.metrics.find((m) => m.name === 'jobs.duration');
    const points = custom?.histogramPoints ?? [];
    expect(points).toHaveLength(2);
    expect(points[0]?.max).toBeUndefined();
    expect(points[1]?.max).toBe(3);
    const durationPoints = batch.metrics.find((m) => m.name === 'http.server.request.duration')?.histogramPoints ?? [];
    expect(durationPoints[0]?.exemplars?.length).toBe(2);
  });

  it('maps a zero-count route without a max value', () => {
    const batch = mapTelemetrySnapshotToMetricBatchIR(
      snapshot([route({ routeId: 0, routePattern: '/cold', statusClass: '2xx', tier: 'default', count: 0, maxMs: 0 })]),
      resource(),
    );
    const point = batch.metrics.find((m) => m.name === 'http.server.request.duration')?.histogramPoints?.[0];
    expect(point?.count).toBe(0);
    expect(point?.max).toBeUndefined();
  });
});

describe('span mapper permutations', () => {
  const baseSpan: SpanExportRecord = {
    traceId: 'a'.repeat(32),
    spanId: 'b'.repeat(16),
    name: 'root',
    kind: 'SERVER',
    startTimeMs: 1,
    durationMs: 2,
    statusCode: 200,
    attributes: { 'http.route': '/x' },
  };

  it('keeps optional events, links, trace state and dropped counters', () => {
    const spanned: SpanExportRecord = {
      ...baseSpan,
      parentSpanId: 'c'.repeat(16),
      traceState: 'vendor=1',
      events: [{ name: 'ev', timeMs: 2, attributes: { k: 'v' } }],
      links: [
        { traceId: 'd'.repeat(32), spanId: 'e'.repeat(16), traceState: 'l=1' },
        { traceId: 'f'.repeat(32), spanId: 'g'.repeat(16) },
      ],
      droppedAttributesCount: 1,
      droppedEventsCount: 2,
    };
    const batch = mapSpansToBatchIR([spanned], resource());
    const ir = batch.spans[0]!;
    expect(ir.traceState).toBe('vendor=1');
    expect(ir.events).toHaveLength(1);
    expect(ir.links).toHaveLength(2);
    expect(ir.links?.[0]?.traceState).toBe('l=1');
    expect(ir.droppedAttributesCount).toBe(1);
    expect(ir.droppedEventsCount).toBe(2);
  });

  it('omits optional fields for a minimal span', () => {
    const ir = mapSpanRecordToIR(baseSpan);
    expect(ir.events).toBeUndefined();
    expect(ir.links).toBeUndefined();
    expect(ir.traceState).toBeUndefined();
    expect(ir.droppedAttributesCount).toBeUndefined();
    expect(ir.droppedEventsCount).toBeUndefined();
  });

  it('adds a status code attribute when the span carries one but no explicit attribute', () => {
    const ir = mapSpanRecordToIR({ ...baseSpan, statusCode: 503, error: true });
    const statusAttr = ir.attributes.find((a) => a.key === 'http.response.status_code');
    expect(statusAttr?.value).toBe(503);
    expect(ir.status.code).toBe('ERROR');
  });
});
