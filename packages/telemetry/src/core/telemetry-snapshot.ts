import { monotonicNowMs } from '@nextrush/shared/time';
import type { CardinalityGuard } from './cardinality-guard';
import type { HdrHistogram } from './hdr-histogram';
import { DEFAULT_HISTOGRAM_BOUNDS_MS, type HistogramBank } from './histogram-bank';
import type {
  BoundedCounter,
  BoundedGauge,
  BoundedHistogram,
  MetricLabels,
  RouteMetricSnapshot,
  TelemetryOptions,
  TelemetrySnapshot,
} from './types';

export interface CounterEntry {
  readonly labels: Readonly<Record<string, string>>;
  value: number;
}

export interface GaugeEntry {
  readonly labels: Readonly<Record<string, string>>;
  value: number;
}

export interface HistogramEntry {
  readonly labels: Readonly<Record<string, string>>;
  count: number;
  sum: number;
  max: number;
}

export const TELEMETRY_STATUS_CLASSES = ['2xx', '3xx', '4xx', '5xx', 'aborted'] as const;
export type TelemetryStatusClass = (typeof TELEMETRY_STATUS_CLASSES)[number];

export interface BuildSnapshotInput {
  readonly options: TelemetryOptions;
  readonly activeRouteIds: ReadonlySet<number>;
  readonly routePatterns: ReadonlyMap<number, string>;
  readonly tierNames: readonly string[];
  readonly slotIndexFor: (routeId: number, statusIdx: number, tierIdx: number) => number;
  readonly bank: HistogramBank;
  readonly hdr: HdrHistogram | undefined;
  readonly counters: ReadonlyMap<string, ReadonlyMap<string, CounterEntry>>;
  readonly gauges: ReadonlyMap<string, ReadonlyMap<string, GaugeEntry>>;
  readonly customHistograms: ReadonlyMap<string, ReadonlyMap<string, HistogramEntry>>;
  readonly clockClamped: boolean;
  readonly startMonoMs: number;
  readonly startWallMs: number;
  readonly inFlight: number;
  readonly droppedSpans: number;
  readonly droppedLogs: number;
  readonly sinkErrors: number;
  readonly errorStormThrottled: number;
  readonly cardinalityGuard: CardinalityGuard;
}

export function buildTelemetrySnapshot(input: BuildSnapshotInput): TelemetrySnapshot {
  const {
    options,
    activeRouteIds,
    routePatterns,
    tierNames,
    slotIndexFor,
    bank,
    hdr,
    counters,
    gauges,
    customHistograms,
    clockClamped,
    startMonoMs,
    startWallMs,
    inFlight,
    droppedSpans,
    droppedLogs,
    sinkErrors,
    errorStormThrottled,
    cardinalityGuard,
  } = input;

  const routes: RouteMetricSnapshot[] = [];
  for (const routeId of activeRouteIds) {
    const pattern = routePatterns.get(routeId) ?? `route_${String(routeId)}`;
    for (let t = 0; t < tierNames.length; t++) {
      const tier = tierNames[t] ?? 'default';
      for (let s = 0; s < TELEMETRY_STATUS_CLASSES.length; s++) {
        const statusClass: TelemetryStatusClass = TELEMETRY_STATUS_CLASSES[s] ?? '2xx';
        const slot = slotIndexFor(routeId, s, t);
        const data = bank.readSlot(slot);
        if (data.count === 0) continue;
        routes.push({
          routeId,
          routePattern: pattern,
          statusClass,
          tier,
          count: data.count,
          sumMs: data.sumMs,
          maxMs: data.maxMs,
          reqBytes: data.reqBytes,
          resBytes: data.resBytes,
          buckets: Array.from(data.buckets),
        });
      }
    }
  }

  const counterOut: Record<string, { readonly labels: Readonly<Record<string, string>>; readonly value: number }[]> = {};
  for (const [name, map] of counters) {
    counterOut[name] = Array.from(map.values());
  }

  const gaugeOut: Record<string, { readonly labels: Readonly<Record<string, string>>; readonly value: number }[]> = {};
  for (const [name, map] of gauges) {
    gaugeOut[name] = Array.from(map.values());
  }

  const histOut: Record<string, { readonly labels: Readonly<Record<string, string>>; readonly count: number; readonly sum: number; readonly max: number }[]> = {};
  for (const [name, map] of customHistograms) {
    histOut[name] = Array.from(map.values());
  }

  return {
    schemaVersion: '1.0',
    service: {
      name: options.serviceName,
      version: options.serviceVersion ?? '0.0.0',
      environment: options.environment ?? 'development',
      clockClamped,
    },
    capturedAt: new Date().toISOString(),
    uptimeSeconds: Math.max(0, (monotonicNowMs() - startMonoMs) / 1000 || (Date.now() - startWallMs) / 1000),
    inFlight,
    bucketBoundsMs: options.bucketsMs ?? DEFAULT_HISTOGRAM_BOUNDS_MS,
    routes,
    ...(hdr
      ? {
          hdr: {
            significantDigits: hdr.significantDigits,
            count: hdr.totalCount(),
            minMs: hdr.minUs() / 1000,
            p50Ms: hdr.percentileMs(50),
            p95Ms: hdr.percentileMs(95),
            p99Ms: hdr.percentileMs(99),
            maxMs: hdr.maxUs() / 1000,
            meanMs: hdr.meanUs() / 1000,
          },
        }
      : {}),
    customMetrics: {
      counters: counterOut,
      gauges: gaugeOut,
      histograms: histOut,
    },
    selfTelemetry: {
      droppedSpans,
      droppedLogs,
      sinkErrors,
      errorStormThrottled,
      cardinalityOverflows: cardinalityGuard.overflowCount,
      activeSeries: cardinalityGuard.size,
      maxSeries: cardinalityGuard.maxSeries,
      activeRoutes: activeRouteIds.size,
    },
  };
}

