import type { Context, Middleware, RouteHandler } from '@nextrush/types';

export const UNMATCHED_ROUTE_ID = 0;
export const DYNAMIC_OVERFLOW_ROUTE_ID = 1;
export const UNMATCHED_ROUTE_PATTERN = 'UNMATCHED';

export const TELEMETRY_CONTEXT_KEY: unique symbol = Symbol.for('nr.telemetry') as never;
export const MIDDLEWARE_NAME_KEY: unique symbol = Symbol.for('nr.mwName') as never;
export const STREAM_OBSERVER_KEY: unique symbol = Symbol.for('nr.streamObs') as never;
export const TELEMETRY_OBSERVER_KEY: unique symbol = Symbol.for('nr.telemetryObserver') as never;

export interface RouteTelemetryMeta {
  readonly routeId: number;
  readonly routePattern: string;
  readonly methodId: number;
}

export type PipelineStage =
  | 'adapter.ingress'
  | 'middleware'
  | 'router.match'
  | 'class.guard'
  | 'class.validate'
  | 'class.interceptor.before'
  | 'class.service'
  | 'handler'
  | 'class.interceptor.after'
  | 'class.filter'
  | 'class.onRequestEnd'
  | 'stream.firstChunk'
  | 'adapter.flush';

export interface StageStartOptions {
  readonly kind?: 'INTERNAL' | 'SERVER' | 'CLIENT';
  readonly attributes?: Readonly<Record<string, string | number | boolean>>;
}

export interface TelemetryObserver {
  onRequestStart(ctx: Context, startNs: number): unknown;
  onRouteMatched?(token: unknown, routeId: number, routePattern: string, methodId: number): void;
  onStageStart?(
    token: unknown,
    stage: PipelineStage,
    name: string,
    options?: StageStartOptions,
  ): unknown;
  onStageEnd?(token: unknown, stageToken: unknown, error?: unknown): void;
  onMetricRecord?(
    name: string,
    value: number,
    kind: 'counter' | 'histogram',
    labels?: Readonly<Record<string, string | number | boolean>>,
    meta?: { readonly unit?: string; readonly description?: string },
  ): void;
  onStreamFirstToken?(token: unknown, ttftMs: number): void;
  onStreamTokens?(token: unknown, count: number): void;
  onMetricSnapshot?(snapshot: TelemetrySnapshot): void;
  onProfile?(profile: unknown): void;
  onRequestEnd(
    token: unknown,
    statusCode: number,
    reqBytes: number,
    resBytes: number,
    aborted: boolean,
    error?: unknown,
  ): void;
}

export type TenantTier = string;

export interface TraceContext {
  readonly traceId: string;
  readonly spanId: string;
  readonly traceFlags: number;
  readonly sampled: boolean;
  readonly traceState?: string;
  readonly baggage?: ReadonlyMap<string, string>;
  readonly parentSpanId?: string;
}

export interface LogCorrelation {
  readonly trace_id: string;
  readonly span_id: string;
  readonly trace_flags: string;
}

export interface BaggagePolicy {
  readonly acceptInbound?: boolean;
  readonly isTrustedRequest?: (ctx: Context) => boolean;
  readonly allowKeys?: readonly string[];
  readonly maxBytes?: number;
  readonly maxEntries?: number;
}

export interface RedactionOptions {
  readonly denyHeaders?: readonly string[];
  readonly captureQueryString?: boolean;
  readonly scrubSecrets?: boolean;
  readonly hashUserId?: boolean;
  readonly redactAttribute?: (key: string, value: unknown) => unknown;
  readonly capturePromptContent?: boolean;
}

export interface CardinalityOptions {
  readonly maxSeries?: number;
  readonly allowedTenantTiers?: readonly TenantTier[];
  readonly resolveTenantTier?: (ctx: Context) => TenantTier | undefined;
  readonly warnHighCardinalityKeys?: boolean;
}

export interface SamplingOptions {
  readonly ratio?: number;
  readonly alwaysSampleErrors?: boolean;
  readonly errorSampleCapPerSec?: number;
  readonly slowRequestThresholdMs?: number;
  readonly alwaysSampleTiers?: readonly TenantTier[];
  readonly captureSampledCpuTime?: boolean;
  readonly readCpuTimeUs?: () => number | undefined;
  readonly trustParentSampling?: boolean;
}

export interface TransportOptions {
  readonly mode?: 'auto' | 'inline' | 'worker' | 'shared-worker-pool';
  readonly maxQueueSize?: number;
  readonly maxQueueBytes?: number;
  readonly maxExportBatchSize?: number;
  readonly scheduleDelayMs?: number;
  readonly exportTimeoutMs?: number;
  readonly ringBufferBytes?: number;
}

export interface SpanEventRecord {
  readonly name: string;
  readonly timeMs: number;
  readonly attributes?: Readonly<Record<string, string | number | boolean>>;
}

export interface SpanLinkRecord {
  readonly traceId: string;
  readonly spanId: string;
  readonly traceState?: string;
  readonly attributes?: Readonly<Record<string, string | number | boolean>>;
}

