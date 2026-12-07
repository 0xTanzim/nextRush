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
import { buildSpanRecord, executeWithSpan, executeWithSpanSync, type ActiveSpanContextRef } from './span-record';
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
  type CorrelatedLogRecord,
  type CustomMetricOptions,
  type EndpointAuthOptions,
  type FlushResult,
  type IgnoreRule,
  type MetricLabels,
  type ObserveRuntimePatch,
  type PipelineStage,
  type PrometheusFormatOptions,
  type RequestUserContext,
  type RouteMetricSnapshot,
  type RouteTelemetryMeta,
  type SpanEventRecord,
  type SpanExportRecord,
  type SpanOptions,
  type StageStartOptions,
  type TelemetryInstance,
  type TelemetryObserver,
  type TelemetryOptions,
  type TelemetrySink,
  type TelemetrySnapshot,
  type TraceContext,
  type TraceTimelineFrame,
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

export const TELEMETRY_INTERNAL_KEY = Symbol.for('nr.telemetryInternal');

let activeSampledTraceCount = 0;

export function isSampledTraceActive(): boolean {
  if (activeSampledTraceCount === 0) return false;
  return sampledClsStore?.get()?.sampled === true;
}

export function getActiveSpanRef(): ActiveSpanContextRef | undefined {
  if (activeSampledTraceCount === 0) return undefined;
  return sampledClsStore?.get();
}

export function getAmbientObserveHandle(): unknown {
  if (activeSampledTraceCount === 0) return undefined;
  return sampledClsStore?.get()?.observeHandle;
}

export function incrementSampledTraceCount(): void {
  activeSampledTraceCount += 1;
}

export function decrementSampledTraceCount(): void {
  if (activeSampledTraceCount > 0) {
    activeSampledTraceCount -= 1;
  }
}

export function runInAmbientSpanContext<R>(ref: ActiveSpanContextRef, fn: () => R): R {
  if (sampledClsStore === undefined) return fn();
  return sampledClsStore.run(ref, fn);
}

export function computeErrorFingerprint(error: unknown, routePattern = ''): string {
  const name = error instanceof Error ? error.name : typeof error;
  const msg = error instanceof Error ? error.message : String(error);
  const firstFrame =
    error instanceof Error && typeof error.stack === 'string'
      ? (error.stack.split('\n')[1]?.trim() ?? '')
      : '';
  const input = `${name}|${routePattern}|${msg.slice(0, 120)}|${firstFrame.slice(0, 120)}`;
  let hash = 0x811c9dc5;
  for (let i = 0; i < input.length; i++) {
    hash ^= input.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193);
  }
  return `err_${(hash >>> 0).toString(16).padStart(8, '0')}`;
}

function hashUserIdSync(userId: string): string {
  let h1 = 0x811c9dc5;
  let h2 = 0x9e3779b9;
  for (let i = 0; i < userId.length; i++) {
    const ch = userId.charCodeAt(i);
    h1 = Math.imul(h1 ^ ch, 0x01000193);
    h2 = Math.imul(h2 ^ ch, 0x85ebca6b);
  }
  return `usr_${(h1 >>> 0).toString(16).padStart(8, '0')}${(h2 >>> 0).toString(16).padStart(8, '0')}`;
}

function compileIgnoreMatcher(
  rules: readonly IgnoreRule[] | undefined,
): ((ctx: Context) => boolean) | undefined {
  if (!rules || rules.length === 0) return undefined;
  const exactPaths = new Set<string>();
  const prefixes: string[] = [];
  const regexes: RegExp[] = [];
  const predicates: ((ctx: Context) => boolean)[] = [];

  for (const rule of rules) {
    if (typeof rule === 'string') {
      if (rule.endsWith('*')) {
        prefixes.push(rule.slice(0, -1));
      } else {
        exactPaths.add(rule);
      }
    } else if (rule instanceof RegExp) {
      regexes.push(rule);
    } else if (typeof rule === 'function') {
      predicates.push(rule);
    }
  }

  return (ctx: Context): boolean => {
    const p = ctx.path;
    if (exactPaths.has(p)) return true;
    for (const prefix of prefixes) {
      if (p.startsWith(prefix)) return true;
    }
    for (const re of regexes) {
      if (re.test(p)) return true;
    }
    for (const pred of predicates) {
      try {
        if (pred(ctx)) return true;
      } catch {
        continue;
      }
    }
    return false;
  };
}

