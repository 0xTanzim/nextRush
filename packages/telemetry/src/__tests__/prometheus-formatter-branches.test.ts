import { describe, expect, it } from 'vitest';
import { formatPrometheusText } from '../core/formatters';
import type { RouteMetricSnapshot } from '../core/types';

function route(overrides: Partial<RouteMetricSnapshot> & { routePattern: string }): RouteMetricSnapshot {
  return {
    routeId: 1,
    statusClass: '2xx',
    tier: 'free',
    count: 1,
    sumMs: 1,
    maxMs: 1,
    reqBytes: 0,
    resBytes: 0,
    buckets: [1, 0],
    ...overrides,
  };
}

function snapshot(routes: readonly RouteMetricSnapshot[]) {
  return {
    schemaVersion: '1.0' as const,
    service: { name: 'test-service', version: '0.0.0', environment: 'test', clockClamped: false },
    capturedAt: '2026-01-01T00:00:00.000Z',
    uptimeSeconds: 0.5,
    timestampMs: 1000,
    uptimeMs: 500,
    inFlight: 0,
    bucketBoundsMs: [10, Number.POSITIVE_INFINITY],
    routes,
    customMetrics: { counters: {}, gauges: {}, histograms: {} },
    selfTelemetry: {
      droppedSpans: 0,
      errorStormThrottled: 0,
      cardinalityOverflows: 0,
      activeSeries: 0,
      maxSeries: 0,
      activeRoutes: routes.length,
    },
  };
}


type Snapshot = Parameters<typeof formatPrometheusText>[0]['snapshot'];

function rawSnapshot(overrides: Record<string, unknown> = {}): Snapshot {
  return {
    timestampMs: 1000,
    uptimeMs: 500,
    inFlight: 0,
    bucketBoundsMs: [10, Number.POSITIVE_INFINITY],
    routes: [],
    customMetrics: { counters: {}, gauges: {}, histograms: {} },
    selfTelemetry: {
      droppedSpans: 0,
      errorStormThrottled: 0,
      cardinalityOverflows: 0,
      activeSeries: 0,
      maxSeries: 0,
      activeRoutes: 0,
    },
    ...overrides,
  } as unknown as Snapshot;
}

describe('prometheus route ordering', () => {
  it('sorts by route pattern, then status class, then tier, then route id', () => {
    const text = formatPrometheusText({
      snapshot: snapshot([
        route({ routeId: 2, routePattern: '/b' }),
        route({ routeId: 1, routePattern: '/a', statusClass: '5xx' }),
        route({ routeId: 3, routePattern: '/a', tier: 'vip' }),
        route({ routeId: 4, routePattern: '/a' }),
      ]),
    });

    const baseLabels = [
      'route="/a",status_class="2xx",tier="free"',
      'route="/a",status_class="2xx",tier="vip"',
      'route="/a",status_class="5xx",tier="free"',
      'route="/b",status_class="2xx",tier="free"',
    ].map((labels) => text.indexOf(labels));

    expect(baseLabels.every((index) => index >= 0)).toBe(true);
    const sorted = [...baseLabels].sort((a, b) => a - b);
    expect(baseLabels).toEqual(sorted);
  });
});

describe('prometheus label formatting', () => {
  it('sanitizes invalid label keys and escapes label values', () => {
    const text = formatPrometheusText({
      snapshot: {
        ...snapshot([]),
        customMetrics: {
          counters: {
            'requests_total': [
              { labels: { '1bad': 'v', '!!': 'w', ok: 'plain', q: 'a"b\\c' }, value: 1 },
            ],
          },
          gauges: {},
          histograms: {
            'latency_ms': [{ labels: { method: 'GET' }, count: 2, sum: 7, max: 4 }],
          },
        },
      },
    });

    expect(text).toContain('_1bad="v"');
    expect(text).toContain('_="w"');
    expect(text).toContain('ok="plain"');
    expect(text).toContain('q="a\\"b\\\\c"');
    expect(text).toContain('latency_ms_sum{method="GET"} 7');
    expect(text).toContain('latency_ms_count{method="GET"} 2');
  });

  it('omits otel and worker sections that carry no stats', () => {
    const text = formatPrometheusText({ snapshot: snapshot([]) });

    expect(text).not.toContain('nextrush_otel_codec_fallbacks_total');
    expect(text).not.toContain('nextrush_worker_ring_dropped_bytes_total');

    const noCounts = formatPrometheusText({
      snapshot: rawSnapshot({
        selfTelemetry: {
          droppedSpans: 0,
          errorStormThrottled: 0,
          cardinalityOverflows: 0,
          activeSeries: 0,
          maxSeries: 0,
          activeRoutes: 0,
          otelStats: { circuitState: 'closed' },
        },
      }),
    });
    expect(noCounts).not.toContain('nextrush_otel_codec_fallbacks_total');
    expect(noCounts).not.toContain('nextrush_otel_downgraded_to_json_total');
    expect(noCounts).not.toContain('nextrush_otel_failed_batches_total');
  });
});

