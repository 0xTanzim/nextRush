import { CAUGHT_ERROR_KEY, TELEMETRY_CARRIER_KEY, type Context, type GlobalStackStages, type Middleware, type RouteHandler } from '@nextrush/types';
import { RESOLVED_PROMISE } from '@nextrush/shared/settle';
import { ROUTE_PREFIX_KEY } from '@nextrush/types/symbols';
import { monotonicNowMs } from '@nextrush/shared/time';

import { CardinalityGuard } from './cardinality-guard';
import { applyTelemetryIRPass } from './ir-pass';
import { createMetricsHandler, setTraceContext } from './endpoints';
import { isProductionEnvironment, TelemetryConfigError } from './errors';
import { formatPrometheusText } from './formatters';
import { HdrHistogram } from './hdr-histogram';
import { DEFAULT_HISTOGRAM_BOUNDS_MS, HistogramBank, type ExemplarRecord } from './histogram-bank';
import { createRedactor } from './redactor';
import { createSampler } from './sampler';
import {
  buildSpanRecord,
  describeThrownRecord,
  executeWithSpan,
  executeWithSpanSync,
  toSpanError,
  unwrapErrorChain,
  type ActiveSpanContextRef,
} from './span-record';
import { appendServerTimingHeader, formatTimingMs, sanitizeTimingMetricName } from './timing-headers';
import { createTraceStreamHub } from './trace-stream';
import {
  DYNAMIC_OVERFLOW_ROUTE_ID,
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
  generateSpanId,
  generateTraceId,
  parseBaggage,
  parseTraceparent,
  parseTracestate,
  validateBaggagePolicy,
} from './w3c-codec';

const UNSAMPLED_HEAD_PROBE = { sampled: false } as TraceContext;
const UNTRACEABLE_SENTINEL: TraceContext = Object.freeze({
  traceId: '00000000000000000000000000000000',
  spanId: '0000000000000000',
  traceFlags: 0,
  sampled: false,
});
const DROPPED_TAIL_DECISION = { sampled: false, reason: 'dropped' } as const;

interface ActiveClsStore {
  get(): ActiveSpanContextRef | undefined;
  run<R>(value: ActiveSpanContextRef, fn: () => R): R;
}

let sampledClsStore: ActiveClsStore | undefined;
let clsLoadAttempted = false;

function canAttemptClsLoad(): boolean {
  const g = globalThis as {
    readonly process?: { readonly versions?: { readonly node?: unknown; readonly bun?: unknown } };
    readonly Deno?: unknown;
    readonly AsyncLocalStorage?: unknown;
  };
  return (
    typeof g.AsyncLocalStorage === 'function' ||
    g.process?.versions?.node !== undefined ||
    g.process?.versions?.bun !== undefined ||
    g.Deno !== undefined
  );
}

function ensureClsStoreLoaded(): void {
  if (clsLoadAttempted) return;
  clsLoadAttempted = true;
  const g = globalThis as {
    readonly AsyncLocalStorage?: new <T>() => { getStore(): T | undefined; run<R>(store: T, fn: () => R): R };
    readonly process?: {
      readonly getBuiltinModule?: (id: string) =>
        | { readonly AsyncLocalStorage?: new <T>() => { getStore(): T | undefined; run<R>(store: T, fn: () => R): R } }
        | undefined;
    };
  };
  const AlsCtor = g.AsyncLocalStorage ?? g.process?.getBuiltinModule?.('node:async_hooks')?.AsyncLocalStorage;
  if (typeof AlsCtor === 'function') {
    const als = new AlsCtor<{ activeSpan: ActiveSpanContextRef }>();
    sampledClsStore = {
      get: () => als.getStore()?.activeSpan,
      run: (value, fn) => als.run({ activeSpan: value }, fn),
    };
    return;
  }
  if (!canAttemptClsLoad()) return;
  const clsPkgName = '@nextrush/cls';
  void import(clsPkgName)
    .then((mod: { createClsStore?: (opts?: { keys?: readonly string[] }) => { get(k: 'activeSpan'): ActiveSpanContextRef | undefined; run<R>(v: { activeSpan: ActiveSpanContextRef }, fn: () => R): R } }) => {
      if (typeof mod.createClsStore === 'function') {
        const store = mod.createClsStore({ keys: ['activeSpan'] });
        sampledClsStore = {
          get: () => store.get('activeSpan'),
          run: (value, fn) => store.run({ activeSpan: value }, fn),
        };
      }
    })
    .catch((error: unknown) => {
      sampledClsStore = undefined;
      const code =
        typeof error === 'object' && error !== null && 'code' in error
          ? (error as { readonly code?: unknown }).code
          : undefined;
      if (code !== 'MODULE_NOT_FOUND' && code !== 'ERR_MODULE_NOT_FOUND') {
        globalThis.console.error('Failed to load @nextrush/cls for telemetry context propagation.', error);
      }
    });
}

