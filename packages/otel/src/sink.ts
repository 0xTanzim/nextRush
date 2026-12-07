import {
  isProductionEnvironment,
  type CorrelatedLogRecord,
  type ExemplarRecord,
  type FetchLike,
  type SpanExportRecord,
  type TelemetrySink,
  type TelemetrySnapshot,
} from '@nextrush/telemetry';
import { otlpJsonCodec } from './codec/otlp-json';
import { otlpProtobufCodec } from './codec/otlp-protobuf';
import type {
  EncodedPayload,
  TelemetryCompressor,
  TelemetryExporterTransport,
  TelemetrySignal,
  TelemetryWireCodec,
} from './codec/types';
import { gzipCompressor, identityCompressor } from './compress/gzip';
import {
  createResourceIR,
  mapLogRecordsToBatchIR,
  mapSpansToBatchIR,
  mapTelemetrySnapshotToMetricBatchIR,
} from './ir/mapper';
import type { AttributePrimitive } from './ir/types';
import {
  computeBackoffDelayMs,
  createOtlpHttpTransport,
  isRetryableHttpStatus,
} from './transport/otlp-http';

export type OtlpProtocol = 'auto' | 'http/protobuf' | 'http/json';

export interface OtelSinkOptions {
  readonly serviceName: string;
  readonly serviceNamespace?: string;
  readonly serviceVersion?: string;
  readonly serviceInstanceId?: string;
  readonly commitSha?: string;
  readonly sdkLanguage?: 'nodejs' | 'webjs' | 'js';
  readonly environment?: string;
  readonly resourceAttributes?: Readonly<Record<string, AttributePrimitive>>;
  readonly endpoint?: string;
  readonly tracesUrl?: string;
  readonly metricsUrl?: string;
  readonly logsUrl?: string;
  readonly protocol?: OtlpProtocol;
  readonly compression?: 'gzip' | 'none';
  readonly headers?: Readonly<Record<string, string>>;
  readonly timeoutMs?: number;
  readonly maxRetries?: number;
  readonly baseRetryDelayMs?: number;
  readonly maxRetryDelayMs?: number;
  readonly maxBatchSize?: number;
  readonly maxQueueSize?: number;
  readonly codec?: TelemetryWireCodec;
  readonly fallbackCodec?: TelemetryWireCodec;
  readonly compressor?: TelemetryCompressor;
  readonly transport?: TelemetryExporterTransport;
  readonly fetch?: FetchLike;
  readonly onExportError?: (error: unknown) => void;
}

export interface OtelSinkStats {
  readonly activeCodecId: string;
  readonly downgradedToJson: boolean;
  readonly exportedSpans: number;
  readonly exportedBatches: number;
  readonly droppedSpans: number;
  readonly failedBatches: number;
  readonly codecFallbacks: number;
}

export interface OtelSink extends TelemetrySink {
  readonly id: string;
  exportMetrics(
    snapshot: TelemetrySnapshot,
    exemplars?: readonly ExemplarRecord[],
  ): Promise<boolean>;
  exportLogs(records: readonly CorrelatedLogRecord[]): Promise<boolean>;
  stats(): OtelSinkStats;
}

function sleepMs(ms: number, signal: AbortSignal): Promise<void> {
  if (ms <= 0) return Promise.resolve();
  return new Promise((resolve) => {
    const timer = setTimeout(() => {
      signal.removeEventListener('abort', onAbort);
      resolve();
    }, ms);
    const onAbort = (): void => {
      clearTimeout(timer);
      resolve();
    };
    if (signal.aborted) {
      clearTimeout(timer);
      resolve();
      return;
    }
    signal.addEventListener('abort', onAbort, { once: true });
  });
}

