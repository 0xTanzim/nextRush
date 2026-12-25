import type {
  Middleware,
  RouteHandler,
  TelemetryObserver,
} from '@nextrush/types';
import { isThenable } from '@nextrush/http-codec/thenable';
import { OTEL_SINK_FACTORY_KEY } from '@nextrush/otel';
import {
  OBSERVE_ATTACH_CAPABILITIES_KEY,
  OBSERVE_HANDLE_KEY,
  OBSERVE_RUN_SYNC_SPAN_KEY,
  OBSERVE_SAMPLED_CHECK_KEY,
  OBSERVE_TRACE_SERVICES_KEY,
  OBSERVE_TRACER_CLASS_KEY,
} from '@nextrush/stage-meta';

import {
  computeErrorFingerprint,
  createTelemetry,
  createTracedFetch,
  decrementSampledTraceCount,
  describeThrownRecord,
  generateSpanId,
  generateTraceId,
  getActiveSpanRef,
  getTelemetryInternal,
  incrementSampledTraceCount,
  isProductionEnvironment,
  isSampledTraceActive,
  runInAmbientSpanContext,
  TelemetryConfigError,
  type ActiveSpan,
  type BaggagePolicy,
  type CardinalityOptions,
  type CorrelatedLogRecord,
  type EndpointAuthOptions,
  type ExemplarRecord,
  type FetchLike,
  type FlushResult,
  type IgnoreRule,
  type LogCorrelation,
  type MetricLabels,
  type ObserveRuntimePatch,
  type RedactionOptions,
  type RequestUserContext,
  type SpanExportRecord,
  type SpanLimitsOptions,
  type SpanOptions,
  type TelemetryInstance,
  type TelemetryOptions,
  type TelemetrySink,
  type TelemetrySnapshot,
  type TenantTier,
  type TraceTimelineFrame,
} from '@nextrush/telemetry';

import { getActiveObserveHandle, runWithObserveHandle } from './observe-als';
import { isEphemeralIsolate, validateObserveConfig } from './observe-lifecycle';
import { attachObserveEndpoints } from './observe-endpoints';
import { readEnv } from './otel-env';
import {
  buildAgentReport,
  buildDoctorReport,
  type AgentReport,
  type AgentReportErrorGroup,
  type AgentReportOptions,
  type AgentReportRouteSummary,
  type DoctorCheck,
  type DoctorReport,
} from './observe-report';
import { wrapObjectMethods } from './observe-wrap-object';

export type SpanAttributeKey =
  | 'db.system'
  | 'db.operation.name'
  | 'db.collection.name'
  | 'gen_ai.system'
  | 'gen_ai.request.model'
  | 'messaging.system'
  | 'cache.hit'
  | (string & {});

export type SpanAttributes = Readonly<Partial<Record<SpanAttributeKey, string | number | boolean>>>;

export type CustomContext = Readonly<Record<string, string | number | boolean | undefined>>;

export type ObserveContextInput = RequestUserContext & {
  readonly attributes?: Readonly<Record<string, string | number | boolean>> & CustomContext;
};

export type TraceServicesConfig =
  | boolean
  | {
      readonly include?: readonly ((new (...args: never[]) => unknown) | RegExp | ((ctor: new (...args: never[]) => unknown) => boolean))[];
      readonly exclude?: readonly ((new (...args: never[]) => unknown) | RegExp | ((ctor: new (...args: never[]) => unknown) => boolean))[];
    };

export interface ProfilerLike {
  handler?: (opts?: EndpointAuthOptions & { readonly allowInProduction?: boolean }) => RouteHandler;
  shutdown?: () => Promise<void> | void;
}

export interface ObserveEndpointsOption extends EndpointAuthOptions {
  readonly metrics?: boolean;
  readonly traces?: boolean;
  readonly replayBufferSize?: number;
  readonly authorizeControl?: (ctx: import('@nextrush/types').Context) => boolean | Promise<boolean>;
}

