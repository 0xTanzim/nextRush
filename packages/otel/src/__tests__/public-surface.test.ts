import { describe, expect, expectTypeOf, it } from 'vitest';
import * as otelApi from '../index';
import type {
  EncodedPayload,
  MetricBatchIR,
  OtelSink,
  OtelSinkOptions,
  SpanBatchIR,
  TelemetryCompressor,
  TelemetryExporterTransport,
  TelemetryWireCodec,
} from '../index';

describe('Public API surface (@nextrush/otel)', () => {
  it('exports the exact expected runtime symbols', () => {
    const actual = Object.keys(otelApi).sort();
    const expected = [
      'OTEL_INSTRUMENTATION_SCOPE_NAME',
      'OTEL_INSTRUMENTATION_SCOPE_VERSION',
      'OTEL_SEMCONV_SCHEMA_URL',
      'OTEL_SINK_FACTORY_KEY',
      'ProtoSlabPool',
      'ProtoWriter',
      'WIRE_FIXED64',
      'WIRE_LEN',
      'WIRE_VARINT',
      'computeBackoffDelayMs',
      'createDefaultScope',
      'createOtelSink',
      'createOtlpHttpTransport',
      'createOtlpProtobufCodec',
      'createResourceIR',
      'enrichAmbientDenoSpan',
      'gzipCompressor',
      'identityCompressor',
      'isDenoNativeOtelEnabled',
      'isRetryableHttpStatus',
      'loadOtelApi',
      'mapLogRecordsToBatchIR',
      'mapSpanRecordToIR',
      'mapSpansToBatchIR',
      'mapTelemetrySnapshotToMetricBatchIR',
      'msToUnixNano',
      'otlpJsonCodec',
      'otlpProtobufCodec',
      'parseRetryAfterMs',
      'resetOtelApiCacheForTests',
      'resolveDenoOtelMode',
      'withOtelApiContext',
    ].sort();

    expect(actual).toEqual(expected);
  });

  it('exposes well-typed codec, compressor, transport, and sink contracts', () => {
    expectTypeOf<TelemetryWireCodec['encodeTraces']>().parameters.toEqualTypeOf<[SpanBatchIR]>();
    expectTypeOf<TelemetryWireCodec['encodeMetrics']>().parameters.toEqualTypeOf<[MetricBatchIR]>();
    expectTypeOf<TelemetryWireCodec['encodeTraces']>().returns.toEqualTypeOf<EncodedPayload>();
    expectTypeOf<TelemetryCompressor['compress']>().returns.toEqualTypeOf<Promise<Uint8Array>>();
    expectTypeOf<OtelSinkOptions['protocol']>().toEqualTypeOf<
      'auto' | 'http/protobuf' | 'http/json' | undefined
    >();
    expectTypeOf<ReturnType<typeof otelApi.createOtelSink>>().toEqualTypeOf<OtelSink>();
    expectTypeOf<ReturnType<typeof otelApi.createOtlpHttpTransport>>().toEqualTypeOf<
      TelemetryExporterTransport
    >();
  });
});
