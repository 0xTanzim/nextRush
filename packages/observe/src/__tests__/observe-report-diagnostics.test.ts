import { describe, expect, it } from 'vitest';
import type { TelemetrySnapshot, TraceTimelineFrame } from '@nextrush/telemetry';
import { buildAgentReport, buildDoctorReport } from '../observe-report';

function makeSnapshot(overrides: Partial<TelemetrySnapshot> = {}): TelemetrySnapshot {
  return {
    schema: 'nextrush.telemetry.snapshot.v1',
    service: {
      name: 'billing-api',
      environment: 'test',
      clockClamped: false,
    },
    capturedAt: '2026-12-29T00:00:00.000Z',
    inFlight: 0,
    bucketBoundsMs: [10, 50, 100],
    routes: [],
    selfTelemetry: {
      activeRoutes: 0,
      droppedSpans: 0,
      droppedLogs: 0,
      sinkErrors: 0,
      errorStormThrottled: 0,
      cardinalityOverflows: 0,
      maxSeries: 500,
    },
    ...overrides,
  } as TelemetrySnapshot;
}

describe('buildDoctorReport', () => {
  it('reports healthy when no errors or warnings exist and info for clamped clocks', () => {
    const report = buildDoctorReport({
      snap: makeSnapshot({
        service: { name: 'billing-api', environment: 'test', clockClamped: true } as TelemetrySnapshot['service'],
      }),
      clsAvailable: true,
      lastOtelInitError: undefined,
      serviceName: 'billing-api',
      environment: 'test',
    });

    expect(report.status).toBe('healthy');
    expect(report.checks.map((c) => c.id)).toEqual(['NR_TEL_CLOCK_CLAMPED']);
    expect(report.checks[0]?.severity).toBe('info');
  });

  it('reports degraded when CLS is unavailable, telemetry is dropped, or cardinality overflows', () => {
    const report = buildDoctorReport({
      snap: makeSnapshot({
        selfTelemetry: {
          activeRoutes: 2,
          droppedSpans: 3,
          droppedLogs: undefined,
          sinkErrors: 0,
          errorStormThrottled: 0,
          cardinalityOverflows: 1,
          maxSeries: 100,
        } as unknown as TelemetrySnapshot['selfTelemetry'],
      }),
      clsAvailable: false,
      lastOtelInitError: undefined,
      serviceName: 'billing-api',
      environment: 'production',
    });

    expect(report.status).toBe('degraded');
    expect(report.checks.map((c) => c.id)).toEqual([
      'NR_TEL_CLS_UNAVAILABLE',
      'NR_TEL_DROPPED_TELEMETRY',
      'NR_TEL_CARDINALITY_OVERFLOW',
    ]);
  });

  it('reports unhealthy for OTEL init errors and open circuit breakers', () => {
    const withLastError = buildDoctorReport({
      snap: makeSnapshot({
        selfTelemetry: {
          activeRoutes: 1,
          droppedSpans: 0,
          droppedLogs: 2,
          sinkErrors: 1,
          errorStormThrottled: 0,
          cardinalityOverflows: 0,
          maxSeries: 100,
          otelStats: { circuitState: 'open', lastError: 'ECONNREFUSED' },
        } as unknown as TelemetrySnapshot['selfTelemetry'],
      }),
      clsAvailable: true,
      lastOtelInitError: 'module not found',
      serviceName: 'billing-api',
      environment: 'production',
    });

    expect(withLastError.status).toBe('unhealthy');
    expect(withLastError.checks.map((c) => c.id)).toEqual([
      'NR_TEL_OTEL_INIT_FAILED',
      'NR_TEL_OTEL_CIRCUIT_OPEN',
      'NR_TEL_DROPPED_TELEMETRY',
    ]);
    expect(withLastError.checks[1]?.message).toContain('ECONNREFUSED');

    const withoutLastError = buildDoctorReport({
      snap: makeSnapshot({
        selfTelemetry: {
          activeRoutes: 1,
          droppedSpans: 0,
          droppedLogs: 0,
          sinkErrors: 0,
          errorStormThrottled: 0,
          cardinalityOverflows: 0,
          maxSeries: 100,
          otelStats: { circuitState: 'open' },
        } as unknown as TelemetrySnapshot['selfTelemetry'],
      }),
      clsAvailable: true,
      lastOtelInitError: undefined,
      serviceName: 'billing-api',
      environment: 'production',
    });

    expect(withoutLastError.status).toBe('unhealthy');
    expect(withoutLastError.checks[0]?.message).toContain('collector unreachable');
  });
});