export interface ObserveOptions {
  readonly service?: string;
  readonly namespace?: string;
  readonly version?: string;
  readonly release?: string;
  readonly commitSha?: string;
  readonly instanceId?: string;
  readonly environment?: string;
  readonly exportTo?: string;
  readonly tracesUrl?: string;
  readonly metricsUrl?: string;
  readonly logsUrl?: string;
  readonly allowPrivateTargets?: boolean;
  readonly headers?: Readonly<Record<string, string>>;
  readonly protocol?: 'auto' | 'http/protobuf' | 'http/json';
  readonly sample?: number;
  readonly slowMs?: number;
  readonly captureErrors?: boolean;
  readonly errorSampleCapPerSec?: number;
  readonly ignore?: readonly IgnoreRule[];
  readonly traceServices?: TraceServicesConfig;
  readonly wideEvents?: 'sampled' | 'errors' | 'all' | false;
  readonly limits?: SpanLimitsOptions;
  readonly redact?: RedactionOptions;
  readonly baggage?: BaggagePolicy;
  readonly cardinality?: CardinalityOptions & {
    readonly alwaysSampleTiers?: readonly TenantTier[];
  };
  readonly endpoints?: 'dev' | false | ObserveEndpointsOption;
  readonly metricsIntervalMs?: number;
  readonly sinks?: readonly TelemetrySink[];
  readonly profiler?: ProfilerLike;
  readonly sourceContext?: false | ((stack: string) => Readonly<Record<string, string | number | boolean>> | undefined);
  readonly onError?: (error: unknown) => void;
  readonly childStageSpans?: 'middleware-and-async' | 'all' | 'none';
  readonly defaultHandle?: boolean;
  readonly advanced?: Partial<TelemetryOptions>;
}

import { parseOtelEnv, type ParsedOtelEnv } from './otel-env';
export {
  parseOtelEnv,
  type AgentReport,
  type AgentReportErrorGroup,
  type AgentReportOptions,
  type AgentReportRouteSummary,
  type DoctorCheck,
  type DoctorReport,
  type ParsedOtelEnv,
};

export const DEFAULT_IGNORE_ROUTES: readonly IgnoreRule[] = Object.freeze([
  '/_nextrush/*',
  '/health',
  '/healthz',
  '/ready',
  '/readyz',
  '/favicon.ico',
]);

function generateInstanceId(): string {
  if (typeof globalThis.crypto !== 'undefined' && typeof globalThis.crypto.randomUUID === 'function') {
    return globalThis.crypto.randomUUID();
  }
  return `inst_${generateTraceId().slice(0, 16)}`;
}

function isSpanOptionsObj(value: unknown): value is SpanOptions {
  if (typeof value !== 'object' || value === null) return false;
  return 'kind' in value || 'attributes' in value || 'links' in value || 'ctx' in value;
}

function normalizeSpanOptions(attrsOrOpts?: SpanAttributes | SpanOptions): SpanOptions | undefined {
  if (attrsOrOpts === undefined) return undefined;
  if (isSpanOptionsObj(attrsOrOpts)) return attrsOrOpts;
  const clean: Record<string, string | number | boolean> = {};
  for (const [k, v] of Object.entries(attrsOrOpts)) {
    if (v !== undefined) clean[k] = v;
  }
  return { attributes: clean };
}

export abstract class Tracer {
  abstract trace<T>(
    name: string,
    fn: (span: ActiveSpan) => T,
    attrsOrOpts?: SpanAttributes | SpanOptions,
  ): T;
  abstract wrap<T extends (...args: never[]) => unknown>(fn: T, name?: string): T;
  abstract wrap<T extends Record<string, unknown>>(namespace: string, target: T): T;
  abstract readonly fetch: FetchLike;
  abstract captureError(error: unknown, tags?: Readonly<Record<string, string | number | boolean>>): string;
  abstract setContext(context: ObserveContextInput): void;
  abstract logContext(): LogCorrelation | undefined;
  abstract emitLog(
    level: CorrelatedLogRecord['severityText'],
    message: string,
    attributes?: Readonly<Record<string, string | number | boolean>>,
  ): void;
  abstract count(name: string, value?: number, labels?: MetricLabels): void;
  abstract timing(name: string, durationMs: number, labels?: MetricLabels): void;
  abstract runBackground<T>(name: string, fn: (span: ActiveSpan) => T): T;
  abstract getRecentTraces(limit?: number): readonly TraceTimelineFrame[];
  abstract toAgentReport(limitOrOptions?: number | AgentReportOptions): AgentReport;
}