export interface CorrelatedLogRecord {
  readonly timeMs: number;
  readonly severityNumber: number;
  readonly severityText: 'TRACE' | 'DEBUG' | 'INFO' | 'WARN' | 'ERROR' | 'FATAL';
  readonly body: string;
  readonly traceId?: string;
  readonly spanId?: string;
  readonly traceFlags?: number;
  readonly attributes?: Readonly<Record<string, string | number | boolean>>;
}

export interface CanonicalWideEvent {
  readonly schema: 'nextrush.event.v1';
  readonly timeMs: number;
  readonly traceId: string;
  readonly spanId: string;
  readonly method: string;
  readonly route: string;
  readonly statusCode: number;
  readonly durationMs: number;
  readonly selfTimeMs: number;
  readonly spanCount: number;
  readonly dbSpanCount: number;
  readonly httpSpanCount: number;
  readonly slowestSpanName?: string;
  readonly slowestSpanMs?: number;
  readonly nPlusOne: boolean;
  readonly stageTimings?: Readonly<Record<string, number>>;
  readonly errorType?: string;
  readonly errorFingerprint?: string;
  readonly errorHandled?: boolean;
  readonly userId?: string;
  readonly tenantId?: string;
  readonly tenantTier?: string;
  readonly attributes: Readonly<Record<string, string | number | boolean>>;
}

export interface TraceTimelineFrame {
  readonly traceId: string;
  readonly startedAtMs: number;
  readonly rootSpanName?: string;
  readonly statusCode?: number;
  readonly durationMs?: number;
  readonly spans: readonly SpanExportRecord[];
}

export interface RequestUserContext {
  readonly userId?: string;
  readonly tenantId?: string;
  readonly tier?: TenantTier;
  readonly attributes?: Readonly<Record<string, string | number | boolean>>;
}

export interface ObserveRuntimePatch {
  readonly sample?: number;
  readonly slowMs?: number;
  readonly paused?: boolean;
}

export interface SpanLimitsOptions {
  readonly maxSpansPerTrace?: number;
  readonly maxEventsPerSpan?: number;
  readonly maxAttributesPerSpan?: number;
}

export type IgnoreRule = string | RegExp | ((ctx: Context) => boolean);

export interface TelemetrySink {
  readonly id?: string;
  onSpan?(span: SpanExportRecord): void;
  onLog?(record: CorrelatedLogRecord): void;
  flush?(timeoutMs?: number): Promise<void>;
  shutdown?(timeoutMs?: number): Promise<void>;
  stats?(): Readonly<Record<string, unknown>>;
}

export interface SpanExportRecord {
  readonly traceId: string;
  readonly spanId: string;
  readonly parentSpanId?: string;
  readonly traceState?: string;
  readonly name: string;
  readonly kind: 'SERVER' | 'CLIENT' | 'INTERNAL';
  readonly startTimeMs: number;
  readonly durationMs: number;
  readonly statusCode: number;
  readonly error?: boolean;
  readonly attributes?: Readonly<Record<string, string | number | boolean>>;
  readonly events?: readonly SpanEventRecord[];
  readonly links?: readonly SpanLinkRecord[];
  readonly droppedAttributesCount?: number;
  readonly droppedEventsCount?: number;
}

export interface TelemetryOptions {
  readonly serviceName: string;
  readonly serviceNamespace?: string;
  readonly serviceVersion?: string;
  readonly commitSha?: string;
  readonly instanceId?: string;
  readonly environment?: string;
  readonly maxRoutes?: number;
  readonly bucketsMs?: readonly number[];
  readonly enableHdrHistogram?: boolean;
  readonly hdrSignificantDigits?: 2 | 3;
  readonly traceMiddleware?: boolean;
  readonly serverTiming?: boolean;
  readonly exposeTraceIdHeader?: boolean;
  readonly ignore?: readonly IgnoreRule[];
  readonly limits?: SpanLimitsOptions;
  readonly wideEvents?: 'sampled' | 'errors' | 'all' | false;
  readonly replayBufferSize?: number;
  readonly cardinality?: CardinalityOptions;
  readonly sampling?: SamplingOptions;
  readonly baggage?: BaggagePolicy;
  readonly redaction?: RedactionOptions;
  readonly transport?: TransportOptions;
  readonly sourceContext?: false | ((stack: string) => Readonly<Record<string, string | number | boolean>> | undefined);
  readonly sinks?: readonly TelemetrySink[];
  readonly childStageSpans?: 'middleware-and-async' | 'all' | 'none';
}

export interface EndpointAuthOptions {
  readonly authorize?: (ctx: Context) => boolean | Promise<boolean>;
  readonly allowUnauthenticatedInProduction?: boolean;
  readonly environment?: string;
}

export interface CustomMetricOptions {
  readonly description?: string;
  readonly unit?: string;
  readonly labelNames?: readonly string[];
}

export type MetricLabels = Readonly<Record<string, string | number | boolean>>;

export interface BoundedCounter {
  inc(value?: number, labels?: MetricLabels): void;
}

export interface BoundedHistogram {
  observe(value: number, labels?: MetricLabels): void;
}