export function createBoundedCounter(
  counters: Map<string, Map<string, CounterEntry>>,
  cardinalityGuard: CardinalityGuard,
  name: string,
): BoundedCounter {
  let map = counters.get(name);
  if (!map) {
    map = new Map<string, CounterEntry>();
    counters.set(name, map);
  }
  const targetMap = map;
  return {
    inc(value = 1, labels?: MetricLabels) {
      if (!Number.isFinite(value) || value < 0) return;
      const resolved = cardinalityGuard.resolve(name, labels);
      let entry = targetMap.get(resolved.key);
      if (!entry) {
        entry = { labels: resolved.labels, value: 0 };
        targetMap.set(resolved.key, entry);
      }
      entry.value += value;
    },
  };
}

export function createBoundedHistogram(
  customHistograms: Map<string, Map<string, HistogramEntry>>,
  cardinalityGuard: CardinalityGuard,
  name: string,
): BoundedHistogram {
  let map = customHistograms.get(name);
  if (!map) {
    map = new Map<string, HistogramEntry>();
    customHistograms.set(name, map);
  }
  const targetMap = map;
  return {
    observe(value: number, labels?: MetricLabels) {
      if (!Number.isFinite(value)) return;
      const resolved = cardinalityGuard.resolve(name, labels);
      let entry = targetMap.get(resolved.key);
      if (!entry) {
        entry = { labels: resolved.labels, count: 0, sum: 0, max: Number.NEGATIVE_INFINITY };
        targetMap.set(resolved.key, entry);
      }
      entry.count += 1;
      entry.sum += value;
      if (value > entry.max) entry.max = value;
    },
  };
}

function ensureGaugeEntry(
  targetMap: Map<string, GaugeEntry>,
  cardinalityGuard: CardinalityGuard,
  name: string,
  labels?: MetricLabels,
): GaugeEntry {
  const resolved = cardinalityGuard.resolve(name, labels);
  let entry = targetMap.get(resolved.key);
  if (!entry) {
    entry = { labels: resolved.labels, value: 0 };
    targetMap.set(resolved.key, entry);
  }
  return entry;
}

export function createBoundedGauge(
  gauges: Map<string, Map<string, GaugeEntry>>,
  cardinalityGuard: CardinalityGuard,
  name: string,
): BoundedGauge {
  let map = gauges.get(name);
  if (!map) {
    map = new Map<string, GaugeEntry>();
    gauges.set(name, map);
  }
  const targetMap = map;
  return {
    set(value: number, labels?: MetricLabels) {
      if (!Number.isFinite(value)) return;
      ensureGaugeEntry(targetMap, cardinalityGuard, name, labels).value = value;
    },
    inc(value = 1, labels?: MetricLabels) {
      if (!Number.isFinite(value)) return;
      ensureGaugeEntry(targetMap, cardinalityGuard, name, labels).value += value;
    },
    dec(value = 1, labels?: MetricLabels) {
      if (!Number.isFinite(value)) return;
      ensureGaugeEntry(targetMap, cardinalityGuard, name, labels).value -= value;
    },
  };
}