describe('prometheus exemplars', () => {
  it('attaches an exemplar to the bucket that holds its value', () => {
    const text = formatPrometheusText({
      snapshot: snapshot([route({ routePattern: '/ex' })]),
      options: { openMetrics: true, exemplars: true },
      getExemplars: () => [
        { slotIndex: 0, traceId: 'trace-low', spanId: 'span-low', valueMs: 5, timestampMs: 1234 },
        { slotIndex: 1, traceId: 'trace-high', spanId: 'span-high', valueMs: 50, timestampMs: 5678 },
      ],
    });

    const lines = text.split('\n');
    const low = lines.find((line) => line.includes('trace-low'));
    const high = lines.find((line) => line.includes('trace-high'));

    expect(low).toContain('le="10"');
    expect(low).toContain('} 5.000 1.234');
    expect(high).toContain('le="+Inf"');
    expect(high).toContain('} 50.000 5.678');
    expect(text.endsWith('# EOF\n')).toBe(true);
  });
});

describe('prometheus snapshot edge shapes', () => {
  it('handles an empty label key and a label with an undefined value', () => {
    const text = formatPrometheusText({
      snapshot: rawSnapshot({
        customMetrics: {
          counters: {
            'a_total': [{ labels: { '': 'x', absent: undefined }, value: 3 }],
          },
          gauges: {},
          histograms: {},
        },
      }),
    });

    expect(text).toContain('_="x"');
    expect(text).not.toContain('absent=');
    expect(text).toContain('a_total{_="x"} 3');
  });

  it('skips a custom metric whose series list is missing', () => {
    const text = formatPrometheusText({
      snapshot: rawSnapshot({
        customMetrics: {
          counters: { ghost_total: undefined },
          gauges: { ghost_gauge: undefined },
          histograms: { ghost_hist: undefined },
        },
      }),
    });

    expect(text).toContain('# TYPE ghost_total counter');
    expect(text).not.toContain('ghost_total{');
    expect(text).not.toContain('ghost_gauge{');
    expect(text).not.toContain('ghost_hist_sum');
  });

  it('tolerates a route with fewer buckets than bounds and a hole in the bounds list', () => {
    const text = formatPrometheusText({
      snapshot: rawSnapshot({
        bucketBoundsMs: [10, undefined],
        routes: [
          {
            routeId: 1,
            routePattern: '/short',
            statusClass: '2xx',
            tier: 'free',
            count: 1,
            sumMs: 1,
            maxMs: 1,
            reqBytes: 0,
            resBytes: 0,
            buckets: [],
          },
        ],
      }),
    });

    expect(text).toContain('le="10"} 0');
    expect(text).toContain('le="+Inf"} 1');
    expect(text).toContain('nextrush_http_request_duration_ms_count{route="/short"');
  });

  it('includes exemplars in OpenMetrics mode when the flag is not set explicitly', () => {
    const text = formatPrometheusText({
      snapshot: rawSnapshot({
        routes: [
          {
            routeId: 1,
            routePattern: '/auto',
            statusClass: '2xx',
            tier: 'free',
            count: 1,
            sumMs: 5,
            maxMs: 5,
            reqBytes: 0,
            resBytes: 0,
            buckets: [1, 0],
          },
        ],
      }),
      options: { openMetrics: true },
      getExemplars: () => [
        { slotIndex: 0, traceId: 'auto-trace', spanId: 'auto-span', valueMs: 7, timestampMs: 900 },
      ],
    });

    expect(text).toContain('trace_id="auto-trace"');
    expect(text.endsWith('# EOF\n')).toBe(true);
  });
});
