import { RESOLVED_PROMISE, type Context, type Middleware, type RouteHandler } from '@nextrush/types';

import { CardinalityGuard } from './cardinality-guard';
import { compileInstrumentedApplicationCallback } from './core-compiler';
import { createMetricsHandler, setTraceContext } from './endpoints';
import { TelemetryConfigError } from './errors';
import { formatPrometheusText } from './formatters';
import { HdrHistogram } from './hdr-histogram';
import { DEFAULT_HISTOGRAM_BOUNDS_MS, HistogramBank } from './histogram-bank';
import { createRedactor } from './redactor';
import { createSampler } from './sampler';
import { buildSpanRecord, executeWithSpan, type ActiveSpanContextRef } from './span-record';
import { formatTimingMs, sanitizeTimingMetricName } from './timing-headers';
import { createTraceStreamHub } from './trace-stream';
import {
  DYNAMIC_OVERFLOW_ROUTE_ID,
  TELEMETRY_CONTEXT_KEY,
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
  type PipelineStage,
  type PrometheusFormatOptions,
  type RouteMetricSnapshot,
  type RouteTelemetryMeta,
  type SpanOptions,
  type TelemetryInstance,
  type TelemetryObserver,
  type TelemetryOptions,
  type TelemetrySnapshot,
  type TraceContext,
} from './types';
import {
  LazyTraceContext,
  generateSpanId,
  generateTraceId,
  parseBaggage,
  parseTraceparent,
  parseTracestate,
  validateBaggagePolicy,
} from './w3c-codec';

const TELEMETRY_CARRIER_KEY = Symbol.for('nr.telemetryCarrier');
const TELEMETRY_RUN_IN_CONTEXT_KEY = Symbol.for('nr.telemetryRunInContext');
const UNSAMPLED_HEAD_PROBE = { sampled: false } as TraceContext;
const DROPPED_TAIL_DECISION = { sampled: false, reason: 'dropped' } as const;

interface ActiveClsStore {
  get(): ActiveSpanContextRef | undefined;
  run<R>(value: ActiveSpanContextRef, fn: () => R): R;
}

let sampledClsStore: ActiveClsStore | undefined;
try {
  const mod = await import('@nextrush/cls');
  if (typeof mod.createClsStore === 'function') {
    const store = mod.createClsStore<{ activeSpan: ActiveSpanContextRef }>();
    sampledClsStore = {
      get: () => store.get('activeSpan'),
      run: (value, fn) => store.run({ activeSpan: value }, fn),
    };
  }
} catch {
  sampledClsStore = undefined;
}

const STATUS_CLASSES = ['2xx', '3xx', '4xx', '5xx', 'aborted'] as const;
const TELEMETRY_SHUTDOWN_KEY = Symbol.for('nr.telemetryShutdown');
const TELEMETRY_FLUSH_KEY = Symbol.for('nr.telemetryFlush');
const TELEMETRY_COMPILER_KEY = Symbol.for('nr.telemetryCompiler');
const ROUTE_PREFIX_KEY = Symbol.for('nextrush.routePrefix');
type StatusClass = (typeof STATUS_CLASSES)[number];

interface StageToken {
  readonly stage: PipelineStage;
  readonly name: string;
  readonly startMs: number;
  readonly spanId: string;
  readonly parentSpanId: string;
}

interface RequestToken {
  readonly ctx: Context;
  readonly startMs: number;
  readonly wallStartMs: number;
  readonly cpuStartUs: number | undefined;
  traceCtx: TraceContext;
  routeId: number;
  routePattern: string;
  methodId: number;
  tier: string;
  ttftMs: number | undefined;
  streamTokens: number;
  ended: boolean;
  activeSpanIds: string[] | undefined;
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
  const prefixedRouteIds = new Map<string, number>();
  let nextSubRouteId = Math.max(2, Math.floor(maxRoutes / 2));
  routePatterns.set(UNMATCHED_ROUTE_ID, UNMATCHED_ROUTE_PATTERN);
  routePatterns.set(DYNAMIC_OVERFLOW_ROUTE_ID, 'DYNAMIC_OVERFLOW');
  const activeRouteIds = new Set<number>();

  const counters = new Map<string, Map<string, CounterEntry>>();
  const gauges = new Map<string, Map<string, GaugeEntry>>();
  const customHistograms = new Map<string, Map<string, HistogramEntry>>();

