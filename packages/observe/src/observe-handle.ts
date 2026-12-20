import type {
  Middleware,
  ReplayabilityLevel,
  ReproStub,
  RouteHandler,
  TelemetryObserver,
} from '@nextrush/types';
import { isThenable } from '@nextrush/shared/thenable';
import {
  OBSERVE_HANDLE_KEY,
  OBSERVE_RUN_SYNC_SPAN_KEY,
  OBSERVE_SAMPLED_CHECK_KEY,
  OBSERVE_TRACE_SERVICES_KEY,
  OBSERVE_TRACER_CLASS_KEY,
  OTEL_SINK_FACTORY_KEY,
} from '@nextrush/types/symbols';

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

import { isEphemeralIsolate, validateObserveConfig } from './observe-lifecycle';
import { attachObserveEndpoints } from './observe-endpoints';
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
  handler?: (opts?: EndpointAuthOptions) => RouteHandler;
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
  readonly advanced?: Partial<TelemetryOptions>;
}

export interface ParsedOtelEnv {
  readonly serviceName?: string;
  readonly endpoint?: string;
  readonly tracesUrl?: string;
  readonly metricsUrl?: string;
  readonly logsUrl?: string;
  readonly headers?: Record<string, string>;
  readonly protocol?: 'http/protobuf' | 'http/json';
  readonly compression?: 'gzip' | 'none';
  readonly timeoutMs?: number;
  readonly propagators?: readonly string[];
  readonly bspScheduleDelayMs?: number;
  readonly bspMaxExportBatchSize?: number;
  readonly bspMaxQueueSize?: number;
  readonly metricExportIntervalMs?: number;
  readonly semconvStabilityOptIn?: string;
  readonly resourceAttributes?: Record<string, string>;
  readonly sampleRatio?: number;
  readonly disabled?: boolean;
  readonly denoNativeOtel?: boolean;
}

export interface DoctorCheck {
  readonly id: string;
  readonly code: string;
  readonly severity: 'error' | 'warning' | 'info';
  readonly target: string;
  readonly message: string;
  readonly fix: string;
  readonly retryable: boolean;
}