export interface BoundedGauge {
  set(value: number, labels?: MetricLabels): void;
  inc(value?: number, labels?: MetricLabels): void;
  dec(value?: number, labels?: MetricLabels): void;
}

export interface ActiveSpan {
  readonly traceId: string;
  readonly spanId: string;
  setAttribute(key: string, value: string | number | boolean): void;
  addEvent?(name: string, attributes?: Readonly<Record<string, string | number | boolean>>): void;
  setStatus?(statusCode: number, error?: boolean): void;
  recordException(err: unknown): void;
  end(): void;
}

export interface SpanOptions {
  readonly kind?: 'INTERNAL' | 'CLIENT' | 'SERVER';
  readonly attributes?: Readonly<Record<string, string | number | boolean>>;
  readonly links?: readonly SpanLinkRecord[];
  readonly ctx?: Context;
}

export interface FlushResult {
  readonly flushed: boolean;
  readonly dropped: number;
  readonly errors: readonly unknown[];
}

export interface RouteMetricSnapshot {
  readonly routeId: number;
  readonly routePattern: string;
  readonly statusClass: '2xx' | '3xx' | '4xx' | '5xx' | 'aborted';
  readonly tier: string;
  readonly count: number;
  readonly sumMs: number;
  readonly maxMs: number;
  readonly reqBytes: number;
  readonly resBytes: number;
  readonly buckets: readonly number[];
}

export interface HdrSnapshot {
  readonly significantDigits: 2 | 3;
  readonly count: number;
  readonly minMs: number;
  readonly p50Ms: number;
  readonly p95Ms: number;
  readonly p99Ms: number;
  readonly maxMs: number;
  readonly meanMs: number;
}

export interface SelfTelemetrySnapshot {
  readonly droppedSpans: number;
  readonly droppedLogs?: number;
  readonly sinkErrors?: number;
  readonly errorStormThrottled: number;
  readonly cardinalityOverflows: number;
  readonly activeSeries: number;
  readonly maxSeries: number;
  readonly activeRoutes: number;
  readonly lastOtelInitError?: string;
  readonly otelStats?: {
    readonly codecFallbacks?: number;
    readonly downgradedToJson?: number;
    readonly failedBatches?: number;
    readonly circuitState?: string;
    readonly lastError?: string;
    readonly lastHttpStatus?: number;
    readonly rejectedSpans?: number;
    readonly rejectedMetrics?: number;
    readonly rejectedLogs?: number;
  };
  readonly workerStats?: {
    readonly workerRingDroppedBytes?: number;
    readonly decodeErrors?: number;
    readonly workerSinkErrors?: number;
    readonly degradedToInline?: boolean;
    readonly lastWorkerError?: string;
    readonly exitCode?: number;
  };
}

export interface TelemetrySnapshot {
  readonly schemaVersion: '1.0';
  readonly service: {
    readonly name: string;
    readonly version: string;
    readonly environment: string;
    readonly clockClamped: boolean;
  };
  readonly capturedAt: string;
  readonly uptimeSeconds: number;
  readonly inFlight: number;
  readonly bucketBoundsMs: readonly number[];
  readonly routes: readonly RouteMetricSnapshot[];
  readonly hdr?: HdrSnapshot;
  readonly customMetrics: {
    readonly counters: Readonly<Record<string, readonly { readonly labels: Readonly<Record<string, string>>; readonly value: number }[]>>;
    readonly gauges: Readonly<Record<string, readonly { readonly labels: Readonly<Record<string, string>>; readonly value: number }[]>>;
    readonly histograms: Readonly<Record<string, readonly { readonly labels: Readonly<Record<string, string>>; readonly count: number; readonly sum: number; readonly max: number }[]>>;
  };
  readonly selfTelemetry: SelfTelemetrySnapshot;
}

export interface PrometheusFormatOptions {
  readonly openMetrics?: boolean;
  readonly exemplars?: boolean;
}

export interface TracedFetchOptions {
  readonly ctx?: Context;
  readonly spanName?: string;
  readonly telemetry?: TelemetryInstance;
}

export type FetchLike = (input: RequestInfo | URL, init?: RequestInit) => Promise<Response>;

export interface TelemetryInstance {
  readonly observer: TelemetryObserver;
  middleware(): Middleware;
  snapshot(): TelemetrySnapshot;
  toPrometheus(options?: PrometheusFormatOptions): string;
  metricsHandler(options?: EndpointAuthOptions): RouteHandler;
  traceStreamHandler(options?: EndpointAuthOptions): RouteHandler;
  withSpan<T>(
    name: string,
    fn: (span: ActiveSpan) => T | Promise<T>,
    options?: SpanOptions,
  ): Promise<T>;
  counter(name: string, options?: CustomMetricOptions): BoundedCounter;
  histogram(name: string, options?: CustomMetricOptions): BoundedHistogram;
  gauge(name: string, options?: CustomMetricOptions): BoundedGauge;
  flush(timeoutMs?: number): Promise<FlushResult>;
  shutdown(): Promise<void>;
}
