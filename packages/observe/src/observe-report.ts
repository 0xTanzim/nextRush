import type {
  DoctorCheck,
  DoctorReport as BaseDoctorReport,
  ReplayabilityLevel,
  ReproStub,
} from '@nextrush/types';
import type { TelemetrySnapshot, TraceTimelineFrame } from '@nextrush/telemetry';
import { isEphemeralIsolate } from './observe-lifecycle';

export type { DoctorCheck };

export interface DoctorReport extends BaseDoctorReport {
  readonly service: string;
  readonly runtime: 'ephemeral' | 'long-lived';
}

export interface AgentReportOptions {
  readonly limit?: number;
  readonly maxBytes?: number;
  readonly topRoutes?: number;
  readonly includeSpans?: boolean;
}

export interface AgentReportRouteSummary {
  readonly routePattern: string;
  readonly statusClass: string;
  readonly count: number;
  readonly p50Ms: number;
  readonly p95Ms: number;
  readonly p99Ms: number;
  readonly p999Ms: number;
  readonly maxMs: number;
}

export interface AgentReportErrorGroup {
  readonly fingerprint: string;
  readonly operatorFingerprint?: string;
  readonly count: number;
  readonly route: string;
  readonly rootCauseChain: readonly string[];
  readonly sampleTraceId: string;
  readonly code?: string;
  readonly fix?: string;
  readonly docs?: string;
  readonly retryable?: boolean;
  readonly repro?: string;
  readonly reproStub?: ReproStub;
}

export interface AgentReport {
  readonly schema: 'nextrush.agent-report.v2';
  readonly service: TelemetrySnapshot['service'];
  readonly capturedAt: string;
  readonly summary: {
    readonly inFlight: number;
    readonly activeRoutes: number;
    readonly droppedSpans: number;
    readonly droppedLogs: number;
    readonly sinkErrors: number;
    readonly errorStormThrottled: number;
    readonly cardinalityOverflows: number;
  };
  readonly topRoutes: readonly AgentReportRouteSummary[];
  readonly routes: TelemetrySnapshot['routes'];
  readonly errors: readonly AgentReportErrorGroup[];
  readonly causalBreakdown: {
    readonly selfMs: number;
    readonly dbMs: number;
    readonly httpMs: number;
    readonly middlewareMs: number;
  };
  readonly genAi: {
    readonly ttftP50Ms: number;
    readonly ttftP99Ms: number;
    readonly streamAbortCount: number;
    readonly totalStreamTokens: number;
  };
  readonly subsystemHealth: {
    readonly clsAvailable: boolean;
    readonly otelCircuitState: string;
    readonly lastOtelInitError?: string;
  };
  readonly recentTraces: readonly TraceTimelineFrame[];
  readonly hints: readonly string[];
}

const REPORT_ENCODER = new TextEncoder();

export interface BuildDoctorReportInput {
  readonly snap: TelemetrySnapshot;
  readonly clsAvailable: boolean;
  readonly lastOtelInitError: string | undefined;
  readonly serviceName: string;
  readonly environment: string;
}