export interface DoctorReport {
  readonly schema: 'nextrush.doctor.v1';
  readonly status: 'healthy' | 'degraded' | 'unhealthy';
  readonly service: string;
  readonly environment: string;
  readonly runtime: 'ephemeral' | 'long-lived';
  readonly checks: readonly DoctorCheck[];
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

export const DEFAULT_IGNORE_ROUTES: readonly IgnoreRule[] = Object.freeze([
  '/_nextrush/*',
  '/health',
  '/healthz',
  '/ready',
  '/readyz',
  '/favicon.ico',
]);

function readEnv(key: string): string | undefined {
  const g = globalThis as unknown as {
    process?: { env?: Record<string, string | undefined> };
    Deno?: { env?: { get?: (k: string) => string | undefined } };
  };
  if (g.process?.env !== undefined) {
    return g.process.env[key];
  }
  try {
    return g.Deno?.env?.get?.(key);
  } catch {
    return undefined;
  }
}

function parseKeyValuePairs(
  raw: string | undefined,
  decodeValues: boolean,
  strictDecode = false,
): Record<string, string> | undefined {
  if (!raw || raw.trim().length === 0) return undefined;
  const out = Object.create(null) as Record<string, string>;
  let count = 0;
  for (const part of raw.split(',')) {
    const eq = part.indexOf('=');
    if (eq <= 0) continue;
    const k = part.slice(0, eq).trim();
    const rawVal = part.slice(eq + 1).trim();
    if (!k) continue;
    if (k === '__proto__' || k === 'constructor' || k === 'prototype') continue;
    let v = rawVal;
    if (decodeValues) {
      try {
        v = decodeURIComponent(rawVal);
      } catch (err: unknown) {
        if (strictDecode) {
          throw new TelemetryConfigError(
            'TELEMETRY_INVALID_CONFIG',
            `Invalid percent-encoding in OTLP header/attribute value for key "${k}".`,
            'Ensure values in OTEL_EXPORTER_OTLP_HEADERS / OTEL_RESOURCE_ATTRIBUTES are valid URI-encoded strings.',
            { cause: err },
          );
        }
        v = rawVal;
      }
    }
    Object.defineProperty(out, k, {
      value: v,
      writable: true,
      enumerable: true,
      configurable: true,
    });
    count += 1;
  }
  return count > 0 ? out : undefined;
}

function nonEmpty(val: string | undefined): string | undefined {
  return val !== undefined && val.length > 0 ? val : undefined;
}

function parsePositiveIntEnv(raw: string | undefined): number | undefined {
  if (raw === undefined || raw.trim().length === 0) return undefined;
  const n = Number.parseInt(raw.trim(), 10);
  return Number.isFinite(n) && n >= 0 ? n : undefined;
}

export function parseOtelEnv(envReader: (key: string) => string | undefined = readEnv): ParsedOtelEnv {
  const serviceName = nonEmpty(envReader('OTEL_SERVICE_NAME'));
  const endpoint = nonEmpty(envReader('OTEL_EXPORTER_OTLP_ENDPOINT'));
  const tracesUrl = nonEmpty(envReader('OTEL_EXPORTER_OTLP_TRACES_ENDPOINT'));
  const metricsUrl = nonEmpty(envReader('OTEL_EXPORTER_OTLP_METRICS_ENDPOINT'));
  const logsUrl = nonEmpty(envReader('OTEL_EXPORTER_OTLP_LOGS_ENDPOINT'));
  const headers = parseKeyValuePairs(envReader('OTEL_EXPORTER_OTLP_HEADERS'), true, true);
  const resourceAttributes = parseKeyValuePairs(envReader('OTEL_RESOURCE_ATTRIBUTES'), true, true);
  const rawProto = envReader('OTEL_EXPORTER_OTLP_PROTOCOL')?.trim().toLowerCase();
  const protocol: 'http/protobuf' | 'http/json' | undefined =
    rawProto === 'http/json' ? 'http/json' : rawProto === 'http/protobuf' ? 'http/protobuf' : undefined;
  const rawComp = envReader('OTEL_EXPORTER_OTLP_COMPRESSION')?.trim().toLowerCase();
  const compression: 'gzip' | 'none' | undefined =
    rawComp === 'gzip' ? 'gzip' : rawComp === 'none' ? 'none' : undefined;
  const timeoutMs = parsePositiveIntEnv(envReader('OTEL_EXPORTER_OTLP_TIMEOUT'));
  const rawProps = nonEmpty(envReader('OTEL_PROPAGATORS'));
  const propagators =
    rawProps !== undefined
      ? rawProps
          .split(',')
          .map((p) => p.trim().toLowerCase())
          .filter((p) => p.length > 0)
      : undefined;
  const bspScheduleDelayMs = parsePositiveIntEnv(envReader('OTEL_BSP_SCHEDULE_DELAY'));
  const bspMaxExportBatchSize = parsePositiveIntEnv(envReader('OTEL_BSP_MAX_EXPORT_BATCH_SIZE'));
  const bspMaxQueueSize = parsePositiveIntEnv(envReader('OTEL_BSP_MAX_QUEUE_SIZE'));
  const metricExportIntervalMs = parsePositiveIntEnv(envReader('OTEL_METRIC_EXPORT_INTERVAL'));
  const semconvStabilityOptIn = nonEmpty(envReader('OTEL_SEMCONV_STABILITY_OPT_IN'));

  const samplerName = envReader('OTEL_TRACES_SAMPLER')?.trim().toLowerCase();
  const samplerArg = envReader('OTEL_TRACES_SAMPLER_ARG')?.trim();
  let sampleRatio: number | undefined;
  if (samplerName === 'always_on' || samplerName === 'parentbased_always_on') {
    sampleRatio = 1;
  } else if (samplerName === 'always_off' || samplerName === 'parentbased_always_off') {
    sampleRatio = 0;
  } else if (
    (samplerName === 'traceidratio' || samplerName === 'parentbased_traceidratio') &&
    samplerArg !== undefined
  ) {
    const parsed = Number.parseFloat(samplerArg);
    if (Number.isFinite(parsed)) sampleRatio = parsed;
  }

  const disabled = envReader('OTEL_SDK_DISABLED')?.trim().toLowerCase() === 'true';
  const denoNativeOtel = envReader('OTEL_DENO')?.trim().toLowerCase() === 'true';

  return {
    ...(serviceName !== undefined ? { serviceName } : {}),
    ...(endpoint !== undefined ? { endpoint } : {}),
    ...(tracesUrl !== undefined ? { tracesUrl } : {}),
    ...(metricsUrl !== undefined ? { metricsUrl } : {}),
    ...(logsUrl !== undefined ? { logsUrl } : {}),
    ...(headers !== undefined ? { headers } : {}),
    ...(protocol !== undefined ? { protocol } : {}),
    ...(compression !== undefined ? { compression } : {}),
    ...(timeoutMs !== undefined ? { timeoutMs } : {}),
    ...(propagators !== undefined && propagators.length > 0 ? { propagators } : {}),
    ...(bspScheduleDelayMs !== undefined ? { bspScheduleDelayMs } : {}),
    ...(bspMaxExportBatchSize !== undefined ? { bspMaxExportBatchSize } : {}),
    ...(bspMaxQueueSize !== undefined ? { bspMaxQueueSize } : {}),
    ...(metricExportIntervalMs !== undefined ? { metricExportIntervalMs } : {}),
    ...(semconvStabilityOptIn !== undefined ? { semconvStabilityOptIn } : {}),
    ...(resourceAttributes !== undefined ? { resourceAttributes } : {}),
    ...(sampleRatio !== undefined ? { sampleRatio } : {}),
    ...(disabled ? { disabled } : {}),
    ...(denoNativeOtel ? { denoNativeOtel } : {}),
  };
}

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
      return tel.middleware();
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
      const snap = handle.snapshot();
      const checks: DoctorCheck[] = [];
      if (!internal.isClsAvailable()) {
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
    },

