export {
  enrichAmbientDenoSpan,
  isDenoNativeOtelEnabled,
  resolveDenoOtelMode,
  type DenoEnrichResult,
  type DenoEnvLike,
  type DenoOtelDetectionOptions,
  type DenoOtelMode,
} from './bridge/deno-interop';

export {
  loadOtelApi,
  resetOtelApiCacheForTests,
  withOtelApiContext,
  type OtelApiLike,
  type OtelContextLike,
  type OtelSpanContextLike,
  type OtelSpanLike,
} from './bridge/otel-api';

export { otlpJsonCodec } from './codec/otlp-json';
export { createOtlpProtobufCodec, otlpProtobufCodec } from './codec/otlp-protobuf';
export {
  ProtoSlabPool,
  ProtoWriter,
  WIRE_FIXED64,
  WIRE_LEN,
  WIRE_VARINT,
  type ProtoWriterOptions,
} from './codec/proto-writer';

export type {
  EncodedPayload,
  TelemetryCompressor,
  TelemetryExporterTransport,
  TelemetrySignal,
  TelemetryWireCodec,
  TransportResponse,
} from './codec/types';

export { gzipCompressor, identityCompressor } from './compress/gzip';

export {
  createDefaultScope,
  createResourceIR,
  mapSpanRecordToIR,
  mapSpansToBatchIR,
  mapTelemetrySnapshotToMetricBatchIR,
  msToUnixNano,
  type MetricMapperOptions,
  type ResourceMapperOptions,
} from './ir/mapper';

export {
  OTEL_INSTRUMENTATION_SCOPE_NAME,
  OTEL_INSTRUMENTATION_SCOPE_VERSION,
  OTEL_SEMCONV_SCHEMA_URL,
  type AggregationTemporalityIR,
  type AttributePrimitive,
  type ExemplarIR,
  type HistogramDataPointIR,
  type KeyValueIR,
  type LogBatchIR,
  type LogRecordIR,
  type MetricBatchIR,
  type MetricIR,
  type MetricTypeIR,
  type NumberDataPointIR,
  type ProfileBatchIR,
  type ResourceIR,
  type ScopeIR,
  type SpanBatchIR,
  type SpanEventIR,
  type SpanIR,
  type SpanKindIR,
  type SpanStatusCodeIR,
  type SpanStatusIR,
} from './ir/types';

export {
  createOtelSink,
  type OtelSink,
  type OtelSinkOptions,
  type OtelSinkStats,
  type OtlpProtocol,
} from './sink';

export {
  computeBackoffDelayMs,
  createOtlpHttpTransport,
  isRetryableHttpStatus,
  parseRetryAfterMs,
  type OtlpHttpTransportOptions,
} from './transport/otlp-http';
