import { RESOLVED_PROMISE, type Context, type Middleware, type RouteHandler } from '@nextrush/types';

import { CardinalityGuard } from './cardinality-guard';
import { createMetricsHandler, getTraceContext, setTraceContext } from './endpoints';
import { TelemetryConfigError } from './errors';
import { formatPrometheusText } from './formatters';
import { HdrHistogram } from './hdr-histogram';
import { DEFAULT_HISTOGRAM_BOUNDS_MS, HistogramBank } from './histogram-bank';
import { formatTimingMs, sanitizeTimingMetricName } from './timing-headers';
import {
  DYNAMIC_OVERFLOW_ROUTE_ID,
  TELEMETRY_OBSERVER_KEY,
  UNMATCHED_ROUTE_ID,
  UNMATCHED_ROUTE_PATTERN,
  type ActiveSpan,
  type BoundedCounter,
  type BoundedGauge,
  type BoundedHistogram,
  type CustomMetricOptions,
  type EndpointAuthOptions,
  type FlushResult,
  type MetricLabels,
  type PrometheusFormatOptions,
  type RouteMetricSnapshot,
  type RouteTelemetryMeta,
  type SpanExportRecord,
  type SpanOptions,
  type TelemetryInstance,
  type TelemetryObserver,
  type TelemetryOptions,
  type TelemetrySnapshot,
  type TraceContext,
} from './types';
import {
  extractTraceContextFromHeaders,
  generateSpanId,
  validateBaggagePolicy,
} from './w3c-codec';

const STATUS_CLASSES = ['2xx', '3xx', '4xx', '5xx', 'aborted'] as const;
type StatusClass = (typeof STATUS_CLASSES)[number];

interface RequestToken {
  readonly startMs: number;
  readonly traceCtx: TraceContext;
  routeId: number;
  routePattern: string;
  tier: string;
  ended: boolean;
}

interface CounterEntry {
  readonly labels: Readonly<Record<string, string>>;
  value: number;
}

interface GaugeEntry {
  readonly labels: Readonly<Record<string, string>>;
  value: number;
}

interface HistogramEntry {
  readonly labels: Readonly<Record<string, string>>;
  count: number;
  sum: number;
  max: number;
}

function monotonicNowMs(): number {
  if (typeof globalThis.performance !== 'undefined' && typeof globalThis.performance.now === 'function') {
    return globalThis.performance.now();
  }
  return Date.now();
}

function detectClockClamped(): boolean {
  if (typeof globalThis.performance === 'undefined' || typeof globalThis.performance.now !== 'function') {
    return false;
  }
  const t0 = globalThis.performance.now();
  const t1 = globalThis.performance.now();
  return t0 === t1 && t0 === 0;
}

function statusClassIndex(statusCode: number, aborted: boolean): number {
  if (aborted) return 4;
  if (statusCode >= 500) return 3;
  if (statusCode >= 400) return 2;
  if (statusCode >= 300) return 1;
  return 0;
}