export interface TelemetryInternalApi {
  addSink(sink: TelemetrySink): void;
  setObserveHandle(handle: unknown): void;
  configure(patch: ObserveRuntimePatch): void;
  withSpanSync<T>(name: string, fn: (span: ActiveSpan) => T, options?: SpanOptions): T;
  emitLog(record: CorrelatedLogRecord): void;
  setUserContext(ctxData: RequestUserContext): void;
  captureError(error: unknown, tags?: Readonly<Record<string, string | number | boolean>>): string;
  getRecentTraces(limit?: number): readonly TraceTimelineFrame[];
  getTraceById(traceId: string): TraceTimelineFrame | undefined;
  recentTracesHandler(authOptions?: EndpointAuthOptions): RouteHandler;
  traceByIdHandler(authOptions?: EndpointAuthOptions): RouteHandler;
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
  readonly kind: 'INTERNAL' | 'SERVER' | 'CLIENT';
  readonly attributes?: Readonly<Record<string, string | number | boolean>>;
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
  ignored: boolean;
  sampledTracked: boolean;
  spanCount: number;
  childDurationMs: number;
  dbSpanCount: number;
  httpSpanCount: number;
  slowestSpanName: string | undefined;
  slowestSpanMs: number;
  childNameCounts: Map<string, number> | undefined;
  stageTimings: Record<string, number> | undefined;
  userContext: RequestUserContext | undefined;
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

  const sinks = options.sinks ? [...options.sinks] : [];
  const sampler = createSampler({
    ...options.sampling,
    environment: options.environment,
    nowMs: monotonicNowMs,
  });
  const redactor = createRedactor(options.redaction);
  const traceStream = createTraceStreamHub({
    redactor,
    replayBufferSize: options.replayBufferSize,
  });
  const ignoreMatcher = compileIgnoreMatcher(options.ignore);
  const maxSpansPerTrace = Math.max(1, Math.floor(options.limits?.maxSpansPerTrace ?? 128));
  const maxEventsPerSpan = Math.max(1, Math.floor(options.limits?.maxEventsPerSpan ?? 32));
  const maxAttributesPerSpan = Math.max(1, Math.floor(options.limits?.maxAttributesPerSpan ?? 64));
  const wideEventsMode = options.wideEvents ?? 'sampled';
  const hashUserId = options.redaction?.hashUserId === true;
  let observeHandleRef: unknown;
  const activeTokensByTraceId = new Map<string, RequestToken>();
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

  const emitLogRecord = (record: CorrelatedLogRecord): void => {
    for (const sink of sinks) {
      try {
        sink.onLog?.(record);
      } catch {
        droppedSpans += 1;
      }
    }
  };

  const trackChildSpan = (
    token: RequestToken | undefined,
    spanName: string,
    stage: string | undefined,
    durationMs: number,
    kind: 'SERVER' | 'CLIENT' | 'INTERNAL',
  ): void => {
    if (!token) return;
    token.spanCount += 1;
    token.childDurationMs += durationMs;
    if (
      kind === 'CLIENT' ||
      spanName.startsWith('GET ') ||
      spanName.startsWith('POST ') ||
      spanName.startsWith('PUT ') ||
      spanName.startsWith('DELETE ')
    ) {
      token.httpSpanCount += 1;
    }
    if (spanName.startsWith('db.') || spanName.includes('Repository.') || spanName.includes('Repo.')) {
      token.dbSpanCount += 1;
    }
    if (durationMs > token.slowestSpanMs) {
      token.slowestSpanMs = durationMs;
      token.slowestSpanName = spanName;
    }
    if (stage !== undefined) {
      const timings = (token.stageTimings ??= {});
      timings[stage] = Math.round(((timings[stage] ?? 0) + durationMs) * 100) / 100;
    }
    const counts: Map<string, number> = (token.childNameCounts ??= new Map<string, number>());
    counts.set(spanName, (counts.get(spanName) ?? 0) + 1);
  };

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
    if (token.sampledTracked) {
      token.sampledTracked = false;
      decrementSampledTraceCount();
      activeTokensByTraceId.delete(token.traceCtx.traceId);
    }