export function createOtelSink(options: OtelSinkOptions): OtelSink {
  const protocol: OtlpProtocol = options.protocol ?? 'auto';
  const isProd = isProductionEnvironment(options.environment);
  const maxRetries = options.maxRetries ?? 3;
  const baseRetryDelayMs = options.baseRetryDelayMs ?? 200;
  const maxRetryDelayMs = options.maxRetryDelayMs ?? 5_000;
  const maxBatchSize = Math.max(1, options.maxBatchSize ?? 512);
  const maxQueueSize = Math.max(1, options.maxQueueSize ?? 2_048);

  let activeCodec: TelemetryWireCodec =
    options.codec ??
    (protocol === 'http/json' || (protocol === 'auto' && !isProd)
      ? otlpJsonCodec
      : otlpProtobufCodec);

  const fallbackCodec = options.fallbackCodec ?? otlpJsonCodec;
  const compressor: TelemetryCompressor =
    options.compressor ?? (options.compression === 'none' ? identityCompressor : gzipCompressor);
  const transport: TelemetryExporterTransport =
    options.transport ??
    createOtlpHttpTransport({
      endpoint: options.endpoint ?? 'http://localhost:4318',
      tracesUrl: options.tracesUrl,
      metricsUrl: options.metricsUrl,
      logsUrl: options.logsUrl,
      headers: options.headers,
      timeoutMs: options.timeoutMs,
      fetch: options.fetch,
    });

  const resource = createResourceIR({
    serviceName: options.serviceName,
    serviceNamespace: options.serviceNamespace,
    serviceVersion: options.serviceVersion,
    serviceInstanceId: options.serviceInstanceId,
    commitSha: options.commitSha,
    sdkLanguage: options.sdkLanguage,
    environment: options.environment,
    attributes: options.resourceAttributes,
  });

  const spanQueue: SpanExportRecord[] = [];
  const logQueue: CorrelatedLogRecord[] = [];
  let downgradedToJson = false;
  let exportedSpans = 0;
  let exportedBatches = 0;
  let droppedSpans = 0;
  let failedBatches = 0;
  let codecFallbacks = 0;
  let closed = false;

  async function sendEncoded(
    signal: TelemetrySignal,
    encodeFn: (codec: TelemetryWireCodec) => EncodedPayload,
    abortSignal: AbortSignal,
  ): Promise<boolean> {
    let downgradedThisBatch = false;

    for (let attempt = 0; attempt <= maxRetries; attempt++) {
      if (abortSignal.aborted) return false;

      let encoded: EncodedPayload | undefined;
      let wireBytes: Uint8Array;
      let contentType: string;

      try {
        encoded = encodeFn(activeCodec);
        contentType = encoded.contentType;
        wireBytes = await compressor.compress(encoded.bytes);
      } finally {
        encoded?.release();
      }

      const headers: Record<string, string> = {
        'content-type': contentType,
      };
      if (compressor.encoding !== 'identity') {
        headers['content-encoding'] = compressor.encoding;
      }

      try {
        const res = await transport.send(signal, wireBytes, headers, abortSignal);
        if (res.status >= 200 && res.status < 300) {
          exportedBatches++;
          return true;
        }

        if (
          res.status === 415 &&
          protocol === 'auto' &&
          !downgradedToJson &&
          !downgradedThisBatch &&
          activeCodec.id !== fallbackCodec.id
        ) {
          activeCodec = fallbackCodec;
          downgradedToJson = true;
          downgradedThisBatch = true;
          codecFallbacks++;
          continue;
        }

        if (isRetryableHttpStatus(res.status) && attempt < maxRetries) {
          const delay = computeBackoffDelayMs(
            attempt,
            baseRetryDelayMs,
            maxRetryDelayMs,
            res.retryAfterMs,
          );
          await sleepMs(delay, abortSignal);
          continue;
        }

        failedBatches++;
        return false;
      } catch (err) {
        options.onExportError?.(err);
        if (attempt < maxRetries) {
          const delay = computeBackoffDelayMs(attempt, baseRetryDelayMs, maxRetryDelayMs);
          await sleepMs(delay, abortSignal);
          continue;
        }
        failedBatches++;
        return false;
      }
    }

    failedBatches++;
    return false;
  }

  async function flushQueue(timeoutMs = options.timeoutMs ?? 10_000): Promise<void> {
    if (spanQueue.length === 0 && logQueue.length === 0) return;

    const controller = new AbortController();
    const timer = setTimeout(() => {
      controller.abort();
    }, timeoutMs);

    try {
      while (spanQueue.length > 0 && !controller.signal.aborted) {
        const slice = spanQueue.splice(0, maxBatchSize);
        const batch = mapSpansToBatchIR(slice, resource);
        const ok = await sendEncoded(
          'traces',
          (codec) => codec.encodeTraces(batch),
          controller.signal,
        );
        if (ok) {
          exportedSpans += slice.length;
        }
      }
      while (logQueue.length > 0 && !controller.signal.aborted) {
        const slice = logQueue.splice(0, maxBatchSize);
        const batch = mapLogRecordsToBatchIR(slice, resource);
        await sendEncoded(
          'logs',
          (codec) => (codec.encodeLogs ? codec.encodeLogs(batch) : otlpJsonCodec.encodeLogs!(batch)),
          controller.signal,
        );
      }
    } finally {
      clearTimeout(timer);
    }
  }

  return {
    id: 'otel',

    onSpan(span: SpanExportRecord): void {
      if (closed) {
        droppedSpans++;
        return;
      }
      if (spanQueue.length >= maxQueueSize) {
        droppedSpans++;
        return;
      }
      spanQueue.push(span);
    },

    onLog(record: CorrelatedLogRecord): void {
      if (closed || logQueue.length >= maxQueueSize) {
        return;
      }
      logQueue.push(record);
    },

    async exportMetrics(
      snapshot: TelemetrySnapshot,
      exemplars?: readonly ExemplarRecord[],
    ): Promise<boolean> {
      const batch = mapTelemetrySnapshotToMetricBatchIR(snapshot, resource, { exemplars });
      const controller = new AbortController();
      return sendEncoded('metrics', (codec) => codec.encodeMetrics(batch), controller.signal);
    },

    async exportLogs(records: readonly CorrelatedLogRecord[]): Promise<boolean> {
      if (records.length === 0) return true;
      const batch = mapLogRecordsToBatchIR(records, resource);
      const controller = new AbortController();
      return sendEncoded(
        'logs',
        (codec) => (codec.encodeLogs ? codec.encodeLogs(batch) : otlpJsonCodec.encodeLogs!(batch)),
        controller.signal,
      );
    },

    flush: flushQueue,

    async shutdown(timeoutMs = 3_000): Promise<void> {
      closed = true;
      await flushQueue(timeoutMs);
      await transport.close?.(timeoutMs);
    },

    stats(): OtelSinkStats {
      return {
        activeCodecId: activeCodec.id,
        downgradedToJson,
        exportedSpans,
        exportedBatches,
        droppedSpans,
        failedBatches,
        codecFallbacks,
      };
    },
  };
}