  const sinks = options.sinks ?? [];
  const sampler = createSampler({
    ...options.sampling,
    environment: options.environment,
    nowMs: monotonicNowMs,
  });
  const redactor = createRedactor(options.redaction);
  const traceStream = createTraceStreamHub({ redactor });
  const captureCpuTime = options.sampling?.captureSampledCpuTime === true;
  const readCpuTimeUs = options.sampling?.readCpuTimeUs;
  const startWallMs = Date.now();
  const startMonoMs = monotonicNowMs();
  const clockClamped = detectClockClamped();
  let inFlight = 0;
  let droppedSpans = 0;
  let isShutdown = false;

  const acceptBaggage = options.baggage?.acceptInbound === true;
  const exposeTraceIdHeader = options.exposeTraceIdHeader === true;
  const tierResolver = options.cardinality?.resolveTenantTier;
  const hasTierResolver = typeof tierResolver === 'function';

  const slotIndexFor = (routeId: number, statusIdx: number, tierIdx: number): number => {
    const safeRouteId = routeId >= 0 && routeId < maxRoutes ? routeId : DYNAMIC_OVERFLOW_ROUTE_ID;
    return (safeRouteId * tierNames.length + tierIdx) * STATUS_CLASSES.length + statusIdx;
  };

  const resolveTierName = (ctx: Context): string => {
    if (!tierResolver) return 'default';
    const raw = tierResolver(ctx);
    if (raw !== undefined && tierIndexMap.has(raw)) {
      return raw;
    }
    return 'default';
  };

  const emitSpan = (span: ReturnType<typeof buildSpanRecord>): void => {
    traceStream.push(span, true);
    for (const sink of sinks) {
      try {
        sink.onSpan?.(span);
      } catch {
        droppedSpans += 1;
      }
    }
  };

  let nextStageSpanSeq = 1;

  const finalizeRequest = (
    token: RequestToken,
    statusCode: number,
    reqBytes: number,
    resBytes: number,
    aborted: boolean,
    error?: unknown,
  ): void => {
    if (token.ended) return;
    token.ended = true;
    inFlight = Math.max(0, inFlight - 1);

    const durationMs = Math.max(0, monotonicNowMs() - token.startMs);
    const sIdx = statusClassIndex(statusCode, aborted);
    const tIdx = token.tier === 'default' ? 0 : (tierIndexMap.get(token.tier) ?? 0);
    const slot = slotIndexFor(token.routeId, sIdx, tIdx);
    const isError = statusCode >= 500 || aborted || error !== undefined;
    const fastUnsampled =
      !token.traceCtx.sampled &&
      !isError &&
      durationMs < sampler.slowRequestThresholdMs &&
      token.tier === 'default';

    const decision = fastUnsampled
      ? DROPPED_TAIL_DECISION
      : sampler.shouldPromoteTail({
          alreadySampled: token.traceCtx.sampled,
          isError,
          durationMs,
          tier: token.tier !== 'default' ? token.tier : undefined,
        });

    activeRouteIds.add(token.routeId >= 0 && token.routeId < maxRoutes ? token.routeId : DYNAMIC_OVERFLOW_ROUTE_ID);
    if (decision.sampled) {
      bank.record(slot, durationMs, reqBytes, resBytes, token.traceCtx.traceId, token.traceCtx.spanId);
    } else {
      bank.record(slot, durationMs, reqBytes, resBytes);
    }
    hdr?.recordMs(durationMs);

    if (decision.sampled && (sinks.length > 0 || traceStream.clientCount > 0)) {
      const attrs: Record<string, string | number | boolean> = {
        'http.route': token.routePattern,
        'http.response.status_code': statusCode,
        'nextrush.sampling.reason': decision.reason,
      };
      if (token.ttftMs !== undefined) {
        attrs['nextrush.stream.ttft_ms'] = token.ttftMs;
      }
      if (token.streamTokens > 0) {
        attrs['nextrush.stream.tokens'] = token.streamTokens;
      }
      if (token.cpuStartUs !== undefined) {
        const cpuEndUs = readCpuTimeUs?.();
        if (cpuEndUs !== undefined && cpuEndUs >= token.cpuStartUs) {
          attrs['thread.cpu_time_us'] = Math.round(cpuEndUs - token.cpuStartUs);
        }
      }
      if (error !== undefined) {
        attrs['exception.message'] =
          error instanceof Error ? error.message : typeof error === 'string' ? error : 'Unknown error';
      }
      const span = buildSpanRecord({
        traceId: token.traceCtx.traceId,
        spanId: token.traceCtx.spanId,
        parentSpanId: token.traceCtx.parentSpanId,
        name: token.routePattern,
        kind: 'SERVER',
        startTimeMs: token.wallStartMs > 0 ? token.wallStartMs : Math.max(0, Date.now() - durationMs),
        durationMs,
        statusCode,
        error: isError,
        attributes: attrs,
        redactor,
      });
      emitSpan(span);
    }
  };