    trace<T>(
      name: string,
      fn: (span: ActiveSpan) => T,
      attrsOrOpts?: SpanAttributes | SpanOptions,
    ): T {
      if (!isSampledTraceActive() && !isSpanOptionsObj(attrsOrOpts)) {
        return fn(NOOP_SPAN);
      }
      return internal.withSpanSync(name, fn, normalizeSpanOptions(attrsOrOpts));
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
        const res = runInAmbientSpanContext(
          { traceId: bgTraceId, spanId: bgSpanId, sampled: true, activeSpanIds: [], observeHandle: handle },
          () => internal.withSpanSync(name, fn, { kind: 'INTERNAL', links }),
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
      const reportOpts: AgentReportOptions =
        typeof limitOrOptions === 'number' ? { limit: limitOrOptions } : limitOrOptions;
      const traceLimit = Math.max(0, Math.min(200, reportOpts.limit ?? 20));
      const maxBytes = Math.max(512, reportOpts.maxBytes ?? 16_384);
      const topRouteCount = Math.max(1, Math.min(100, reportOpts.topRoutes ?? 10));
      const includeSpans = reportOpts.includeSpans !== false;

      const snap = handle.snapshot();
      const recentTraces = includeSpans ? internal.getRecentTraces(traceLimit) : [];
      const hints: string[] = [];
      if (snap.selfTelemetry.droppedSpans > 0) {
        hints.push(`Dropped ${String(snap.selfTelemetry.droppedSpans)} spans; check maxSpansPerTrace or sink throughput.`);
      }
      if (snap.selfTelemetry.cardinalityOverflows > 0) {
        hints.push(`Cardinality cap reached (${String(snap.selfTelemetry.maxSeries)}); avoid user/order IDs in metric labels.`);
      }

      const bounds = snap.bucketBoundsMs;
      const estimateQuantile = (buckets: readonly number[], count: number, maxMs: number, q: number): number => {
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
      };

      const topRoutes: AgentReportRouteSummary[] = [...snap.routes]
        .sort((a, b) => b.count - a.count || b.maxMs - a.maxMs)
        .slice(0, topRouteCount)
        .map((r) => ({
          routePattern: r.routePattern,
          statusClass: r.statusClass,
          count: r.count,
          p50Ms: estimateQuantile(r.buckets, r.count, r.maxMs, 0.5),
          p95Ms: estimateQuantile(r.buckets, r.count, r.maxMs, 0.95),
          p99Ms: estimateQuantile(r.buckets, r.count, r.maxMs, 0.99),
          p999Ms: estimateQuantile(r.buckets, r.count, r.maxMs, 0.999),
          maxMs: r.maxMs,
        }));

      const errorGroupsMap = new Map<
        string,
        {
          fingerprint: string;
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
              const code = typeof attrs['nextrush.error.code'] === 'string' ? attrs['nextrush.error.code'] : undefined;
              const fix = typeof attrs['nextrush.error.fix'] === 'string' ? attrs['nextrush.error.fix'] : undefined;
              const docs = typeof attrs['nextrush.error.docs'] === 'string' ? attrs['nextrush.error.docs'] : undefined;
              const retryable = typeof attrs['nextrush.error.retryable'] === 'boolean' ? attrs['nextrush.error.retryable'] : undefined;
              grp = {
                fingerprint: fp,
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
          clsAvailable: internal.isClsAvailable(),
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
      const globalRec = globalThis as Record<symbol, unknown>;
      if (globalRec[OBSERVE_HANDLE_KEY] === handle) {
        if (prevGlobalObserveHandle === undefined) {
          Reflect.deleteProperty(globalRec, OBSERVE_HANDLE_KEY);
        } else {
          globalRec[OBSERVE_HANDLE_KEY] = prevGlobalObserveHandle;
        }
      }
      if (getDefaultObserveHandle() === handle) {
        setDefaultObserveHandle(undefined);
      }
      await cleanupObserveLifecycle();
      await tel.shutdown();
    },
  };

  internal.setObserveHandle(handle);

  const globalRec = globalThis as Record<symbol, unknown>;
  const prevGlobalObserveHandle = globalRec[OBSERVE_HANDLE_KEY];
  globalRec[OBSERVE_HANDLE_KEY] = handle;

  const obsRec = tel.observer as unknown as Record<symbol, unknown>;
  obsRec[OBSERVE_HANDLE_KEY] = handle;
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

  setDefaultObserveHandle(handle);
  return handle;
}
