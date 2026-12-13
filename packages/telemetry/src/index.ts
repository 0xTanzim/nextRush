export {
  applyTelemetryIRPass,
  type TelemetryIRPassResult,
} from './core/ir-pass';

export {
  CardinalityGuard,
  DEFAULT_MAX_SERIES,
  OVERFLOW_SERIES_KEY,
  isForbiddenProtoKey,
  isSuspectHighCardinalityKey,
  type CardinalityGuardOptions,
  type SanitizedSeries,
} from './core/cardinality-guard';

export {
  assertEndpointAuth,
  createMetricsHandler,
  createTracedFetch,
  getLogCorrelation,
  getTraceContext,
  injectTraceHeaders,
  nameMiddleware,
  setTraceContext,
} from './core/endpoints';

export {
  TelemetryConfigError,
  isProductionEnvironment,
  type TelemetryErrorCode,
} from './core/errors';

export {
  formatPrometheusText,
  type FormatPrometheusInput,
} from './core/formatters';

export {
  HDR_MAX_VALUE_US,
  HDR_MIN_VALUE_US,
  HdrHistogram,
  createHdrHistogram,
  type HdrSignificantDigits,
} from './core/hdr-histogram';

export {
  DEFAULT_HISTOGRAM_BOUNDS_MS,
  HISTOGRAM_BUCKET_COUNT,
  HISTOGRAM_SLOT_BYTES,
  HISTOGRAM_SLOT_U32_STRIDE,
  HistogramBank,
  bucketIndexForMs,
  type ExemplarRecord,
  type HistogramBankOptions,
  type HistogramSlotData,
} from './core/histogram-bank';

export {
  DEFAULT_DENIED_HEADERS,
  MAX_ATTRIBUTE_LENGTH,
  REDACTED_ERROR_VALUE,
  REDACTED_VALUE,
  createRedactor,
  type AttributeValue,
  type Redactor,
} from './core/redactor';

export {
  DEFAULT_DEV_SAMPLING_RATIO,
  DEFAULT_ERROR_SAMPLE_CAP_PER_SEC,
  DEFAULT_PROD_SAMPLING_RATIO,
  DEFAULT_SLOW_REQUEST_THRESHOLD_MS,
  createSampler,
  type Sampler,
  type SamplerOptions,
  type SamplingDecision,
  type SamplingReason,
} from './core/sampler';

export {
  buildSpanRecord,
  executeWithSpan,
  type CpuTimeReader,
  type SpanRecordBuildInput,
  type WithSpanRuntime,
} from './core/span-record';

export {
  DEFAULT_IGNORE_ROUTES,
  ObserveModule,
  Tracer,
  captureError,
  count,
  createNoopTracer,
  emitLog,
  logContext,
  observe,
  parseOtelEnv,
  runBackground,
  setContext,
  timing,
  trace,
  tracedFetch,
  wrap,
  type AgentReport,
  type AgentReportErrorGroup,
  type AgentReportOptions,
  type AgentReportRouteSummary,
  type CustomContext,
  type ObserveContextInput,
  type ObserveEndpointsOption,
  type ObserveHandle,
  type ObserveOptions,
  type ParsedOtelEnv,
  type SpanAttributeKey,
  type SpanAttributes,
  type TraceServicesConfig,
} from './core/observe';

export {
  createTelemetry,
  computeErrorFingerprint,
  isSampledTraceActive,
  telemetry,
} from './core/telemetry';

export {
  DEFAULT_TRACE_STREAM_MAX_CLIENTS,
  DEFAULT_TRACE_STREAM_RING_SIZE,
  createTraceStreamHub,
  type TraceStreamHub,
  type TraceStreamOptions,
} from './core/trace-stream';

export {
  defaultTimeGetter,
  formatTimingMs,
  responseTime,
  sanitizeTimingDescription,
  sanitizeTimingMetricName,
  serverTiming,
  type ResponseTimeOptions,
  type ServerTimingOptions,
  type TimeGetter,
} from './core/timing-headers';

export {
  DYNAMIC_OVERFLOW_ROUTE_ID,
  MIDDLEWARE_NAME_KEY,
  STREAM_OBSERVER_KEY,
  TELEMETRY_CONTEXT_KEY,
  TELEMETRY_OBSERVER_KEY,
  UNMATCHED_ROUTE_ID,
  UNMATCHED_ROUTE_PATTERN,
  type ActiveSpan,
  type BaggagePolicy,
  type BoundedCounter,
  type BoundedGauge,
  type BoundedHistogram,
  type CanonicalWideEvent,
  type CardinalityOptions,
  type CorrelatedLogRecord,
  type CustomMetricOptions,
  type EndpointAuthOptions,
  type FetchLike,
  type FlushResult,
  type HdrSnapshot,
  type IgnoreRule,
  type LogCorrelation,
  type MetricLabels,
  type ObserveRuntimePatch,
  type PipelineStage,
  type PrometheusFormatOptions,
  type RedactionOptions,
  type RequestUserContext,
  type RouteMetricSnapshot,
  type RouteTelemetryMeta,
  type SamplingOptions,
  type SelfTelemetrySnapshot,
  type SpanEventRecord,
  type SpanExportRecord,
  type SpanLimitsOptions,
  type SpanLinkRecord,
  type SpanOptions,
  type StageStartOptions,
  type TelemetryInstance,
  type TelemetryObserver,
  type TelemetryOptions,
  type TelemetrySink,
  type TelemetrySnapshot,
  type TenantTier,
  type TraceContext,
  type TraceTimelineFrame,
  type TracedFetchOptions,
  type TransportOptions,
} from './core/types';

export {
  DEFAULT_BAGGAGE_MAX_BYTES,
  DEFAULT_BAGGAGE_MAX_ENTRIES,
  TRACEPARENT_LENGTH,
  TRACESTATE_MAX_BYTES,
  extractTraceContextFromHeaders,
  formatTraceparent,
  generateSpanId,
  generateTraceId,
  parseBaggage,
  parseTraceparent,
  parseTracestate,
  randomHexBytes,
  serializeBaggage,
  validateBaggagePolicy,
  type ParsedTraceparent,
} from './core/w3c-codec';