export function buildDoctorReport(input: BuildDoctorReportInput): DoctorReport {
  const { snap, clsAvailable, lastOtelInitError, serviceName, environment } = input;
  const checks: DoctorCheck[] = [];
  if (!clsAvailable) {
    checks.push({
      id: 'NR_TEL_CLS_UNAVAILABLE',
      code: 'CLS_UNAVAILABLE',
      severity: 'warning',
      target: '@nextrush/cls',
      message: 'Ambient async context propagation (AsyncLocalStorage) is not active in this runtime.',
      fix: 'Pass explicit `ctx` to observe.trace(..., { ctx }) or enable nodejs_compat on Workers.',
      retryable: false,
    });
  }
  if (lastOtelInitError !== undefined) {
    checks.push({
      id: 'NR_TEL_OTEL_INIT_FAILED',
      code: 'OTEL_INIT_FAILED',
      severity: 'error',
      target: '@nextrush/otel',
      message: `OTLP exporter initialization failed: ${lastOtelInitError}`,
      fix: 'Install `@nextrush/otel` (`pnpm add @nextrush/otel`) and verify OTLP endpoint configuration.',
      retryable: true,
    });
  }
  if (snap.selfTelemetry.otelStats?.circuitState === 'open') {
    checks.push({
      id: 'NR_TEL_OTEL_CIRCUIT_OPEN',
      code: 'OTEL_CIRCUIT_OPEN',
      severity: 'error',
      target: 'otel-sink',
      message: `OTLP exporter circuit breaker is open (${snap.selfTelemetry.otelStats.lastError ?? 'collector unreachable'}).`,
      fix: 'Verify collector availability and network connectivity; circuit will half-open automatically.',
      retryable: true,
    });
  }
  if (snap.selfTelemetry.droppedSpans > 0 || (snap.selfTelemetry.droppedLogs ?? 0) > 0) {
    checks.push({
      id: 'NR_TEL_DROPPED_TELEMETRY',
      code: 'DROPPED_TELEMETRY',
      severity: 'warning',
      target: 'telemetry-sinks',
      message: `Dropped ${String(snap.selfTelemetry.droppedSpans)} spans and ${String(snap.selfTelemetry.droppedLogs ?? 0)} logs.`,
      fix: 'Increase maxSpansPerTrace or inspect failing sinks.',
      retryable: false,
    });
  }
  if (snap.selfTelemetry.cardinalityOverflows > 0) {
    checks.push({
      id: 'NR_TEL_CARDINALITY_OVERFLOW',
      code: 'CARDINALITY_OVERFLOW',
      severity: 'warning',
      target: 'cardinality-guard',
      message: `Cardinality series cap (${String(snap.selfTelemetry.maxSeries)}) reached.`,
      fix: 'Avoid unbounded IDs in custom metric labels.',
      retryable: false,
    });
  }
  if (snap.service.clockClamped) {
    checks.push({
      id: 'NR_TEL_CLOCK_CLAMPED',
      code: 'CLOCK_CLAMPED',
      severity: 'info',
      target: 'performance.now',
      message: 'High-resolution monotonic clock appears clamped or coarse.',
      fix: 'Sub-millisecond durations may quantize to 0ms in this isolate.',
      retryable: false,
    });
  }
  const hasErrors = checks.some((c) => c.severity === 'error');
  const hasWarnings = checks.some((c) => c.severity === 'warning');
  return {
    schema: 'nextrush.doctor.v1',
    status: hasErrors ? 'unhealthy' : hasWarnings ? 'degraded' : 'healthy',
    service: serviceName,
    environment,
    runtime: isEphemeralIsolate() ? 'ephemeral' : 'long-lived',
    checks,
  };
}

function estimateQuantile(
  bounds: readonly number[],
  buckets: readonly number[],
  count: number,
  maxMs: number,
  q: number,
): number {
  if (count <= 0) return 0;
  const target = count * q;
  let cum = 0;
  for (let i = 0; i < buckets.length; i++) {
    cum += buckets[i] ?? 0;
    if (cum >= target) {
      return i < bounds.length ? (bounds[i] ?? maxMs) : maxMs;
    }
  }
  return maxMs;
}

export interface BuildAgentReportInput {
  readonly limitOrOptions: number | AgentReportOptions;
  readonly snap: TelemetrySnapshot;
  readonly getRecentTraces: (limit: number) => readonly TraceTimelineFrame[];
  readonly clsAvailable: boolean;
  readonly hasOtlpTarget: boolean;
  readonly lastOtelInitError: string | undefined;
}

