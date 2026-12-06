import type { ExemplarRecord } from './histogram-bank';
import type { PrometheusFormatOptions, RouteMetricSnapshot, TelemetrySnapshot } from './types';

function escapePromLabelValue(val: string): string {
  if (!/[\\"\n]/.test(val)) return val;
  return val.replace(/\\/g, '\\\\').replace(/\n/g, '\\n').replace(/"/g, '\\"');
}

function formatLabels(labels: Readonly<Record<string, string>>): string {
  const keys = Object.keys(labels).sort();
  if (keys.length === 0) return '';
  const parts: string[] = [];
  for (const k of keys) {
    const v = labels[k];
    if (v !== undefined) {
      parts.push(`${k}="${escapePromLabelValue(v)}"`);
    }
  }
  return `{${parts.join(',')}}`;
}

function sanitizePromName(name: string): string {
  return name.replace(/[^a-zA-Z0-9_:]/g, '_');
}

function compareRoutes(a: RouteMetricSnapshot, b: RouteMetricSnapshot): number {
  if (a.routePattern !== b.routePattern) {
    return a.routePattern < b.routePattern ? -1 : 1;
  }
  if (a.statusClass !== b.statusClass) {
    return a.statusClass < b.statusClass ? -1 : 1;
  }
  if (a.tier !== b.tier) {
    return a.tier < b.tier ? -1 : 1;
  }
  return a.routeId - b.routeId;
}

interface CachedRouteFormat {
  readonly bucketPrefixes: readonly string[];
  readonly sumPrefix: string;
  readonly countPrefix: string;
}

const MAX_PROM_ROUTE_CACHE = 4096;
const routeFormatCache = new Map<string, CachedRouteFormat>();
const boundLabelsCache = new Map<readonly number[], readonly string[]>();

function getBoundLabels(bounds: readonly number[]): readonly string[] {
  const cached = boundLabelsCache.get(bounds);
  if (cached !== undefined) return cached;
  const labels = new Array<string>(bounds.length);
  for (let b = 0; b < bounds.length; b++) {
    const bound = bounds[b] ?? Number.POSITIVE_INFINITY;
    labels[b] = bound === Number.POSITIVE_INFINITY ? '+Inf' : String(bound);
  }
  if (boundLabelsCache.size < 32) {
    boundLabelsCache.set(bounds, labels);
  }
  return labels;
}

function getCachedRouteFormat(
  durationName: string,
  route: RouteMetricSnapshot,
  boundLabels: readonly string[],
): CachedRouteFormat {
  const key = `${route.routePattern}\0${route.statusClass}\0${route.tier}`;
  const cached = routeFormatCache.get(key);
  if (cached !== undefined && cached.bucketPrefixes.length === boundLabels.length) {
    return cached;
  }
  const baseLabels = `route="${escapePromLabelValue(route.routePattern)}",status_class="${route.statusClass}",tier="${escapePromLabelValue(route.tier)}"`;
  const bucketPrefixes = new Array<string>(boundLabels.length);
  const prefix = `${durationName}_bucket{${baseLabels},le="`;
  for (let b = 0; b < boundLabels.length; b++) {
    bucketPrefixes[b] = `${prefix}${boundLabels[b] ?? '+Inf'}"} `;
  }
  const entry: CachedRouteFormat = {
    bucketPrefixes,
    sumPrefix: `${durationName}_sum{${baseLabels}} `,
    countPrefix: `${durationName}_count{${baseLabels}} `,
  };
  if (routeFormatCache.size >= MAX_PROM_ROUTE_CACHE) {
    routeFormatCache.clear();
  }
  routeFormatCache.set(key, entry);
  return entry;
}

export interface FormatPrometheusInput {
  readonly snapshot: TelemetrySnapshot;
  readonly getExemplars?: (route: RouteMetricSnapshot) => readonly ExemplarRecord[];
  readonly options?: PrometheusFormatOptions;
}

export function formatPrometheusText(input: FormatPrometheusInput): string {
  const { snapshot, getExemplars, options } = input;
  const openMetrics = options?.openMetrics === true;
  const includeExemplars = openMetrics && (options.exemplars ?? true);
  const lines: string[] = [];

  const durationName = 'nextrush_http_request_duration_ms';
  lines.push(`# HELP ${durationName} HTTP request duration in milliseconds`);
  lines.push(`# TYPE ${durationName} histogram`);

  const sortedRoutes = [...snapshot.routes].sort(compareRoutes);
  const bounds = snapshot.bucketBoundsMs;
  const boundLabels = getBoundLabels(bounds);

  for (const route of sortedRoutes) {
    const fmt = getCachedRouteFormat(durationName, route, boundLabels);
    const exemplars = includeExemplars && getExemplars ? getExemplars(route) : [];

    let cumulative = 0;
    for (let b = 0; b < bounds.length; b++) {
      const bucketCount = route.buckets[b] ?? 0;
      cumulative = b === bounds.length - 1 ? route.count : cumulative + bucketCount;

      let line = `${fmt.bucketPrefixes[b] ?? ''}${String(cumulative)}`;
      if (includeExemplars && exemplars.length > 0 && b === bounds.length - 1) {
        const ex = exemplars[exemplars.length - 1];
        if (ex !== undefined) {
          const tsSec = (ex.timestampMs / 1000).toFixed(3);
          line += ` # {trace_id="${ex.traceId}",span_id="${ex.spanId}"} ${ex.valueMs.toFixed(3)} ${tsSec}`;
        }
      }
      lines.push(line);
    }

    lines.push(`${fmt.sumPrefix}${String(route.sumMs)}`);
    lines.push(`${fmt.countPrefix}${String(route.count)}`);
  }

  lines.push('# HELP nextrush_http_requests_in_flight Current in-flight HTTP requests');
  lines.push('# TYPE nextrush_http_requests_in_flight gauge');
  lines.push(`nextrush_http_requests_in_flight ${String(snapshot.inFlight)}`);

  lines.push('# HELP nextrush_telemetry_dropped_spans_total Dropped spans due to queue bounds');
  lines.push('# TYPE nextrush_telemetry_dropped_spans_total counter');
  lines.push(`nextrush_telemetry_dropped_spans_total ${String(snapshot.selfTelemetry.droppedSpans)}`);

  lines.push('# HELP nextrush_telemetry_error_storm_throttled_total Error spans throttled by error storm cap');
  lines.push('# TYPE nextrush_telemetry_error_storm_throttled_total counter');
  lines.push(`nextrush_telemetry_error_storm_throttled_total ${String(snapshot.selfTelemetry.errorStormThrottled)}`);

  lines.push('# HELP nextrush_telemetry_cardinality_overflows_total Metric series routed to overflow bucket');
  lines.push('# TYPE nextrush_telemetry_cardinality_overflows_total counter');
  lines.push(`nextrush_telemetry_cardinality_overflows_total ${String(snapshot.selfTelemetry.cardinalityOverflows)}`);

  const counterNames = Object.keys(snapshot.customMetrics.counters).sort();
  for (const rawName of counterNames) {
    const promName = sanitizePromName(rawName);
    const series = snapshot.customMetrics.counters[rawName] ?? [];
    lines.push(`# TYPE ${promName} counter`);
    for (const entry of series) {
      lines.push(`${promName}${formatLabels(entry.labels)} ${String(entry.value)}`);
    }
  }

  const gaugeNames = Object.keys(snapshot.customMetrics.gauges).sort();
  for (const rawName of gaugeNames) {
    const promName = sanitizePromName(rawName);
    const series = snapshot.customMetrics.gauges[rawName] ?? [];
    lines.push(`# TYPE ${promName} gauge`);
    for (const entry of series) {
      lines.push(`${promName}${formatLabels(entry.labels)} ${String(entry.value)}`);
    }
  }

  const histNames = Object.keys(snapshot.customMetrics.histograms).sort();
  for (const rawName of histNames) {
    const promName = sanitizePromName(rawName);
    const series = snapshot.customMetrics.histograms[rawName] ?? [];
    lines.push(`# TYPE ${promName} summary`);
    for (const entry of series) {
      const lbl = formatLabels(entry.labels);
      lines.push(`${promName}_sum${lbl} ${String(entry.sum)}`);
      lines.push(`${promName}_count${lbl} ${String(entry.count)}`);
    }
  }

  if (openMetrics) {
    lines.push('# EOF');
  }

  return `${lines.join('\n')}\n`;
}