  const observer: TelemetryObserver = {
    onRequestStart(ctx: Context, startNs: number): RequestToken {
      inFlight += 1;
      const startMs = startNs > 0 ? startNs * 1e-6 : monotonicNowMs();
      const tier = hasTierResolver ? resolveTierName(ctx) : 'default';
      const traceparentHeader = ctx.get('traceparent');
      const parsed = traceparentHeader !== undefined ? parseTraceparent(traceparentHeader) : undefined;
      const headDecision = sampler.shouldSampleHead(
        parsed === undefined
          ? UNSAMPLED_HEAD_PROBE
          : ({ sampled: parsed.sampled, parentSpanId: parsed.parentId } as TraceContext),
        tier !== 'default' ? tier : undefined,
      );
      const wallStartMs = headDecision.sampled ? Date.now() : 0;
      const baggage = acceptBaggage
        ? parseBaggage(ctx.get('baggage'), options.baggage, ctx)
        : undefined;

      let traceCtx: TraceContext;
      if (!headDecision.sampled && !exposeTraceIdHeader && parsed === undefined && baggage === undefined) {
        traceCtx = new LazyTraceContext(0, false);
      } else {
        const traceState =
          parsed !== undefined || headDecision.sampled
            ? parseTracestate(ctx.get('tracestate'))
            : undefined;
        const traceFlags = headDecision.sampled
          ? (parsed !== undefined ? parsed.traceFlags : 0x01) | 0x01
          : (parsed !== undefined ? parsed.traceFlags : 0x00) & ~0x01;
        traceCtx = {
          traceId: parsed !== undefined ? parsed.traceId : generateTraceId(),
          spanId: generateSpanId(),
          traceFlags,
          sampled: headDecision.sampled,
          ...(parsed !== undefined ? { parentSpanId: parsed.parentId } : {}),
          ...(traceState !== undefined ? { traceState } : {}),
          ...(baggage !== undefined ? { baggage } : {}),
        };
      }
      setTraceContext(ctx, traceCtx);

      if (exposeTraceIdHeader) {
        ctx.set('X-Trace-Id', traceCtx.traceId);
      }

      const cpuStartUs = traceCtx.sampled && captureCpuTime ? readCpuTimeUs?.() : undefined;

      return {
        ctx,
        startMs,
        wallStartMs,
        cpuStartUs,
        traceCtx,
        routeId: UNMATCHED_ROUTE_ID,
        routePattern: UNMATCHED_ROUTE_PATTERN,
        methodId: 0,
        tier,
        ttftMs: undefined,
        streamTokens: 0,
        ended: false,
        activeSpanIds: undefined,
      };
    },

    onRouteMatched(
      rawToken: unknown,
      routeIdOrMeta: number | RouteTelemetryMeta,
      routePatternArg?: string,
      methodIdArg?: number,
    ): void {
      const token = rawToken as RequestToken | undefined;
      if (!token) return;
      const routeId = typeof routeIdOrMeta === 'number' ? routeIdOrMeta : routeIdOrMeta.routeId;
      const rawPattern =
        typeof routeIdOrMeta === 'number' ? (routePatternArg ?? UNMATCHED_ROUTE_PATTERN) : routeIdOrMeta.routePattern;
      const prefix = (token.ctx.state as unknown as Partial<Record<symbol, unknown>>)[ROUTE_PREFIX_KEY];
      const hasPrefix =
        typeof prefix === 'string' && prefix.length > 0 && rawPattern !== UNMATCHED_ROUTE_PATTERN;
      const routePattern = hasPrefix
        ? rawPattern === '/'
          ? prefix
          : `${prefix}${rawPattern}`
        : rawPattern;
      const methodId = typeof routeIdOrMeta === 'number' ? (methodIdArg ?? 0) : routeIdOrMeta.methodId;
      let boundedId = routeId >= 0 && routeId < maxRoutes ? routeId : DYNAMIC_OVERFLOW_ROUTE_ID;
      if (hasPrefix) {
        const cacheKey = `${String(methodId)}:${routePattern}`;
        let mapped = prefixedRouteIds.get(cacheKey);
        if (mapped === undefined) {
          while (nextSubRouteId < maxRoutes && routePatterns.has(nextSubRouteId)) {
            nextSubRouteId++;
          }
          mapped = nextSubRouteId < maxRoutes ? nextSubRouteId++ : DYNAMIC_OVERFLOW_ROUTE_ID;
          prefixedRouteIds.set(cacheKey, mapped);
        }
        boundedId = mapped;
      }
      token.routeId = boundedId;
      token.routePattern = routePattern;
      token.methodId = methodId;
      if (routePatterns.get(boundedId) !== routePattern) {
        routePatterns.set(boundedId, routePattern);
      }
    },

    onStageStart(rawToken: unknown, stage: PipelineStage, name: string): StageToken | undefined {
      const token = rawToken as RequestToken | undefined;
      if (!token || !token.traceCtx.sampled) return undefined;
      if (sinks.length === 0 && traceStream.clientCount === 0) return undefined;
      const stack = (token.activeSpanIds ??= []);
      const parentSpanId = stack.length > 0 ? (stack[stack.length - 1] ?? token.traceCtx.spanId) : token.traceCtx.spanId;
      const seqHex = ((nextStageSpanSeq++) >>> 0).toString(16).padStart(8, '0');
      const spanId = `${token.traceCtx.spanId.slice(0, 8)}${seqHex}`;
      stack.push(spanId);
      return {
        stage,
        name,
        startMs: monotonicNowMs(),
        spanId,
        parentSpanId,
      };
    },

    onStageEnd(rawToken: unknown, rawStageToken: unknown, error?: unknown): void {
      const token = rawToken as RequestToken | undefined;
      const stageToken = rawStageToken as StageToken | undefined;
      if (!token || !stageToken || !token.traceCtx.sampled) return;
      const stack = token.activeSpanIds;
      if (stack !== undefined && stack.length > 0) {
        if (stack[stack.length - 1] === stageToken.spanId) {
          stack.pop();
        } else {
          const idx = stack.lastIndexOf(stageToken.spanId);
          if (idx !== -1) stack.splice(idx, 1);
        }
      }
      if (sinks.length === 0 && traceStream.clientCount === 0) return;
      const durationMs = Math.max(0, monotonicNowMs() - stageToken.startMs);
      const attrs: Record<string, string | number | boolean> = {
        'nextrush.stage': stageToken.stage,
      };
      if (error !== undefined) {
        attrs['exception.message'] =
          error instanceof Error ? error.message : typeof error === 'string' ? error : 'Unknown error';
      }
      const span = buildSpanRecord({
        traceId: token.traceCtx.traceId,
        spanId: stageToken.spanId,
        parentSpanId: stageToken.parentSpanId,
        name: `${stageToken.stage}:${stageToken.name}`,
        kind: 'INTERNAL',
        startTimeMs: Date.now() - durationMs,
        durationMs,
        statusCode: error !== undefined ? 500 : 200,
        error: error !== undefined,
        attributes: attrs,
        redactor,
      });
      emitSpan(span);
    },

    onStreamFirstToken(rawToken: unknown, ttftMs: number): void {
      const token = rawToken as RequestToken | undefined;
      if (!token || token.ttftMs !== undefined) return;
      token.ttftMs = ttftMs;
    },

    onStreamTokens(rawToken: unknown, count: number): void {
      const token = rawToken as RequestToken | undefined;
      if (!token || count <= 0) return;
      token.streamTokens += count;
    },

    onRequestEnd(
      rawToken: unknown,
      statusCode: number,
      reqBytes: number,
      resBytes: number,
      aborted: boolean,
      error?: unknown,
    ): void {
      const token = rawToken as RequestToken | undefined;
      if (!token) return;
      finalizeRequest(token, statusCode, reqBytes, resBytes, aborted, error);
    },
  };