export function buildAgentReport(input: BuildAgentReportInput): AgentReport {
  const { limitOrOptions, snap, getRecentTraces, clsAvailable, hasOtlpTarget, lastOtelInitError } =
    input;
  const reportOpts: AgentReportOptions =
    typeof limitOrOptions === 'number' ? { limit: limitOrOptions } : limitOrOptions;
  const traceLimit = Math.max(0, Math.min(200, reportOpts.limit ?? 20));
  const maxBytes = Math.max(512, reportOpts.maxBytes ?? 16_384);
  const topRouteCount = Math.max(1, Math.min(100, reportOpts.topRoutes ?? 10));
  const includeSpans = reportOpts.includeSpans !== false;

  const recentTraces = includeSpans ? getRecentTraces(traceLimit) : [];
  const hints: string[] = [];
  if (snap.selfTelemetry.droppedSpans > 0) {
    hints.push(`Dropped ${String(snap.selfTelemetry.droppedSpans)} spans; check maxSpansPerTrace or sink throughput.`);
  }
  if (snap.selfTelemetry.cardinalityOverflows > 0) {
    hints.push(`Cardinality cap reached (${String(snap.selfTelemetry.maxSeries)}); avoid user/order IDs in metric labels.`);
  }

  const bounds = snap.bucketBoundsMs;
  const topRoutes: AgentReportRouteSummary[] = [...snap.routes]
    .sort((a, b) => b.count - a.count || b.maxMs - a.maxMs)
    .slice(0, topRouteCount)
    .map((r) => ({
      routePattern: r.routePattern,
      statusClass: r.statusClass,
      count: r.count,
      p50Ms: estimateQuantile(bounds, r.buckets, r.count, r.maxMs, 0.5),
      p95Ms: estimateQuantile(bounds, r.buckets, r.count, r.maxMs, 0.95),
      p99Ms: estimateQuantile(bounds, r.buckets, r.count, r.maxMs, 0.99),
      p999Ms: estimateQuantile(bounds, r.buckets, r.count, r.maxMs, 0.999),
      maxMs: r.maxMs,
    }));

  const errorGroupsMap = new Map<
    string,
    {
      fingerprint: string;
      operatorFingerprint?: string;
      count: number;
      route: string;
      rootCauseChain: string[];
      sampleTraceId: string;
      code?: string;
      fix?: string;
      docs?: string;
      retryable?: boolean;
      repro?: string;
      reproStub?: ReproStub;
    }
  >();
  let selfMs = 0;
  let dbMs = 0;
  let httpMs = 0;
  let middlewareMs = 0;
  const ttftValues: number[] = [];
  let streamAbortCount = 0;
  let totalStreamTokens = 0;

  for (const t of recentTraces) {
    let traceNPlusOne = false;
    for (const s of t.spans) {
      const attrs = s.attributes;
      if (attrs?.['nextrush.diag.n_plus_one'] === true && !traceNPlusOne) {
        traceNPlusOne = true;
        hints.push(`N+1 query pattern detected in trace ${t.traceId} (${t.rootSpanName ?? s.name}).`);
      }
      if (typeof attrs?.['nextrush.diag.self_time_ms'] === 'number') {
        selfMs += attrs['nextrush.diag.self_time_ms'];
      }
      if (typeof attrs?.['nextrush.stream.ttft_ms'] === 'number') {
        ttftValues.push(attrs['nextrush.stream.ttft_ms']);
      }
      if (typeof attrs?.['nextrush.stream.tokens'] === 'number') {
        totalStreamTokens += attrs['nextrush.stream.tokens'];
      }
      if (s.statusCode === 499 && attrs?.['nextrush.stream.ttft_ms'] !== undefined) {
        streamAbortCount += 1;
      }
      if (s.name.startsWith('middleware:')) {
        middlewareMs += s.durationMs;
      } else if (s.name.startsWith('db.') || attrs?.['db.system'] !== undefined) {
        dbMs += s.durationMs;
      } else if (s.kind === 'CLIENT') {
        httpMs += s.durationMs;
      }
      if (s.error && attrs?.['nextrush.error.fingerprint'] !== undefined) {
        const fp = String(attrs['nextrush.error.fingerprint']);
        let grp = errorGroupsMap.get(fp);
        if (!grp) {
          const chain: string[] = [];
          if (s.events) {
            for (const ev of s.events) {
              if (ev.name === 'exception') {
                chain.push(`${String(ev.attributes?.['exception.type'] ?? 'Error')}: ${String(ev.attributes?.['exception.message'] ?? '')}`);
              }
            }
          }
          const method = typeof attrs['http.request.method'] === 'string' ? attrs['http.request.method'].toUpperCase() : 'GET';
          const route = typeof attrs['http.route'] === 'string' ? attrs['http.route'] : (t.rootSpanName ?? s.name);
          const replayability: ReplayabilityLevel = 'metadata-only';
          const operatorFingerprint =
            typeof attrs['nextrush.error.operator_fingerprint'] === 'string'
              ? attrs['nextrush.error.operator_fingerprint']
              : undefined;
          const code = typeof attrs['nextrush.error.code'] === 'string' ? attrs['nextrush.error.code'] : undefined;
          const fix = typeof attrs['nextrush.error.fix'] === 'string' ? attrs['nextrush.error.fix'] : undefined;
          const docs = typeof attrs['nextrush.error.docs'] === 'string' ? attrs['nextrush.error.docs'] : undefined;
          const retryable = typeof attrs['nextrush.error.retryable'] === 'boolean' ? attrs['nextrush.error.retryable'] : undefined;
          grp = {
            fingerprint: fp,
            ...(operatorFingerprint !== undefined ? { operatorFingerprint } : {}),
            count: 0,
            route,
            rootCauseChain: chain,
            sampleTraceId: t.traceId,
            ...(code !== undefined ? { code } : {}),
            ...(fix !== undefined ? { fix } : {}),
            ...(docs !== undefined ? { docs } : {}),
            ...(retryable !== undefined ? { retryable } : {}),
            repro: `${method} ${route}`,
            reproStub: {
              method,
              path: route,
              headerKeys: [],
              queryKeys: [],
              replayability,
            },
          };
          errorGroupsMap.set(fp, grp);
        }
        grp.count += 1;
      }
    }
  }

  ttftValues.sort((a, b) => a - b);
  const ttftP50Ms = ttftValues.length > 0 ? (ttftValues[Math.floor(ttftValues.length * 0.5)] ?? 0) : 0;
  const ttftP99Ms = ttftValues.length > 0 ? (ttftValues[Math.min(ttftValues.length - 1, Math.floor(ttftValues.length * 0.99))] ?? 0) : 0;

  let report: AgentReport = {
    schema: 'nextrush.agent-report.v2',
    service: snap.service,
    capturedAt: snap.capturedAt,
    summary: {
      inFlight: snap.inFlight,
      activeRoutes: snap.selfTelemetry.activeRoutes,
      droppedSpans: snap.selfTelemetry.droppedSpans,
      droppedLogs: snap.selfTelemetry.droppedLogs ?? 0,
      sinkErrors: snap.selfTelemetry.sinkErrors ?? 0,
      errorStormThrottled: snap.selfTelemetry.errorStormThrottled,
      cardinalityOverflows: snap.selfTelemetry.cardinalityOverflows,
    },
    topRoutes,
    routes: snap.routes,
    errors: Array.from(errorGroupsMap.values()),
    causalBreakdown: {
      selfMs: Math.round(selfMs * 100) / 100,
      dbMs: Math.round(dbMs * 100) / 100,
      httpMs: Math.round(httpMs * 100) / 100,
      middlewareMs: Math.round(middlewareMs * 100) / 100,
    },
    genAi: {
      ttftP50Ms,
      ttftP99Ms,
      streamAbortCount,
      totalStreamTokens,
    },
    subsystemHealth: {
      clsAvailable,
      otelCircuitState: snap.selfTelemetry.otelStats?.circuitState ?? (hasOtlpTarget ? 'closed' : 'disabled'),
      ...(lastOtelInitError !== undefined ? { lastOtelInitError } : {}),
    },
    recentTraces,
    hints,
  };

  if (REPORT_ENCODER.encode(JSON.stringify(report)).byteLength <= maxBytes) return report;
  report = { ...report, recentTraces: report.recentTraces.slice(0, 5) };
  if (REPORT_ENCODER.encode(JSON.stringify(report)).byteLength <= maxBytes) return report;
  report = { ...report, recentTraces: [] };
  if (REPORT_ENCODER.encode(JSON.stringify(report)).byteLength <= maxBytes) return report;
  report = { ...report, routes: [] };
  if (REPORT_ENCODER.encode(JSON.stringify(report)).byteLength <= maxBytes) return report;
  report = { ...report, errors: report.errors.slice(0, 3), topRoutes: report.topRoutes.slice(0, 3) };
  if (
    REPORT_ENCODER.encode(JSON.stringify(report)).byteLength <= maxBytes ||
    report.service.name.length === 0
  ) {
    return report;
  }
  const emptyNameReport = {
    ...report,
    service: { ...report.service, name: '' },
  };
  const baseBytes = REPORT_ENCODER.encode(JSON.stringify(emptyNameReport)).byteLength;
  const nameBudget = maxBytes - baseBytes;
  if (nameBudget <= 0) return emptyNameReport;
  const codePoints = Array.from(report.service.name);
  let lo = 0;
  let hi = codePoints.length;
  while (lo < hi) {
    const mid = (lo + hi + 1) >>> 1;
    const sliceJson = JSON.stringify(codePoints.slice(0, mid).join(''));
    if (REPORT_ENCODER.encode(sliceJson).byteLength - 2 <= nameBudget) {
      lo = mid;
    } else {
      hi = mid - 1;
    }
  }
  return {
    ...report,
    service: { ...report.service, name: codePoints.slice(0, lo).join('') },
  };
}
