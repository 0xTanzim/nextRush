import { describe, expect, expectTypeOf, it } from 'vitest';
import * as observeApi from '../index';
import * as observeClsApi from '../cls';
import * as observeDiagnosticsApi from '../diagnostics';
import * as observeOtelApi from '../otel';
import * as observeProfilerApi from '../profiler';
import * as observeWorkerApi from '../worker';
import type {
  ObserveHandle,
  ObserveOptions,
  ParsedOtelEnv,
  TelemetryInstance,
} from '../index';

describe('Public API surface (runtime exports)', () => {
  it('exports exactly the intended runtime symbols', () => {
    const actualExports = Object.keys(observeApi).sort();

    const expectedRuntime = [
      'DEFAULT_IGNORE_ROUTES',
      'ObserveModule',
      'TelemetryConfigError',
      'Tracer',
      'captureError',
      'count',
      'createNoopTracer',
      'createTelemetry',
      'createTracedFetch',
      'defaultTimeGetter',
      'emitLog',
      'formatTimingMs',
      'injectTraceHeaders',
      'isSampledTraceActive',
      'logContext',
      'observe',
      'parseOtelEnv',
      'responseTime',
      'runBackground',
      'sanitizeTimingDescription',
      'sanitizeTimingMetricName',
      'serverTiming',
      'setContext',
      'timing',
      'trace',
      'tracedFetch',
      'wrap',
    ].sort();

    expect(actualExports).toEqual(expectedRuntime);
  });

  it('locks every published observe subpath runtime surface', () => {
    expect(Object.keys(observeOtelApi).sort()).toEqual(
      [
        'OTEL_INSTRUMENTATION_SCOPE_NAME',
        'OTEL_INSTRUMENTATION_SCOPE_VERSION',
        'OTEL_SEMCONV_SCHEMA_URL',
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
      ].sort(),
    );
    expect(Object.keys(observeProfilerApi).sort()).toEqual(
      [
        'ProfilerConfigError',
        'analyzeHeapDiff',
        'createBunJscDriver',
        'createDenoV8Driver',
        'createEdgeStubDriver',
        'createNodeV8Driver',
        'createProfileHandler',
        'createProfiler',
        'createWatchdog',
        'formatCpuProfileJson',
        'formatProfileMarkdown',
        'parseSmapsRollup',
        'selectProfilerDriver',
        'summarizeCpuProfile',
      ].sort(),
    );
    expect(Object.keys(observeClsApi).sort()).toEqual(
      [
        'createTelemetryClsMiddleware',
        'createTelemetryClsStore',
        'getClsLogCorrelation',
        'getClsTraceContext',
        'getLogCorrelation',
        'getTraceContext',
      ].sort(),
    );
    expect(Object.keys(observeDiagnosticsApi).sort()).toEqual([
      'createDiagnosticsBridge',
    ]);
    expect(Object.keys(observeWorkerApi).sort()).toEqual(
      [
        'BoundedSlabPool',
        'DEFAULT_MAX_QUEUE_BYTES',
        'DEFAULT_MAX_QUEUE_SIZE',
        'DEFAULT_SPSC_RING_BYTES',
        'SlabLease',
        'SpscRingBuffer',
        'TRANSFERABLE_THRESHOLD_BYTES',
        'TelemetryWorkerSupervisor',
        'computeSpscHeaderBytes',
        'createSharedTelemetryHub',
        'createTelemetryWorkerRuntime',
        'parseCgroupCpuMax',
        'parseCgroupCpuStat',
        'parseCgroupInt',
        'parseSmapsRollup',
        'postPayloadWithTransfer',
        'readCgroupAndMemoryStats',
        'readCgroupAndMemoryStatsSync',
        'resolveTransportMode',
      ].sort(),
    );
  });
});

describe('Public API surface (type-only exports)', () => {
  it('the type-only surface stays importable from the barrel', () => {
    type Surface = [ObserveHandle, ObserveOptions, ParsedOtelEnv, TelemetryInstance];
    expectTypeOf<Surface>().not.toBeNever();
  });
});
