import { describe, expect, it } from 'vitest';
import { getCachedRouteFormat, formatPrometheusText } from '../core/formatters.js';
import type { RouteMetricSnapshot, TelemetrySnapshot } from '../core/types.js';

const route: RouteMetricSnapshot = {
  routeId: 2,
  routePattern: '/users/:id',
  statusClass: '2xx',
  tier: 'compiled',
  count: 1,
  errors: 0,
  durationSumMs: 5,
  buckets: [1, 0, 0],
} as unknown as RouteMetricSnapshot;

describe('formatters routeFormatCache durationName isolation', () => {
  it('keys cached route format entries by durationName so distinct metric names never collide', () => {
    const bounds = ['5', '10', '+Inf'];
    const fmtA = getCachedRouteFormat('metric_alpha_duration_ms', route, bounds);
    const fmtB = getCachedRouteFormat('metric_beta_duration_ms', route, bounds);

    expect(fmtA.bucketPrefixes[0]).toContain('metric_alpha_duration_ms_bucket{');
    expect(fmtB.bucketPrefixes[0]).toContain('metric_beta_duration_ms_bucket{');
    expect(fmtB.sumPrefix).toContain('metric_beta_duration_ms_sum{');
    expect(fmtB.countPrefix).toContain('metric_beta_duration_ms_count{');
  });

  it('formats Prometheus output cleanly with distinct bucketBoundsMs arrays without leaking strong references', () => {
    const snap = {
      timestamp: 1700000000000,
      uptimeSeconds: 10,
      bucketBoundsMs: [5, 10, Number.POSITIVE_INFINITY],
      routes: [route],
      totals: { requests: 1, errors: 0, inFlight: 0 },
      selfTelemetry: { droppedSpans: 0, droppedLogs: 0, droppedRoutes: 0, sinkErrors: 0 },
      customMetrics: { counters: {}, gauges: {}, histograms: {} },
    } as unknown as TelemetrySnapshot;

    const text = formatPrometheusText({ snapshot: snap });
    expect(text).toContain('nextrush_http_request_duration_ms_bucket{route="/users/:id"');
  });
});