export interface ObserveHandle extends Tracer {
  readonly observer: TelemetryObserver;
  readonly telemetry: TelemetryInstance;
  middleware(): Middleware;
  snapshot(): TelemetrySnapshot;
  toPrometheus(): string;
  configure(patch: ObserveRuntimePatch): void;
  doctor(): DoctorReport;
  flush(timeoutMs?: number): Promise<FlushResult>;
  shutdown(): Promise<void>;
}

export const NOOP_SPAN: ActiveSpan = {
  traceId: '00000000000000000000000000000000',
  spanId: '0000000000000000',
  setAttribute() {
    return;
  },
  addEvent() {
    return;
  },
  setStatus() {
    return;
  },
  recordException() {
    return;
  },
  end() {
    return;
  },
};

export function createNoopTracer(): Tracer {
  const defaultFetch: FetchLike = (input, init) => globalThis.fetch(input, init);
  return {
    trace<T>(_name: string, fn: (span: ActiveSpan) => T): T {
      return fn(NOOP_SPAN);
    },
    wrap(first: unknown, second?: unknown): unknown {
      if (typeof first === 'string' && typeof second === 'object' && second !== null) {
        return second;
      }
      return first;
    },
    fetch: defaultFetch,
    captureError(error: unknown): string {
      return computeErrorFingerprint(error);
    },
    setContext() {
      return;
    },
    logContext(): undefined {
      return undefined;
    },
    emitLog() {
      return;
    },
    count() {
      return;
    },
    timing() {
      return;
    },
    runBackground<T>(_name: string, fn: (span: ActiveSpan) => T): T {
      return fn(NOOP_SPAN);
    },
    getRecentTraces(): readonly TraceTimelineFrame[] {
      return [];
    },
    toAgentReport(): AgentReport {
      return {
        schema: 'nextrush.agent-report.v2',
        service: { name: 'noop', version: '0.0.0', environment: 'test', clockClamped: false },
        capturedAt: new Date().toISOString(),
        summary: {
          inFlight: 0,
          activeRoutes: 0,
          droppedSpans: 0,
          droppedLogs: 0,
          sinkErrors: 0,
          errorStormThrottled: 0,
          cardinalityOverflows: 0,
        },
        topRoutes: [],
        routes: [],
        errors: [],
        causalBreakdown: { selfMs: 0, dbMs: 0, httpMs: 0, middlewareMs: 0 },
        genAi: { ttftP50Ms: 0, ttftP99Ms: 0, streamAbortCount: 0, totalStreamTokens: 0 },
        subsystemHealth: { clsAvailable: false, otelCircuitState: 'disabled' },
        recentTraces: [],
        hints: [],
      };
    },
  } as Tracer;
}

const SEVERITY_NUMBERS: Readonly<Record<CorrelatedLogRecord['severityText'], number>> = {
  TRACE: 1,
  DEBUG: 5,
  INFO: 9,
  WARN: 13,
  ERROR: 17,
  FATAL: 21,
};

let defaultObserveHandle: ObserveHandle | undefined;
const liveObserveHandles: ObserveHandle[] = [];

interface CapabilityRegistryLike {
  // oxlint-disable-next-line typescript/no-unnecessary-type-parameters
  get<T>(key: symbol | string): T | undefined;
  delete(key: symbol | string): boolean;
}

export function getDefaultObserveHandle(): ObserveHandle | undefined {
  return defaultObserveHandle;
}

export function setDefaultObserveHandle(handle: ObserveHandle | undefined): void {
  defaultObserveHandle = handle;
}