ensureClsStoreLoaded();

export function isClsAvailable(): boolean {
  return sampledClsStore !== undefined;
}

const TELEMETRY_INTERNAL_MAP = new WeakMap<object, TelemetryInternalApi>();

export function getTelemetryInternal(tel: TelemetryInstance): TelemetryInternalApi | undefined {
  return TELEMETRY_INTERNAL_MAP.get(tel);
}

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
  const described = describeThrownRecord(error);
  const firstFrame =
    typeof described.stack === 'string'
      ? (described.stack.split('\n')[1]?.trim() ?? '')
      : '';
  const input = `${described.name}|${routePattern}|${described.message.slice(0, 120)}|${firstFrame.slice(0, 120)}`;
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
  onPredicateError?: (err: unknown) => void,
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
      } catch (err: unknown) {
        onPredicateError?.(err);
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
  getExemplars(): readonly ExemplarRecord[];
  isClsAvailable(): boolean;
}

const PIPELINE_STAGES: readonly PipelineStage[] = [
  'adapter.ingress',
  'middleware',
  'router.match',
  'class.guard',
  'class.validate',
  'class.interceptor.before',
  'class.service',
  'handler',
  'class.interceptor.after',
  'class.filter',
  'class.onRequestEnd',
  'stream.firstChunk',
  'adapter.flush',
];
const STAGE_INDEX_MAP = new Map<string, number>(PIPELINE_STAGES.map((s, i) => [s, i]));

const TOK_ENDED = 1 << 0;
const TOK_IGNORED = 1 << 1;
const TOK_SAMPLED_TRACKED = 1 << 2;
const TOK_HAS_MIDDLEWARE = 1 << 3;
const TOK_HAS_STAGE_TIMINGS = 1 << 4;
const TOK_N_PLUS_ONE = 1 << 5;