describe('buildAgentReport', () => {
  it('computes causal breakdown, GenAI stream metrics, hints, quantiles, and grouped error fallbacks', () => {
    const trace: TraceTimelineFrame = {
      traceId: 'trace-1',
      rootSpanName: 'GET /chat',
      startedAtMs: 0,
      durationMs: 120,
      spans: [
        {
          spanId: 's1',
          name: 'middleware:auth',
          kind: 'INTERNAL',
          durationMs: 5,
          attributes: {
            'nextrush.diag.n_plus_one': true,
            'nextrush.diag.self_time_ms': 3.5,
          },
        },
        {
          spanId: 's2',
          name: 'db.select',
          kind: 'INTERNAL',
          durationMs: 25,
          attributes: {
            'db.system': 'postgres',
            'nextrush.diag.n_plus_one': true,
          },
        },
        {
          spanId: 's3',
          name: 'upstream.call',
          kind: 'CLIENT',
          durationMs: 40,
          statusCode: 499,
          attributes: {
            'nextrush.stream.ttft_ms': 18,
            'nextrush.stream.tokens': 42,
          },
        },
        {
          spanId: 's4',
          name: 'handler.boom',
          kind: 'SERVER',
          durationMs: 10,
          error: true,
          attributes: {
            'nextrush.error.fingerprint': 'fp-1',
          },
          events: [
            { name: 'info', timeUnixNano: '0' },
            {
              name: 'exception',
              timeUnixNano: '1',
              attributes: {
                'exception.type': 'TypeError',
                'exception.message': 'cannot read property',
              },
            },
            {
              name: 'exception',
              timeUnixNano: '2',
              attributes: {},
            },
          ],
        },
        {
          spanId: 's5',
          name: 'handler.boom',
          kind: 'SERVER',
          durationMs: 12,
          error: true,
          attributes: {
            'nextrush.error.fingerprint': 'fp-1',
          },
        },
      ],
    } as unknown as TraceTimelineFrame;

    const snap = makeSnapshot({
      routes: [
        { routePattern: '/empty', statusClass: '2xx', count: 0, buckets: [0, 0, 0, 0], maxMs: 0 },
        { routePattern: '/slow', statusClass: '2xx', count: 5, buckets: [0, 0, 0, 0], maxMs: 250 },
        { routePattern: '/fast', statusClass: '2xx', count: 5, buckets: [4, 1, 0, 0], maxMs: 300 },
      ] as unknown as TelemetrySnapshot['routes'],
      selfTelemetry: {
        activeRoutes: 3,
        droppedSpans: 2,
        droppedLogs: undefined,
        sinkErrors: undefined,
        errorStormThrottled: 0,
        cardinalityOverflows: 1,
        maxSeries: 50,
      } as unknown as TelemetrySnapshot['selfTelemetry'],
    });

    const report = buildAgentReport({
      limitOrOptions: 10,
      snap,
      getRecentTraces: () => [trace],
      clsAvailable: false,
      hasOtlpTarget: true,
      lastOtelInitError: 'init failed',
    });

    expect(report.topRoutes[0]?.routePattern).toBe('/fast');
    expect(report.topRoutes[1]?.routePattern).toBe('/slow');
    expect(report.topRoutes[1]?.p99Ms).toBe(250);
    expect(report.topRoutes[2]?.p50Ms).toBe(0);

    expect(report.causalBreakdown).toEqual({
      selfMs: 3.5,
      dbMs: 25,
      httpMs: 40,
      middlewareMs: 5,
    });
    expect(report.genAi).toEqual({
      ttftP50Ms: 18,
      ttftP99Ms: 18,
      streamAbortCount: 1,
      totalStreamTokens: 42,
    });
    expect(report.subsystemHealth).toEqual({
      clsAvailable: false,
      otelCircuitState: 'closed',
      lastOtelInitError: 'init failed',
    });
    expect(report.hints).toHaveLength(3);
    expect(report.errors).toHaveLength(1);
    expect(report.errors[0]?.count).toBe(2);
    expect(report.errors[0]?.route).toBe('GET /chat');
    expect(report.errors[0]?.rootCauseChain).toEqual([
      'TypeError: cannot read property',
      'Error: ',
    ]);
    expect(report.errors[0]?.repro).toBe('GET GET /chat');
    expect(report.errors[0]?.code).toBeUndefined();
  });

  it('trims recentTraces to 5 before dropping them completely when enforcing maxBytes', () => {
    const traces: TraceTimelineFrame[] = Array.from({ length: 10 }, (_, i) => ({
      traceId: `trace-${String(i)}`,
      rootSpanName: `GET /item/${String(i)}`,
      startedAtMs: i,
      durationMs: 10,
      spans: [{ spanId: `s-${String(i)}`, name: 'handler', kind: 'SERVER', durationMs: 10, attributes: { pad: 'x'.repeat(120) } }],
    })) as unknown as TraceTimelineFrame[];

    const report = buildAgentReport({
      limitOrOptions: { limit: 10, maxBytes: 2400 },
      snap: makeSnapshot(),
      getRecentTraces: () => traces,
      clsAvailable: true,
      hasOtlpTarget: false,
      lastOtelInitError: undefined,
    });

    expect(report.recentTraces).toHaveLength(5);
    expect(report.subsystemHealth.otelCircuitState).toBe('disabled');
  });
});