export function observe(serviceOrOptions?: string | ObserveOptions): ObserveHandle {
  const opts: ObserveOptions =
    typeof serviceOrOptions === 'string' ? { service: serviceOrOptions } : (serviceOrOptions ?? {});
  const env = parseOtelEnv();

  if (opts.version !== undefined && opts.release !== undefined && opts.version !== opts.release) {
    throw new TelemetryConfigError(
      'TELEMETRY_INVALID_CONFIG',
      `Conflicting version ("${opts.version}") and release ("${opts.release}") in observe().`,
      'Provide either `version` or `release` (they both map to `service.version`), or set them to the same value.',
    );
  }

  validateObserveConfig(opts, env);

  const serviceName = opts.service ?? env.serviceName ?? 'nextrush-app';
  const serviceVersion = opts.version ?? opts.release;
  const environment = opts.environment ?? readEnv('NODE_ENV') ?? 'production';
  const isProd = isProductionEnvironment(environment);
  let lazyInstanceId = opts.instanceId;
  const getInstanceId = (): string => (lazyInstanceId ??= generateInstanceId());
  const sampleRatio = env.disabled ? 0 : (opts.sample ?? env.sampleRatio);
  const ignoreRules = opts.ignore ?? DEFAULT_IGNORE_ROUTES;
  const traceServices: TraceServicesConfig = opts.traceServices ?? true;
  const endpointsOpt = opts.endpoints ?? 'dev';
  const replayBufferSize =
    endpointsOpt === false
      ? 0
      : typeof endpointsOpt === 'object' && endpointsOpt.replayBufferSize !== undefined
        ? endpointsOpt.replayBufferSize
        : 50;

  const tel = createTelemetry({
    ...opts.advanced,
    serviceName,
    serviceNamespace: opts.namespace,
    serviceVersion,
    commitSha: opts.commitSha,
    instanceId: opts.instanceId,
    environment,
    ignore: ignoreRules,
    limits: opts.limits,
    wideEvents: opts.wideEvents ?? 'sampled',
    replayBufferSize,
    cardinality: opts.cardinality ?? opts.advanced?.cardinality,
    baggage: opts.baggage ?? opts.advanced?.baggage,
    redaction: opts.redact ?? opts.advanced?.redaction,
    sampling: {
      ...opts.advanced?.sampling,
      ...(sampleRatio !== undefined ? { ratio: sampleRatio } : {}),
      ...(opts.slowMs !== undefined ? { slowRequestThresholdMs: opts.slowMs } : {}),
      ...(opts.captureErrors !== undefined ? { alwaysSampleErrors: opts.captureErrors } : {}),
      ...(opts.errorSampleCapPerSec !== undefined ? { errorSampleCapPerSec: opts.errorSampleCapPerSec } : {}),
      ...(opts.cardinality?.alwaysSampleTiers !== undefined
        ? { alwaysSampleTiers: opts.cardinality.alwaysSampleTiers }
        : {}),
    },
    sourceContext: opts.sourceContext ?? opts.advanced?.sourceContext,
    ...(opts.childStageSpans !== undefined ? { childStageSpans: opts.childStageSpans } : {}),
    sinks: [...(opts.sinks ?? []), ...(opts.advanced?.sinks ?? [])],
  });

  const internal = getTelemetryInternal(tel);
  if (internal === undefined) {
    throw new TelemetryConfigError(
      'TELEMETRY_INVALID_CONFIG',
      'Telemetry internal API unavailable.',
      'Ensure createTelemetry() comes from the matching @nextrush/telemetry build.',
    );
  }
  const otlpEndpoint = opts.exportTo ?? env.endpoint;
  const hasOtlpMetricsTarget =
    !env.disabled &&
    (otlpEndpoint !== undefined || opts.metricsUrl !== undefined || env.metricsUrl !== undefined);
  const hasOtlpTarget =
    hasOtlpMetricsTarget ||
    (!env.disabled &&
      (opts.tracesUrl !== undefined ||
        env.tracesUrl !== undefined ||
        opts.logsUrl !== undefined ||
        env.logsUrl !== undefined));

  let metricsTimer: ReturnType<typeof setInterval> | undefined;
  let lastOtelInitError: string | undefined;
  let otelSinkRef:
    | {
        flush?: (timeoutMs?: number) => Promise<void>;
        exportMetrics?: (snap: TelemetrySnapshot, exemplars?: readonly ExemplarRecord[]) => Promise<boolean>;
        stats?: () => Readonly<Record<string, unknown>>;
      }
    | undefined;
  let otelReadyPromise: Promise<void> | undefined;

  let bufferActive = false;
  let pendingSpans: SpanExportRecord[] = [];
  let pendingLogs: CorrelatedLogRecord[] = [];
  let lifecycleCleaned = false;
  const logStreamListeners = new Set<(record: CorrelatedLogRecord) => void>();
  let controlRevertTimer: ReturnType<typeof setTimeout> | undefined;

  const awaitOtelReady = async (timeoutMs = 2000): Promise<void> => {
    if (otelReadyPromise === undefined) return;
    let timer: ReturnType<typeof setTimeout> | undefined;
    await Promise.race([
      otelReadyPromise,
      new Promise<void>((resolve) => {
        timer = setTimeout(resolve, timeoutMs);
        if (typeof (timer as { unref?: () => void }).unref === 'function') {
          (timer as { unref: () => void }).unref();
        }
      }),
    ]).finally(() => {
      if (timer !== undefined) clearTimeout(timer);
    });
  };

  const cleanupObserveLifecycle = async (): Promise<void> => {
    if (lifecycleCleaned) return;
    lifecycleCleaned = true;
    await awaitOtelReady(1000);
    bufferActive = false;
    pendingSpans = [];
    pendingLogs = [];
    if (metricsTimer !== undefined) {
      clearInterval(metricsTimer);
      metricsTimer = undefined;
    }
    if (controlRevertTimer !== undefined) {
      clearTimeout(controlRevertTimer);
      controlRevertTimer = undefined;
    }
    logStreamListeners.clear();
    if (typeof opts.profiler?.shutdown === 'function') {
      await opts.profiler.shutdown();
    }
  };

  internal.addSink({
    id: 'observe-lifecycle',
    onLog(record: CorrelatedLogRecord): void {
      for (const listener of logStreamListeners) {
        try {
          listener(record);
        } catch {
          continue;
        }
      }
    },
    async flush(timeoutMs = 2000): Promise<void> {
      await awaitOtelReady(timeoutMs);
      if (otelSinkRef !== undefined && isEphemeralIsolate() && otelSinkRef.exportMetrics !== undefined) {
        await otelSinkRef.exportMetrics(tel.snapshot(), internal.getExemplars());
      }
    },
    shutdown(): Promise<void> {
      return cleanupObserveLifecycle();
    },
  });

  if (hasOtlpTarget) {
    bufferActive = true;
    internal.addSink({
      id: 'observe-startup-buffer',
      onSpan(span: SpanExportRecord): void {
        if (bufferActive && pendingSpans.length < 256) {
          pendingSpans.push(span);
        }
      },
      onLog(record: CorrelatedLogRecord): void {
        if (bufferActive && pendingLogs.length < 128) {
          pendingLogs.push(record);
        }
      },
    });
    const mergedHeaders = { ...(env.headers ?? {}), ...(opts.headers ?? {}) };
    interface OtelModShape {
      readonly createOtelSink?: (cfg: Record<string, unknown>) => TelemetrySink & {
        exportMetrics?: (snap: TelemetrySnapshot, exemplars?: readonly ExemplarRecord[]) => Promise<boolean>;
        stats?: () => Readonly<Record<string, unknown>>;
      };
      readonly loadOtelApi?: () => Promise<unknown>;
    }
    const preloadedFactory = (
      globalThis as unknown as Partial<
        Record<symbol, OtelModShape['createOtelSink'] | PromiseLike<OtelModShape>>
      >
    )[OTEL_SINK_FACTORY_KEY];
    const otelSource: Promise<OtelModShape> =
      typeof preloadedFactory === 'function'
        ? Promise.resolve({ createOtelSink: preloadedFactory })
        : preloadedFactory != null && typeof preloadedFactory.then === 'function'
          ? Promise.resolve(preloadedFactory)
          : import('@nextrush/otel').then((mod) => mod as unknown as OtelModShape);
    otelReadyPromise = otelSource
      .then((otelMod) => {
        otelReadyPromise = undefined;
        bufferActive = false;
        if (lifecycleCleaned) {
          pendingSpans = [];
          pendingLogs = [];
          return;
        }
        if (typeof otelMod.createOtelSink !== 'function') {
          pendingSpans = [];
          pendingLogs = [];
          return;
        }
        if (typeof otelMod.loadOtelApi === 'function') {
          void otelMod.loadOtelApi().catch(() => undefined);
        }
        const sink = otelMod.createOtelSink({
          serviceName,
          serviceNamespace: opts.namespace,
          serviceVersion,
          serviceInstanceId: getInstanceId(),
          commitSha: opts.commitSha,
          environment,
          endpoint: otlpEndpoint,
          tracesUrl: opts.tracesUrl ?? env.tracesUrl,
          metricsUrl: opts.metricsUrl ?? env.metricsUrl,
          logsUrl: opts.logsUrl ?? env.logsUrl,
          allowPrivateTargets: opts.allowPrivateTargets === true,
          headers: Object.keys(mergedHeaders).length > 0 ? mergedHeaders : undefined,
          protocol: opts.protocol ?? env.protocol ?? 'auto',
          compression: env.compression,
          timeoutMs: env.timeoutMs,
          flushIntervalMs: env.bspScheduleDelayMs,
          maxBatchSize: env.bspMaxExportBatchSize,
          maxQueueSize: env.bspMaxQueueSize,
          onExportError: opts.onError,
          resourceAttributes: env.resourceAttributes,
        });
        internal.addSink(sink);
        otelSinkRef = sink;
        for (const s of pendingSpans) {
          sink.onSpan?.(s);
        }
        for (const l of pendingLogs) {
          sink.onLog?.(l);
        }
        pendingSpans = [];
        pendingLogs = [];

        const resolvedMetricsInterval =
          opts.metricsIntervalMs ??
          env.metricExportIntervalMs ??
          (hasOtlpMetricsTarget ? 60_000 : 0);
        const exportMetricsFn = sink.exportMetrics;
        if (resolvedMetricsInterval > 0 && typeof exportMetricsFn === 'function' && !isEphemeralIsolate()) {
          metricsTimer = setInterval(() => {
            void exportMetricsFn(tel.snapshot(), internal.getExemplars()).catch((err: unknown) => {
              opts.onError?.(err);
            });
          }, resolvedMetricsInterval);
          if (typeof metricsTimer === 'object' && typeof (metricsTimer as { unref?: () => void }).unref === 'function') {
            (metricsTimer as { unref: () => void }).unref();
          }
        }
      })
      .catch((err: unknown) => {
        otelReadyPromise = undefined;
        bufferActive = false;
        pendingSpans = [];
        pendingLogs = [];
        if (lifecycleCleaned) return;
        const code = typeof err === 'object' && err !== null ? (err as { code?: unknown }).code : undefined;
        const msg = describeThrownRecord(err).message;
        lastOtelInitError = code === 'ERR_MODULE_NOT_FOUND' ? 'OBSERVE_OTEL_PACKAGE_MISSING' : msg;
        opts.onError?.(err);
        if (!isProd && code === 'ERR_MODULE_NOT_FOUND') {
          console.warn(
            '[OBSERVE_OTEL_PACKAGE_MISSING] OTLP endpoint configured, but `@nextrush/otel` is not installed. Run `pnpm add @nextrush/otel` to enable OTLP export.',
          );
        } else if (!isProd && code !== 'ERR_MODULE_NOT_FOUND') {
          console.warn('[OBSERVE_OTEL_INIT_FAILED] Failed to initialize `@nextrush/otel`:', msg);
        }
      });
  }

  const tracedFetchFn = createTracedFetch(undefined, { telemetry: tel });

  const wrapSingleFn = <T extends (...args: never[]) => unknown>(fn: T, explicitName?: string): T => {
    const spanName = explicitName ?? (fn.name || 'anonymous');
    const wrapped = function (this: unknown, ...args: unknown[]): unknown {
      if (!isSampledTraceActive()) {
        return Reflect.apply(fn, this, args);
      }
      return internal.withSpanSync<unknown>(spanName, () => Reflect.apply(fn, this, args) as unknown, {
        attributes: { 'code.function.name': spanName },
      });
    };
    return wrapped as unknown as T;
  };

  const wrapTarget = ((first: unknown, second?: unknown): unknown => {
    if (typeof first === 'string' && typeof second === 'object' && second !== null) {
      return wrapObjectMethods(
        second,
        (fn, name) => wrapSingleFn(fn, name),
        first,
      );
    }
    return wrapSingleFn(first as (...args: never[]) => unknown, second as string | undefined);
  }) as ObserveHandle['wrap'];

  const handle: ObserveHandle = {
    observer: tel.observer,
    telemetry: tel,
    fetch: tracedFetchFn,

    middleware(): Middleware {
      const base = tel.middleware();
      const wrapped = ((ctx: Parameters<Middleware>[0], next: Parameters<Middleware>[1]) =>
        runWithObserveHandle(handle, () => base(ctx, next))) as Middleware;
      Object.defineProperty(wrapped, 'telemetryObserver', {
        value: tel.observer,
        enumerable: false,
        configurable: true,
      });
      return wrapped;
    },

    snapshot(): TelemetrySnapshot {
      const base = tel.snapshot();
      const otelStats = otelSinkRef?.stats?.();
      if (otelStats === undefined && lastOtelInitError === undefined) {
        return base;
      }
      return {
        ...base,
        selfTelemetry: {
          ...base.selfTelemetry,
          ...(lastOtelInitError !== undefined ? { lastOtelInitError } : {}),
          ...(otelStats !== undefined ? { otelStats } : {}),
        },
      };
    },

    toPrometheus(): string {
      return tel.toPrometheus();
    },

    configure(patch: ObserveRuntimePatch): void {
      internal.configure(patch);
    },

    doctor(): DoctorReport {
      return buildDoctorReport({
        snap: handle.snapshot(),
        clsAvailable: internal.isClsAvailable(),
        lastOtelInitError,
        serviceName,
        environment,
      });
    },

    trace<T>(
      name: string,
      fn: (span: ActiveSpan) => T,
      attrsOrOpts?: SpanAttributes | SpanOptions,
    ): T {
      if (!isSampledTraceActive() && !isSpanOptionsObj(attrsOrOpts)) {
        return getActiveObserveHandle() === handle
          ? fn(NOOP_SPAN)
          : runWithObserveHandle(handle, () => fn(NOOP_SPAN));
      }
      return getActiveObserveHandle() === handle
        ? internal.withSpanSync(name, fn, normalizeSpanOptions(attrsOrOpts))
        : runWithObserveHandle(handle, () => internal.withSpanSync(name, fn, normalizeSpanOptions(attrsOrOpts)));
    },

    wrap: wrapTarget,

    captureError(
      error: unknown,
      tags?: Readonly<Record<string, string | number | boolean>>,
    ): string {
      if (typeof opts.sourceContext === 'function' && error instanceof Error && typeof error.stack === 'string') {
        let srcAttrs: Readonly<Record<string, string | number | boolean>> | undefined;
        try {
          srcAttrs = opts.sourceContext(error.stack);
        } catch {
          srcAttrs = undefined;
        }
        if (srcAttrs !== undefined) {
          return internal.captureError(error, { ...(tags ?? {}), ...srcAttrs });
        }
      }
      return internal.captureError(error, tags);
    },

    setContext(context: ObserveContextInput): void {
      internal.setUserContext(context);
    },

    logContext(): LogCorrelation | undefined {
      const ref = getActiveSpanRef();
      if (!ref) return undefined;
      return {
        trace_id: ref.traceId,
        span_id: ref.spanId,
        trace_flags: ref.sampled ? '01' : '00',
      };
    },

    emitLog(
      level: CorrelatedLogRecord['severityText'],
      message: string,
      attributes?: Readonly<Record<string, string | number | boolean>>,
    ): void {
      const ref = getActiveSpanRef();
      internal.emitLog({
        timeMs: Date.now(),
        severityNumber: SEVERITY_NUMBERS[level],
        severityText: level,
        body: message,
        ...(ref !== undefined
          ? { traceId: ref.traceId, spanId: ref.spanId, traceFlags: ref.sampled ? 1 : 0 }
          : {}),
        ...(attributes !== undefined ? { attributes } : {}),
      });
    },

    count(name: string, value = 1, labels?: MetricLabels): void {
      tel.counter(name).inc(value, labels);
    },

    timing(name: string, durationMs: number, labels?: MetricLabels): void {
      tel.histogram(name).observe(durationMs, labels);
    },

    runBackground<T>(name: string, fn: (span: ActiveSpan) => T): T {
      const parent = getActiveSpanRef();
      const links =
        parent !== undefined
          ? [{ traceId: parent.traceId, spanId: parent.spanId, traceState: parent.traceState }]
          : undefined;
      const bgTraceId = generateTraceId();
      const bgSpanId = generateSpanId();
      incrementSampledTraceCount();
      let decremented = false;
      const done = (): void => {
        if (!decremented) {
          decremented = true;
          decrementSampledTraceCount();
        }
      };

      try {
        const res = runWithObserveHandle(handle, () =>
          runInAmbientSpanContext(
            { traceId: bgTraceId, spanId: bgSpanId, sampled: true, activeSpanIds: [], observeHandle: handle },
            () => internal.withSpanSync(name, fn, { kind: 'INTERNAL', links }),
          ),
        );
        if (isThenable(res)) {
          return Promise.resolve(res).finally(done) as unknown as T;
        }
        done();
        return res;
      } catch (err: unknown) {
        done();
        throw err;
      }
    },

    getRecentTraces(limit?: number): readonly TraceTimelineFrame[] {
      return internal.getRecentTraces(limit);
    },

    toAgentReport(limitOrOptions: number | AgentReportOptions = 20): AgentReport {
      return buildAgentReport({
        limitOrOptions,
        snap: handle.snapshot(),
        getRecentTraces: (limit) => internal.getRecentTraces(limit),
        clsAvailable: internal.isClsAvailable(),
        hasOtlpTarget,
        lastOtelInitError,
      });
    },

    async flush(timeoutMs?: number): Promise<FlushResult> {
      await awaitOtelReady(timeoutMs);
      const exportErrors: unknown[] = [];
      if (otelSinkRef?.exportMetrics !== undefined) {
        try {
          await otelSinkRef.exportMetrics(tel.snapshot(), internal.getExemplars());
        } catch (err: unknown) {
          exportErrors.push(err);
        }
      }
      const baseRes = await tel.flush(timeoutMs);
      if (exportErrors.length === 0) return baseRes;
      const mergedErrors = [...exportErrors, ...baseRes.errors];
      return {
        flushed: false,
        dropped: baseRes.dropped,
        errors: mergedErrors,
      };
    },

    async shutdown(): Promise<void> {
      const idx = liveObserveHandles.indexOf(handle);
      if (idx !== -1) {
        liveObserveHandles.splice(idx, 1);
      }
      const nextLive = liveObserveHandles[liveObserveHandles.length - 1];
      for (const caps of attachedCapabilities) {
        if (caps.get(OBSERVE_HANDLE_KEY) === handle) {
          caps.delete(OBSERVE_HANDLE_KEY);
        }
      }
      attachedCapabilities.clear();
      if (getDefaultObserveHandle() === handle) {
        setDefaultObserveHandle(nextLive);
      }
      await cleanupObserveLifecycle();
      await tel.shutdown();
    },
  };

  const attachedCapabilities = new Set<CapabilityRegistryLike>();
  const registerAsDefault = opts.defaultHandle !== false;
  internal.setObserveHandle(handle);
  if (registerAsDefault) {
    liveObserveHandles.push(handle);
  }

  const obsRec = tel.observer as unknown as Record<symbol, unknown>;
  obsRec[OBSERVE_HANDLE_KEY] = handle;
  obsRec[OBSERVE_ATTACH_CAPABILITIES_KEY] = (caps: CapabilityRegistryLike): (() => void) => {
    attachedCapabilities.add(caps);
    return () => {
      attachedCapabilities.delete(caps);
    };
  };
  obsRec[OBSERVE_TRACER_CLASS_KEY] = Tracer;
  obsRec[OBSERVE_TRACE_SERVICES_KEY] = traceServices;
  obsRec[OBSERVE_SAMPLED_CHECK_KEY] = isSampledTraceActive;
  obsRec[OBSERVE_RUN_SYNC_SPAN_KEY] = <T>(
    name: string,
    fn: () => T,
    spanOpts?: SpanOptions,
  ): T => internal.withSpanSync(name, () => fn(), spanOpts);

  (handle as unknown as Record<symbol, unknown>)[OBSERVE_TRACER_CLASS_KEY] = Tracer;

  if (endpointsOpt !== false) {
    attachObserveEndpoints({
      endpointsOpt,
      environment,
      isProd,
      serviceName,
      sampleRatio,
      opts,
      tel,
      internal,
      handle,
      obsRec,
      logStreamListeners,
      getControlRevertTimer: () => controlRevertTimer,
      setControlRevertTimer: (t) => {
        controlRevertTimer = t;
      },
    });
  }

  if (registerAsDefault) {
    setDefaultObserveHandle(handle);
  }
  return handle;
}