    const durationMs = Math.max(0, monotonicNowMs() - token.startMs);
    const sIdx = statusClassIndex(statusCode, aborted);
    const tIdx = token.tier === 'default' ? 0 : (tierIndexMap.get(token.tier) ?? 0);
    const slot = slotIndexFor(token.routeId, sIdx, tIdx);
    const isError = statusCode >= 500 || aborted || error !== undefined;

    if (token.ignored) {
      return;
    }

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

    const shouldEmitWideEvent =
      wideEventsMode === 'all' ||
      (wideEventsMode === 'sampled' && decision.sampled) ||
      (wideEventsMode === 'errors' && isError);

    if ((decision.sampled || shouldEmitWideEvent) && (sinks.length > 0 || traceStream.clientCount > 0 || decision.sampled)) {
      const attrs: Record<string, string | number | boolean> = {
        'nextrush.schema.version': '1',
        'http.request.method': token.ctx.method,
        'http.route': token.routePattern,
        'http.response.status_code': statusCode,
        'nextrush.sampling.reason': decision.reason,
      };
      if (reqBytes > 0) attrs['http.request.body.size'] = reqBytes;
      if (resBytes > 0) attrs['http.response.body.size'] = resBytes;
      if (token.ttftMs !== undefined) {
        attrs['nextrush.stream.ttft_ms'] = token.ttftMs;
      }
      if (token.streamTokens > 0) {
        attrs['nextrush.stream.tokens'] = token.streamTokens;
        if (durationMs > 0) {
          attrs['nextrush.stream.tokens_per_sec'] = Math.round((token.streamTokens / (durationMs / 1000)) * 100) / 100;
        }
      }
      if (token.cpuStartUs !== undefined) {
        const cpuEndUs = readCpuTimeUs?.();
        if (cpuEndUs !== undefined && cpuEndUs >= token.cpuStartUs) {
          attrs['thread.cpu_time_us'] = Math.round(cpuEndUs - token.cpuStartUs);
        }
      }

      const selfTimeMs = Math.max(0, Math.round((durationMs - token.childDurationMs) * 100) / 100);
      let nPlusOne = false;
      if (token.childNameCounts !== undefined) {
        for (const count of token.childNameCounts.values()) {
          if (count >= 5) {
            nPlusOne = true;
            break;
          }
        }
      }
      if (decision.sampled) {
        attrs['nextrush.diag.self_time_ms'] = selfTimeMs;
        attrs['nextrush.diag.span_count'] = token.spanCount + 1;
        attrs['nextrush.diag.db_span_count'] = token.dbSpanCount;
        attrs['nextrush.diag.http_span_count'] = token.httpSpanCount;
        if (token.slowestSpanName !== undefined) {
          attrs['nextrush.diag.slowest_span'] = token.slowestSpanName;
          attrs['nextrush.diag.slowest_span_ms'] = Math.round(token.slowestSpanMs * 100) / 100;
        }
        if (nPlusOne) {
          attrs['nextrush.diag.n_plus_one'] = true;
        }
        if (token.stageTimings !== undefined) {
          attrs['nextrush.diag.stage_timings'] = JSON.stringify(token.stageTimings);
        }
      }

      if (token.userContext !== undefined) {
        if (token.userContext.userId !== undefined) {
          attrs['enduser.id'] = hashUserId ? hashUserIdSync(token.userContext.userId) : token.userContext.userId;
        }
        if (token.userContext.tenantId !== undefined) {
          attrs['nextrush.tenant.id'] = token.userContext.tenantId;
        }
        if (token.userContext.tier !== undefined) {
          attrs['nextrush.tenant.tier'] = token.userContext.tier;
        }
        if (token.userContext.attributes !== undefined) {
          for (const [k, v] of Object.entries(token.userContext.attributes)) {
            attrs[k] = v;
          }
        }
      }

      const events: SpanEventRecord[] = [];
      if (error !== undefined) {
        const errType = error instanceof Error ? error.name : typeof error;
        const errMsg = error instanceof Error ? error.message : typeof error === 'string' ? error : 'Unknown error';
        const fp = computeErrorFingerprint(error, token.routePattern);
        attrs['error.type'] = errType;
        attrs['error.handled'] = false;
        attrs['nextrush.error.fingerprint'] = fp;
        attrs['exception.message'] = errMsg;
        events.push({
          name: 'exception',
          timeMs: Date.now(),
          attributes: {
            'exception.type': errType,
            'exception.message': errMsg,
            ...(error instanceof Error && error.stack ? { 'exception.stacktrace': error.stack } : {}),
          },
        });
      }

      if (decision.sampled) {
        const span = buildSpanRecord({
          traceId: token.traceCtx.traceId,
          spanId: token.traceCtx.spanId,
          parentSpanId: token.traceCtx.parentSpanId,
          traceState: token.traceCtx.traceState,
          name: token.routePattern,
          kind: 'SERVER',
          startTimeMs: token.wallStartMs > 0 ? token.wallStartMs : Math.max(0, Date.now() - durationMs),
          durationMs,
          statusCode,
          error: isError,
          attributes: attrs,
          events,
          redactor,
        });
        emitSpan(span);
      }

      if (shouldEmitWideEvent && sinks.length > 0) {
        const redactedAttrs = redactor.redactAttributes(attrs) ?? {};
        emitLogRecord({
          timeMs: Date.now(),
          severityNumber: isError ? 17 : 9,
          severityText: isError ? 'ERROR' : 'INFO',
          body: 'nextrush.event.v1',
          traceId: token.traceCtx.traceId,
          spanId: token.traceCtx.spanId,
          traceFlags: token.traceCtx.traceFlags,
          attributes: {
            ...redactedAttrs,
            'nextrush.event.schema': 'nextrush.event.v1',
            duration_ms: Math.round(durationMs * 100) / 100,
          },
        });
      }
    }
  };

  const observer: TelemetryObserver = {
    onRequestStart(ctx: Context, startNs: number): RequestToken {
      inFlight += 1;
      const startMs = startNs > 0 ? startNs * 1e-6 : monotonicNowMs();
      const ignored = ignoreMatcher?.(ctx) === true;
      const tier = !ignored && hasTierResolver ? resolveTierName(ctx) : 'default';
      const traceparentHeader = ignored ? undefined : ctx.get('traceparent');
      const parsed = traceparentHeader !== undefined ? parseTraceparent(traceparentHeader) : undefined;
      const headDecision = ignored
        ? DROPPED_TAIL_DECISION
        : sampler.shouldSampleHead(
            parsed === undefined
              ? UNSAMPLED_HEAD_PROBE
              : ({ sampled: parsed.sampled, parentSpanId: parsed.parentId, traceId: parsed.traceId } as TraceContext),
            tier !== 'default' ? tier : undefined,
          );
      const wallStartMs = headDecision.sampled ? Date.now() : 0;
      const baggage =
        !ignored && acceptBaggage ? parseBaggage(ctx.get('baggage'), options.baggage, ctx) : undefined;

      let traceCtx: TraceContext;
      if (ignored || (!headDecision.sampled && !exposeTraceIdHeader && parsed === undefined && baggage === undefined)) {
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

      if (exposeTraceIdHeader && !ignored) {
        ctx.set('X-Trace-Id', traceCtx.traceId);
      }

      const cpuStartUs = traceCtx.sampled && captureCpuTime ? readCpuTimeUs?.() : undefined;

      const token: RequestToken = {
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
        ignored,
        sampledTracked: false,
        spanCount: 0,
        childDurationMs: 0,
        dbSpanCount: 0,
        httpSpanCount: 0,
        slowestSpanName: undefined,
        slowestSpanMs: 0,
        childNameCounts: undefined,
        stageTimings: undefined,
        userContext: undefined,
        activeSpanIds: undefined,
      };
      if (traceCtx.sampled && !ignored) {
        token.sampledTracked = true;
        incrementSampledTraceCount();
        activeTokensByTraceId.set(traceCtx.traceId, token);
      }
      return token;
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

    onStageStart(
      rawToken: unknown,
      stage: PipelineStage,
      name: string,
      stageOpts?: StageStartOptions,
    ): StageToken | undefined {
      const token = rawToken as RequestToken | undefined;
      if (!token || !token.traceCtx.sampled || token.ignored) return undefined;
      if (token.spanCount >= maxSpansPerTrace) {
        droppedSpans += 1;
        return undefined;
      }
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
        kind: stageOpts?.kind ?? 'INTERNAL',
        attributes: stageOpts?.attributes,
      };
    },

    onStageEnd(rawToken: unknown, rawStageToken: unknown, error?: unknown): void {
      const token = rawToken as RequestToken | undefined;
      const stageToken = rawStageToken as StageToken | undefined;
      if (!token || !stageToken || !token.traceCtx.sampled || token.ignored) return;
      const stack = token.activeSpanIds;
      if (stack !== undefined && stack.length > 0) {
        if (stack[stack.length - 1] === stageToken.spanId) {
          stack.pop();
        } else {
          const idx = stack.lastIndexOf(stageToken.spanId);
          if (idx !== -1) stack.splice(idx, 1);
        }
      }
      const durationMs = Math.max(0, monotonicNowMs() - stageToken.startMs);
      const fullName = `${stageToken.stage}:${stageToken.name}`;
      trackChildSpan(token, fullName, stageToken.stage, durationMs, stageToken.kind);
      const attrs: Record<string, string | number | boolean> = {
        ...(stageToken.attributes ?? {}),
        'nextrush.stage': stageToken.stage,
      };
      if (error !== undefined) {
        attrs['error.type'] = error instanceof Error ? error.name : typeof error;
        attrs['exception.message'] =
          error instanceof Error ? error.message : typeof error === 'string' ? error : 'Unknown error';
      }
      const span = buildSpanRecord({
        traceId: token.traceCtx.traceId,
        spanId: stageToken.spanId,
        parentSpanId: stageToken.parentSpanId,
        traceState: token.traceCtx.traceState,
        name: fullName,
        kind: stageToken.kind,
        startTimeMs: Date.now() - durationMs,
        durationMs,
        statusCode: error !== undefined ? 500 : 200,
        error: error !== undefined,
        attributes: attrs,
        redactor,
      });
      emitSpan(span);
    },

    onMetricRecord(
      name: string,
      value: number,
      kind: 'counter' | 'histogram',
      labels?: Readonly<Record<string, string | number | boolean>>,
      meta?: { readonly unit?: string; readonly description?: string },
    ): void {
      if (kind === 'counter') {
        instance.counter(name, meta).inc(value, labels);
      } else {
        instance.histogram(name, meta).observe(value, labels);
      }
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
        ...(token.traceCtx.traceState !== undefined ? { traceState: token.traceCtx.traceState } : {}),
        activeSpanIds: stack,
        ...(observeHandleRef !== undefined ? { observeHandle: observeHandleRef } : {}),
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

  const makeWithSpanRuntime = () => ({
    sinks,
    redactor,
    nowMs: monotonicNowMs,
    captureSampledCpuTime: captureCpuTime,
    readCpuTimeUs,
    maxEventsPerSpan,
    maxAttributesPerSpan,
    onSpan: (span: SpanExportRecord) => {
      const activeTok = activeTokensByTraceId.get(span.traceId);
      if (activeTok !== undefined) {
        if (activeTok.spanCount >= maxSpansPerTrace) {
          droppedSpans += 1;
          return;
        }
        trackChildSpan(activeTok, span.name, undefined, span.durationMs, span.kind);
      }
      traceStream.push(span, true);
    },
    onDrop: () => {
      droppedSpans += 1;
    },
    getActiveContext: () => sampledClsStore?.get(),
    runWithActiveSpan: <R>(ref: ActiveSpanContextRef, run: () => R): R =>
      sampledClsStore !== undefined ? sampledClsStore.run(ref, run) : run(),
  });

  const internalApi: TelemetryInternalApi = {
    addSink(sink: TelemetrySink): void {
      sinks.push(sink);
    },
    setObserveHandle(handle: unknown): void {
      observeHandleRef = handle;
    },
    configure(patch: ObserveRuntimePatch): void {
      sampler.updateConfig({
        ratio: patch.sample,
        slowRequestThresholdMs: patch.slowMs,
        paused: patch.paused,
      });
    },
    withSpanSync<T>(name: string, fn: (span: ActiveSpan) => T, spanOptions?: SpanOptions): T {
      return executeWithSpanSync(name, fn, spanOptions, makeWithSpanRuntime());
    },
    emitLog(record: CorrelatedLogRecord): void {
      emitLogRecord(record);
    },
    setUserContext(ctxData: RequestUserContext): void {
      const active = sampledClsStore?.get();
      if (!active) return;
      const tok = activeTokensByTraceId.get(active.traceId);
      if (!tok) return;
      tok.userContext = {
        ...tok.userContext,
        ...ctxData,
        ...(ctxData.attributes !== undefined || tok.userContext?.attributes !== undefined
          ? { attributes: { ...(tok.userContext?.attributes ?? {}), ...(ctxData.attributes ?? {}) } }
          : {}),
      };
    },
    captureError(
      error: unknown,
      tags?: Readonly<Record<string, string | number | boolean>>,
    ): string {
      const active = sampledClsStore?.get();
      const tok = active ? activeTokensByTraceId.get(active.traceId) : undefined;
      const route = tok?.routePattern ?? '';
      const fp = computeErrorFingerprint(error, route);
      const errType = error instanceof Error ? error.name : typeof error;
      const errMsg = error instanceof Error ? error.message : String(error);
      const now = Date.now();
      const safeTags = tags ? redactor.redactAttributes(tags) : undefined;
      const span = buildSpanRecord({
        traceId: active?.traceId ?? generateTraceId(),
        spanId: generateSpanId(),
        parentSpanId:
          active?.activeSpanIds && active.activeSpanIds.length > 0
            ? active.activeSpanIds[active.activeSpanIds.length - 1]
            : active?.spanId,
        name: `error:${errType}`,
        kind: 'INTERNAL',
        startTimeMs: now,
        durationMs: 0,
        statusCode: 500,
        error: true,
        attributes: {
          ...(safeTags ?? {}),
          'error.type': errType,
          'error.handled': true,
          'nextrush.error.fingerprint': fp,
          'exception.message': errMsg,
        },
        events: [
          {
            name: 'exception',
            timeMs: now,
            attributes: {
              'exception.type': errType,
              'exception.message': errMsg,
              ...(error instanceof Error && error.stack ? { 'exception.stacktrace': error.stack } : {}),
            },
          },
        ],
        redactor,
      });
      emitSpan(span);
      return fp;
    },
    getRecentTraces(limit?: number): readonly TraceTimelineFrame[] {
      return traceStream.getRecentTraces(limit);
    },
    getTraceById(traceId: string): TraceTimelineFrame | undefined {
      return traceStream.getTraceById(traceId);
    },
    recentTracesHandler(authOptions?: EndpointAuthOptions): RouteHandler {
      return traceStream.recentTracesHandler({
        environment: options.environment,
        ...authOptions,
      });
    },
    traceByIdHandler(authOptions?: EndpointAuthOptions): RouteHandler {
      return traceStream.traceByIdHandler({
        environment: options.environment,
        ...authOptions,
      });
    },
  };

  (observer as unknown as Record<symbol, unknown>)[TELEMETRY_FLUSH_KEY] = () => instance.flush();
  (observer as unknown as Record<symbol, unknown>)[TELEMETRY_COMPILER_KEY] = compileInstrumentedApplicationCallback;
  (instance as unknown as Record<symbol, unknown>)[TELEMETRY_INTERNAL_KEY] = internalApi;

  return instance;
}

export function telemetry(options: TelemetryOptions): Middleware {
  return createTelemetry(options).middleware();
}