export function createTelemetry(options: TelemetryOptions): TelemetryInstance {
  if (typeof options.serviceName !== 'string' || options.serviceName.trim() === '') {
    throw new TelemetryConfigError(
      'TELEMETRY_INVALID_CONFIG',
      'options.serviceName is required and must be a non-empty string.',
      'Pass { serviceName: "my-service" } to createTelemetry().',
    );
  }

  validateBaggagePolicy(options.baggage, options.environment);

  const maxRoutes = Math.max(4, Math.floor(options.maxRoutes ?? 256));
  const allowedTiers = options.cardinality?.allowedTenantTiers ?? [];
  const tierNames: readonly string[] = ['default', ...allowedTiers];
  const tierIndexMap = new Map<string, number>();
  for (let i = 0; i < tierNames.length; i++) {
    const tName = tierNames[i];
    if (tName !== undefined) {
      tierIndexMap.set(tName, i);
    }
  }

  const slotsPerRoute = STATUS_CLASSES.length * tierNames.length;
  const totalSlots = maxRoutes * slotsPerRoute;
  const bank = new HistogramBank({ slotCount: totalSlots });
  const hdr = options.enableHdrHistogram ? new HdrHistogram(options.hdrSignificantDigits ?? 2) : undefined;

  const cardinalityGuard = new CardinalityGuard({
    maxSeries: options.cardinality?.maxSeries,
    warnHighCardinalityKeys: options.cardinality?.warnHighCardinalityKeys,
    environment: options.environment,
  });

  const routePatterns = new Map<number, string>();
  routePatterns.set(UNMATCHED_ROUTE_ID, UNMATCHED_ROUTE_PATTERN);
  routePatterns.set(DYNAMIC_OVERFLOW_ROUTE_ID, 'DYNAMIC_OVERFLOW');
  const activeRouteIds = new Set<number>();

  const counters = new Map<string, Map<string, CounterEntry>>();
  const gauges = new Map<string, Map<string, GaugeEntry>>();
  const customHistograms = new Map<string, Map<string, HistogramEntry>>();

  const sinks = options.sinks ?? [];
  const startWallMs = Date.now();
  const startMonoMs = monotonicNowMs();
  const clockClamped = detectClockClamped();
  let inFlight = 0;
  let droppedSpans = 0;
  const errorStormThrottled = 0;
  let isShutdown = false;

  const slotIndexFor = (routeId: number, statusIdx: number, tierIdx: number): number => {
    const safeRouteId = routeId >= 0 && routeId < maxRoutes ? routeId : DYNAMIC_OVERFLOW_ROUTE_ID;
    return (safeRouteId * tierNames.length + tierIdx) * STATUS_CLASSES.length + statusIdx;
  };

  const resolveTierName = (ctx: Context): string => {
    const raw = options.cardinality?.resolveTenantTier?.(ctx);
    if (raw !== undefined && tierIndexMap.has(raw)) {
      return raw;
    }
    return 'default';
  };

  const finalizeRequest = (
    token: RequestToken,
    statusCode: number,
    reqBytes: number,
    resBytes: number,
    aborted: boolean,
  ): void => {
    if (token.ended) return;
    token.ended = true;
    inFlight = Math.max(0, inFlight - 1);

    const durationMs = Math.max(0, monotonicNowMs() - token.startMs);
    const sIdx = statusClassIndex(statusCode, aborted);
    const tIdx = tierIndexMap.get(token.tier) ?? 0;
    const slot = slotIndexFor(token.routeId, sIdx, tIdx);

    activeRouteIds.add(token.routeId >= 0 && token.routeId < maxRoutes ? token.routeId : DYNAMIC_OVERFLOW_ROUTE_ID);
    bank.record(
      slot,
      durationMs,
      reqBytes,
      resBytes,
      token.traceCtx.sampled ? token.traceCtx.traceId : undefined,
      token.traceCtx.sampled ? token.traceCtx.spanId : undefined,
    );
    hdr?.recordMs(durationMs);

    if (sinks.length > 0 && token.traceCtx.sampled) {
      const span: SpanExportRecord = {
        traceId: token.traceCtx.traceId,
        spanId: token.traceCtx.spanId,
        ...(token.traceCtx.parentSpanId ? { parentSpanId: token.traceCtx.parentSpanId } : {}),
        name: token.routePattern,
        kind: 'SERVER',
        startTimeMs: Date.now() - durationMs,
        durationMs,
        statusCode,
        error: statusCode >= 500 || aborted,
      };
      for (const sink of sinks) {
        try {
          sink.onSpan?.(span);
        } catch {
          droppedSpans += 1;
        }
      }
    }
  };

  const observer: TelemetryObserver = {
    onRequestStart(ctx: Context, startNs: number): RequestToken {
      inFlight += 1;
      const startMs = startNs > 0 ? startNs / 1_000_000 : monotonicNowMs();
      const traceCtx = extractTraceContextFromHeaders(
        ctx.get('traceparent'),
        ctx.get('tracestate'),
        ctx.get('baggage'),
        options.baggage,
        ctx,
      );
      setTraceContext(ctx, traceCtx);

      if (options.exposeTraceIdHeader) {
        ctx.set('X-Trace-Id', traceCtx.traceId);
      }

      return {
        startMs,
        traceCtx,
        routeId: UNMATCHED_ROUTE_ID,
        routePattern: UNMATCHED_ROUTE_PATTERN,
        tier: resolveTierName(ctx),
        ended: false,
      };
    },

    onRouteMatched(rawToken: unknown, meta: RouteTelemetryMeta): void {
      const token = rawToken as RequestToken | undefined;
      if (!token) return;
      const boundedId = meta.routeId >= 0 && meta.routeId < maxRoutes ? meta.routeId : DYNAMIC_OVERFLOW_ROUTE_ID;
      token.routeId = boundedId;
      token.routePattern = meta.routePattern;
      routePatterns.set(boundedId, meta.routePattern);
    },

    onRequestEnd(
      rawToken: unknown,
      statusCode: number,
      reqBytes: number,
      resBytes: number,
      aborted: boolean,
    ): void {
      const token = rawToken as RequestToken | undefined;
      if (!token) return;
      finalizeRequest(token, statusCode, reqBytes, resBytes, aborted);
    },
  };

  const instance: TelemetryInstance = {
    observer,

    middleware(): Middleware {
      const mw = ((ctx: Context, next?: () => Promise<void>): Promise<void> => {
        const token = observer.onRequestStart(ctx, monotonicNowMs() * 1_000_000) as RequestToken;
        const rp = (ctx as unknown as { readonly routePattern?: string }).routePattern;
        if (typeof rp === 'string' && rp.length > 0) {
          observer.onRouteMatched?.(token, {
            routeId: UNMATCHED_ROUTE_ID,
            routePattern: rp,
            methodId: 0,
          });
        }

        const finish = (aborted: boolean): void => {
          if (options.serverTiming && !token.ended) {
            const dur = Math.max(0, monotonicNowMs() - token.startMs);
            const metric = sanitizeTimingMetricName(options.serviceName) || 'total';
            const val = `${metric};dur=${formatTimingMs(Math.round(dur * 100) / 100, 2)}`;
            const existing = ctx.get('server-timing');
            ctx.set('Server-Timing', existing ? `${existing}, ${val}` : val);
          }
          finalizeRequest(token, ctx.status || 200, 0, 0, aborted);
        };

        let res: unknown;
        try {
          res = next ? next() : ctx.next();
        } catch (err) {
          ctx.status = ctx.status >= 400 ? ctx.status : 500;
          finish(false);
          return Promise.reject(err instanceof Error ? err : new Error(String(err)));
        }

        if (res === RESOLVED_PROMISE || !(res instanceof Promise)) {
          finish(false);
          return RESOLVED_PROMISE;
        }

        return res.then(
          () => {
            finish(false);
          },
          (err: unknown) => {
            ctx.status = ctx.status >= 400 ? ctx.status : 500;
            finish(false);
            throw err;
          },
        );
      }) as unknown as Middleware;

      (mw as unknown as Record<symbol, TelemetryObserver>)[TELEMETRY_OBSERVER_KEY] = observer;
      return mw;
    },

    snapshot(): TelemetrySnapshot {
      const routes: RouteMetricSnapshot[] = [];
      for (const routeId of activeRouteIds) {
        const pattern = routePatterns.get(routeId) ?? `route_${String(routeId)}`;
        for (let t = 0; t < tierNames.length; t++) {
          const tier = tierNames[t] ?? 'default';
          for (let s = 0; s < STATUS_CLASSES.length; s++) {
            const statusClass: StatusClass = STATUS_CLASSES[s] ?? '2xx';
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
          errorStormThrottled,
          cardinalityOverflows: cardinalityGuard.overflowCount,
          activeSeries: cardinalityGuard.size,
          maxSeries: cardinalityGuard.maxSeries,
          activeRoutes: activeRouteIds.size,
        },
      };
    },

    toPrometheus(promOptions?: PrometheusFormatOptions): string {
      const snap = instance.snapshot();
      return formatPrometheusText({
        snapshot: snap,
        options: promOptions,
        getExemplars: (route) => {
          const tIdx = tierIndexMap.get(route.tier) ?? 0;
          const sIdx = STATUS_CLASSES.indexOf(route.statusClass);
          const slot = slotIndexFor(route.routeId, sIdx === -1 ? 0 : sIdx, tIdx);
          return bank.getExemplarsForSlot(slot);
        },
      });
    },

    metricsHandler(authOptions?: EndpointAuthOptions): RouteHandler {
      return createMetricsHandler(instance, {
        environment: options.environment,
        ...authOptions,
      });
    },

    async withSpan<T>(
      name: string,
      fn: (span: ActiveSpan) => T | Promise<T>,
      spanOptions?: SpanOptions,
    ): Promise<T> {
      const parent = getTraceContext(spanOptions?.ctx);
      const traceId = parent?.traceId ?? generateSpanId() + generateSpanId();
      const spanId = generateSpanId();
      const startMs = monotonicNowMs();
      const attrs: Record<string, string | number | boolean> = { ...(spanOptions?.attributes ?? {}) };
      let hasError = false;
      let ended = false;

      const span: ActiveSpan = {
        traceId,
        spanId,
        setAttribute(key, value) {
          attrs[key] = value;
        },
        recordException(err) {
          hasError = true;
          attrs['exception.message'] = err instanceof Error ? err.message : String(err);
        },
        end() {
          if (ended) return;
          ended = true;
          const durationMs = Math.max(0, monotonicNowMs() - startMs);
          if (sinks.length > 0 && (parent?.sampled ?? true)) {
            const record: SpanExportRecord = {
              traceId,
              spanId,
              ...(parent?.spanId ? { parentSpanId: parent.spanId } : {}),
              name,
              kind: spanOptions?.kind ?? 'INTERNAL',
              startTimeMs: Date.now() - durationMs,
              durationMs,
              statusCode: hasError ? 500 : 200,
              error: hasError,
              attributes: attrs,
            };
            for (const sink of sinks) {
              try {
                sink.onSpan?.(record);
              } catch {
                droppedSpans += 1;
              }
            }
          }
        },
      };

      try {
        return await fn(span);
      } catch (err) {
        span.recordException(err);
        throw err;
      } finally {
        span.end();
      }
    },

    counter(name: string, _opts?: CustomMetricOptions): BoundedCounter {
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
    },

    histogram(name: string, _opts?: CustomMetricOptions): BoundedHistogram {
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
    },

    gauge(name: string, _opts?: CustomMetricOptions): BoundedGauge {
      let map = gauges.get(name);
      if (!map) {
        map = new Map<string, GaugeEntry>();
        gauges.set(name, map);
      }
      const targetMap = map;
      const getEntry = (labels?: MetricLabels): GaugeEntry => {
        const resolved = cardinalityGuard.resolve(name, labels);
        let entry = targetMap.get(resolved.key);
        if (!entry) {
          entry = { labels: resolved.labels, value: 0 };
          targetMap.set(resolved.key, entry);
        }
        return entry;
      };
      return {
        set(value: number, labels?: MetricLabels) {
          if (!Number.isFinite(value)) return;
          getEntry(labels).value = value;
        },
        inc(value = 1, labels?: MetricLabels) {
          if (!Number.isFinite(value)) return;
          getEntry(labels).value += value;
        },
        dec(value = 1, labels?: MetricLabels) {
          if (!Number.isFinite(value)) return;
          getEntry(labels).value -= value;
        },
      };
    },

    async flush(timeoutMs = 2500): Promise<FlushResult> {
      const errors: unknown[] = [];
      for (const sink of sinks) {
        if (typeof sink.flush === 'function') {
          try {
            await sink.flush(timeoutMs);
          } catch (err) {
            errors.push(err);
          }
        }
      }
      return {
        flushed: errors.length === 0,
        dropped: droppedSpans,
        errors,
      };
    },

    async shutdown(): Promise<void> {
      if (isShutdown) return;
      isShutdown = true;
      for (const sink of sinks) {
        if (typeof sink.shutdown === 'function') {
          try {
            await sink.shutdown(2500);
          } catch {
            // Shutdown must isolate sink errors so remaining sinks still terminate.
          }
        }
      }
    },
  };

  return instance;
}

export function telemetry(options: TelemetryOptions): Middleware {
  return createTelemetry(options).middleware();
}