const STATUS_CLASSES = ['2xx', '3xx', '4xx', '5xx', 'aborted'] as const;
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
  ctx: Context;
  requestSeqId: number;
  localTraceKey: string;
  startMs: number;
  wallStartMs: number;
  cpuStartUs: number | undefined;
  traceCtx: TraceContext;
  routeId: number;
  routePattern: string;
  methodId: number;
  tier: string;
  ttftMs: number | undefined;
  streamTokens: number;
  flags: number;
  spanCount: number;
  childDurationMs: number;
  dbSpanCount: number;
  httpSpanCount: number;
  slowestSpanName: string | undefined;
  slowestSpanMs: number;
  childNameCounts: Map<string, number>;
  stageTimings: Float64Array;
  userContext: RequestUserContext | undefined;
  pendingStages: number;
  activeSpanIds: string[];
  clsRef: (ActiveSpanContextRef & { requestSeqId?: number }) | undefined;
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
  const bank = new HistogramBank({
    slotCount: totalSlots,
    ...(options.bucketsMs !== undefined ? { bucketBoundsMs: options.bucketsMs } : {}),
  });
  const hdr = options.enableHdrHistogram ? new HdrHistogram(options.hdrSignificantDigits ?? 2) : undefined;

  const cardinalityGuard = new CardinalityGuard({
    maxSeries: options.cardinality?.maxSeries,
    warnHighCardinalityKeys: options.cardinality?.warnHighCardinalityKeys,
    environment: options.environment,
  });

  const routePatterns = new Map<number, string>();
  const prefixedRouteIds = new Map<string, number>();
  const prefixedAllocatedIds = new Set<number>();
  const directRemapIds = new Map<number, number>();
  let nextSubRouteId = maxRoutes - 1;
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
  const isProd = isProductionEnvironment(options.environment);
  const redactor = createRedactor(options.redaction);
  const replayEnabled = options.replayBufferSize !== 0;
  const traceStream = createTraceStreamHub({
    redactor,
    enabled: replayEnabled,
    ringSize: replayEnabled ? undefined : 0,
    replayBufferSize: options.replayBufferSize,
  });
  let ignoreWarned = false;
  const ignoreMatcher = compileIgnoreMatcher(options.ignore, (err) => {
    if (!ignoreWarned && !isProd) {
      ignoreWarned = true;
      console.warn('[TELEMETRY_IGNORE_PREDICATE_ERROR]', describeThrownRecord(err).message);
    }
  });
  const maxSpansPerTrace = Math.max(1, Math.floor(options.limits?.maxSpansPerTrace ?? 128));
  const maxEventsPerSpan = Math.max(1, Math.floor(options.limits?.maxEventsPerSpan ?? 32));
  const maxAttributesPerSpan = Math.max(1, Math.floor(options.limits?.maxAttributesPerSpan ?? 64));
  const wideEventsMode = options.wideEvents ?? 'sampled';
  const hashUserId = options.redaction?.hashUserId ?? isProd;
  const trustParentSampling = options.sampling?.trustParentSampling ?? !isProd;
  const childStageSpansMode = options.childStageSpans ?? 'middleware-and-async';
  const serviceTimingMetric = sanitizeTimingMetricName(options.serviceName) || 'total';
  let observeHandleRef: unknown;
  const activeTokensBySeq = new Map<number, RequestToken>();
  const activeSeqByTraceId = new Map<string, number>();
  let nextRequestSeqId = 1;
  const captureCpuTime = options.sampling?.captureSampledCpuTime === true;
  const readCpuTimeUs = options.sampling?.readCpuTimeUs;
  const startWallMs = Date.now();
  const startMonoMs = monotonicNowMs();
  let clockClamped: boolean | undefined;
  const getClockClamped = (): boolean => {
    clockClamped ??= detectClockClamped();
    return clockClamped;
  };
  let inFlight = 0;
  let droppedSpans = 0;
  let droppedLogs = 0;
  let sinkErrors = 0;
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
    let raw: string | undefined;
    try {
      raw = tierResolver(ctx);
    } catch {
      return 'default';
    }
    if (raw !== undefined && tierIndexMap.has(raw)) {
      return raw;
    }
    return 'default';
  };

  const safeReadCpuTimeUs = (): number | undefined => {
    try {
      return readCpuTimeUs?.();
    } catch {
      return undefined;
    }
  };

  const safeSourceContext = (stack: string): Readonly<Record<string, string | number | boolean>> | undefined => {
    if (typeof options.sourceContext !== 'function') return undefined;
    try {
      return options.sourceContext(stack);
    } catch {
      return undefined;
    }
  };

  const emitSpan = (span: ReturnType<typeof buildSpanRecord>, localTraceKey?: string): void => {
    if (replayEnabled || traceStream.clientCount > 0) {
      traceStream.push(span, true, localTraceKey === '' ? undefined : localTraceKey);
    }
    for (const sink of sinks) {
      try {
        sink.onSpan?.(span);
      } catch {
        droppedSpans += 1;
        sinkErrors += 1;
      }
    }
  };

  let nextStageSpanSeq = 1;

  const emitLogRecord = (record: CorrelatedLogRecord): void => {
    for (const sink of sinks) {
      try {
        sink.onLog?.(record);
      } catch {
        droppedLogs += 1;
        sinkErrors += 1;
      }
    }
  };

  const trackChildSpan = (
    token: RequestToken | undefined,
    spanName: string,
    stage: string | undefined,
    durationMs: number,
    kind: 'SERVER' | 'CLIENT' | 'INTERNAL' | 'PRODUCER' | 'CONSUMER',
  ): void => {
    if (!token) return;
    token.spanCount += 1;
    token.childDurationMs += durationMs;
    const isDbSpan =
      spanName.startsWith('db.') ||
      spanName.includes('Repository.') ||
      spanName.includes('Repo.');
    const isHttpSpanName =
      spanName.startsWith('GET ') ||
      spanName.startsWith('POST ') ||
      spanName.startsWith('PUT ') ||
      spanName.startsWith('PATCH ') ||
      spanName.startsWith('DELETE ') ||
      spanName.startsWith('HEAD ') ||
      spanName.startsWith('OPTIONS ') ||
      spanName.startsWith('http.');
    const isNonHttpClient =
      isDbSpan ||
      spanName.startsWith('redis.') ||
      spanName.startsWith('cache.') ||
      spanName.startsWith('grpc.') ||
      spanName.startsWith('rpc.') ||
      spanName.startsWith('amqp.') ||
      spanName.startsWith('kafka.');
    if (isHttpSpanName || (kind === 'CLIENT' && !isNonHttpClient)) {
      token.httpSpanCount += 1;
    }
    if (isDbSpan) {
      token.dbSpanCount += 1;
    }
    if (durationMs > token.slowestSpanMs) {
      token.slowestSpanMs = durationMs;
      token.slowestSpanName = spanName;
    }
    if (stage !== undefined) {
      const sIdx = STAGE_INDEX_MAP.get(stage);
      if (sIdx !== undefined) {
        token.stageTimings[sIdx] = (token.stageTimings[sIdx] ?? 0) + durationMs;
        token.flags |= TOK_HAS_STAGE_TIMINGS;
      }
    }
    const nextCount = (token.childNameCounts.get(spanName) ?? 0) + 1;
    token.childNameCounts.set(spanName, nextCount);
    if (nextCount >= 5) {
      token.flags |= TOK_N_PLUS_ONE;
    }
  };

  const buildExceptionEvents = (error: unknown, timeMs: number): SpanEventRecord[] => {
    const chain = unwrapErrorChain(error, 5);
    const events: SpanEventRecord[] = [];
    for (const node of chain) {
      const described = describeThrownRecord(node);
      events.push({
        name: 'exception',
        timeMs,
        attributes: {
          'exception.type': described.name,
          'exception.message': described.message,
          ...(described.stack ? { 'exception.stacktrace': described.stack } : {}),
        },
      });
    }
    return events;
  };

  const recycleToken = (token: RequestToken): void => {
    if (tokenPool.length >= 64) return;
    token.ctx = undefined as unknown as Context;
    token.traceCtx = UNTRACEABLE_SENTINEL;
    token.childNameCounts.clear();
    token.stageTimings.fill(0);
    token.userContext = undefined;
    token.activeSpanIds.length = 0;
    token.slowestSpanName = undefined;
    token.clsRef = undefined;
    token.pendingStages = -1;
    tokenPool.push(token);
  };

  const finalizeRequest = (
    token: RequestToken,
    statusCode: number,
    reqBytes: number,
    resBytes: number,
    aborted: boolean,
    error?: unknown,
  ): void => {
    if ((token.flags & TOK_ENDED) !== 0) {
      if (error !== undefined && (token.flags & TOK_IGNORED) === 0) {
        const now = Date.now();
        const described = describeThrownRecord(error);
        const fp = computeErrorFingerprint(error, token.routePattern);
        const span = buildSpanRecord({
          traceId: token.traceCtx.traceId,
          spanId: generateSpanId(),
          parentSpanId: token.traceCtx.spanId,
          traceState: token.traceCtx.traceState,
          name: `error:${described.name}`,
          kind: 'INTERNAL',
          startTimeMs: now,
          durationMs: 0,
          statusCode: statusCode >= 400 ? statusCode : 499,
          error: true,
          attributes: {
            'error.type': described.name,
            'error.handled': false,
            'nextrush.error.fingerprint': fp,
            'exception.message': described.message,
          },
          events: buildExceptionEvents(error, now),
          maxAttributesPerSpan,
          maxEventsPerSpan,
          redactor,
        });
        emitSpan(span, token.localTraceKey);
      }
      return;
    }
    token.flags |= TOK_ENDED;
    inFlight = Math.max(0, inFlight - 1);
    if ((token.flags & TOK_SAMPLED_TRACKED) !== 0) {
      token.flags &= ~TOK_SAMPLED_TRACKED;
      decrementSampledTraceCount();
      activeTokensBySeq.delete(token.requestSeqId);
      activeSeqByTraceId.delete(token.traceCtx.traceId);
    }

    const durationMs = Math.max(0, monotonicNowMs() - token.startMs);
    const sIdx = statusClassIndex(statusCode, aborted);
    const tIdx = token.tier === 'default' ? 0 : (tierIndexMap.get(token.tier) ?? 0);
    const slot = slotIndexFor(token.routeId, sIdx, tIdx);
    const isError = statusCode >= 500 || aborted || error !== undefined;

    if ((token.flags & TOK_IGNORED) !== 0) {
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
    if (
      decision.sampled &&
      token.traceCtx.traceId !== UNTRACEABLE_SENTINEL.traceId &&
      token.traceCtx.spanId !== UNTRACEABLE_SENTINEL.spanId
    ) {
      bank.record(slot, durationMs, reqBytes, resBytes, token.traceCtx.traceId, token.traceCtx.spanId);
    } else {
      bank.record(slot, durationMs, reqBytes, resBytes);
    }
    hdr?.recordMs(durationMs);

    const shouldEmitWideEvent =
      wideEventsMode === 'all' ||
      (wideEventsMode === 'sampled' && decision.sampled) ||
      (wideEventsMode === 'errors' && isError && (decision.sampled || decision.reason === 'error'));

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
        const cpuEndUs = safeReadCpuTimeUs();
        if (cpuEndUs !== undefined && cpuEndUs >= token.cpuStartUs) {
          attrs['thread.cpu_time_us'] = Math.round(cpuEndUs - token.cpuStartUs);
        }
      }

      const selfTimeMs = Math.max(0, Math.round((durationMs - token.childDurationMs) * 100) / 100);
      const nPlusOne = (token.flags & TOK_N_PLUS_ONE) !== 0;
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
        if ((token.flags & TOK_HAS_STAGE_TIMINGS) !== 0) {
          const timingsObj: Record<string, number> = {};
          for (let i = 0; i < PIPELINE_STAGES.length; i++) {
            const v = token.stageTimings[i] ?? 0;
            if (v > 0) {
              timingsObj[PIPELINE_STAGES[i]!] = Math.round(v * 100) / 100;
            }
          }
          attrs['nextrush.diag.stage_timings'] = JSON.stringify(timingsObj);
        }
      }

      let hasUntrustedAttrs = false;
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
          hasUntrustedAttrs = true;
          for (const [k, v] of Object.entries(token.userContext.attributes)) {
            attrs[k] = v;
          }
        }
      }

      let events: SpanEventRecord[] | undefined;
      if (error !== undefined) {
        hasUntrustedAttrs = true;
        const described = describeThrownRecord(error);
        const fp = computeErrorFingerprint(error, token.routePattern);
        attrs['error.type'] = described.name;
        attrs['error.handled'] = false;
        attrs['nextrush.error.fingerprint'] = fp;
        attrs['exception.message'] = described.message;
        if (typeof error === 'object' && error !== null) {
          const e = error as { code?: unknown; fix?: unknown; docs?: unknown; retryable?: unknown };
          if (typeof e.code === 'string') attrs['nextrush.error.code'] = e.code;
          if (typeof e.fix === 'string') attrs['nextrush.error.fix'] = e.fix;
          if (typeof e.docs === 'string') attrs['nextrush.error.docs'] = e.docs;
          if (typeof e.retryable === 'boolean') attrs['nextrush.error.retryable'] = e.retryable;
        }
        if (typeof described.stack === 'string') {
          const srcAttrs = safeSourceContext(described.stack);
          if (srcAttrs !== undefined) {
            Object.assign(attrs, srcAttrs);
          }
        }
        events = buildExceptionEvents(error, Date.now());
      }

      let emittedSpanAttrs: Record<string, string | number | boolean> | undefined;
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
          trustedStaticAttrs: !hasUntrustedAttrs,
          events,
          maxAttributesPerSpan,
          maxEventsPerSpan,
          redactor,
        });
        emittedSpanAttrs = span.attributes;
        emitSpan(span, token.localTraceKey);
      }

      if (shouldEmitWideEvent && sinks.length > 0) {
        const redactedAttrs = emittedSpanAttrs ?? (hasUntrustedAttrs ? redactor.redactAttributes(attrs) : attrs) ?? {};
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
    if (token.pendingStages === 0) recycleToken(token);
  };

  const tokenPool: RequestToken[] = [];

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
            parsed === undefined || !trustParentSampling
              ? UNSAMPLED_HEAD_PROBE
              : ({ sampled: parsed.sampled, parentSpanId: parsed.parentId, traceId: parsed.traceId } as TraceContext),
            tier !== 'default' ? tier : undefined,
          );
      const wallStartMs = headDecision.sampled ? Date.now() : 0;
      const baggage =
        !ignored && acceptBaggage ? parseBaggage(ctx.get('baggage'), options.baggage, ctx) : undefined;

      let traceCtx: TraceContext;
      if (ignored || (!headDecision.sampled && !exposeTraceIdHeader && parsed === undefined && baggage === undefined)) {
        traceCtx = UNTRACEABLE_SENTINEL;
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
      if (traceCtx !== UNTRACEABLE_SENTINEL) {
        setTraceContext(ctx, traceCtx);
      }

      if (exposeTraceIdHeader && !ignored) {
        ctx.set('X-Trace-Id', traceCtx.traceId);
      }

      const cpuStartUs = traceCtx.sampled && captureCpuTime ? safeReadCpuTimeUs() : undefined;
      const requestSeqId = (nextRequestSeqId++) & 0x3fffffff;
      const localTraceKey =
        parsed !== undefined && !trustParentSampling && traceCtx.sampled && (replayEnabled || traceStream.clientCount > 0)
          ? String(requestSeqId)
          : '';
      const initialFlags = ignored ? TOK_IGNORED : 0;

      let token = tokenPool.pop();
      if (token !== undefined) {
        token.ctx = ctx;
        token.requestSeqId = requestSeqId;
        token.localTraceKey = localTraceKey;
        token.startMs = startMs;
        token.wallStartMs = wallStartMs;
        token.cpuStartUs = cpuStartUs;
        token.traceCtx = traceCtx;
        token.routeId = UNMATCHED_ROUTE_ID;
        token.routePattern = UNMATCHED_ROUTE_PATTERN;
        token.methodId = 0;
        token.tier = tier;
        token.ttftMs = undefined;
        token.streamTokens = 0;
        token.flags = initialFlags;
        token.spanCount = 0;
        token.childDurationMs = 0;
        token.dbSpanCount = 0;
        token.httpSpanCount = 0;
        token.slowestSpanName = undefined;
        token.slowestSpanMs = 0;
        token.userContext = undefined;
        token.pendingStages = 0;
        token.clsRef = undefined;
      } else {
        token = {
          ctx,
          requestSeqId,
          localTraceKey,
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
          flags: initialFlags,
          spanCount: 0,
          childDurationMs: 0,
          dbSpanCount: 0,
          httpSpanCount: 0,
          slowestSpanName: undefined,
          slowestSpanMs: 0,
          childNameCounts: new Map<string, number>(),
          stageTimings: new Float64Array(PIPELINE_STAGES.length),
          userContext: undefined,
          pendingStages: 0,
          activeSpanIds: [],
          clsRef: undefined,
        };
      }
      if (traceCtx.sampled && !ignored) {
        token.flags |= TOK_SAMPLED_TRACKED;
        incrementSampledTraceCount();
        activeTokensBySeq.set(requestSeqId, token);
        activeSeqByTraceId.set(traceCtx.traceId, requestSeqId);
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
      const ctxWithPeek = token.ctx as unknown as {
        _peekState?: () => Partial<Record<symbol, unknown>> | undefined;
        state?: unknown;
      };
      let rawState: Partial<Record<symbol, unknown>> | undefined;
      try {
        rawState =
          typeof ctxWithPeek._peekState === 'function'
            ? ctxWithPeek._peekState()
            : (ctxWithPeek.state as Partial<Record<symbol, unknown>> | undefined);
      } catch {
        rawState = undefined;
      }
      const prefix = rawState !== undefined ? rawState[ROUTE_PREFIX_KEY] : undefined;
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
          while (nextSubRouteId >= 2 && routePatterns.has(nextSubRouteId)) {
            nextSubRouteId--;
          }
          if (nextSubRouteId >= 2) {
            mapped = nextSubRouteId--;
            prefixedAllocatedIds.add(mapped);
            prefixedRouteIds.set(cacheKey, mapped);
          } else {
            mapped = DYNAMIC_OVERFLOW_ROUTE_ID;
          }
        }
        boundedId = mapped;
      } else if (prefixedAllocatedIds.has(boundedId)) {
        let remapped = directRemapIds.get(boundedId);
        if (remapped === undefined) {
          while (nextSubRouteId >= 2 && routePatterns.has(nextSubRouteId)) {
            nextSubRouteId--;
          }
          remapped = nextSubRouteId >= 2 ? nextSubRouteId-- : DYNAMIC_OVERFLOW_ROUTE_ID;
          directRemapIds.set(boundedId, remapped);
        }
        boundedId = remapped;
      }
      token.routeId = boundedId;
      token.routePattern = boundedId === DYNAMIC_OVERFLOW_ROUTE_ID ? 'DYNAMIC_OVERFLOW' : routePattern;
      token.methodId = methodId;
      if (boundedId !== DYNAMIC_OVERFLOW_ROUTE_ID && routePatterns.get(boundedId) !== routePattern) {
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
      if (!token || !token.traceCtx.sampled || (token.flags & TOK_IGNORED) !== 0) return undefined;
      if (childStageSpansMode === 'none') return undefined;
      if (stage === 'middleware' || (typeof stage === 'string' && stage.startsWith('class.'))) {
        token.flags |= TOK_HAS_MIDDLEWARE;
      } else if (
        stage === 'handler' &&
        (token.flags & TOK_HAS_MIDDLEWARE) === 0 &&
        childStageSpansMode !== 'all' &&
        stageOpts?.attributes === undefined
      ) {
        return undefined;
      }
      if (token.spanCount >= maxSpansPerTrace) {
        droppedSpans += 1;
        return undefined;
      }
      if (token.pendingStages < 0) return undefined;
      const stack = token.activeSpanIds;
      const parentSpanId = stack.length > 0 ? (stack[stack.length - 1] ?? token.traceCtx.spanId) : token.traceCtx.spanId;
      const seqHex = ((nextStageSpanSeq++) >>> 0).toString(16).padStart(8, '0');
      const spanId = `${token.traceCtx.spanId.slice(0, 8)}${seqHex}`;
      stack.push(spanId);
      token.pendingStages += 1;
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
      if (!token || !stageToken) return;
      if (token.pendingStages < 0) return;
      if (token.pendingStages > 0) token.pendingStages -= 1;
      if ((token.flags & TOK_ENDED) !== 0) {
        if (token.pendingStages === 0) recycleToken(token);
        return;
      }
      if (!token.traceCtx.sampled || (token.flags & TOK_IGNORED) !== 0) return;
      const stack = token.activeSpanIds;
      if (stack.length > 0) {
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
      let events: SpanEventRecord[] | undefined;
      if (error !== undefined) {
        const described = describeThrownRecord(error);
        attrs['error.type'] = described.name;
        attrs['exception.message'] = described.message;
        events = buildExceptionEvents(error, Date.now());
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
        trustedStaticAttrs: stageToken.attributes === undefined && error === undefined,
        events,
        maxAttributesPerSpan,
        maxEventsPerSpan,
        redactor,
      });
      emitSpan(span, token.localTraceKey);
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
      if (!token || token.ttftMs !== undefined || (token.flags & TOK_ENDED) !== 0) return;
      token.ttftMs = ttftMs;
    },

    onStreamTokens(rawToken: unknown, count: number): void {
      const token = rawToken as RequestToken | undefined;
      if (!token || count <= 0 || (token.flags & TOK_ENDED) !== 0) return;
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
    runInContext<T>(rawToken: unknown, run: () => T): T {
      const token = rawToken as RequestToken | undefined;
      if (sampledClsStore === undefined || !token?.traceCtx.sampled) {
        return run();
      }
      const ref = (token.clsRef ??= {
        traceId: token.traceCtx.traceId,
        spanId: token.traceCtx.spanId,
        sampled: true,
        ...(token.traceCtx.traceState !== undefined ? { traceState: token.traceCtx.traceState } : {}),
        activeSpanIds: token.activeSpanIds,
        ...(observeHandleRef !== undefined ? { observeHandle: observeHandleRef } : {}),
        requestSeqId: token.requestSeqId,
      });
      return sampledClsStore.run(ref, run);
    },
  };

  const runInContextHook = <T>(rawToken: unknown, run: () => T): T =>
    observer.runInContext ? observer.runInContext(rawToken, run) : run();
  const irPassConfig = Object.freeze({
    childStageSpansMode,
    serverTiming: options.serverTiming === true,
    runInContext: runInContextHook,
  });
  const optionsClosedIrPass = (
    ir: Parameters<typeof applyTelemetryIRPass>[0],
    obs: Parameters<typeof applyTelemetryIRPass>[1],
    stackStages?: GlobalStackStages,
  ): ReturnType<typeof applyTelemetryIRPass> =>
    applyTelemetryIRPass(ir, obs ?? observer, {
      childStageSpansMode: irPassConfig.childStageSpansMode,
      serverTiming: irPassConfig.serverTiming,
      ...(stackStages !== undefined ? { stackStages } : {}),
      envelopeHooks: {
        ...(typeof irPassConfig.runInContext === 'function'
          ? { runInContext: irPassConfig.runInContext }
          : {}),
        isSampled: (token: unknown): boolean => {
          const sampled = (token as { readonly traceCtx?: { readonly sampled?: boolean } } | undefined)
            ?.traceCtx?.sampled;
          return sampled === true;
        },
      },
    });

  const instance: TelemetryInstance = {
    observer,

    middleware(): Middleware {
      const mw = ((ctx: Context, next?: () => Promise<void>): Promise<void> => {
        const rec = ctx as unknown as Record<symbol, { readonly observer?: unknown; readonly token?: RequestToken } | undefined>;
        const carrier = rec[TELEMETRY_CARRIER_KEY];
        const managedByCore = carrier?.observer === observer && carrier.token !== undefined;
        const token = managedByCore
          ? carrier.token
          : (observer.onRequestStart(ctx, monotonicNowMs() * 1_000_000) as RequestToken);

        if (!managedByCore) {
          const rp = (ctx as unknown as { readonly routePattern?: string }).routePattern;
          if (typeof rp === 'string' && rp.length > 0) {
            observer.onRouteMatched?.(token, UNMATCHED_ROUTE_ID, rp, 0);
          }
        }

        const finish = (aborted: boolean): void => {
          if (options.serverTiming && (token.flags & TOK_ENDED) === 0) {
            const dur = Math.max(0, monotonicNowMs() - token.startMs);
            const val = `${serviceTimingMetric};dur=${formatTimingMs(Math.round(dur * 100) / 100, 2)}`;
            appendServerTimingHeader(ctx, val);
          }
          if (!managedByCore) {
            const clRaw = ctx.get('content-length');
            const reqBytes = clRaw ? Number.parseInt(clRaw, 10) || 0 : 0;
            const status = ctx.status || 200;
            const caughtErr = status >= 500 ? (ctx as unknown as Record<symbol, unknown>)[CAUGHT_ERROR_KEY] : undefined;
            finalizeRequest(token, status, reqBytes, 0, aborted, caughtErr);
          }
        };

        let res: unknown;
        try {
          res = next ? next() : ctx.next();
        } catch (err) {
          ctx.status = ctx.status >= 400 ? ctx.status : 500;
          finish(false);
          return Promise.reject(toSpanError(err));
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

      Object.defineProperty(mw, 'telemetryObserver', {
        value: observer,
        enumerable: false,
        configurable: true,
      });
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
          clockClamped: getClockClamped(),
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
      return executeWithSpan(name, fn, spanOptions, makeWithSpanRuntime());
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
      for (const activeTok of activeTokensBySeq.values()) {
        if ((activeTok.flags & TOK_SAMPLED_TRACKED) !== 0) {
          activeTok.flags &= ~TOK_SAMPLED_TRACKED;
          decrementSampledTraceCount();
        }
      }
      activeTokensBySeq.clear();
      activeSeqByTraceId.clear();
      traceStream.closeAll();
      for (const sink of sinks) {
        if (typeof sink.shutdown === 'function') {
          let timer: ReturnType<typeof setTimeout> | undefined;
          const timeoutState = { fired: false };
          const timeoutPromise = new Promise<void>((resolve) => {
            timer = setTimeout(() => {
              timeoutState.fired = true;
              resolve();
            }, 2500);
            if (typeof timer === 'object' && typeof (timer as { unref?: () => void }).unref === 'function') {
              (timer as { unref: () => void }).unref();
            }
          });
          try {
            await Promise.race([Promise.resolve().then(() => sink.shutdown?.(2500)), timeoutPromise]);
            if (timeoutState.fired && !isProd) {
              console.warn(`[TELEMETRY_SINK_SHUTDOWN_TIMEOUT] Sink "${sink.id ?? 'anonymous'}" timed out during shutdown.`);
            }
          } catch (err) {
            sinkErrors += 1;
            if (!isProd) {
              console.warn(
                `[TELEMETRY_SINK_SHUTDOWN_ERROR] Sink "${sink.id ?? 'anonymous'}" failed during shutdown:`,
                describeThrownRecord(err).message,
              );
            }
          } finally {
            if (timer !== undefined) {
              clearTimeout(timer);
            }
          }
        }
      }
    },
  };

  const resolveActiveToken = (traceId?: string): RequestToken | undefined => {
    const active = sampledClsStore?.get();
    if (active?.requestSeqId !== undefined) {
      return activeTokensBySeq.get(active.requestSeqId);
    }
    const tid = traceId ?? active?.traceId;
    if (tid === undefined) return undefined;
    const seq = activeSeqByTraceId.get(tid);
    return seq !== undefined ? activeTokensBySeq.get(seq) : undefined;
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
      const activeTok = resolveActiveToken(span.traceId);
      if (activeTok !== undefined) {
        if (activeTok.spanCount >= maxSpansPerTrace) {
          droppedSpans += 1;
          return;
        }
        trackChildSpan(activeTok, span.name, undefined, span.durationMs, span.kind);
      }
      if (replayEnabled || traceStream.clientCount > 0) {
        const localKey = activeTok?.localTraceKey;
        traceStream.push(span, true, localKey === '' ? undefined : localKey);
      }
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
      const tok = resolveActiveToken();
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
      const tok = resolveActiveToken(active?.traceId);
      const route = tok?.routePattern ?? '';
      const fp = computeErrorFingerprint(error, route);
      const described = describeThrownRecord(error);
      const now = Date.now();
      const safeTags = tags ? redactor.redactAttributes(tags) : undefined;
      if (typeof described.stack === 'string' && safeTags !== undefined) {
        const srcAttrs = safeSourceContext(described.stack);
        if (srcAttrs !== undefined) {
          Object.assign(safeTags, srcAttrs);
        }
      }
      const srcExtra =
        typeof described.stack === 'string' && safeTags === undefined
          ? safeSourceContext(described.stack)
          : undefined;
      const span = buildSpanRecord({
        traceId: active?.traceId ?? generateTraceId(),
        spanId: generateSpanId(),
        parentSpanId:
          active?.activeSpanIds && active.activeSpanIds.length > 0
            ? active.activeSpanIds[active.activeSpanIds.length - 1]
            : active?.spanId,
        name: `error:${described.name}`,
        kind: 'INTERNAL',
        startTimeMs: now,
        durationMs: 0,
        statusCode: 500,
        error: true,
        attributes: {
          ...(safeTags ?? {}),
          ...(srcExtra ?? {}),
          'error.type': described.name,
          'error.handled': true,
          'nextrush.error.fingerprint': fp,
          'exception.message': described.message,
        },
        maxAttributesPerSpan,
        maxEventsPerSpan,
        events: buildExceptionEvents(error, now),
        redactor,
      });
      emitSpan(span, tok?.localTraceKey);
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
    getExemplars(): readonly ExemplarRecord[] {
      const out: ExemplarRecord[] = [];
      for (const routeId of activeRouteIds) {
        for (let t = 0; t < tierNames.length; t++) {
          for (let s = 0; s < STATUS_CLASSES.length; s++) {
            const slot = slotIndexFor(routeId, s, t);
            const list = bank.getExemplarsForSlot(slot);
            for (const item of list) {
              out.push(item);
            }
          }
        }
      }
      return out;
    },
    isClsAvailable(): boolean {
      return sampledClsStore !== undefined;
    },
  };

  observer.irPass = (inputIr, obs, stack) =>
    optionsClosedIrPass(inputIr, obs, stack);
  observer.shutdown = () => instance.shutdown();
  observer.flush = () => instance.flush().then(() => undefined);
  observer.mountEndpoints = () => undefined;
  const LOG_SEVERITY_NUMBERS: Readonly<Record<string, number>> = {
    DEBUG: 5,
    INFO: 9,
    WARN: 13,
    ERROR: 17,
  };
  (observer as unknown as {
    emitLog?: (level: string, message: string, attributes?: Record<string, string | number | boolean>) => void;
  }).emitLog = (level, message, attributes) => {
    const normalizedLevel = (level in LOG_SEVERITY_NUMBERS ? level : 'INFO') as CorrelatedLogRecord['severityText'];
    internalApi.emitLog({
      timeMs: Date.now(),
      severityNumber: LOG_SEVERITY_NUMBERS[normalizedLevel] ?? 9,
      severityText: normalizedLevel,
      body: message,
      ...(attributes !== undefined ? { attributes } : {}),
    });
  };
  TELEMETRY_INTERNAL_MAP.set(instance, internalApi);

  return instance;
}

export function telemetry(options: TelemetryOptions): Middleware {
  return createTelemetry(options).middleware();
}