  (observer as unknown as Record<symbol, unknown>)[TELEMETRY_RUN_IN_CONTEXT_KEY] = (
    rawToken: unknown,
    run: () => unknown,
  ): unknown => {
    const token = rawToken as RequestToken | undefined;
    if (sampledClsStore === undefined || !token || !token.traceCtx.sampled) {
      return run();
    }
    const stack = (token.activeSpanIds ??= []);
    return sampledClsStore.run(
      {
        traceId: token.traceCtx.traceId,
        spanId: token.traceCtx.spanId,
        sampled: true,
        activeSpanIds: stack,
      },
      run,
    );
  };

  const instance: TelemetryInstance = {
    observer,

    middleware(): Middleware {
      const mw = ((ctx: Context, next?: () => Promise<void>): Promise<void> => {
        const rec = ctx as unknown as Record<symbol, { readonly observer?: unknown; readonly token?: RequestToken } | undefined>;
        const carrier = rec[TELEMETRY_CARRIER_KEY] ?? rec[TELEMETRY_CONTEXT_KEY];
        const managedByCore = carrier?.observer === observer;
        const token = managedByCore
          ? carrier.token!
          : (observer.onRequestStart(ctx, monotonicNowMs() * 1_000_000) as RequestToken);

        if (!managedByCore) {
          const rp = (ctx as unknown as { readonly routePattern?: string }).routePattern;
          if (typeof rp === 'string' && rp.length > 0) {
            observer.onRouteMatched?.(token, UNMATCHED_ROUTE_ID, rp, 0);
          }
        }

        const finish = (aborted: boolean): void => {
          if (options.serverTiming && !token.ended) {
            const dur = Math.max(0, monotonicNowMs() - token.startMs);
            const metric = sanitizeTimingMetricName(options.serviceName) || 'total';
            const val = `${metric};dur=${formatTimingMs(Math.round(dur * 100) / 100, 2)}`;
            const existing = ctx.get('server-timing');
            ctx.set('Server-Timing', existing ? `${existing}, ${val}` : val);
          }
          if (!managedByCore) {
            finalizeRequest(token, ctx.status || 200, 0, 0, aborted);
          }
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

      (mw as unknown as Record<symbol, unknown>)[TELEMETRY_OBSERVER_KEY] = observer;
      (mw as unknown as Record<symbol, unknown>)[TELEMETRY_COMPILER_KEY] = compileInstrumentedApplicationCallback;
      (mw as unknown as Record<symbol, unknown>)[TELEMETRY_SHUTDOWN_KEY] = () => instance.shutdown();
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
          errorStormThrottled: sampler.errorStormThrottled,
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

    traceStreamHandler(authOptions?: EndpointAuthOptions): RouteHandler {
      return traceStream.handler({
        environment: options.environment,
        ...authOptions,
      });
    },

    async withSpan<T>(
      name: string,
      fn: (span: ActiveSpan) => T | Promise<T>,
      spanOptions?: SpanOptions,
    ): Promise<T> {
      return executeWithSpan(name, fn, spanOptions, {
        sinks,
        redactor,
        nowMs: monotonicNowMs,
        captureSampledCpuTime: captureCpuTime,
        readCpuTimeUs,
        onSpan: (span) => {
          traceStream.push(span, true);
        },
        onDrop: () => {
          droppedSpans += 1;
        },
        getActiveContext: () => sampledClsStore?.get(),
        runWithActiveSpan: (ref, run) => (sampledClsStore !== undefined ? sampledClsStore.run(ref, run) : run()),
      });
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
      traceStream.closeAll();
      for (const sink of sinks) {
        if (typeof sink.shutdown === 'function') {
          let timer: ReturnType<typeof setTimeout> | undefined;
          const timeoutPromise = new Promise<void>((resolve) => {
            timer = setTimeout(resolve, 2500);
            if (typeof timer === 'object' && typeof (timer as { unref?: () => void }).unref === 'function') {
              (timer as { unref: () => void }).unref();
            }
          });
          try {
            await Promise.race([Promise.resolve().then(() => sink.shutdown?.(2500)), timeoutPromise]);
          } catch (err) {
            void err;
          } finally {
            if (timer !== undefined) {
              clearTimeout(timer);
            }
          }
        }
      }
    },
  };

  (observer as unknown as Record<symbol, unknown>)[TELEMETRY_FLUSH_KEY] = () => instance.flush();
  (observer as unknown as Record<symbol, unknown>)[TELEMETRY_COMPILER_KEY] = compileInstrumentedApplicationCallback;

  return instance;
}

export function telemetry(options: TelemetryOptions): Middleware {
  return createTelemetry(options).middleware();
}
