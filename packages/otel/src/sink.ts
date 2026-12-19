import {
  isProductionEnvironment,
  type CorrelatedLogRecord,
  type ExemplarRecord,
  type FetchLike,
  type SpanExportRecord,
  type TelemetrySink,
  type TelemetrySnapshot,
} from '@nextrush/telemetry';
import { OTEL_SINK_FACTORY_KEY } from '@nextrush/types/symbols';
import { otlpJsonCodec } from './codec/otlp-json';
import { otlpProtobufCodec } from './codec/otlp-protobuf';
import { OtelError } from './errors';
import type {
  EncodedPayload,
  TelemetryCompressor,
  TelemetryExporterTransport,
  TelemetrySignal,
  TelemetryWireCodec,
} from './codec/types';
import { gzipCompressor, identityCompressor } from './compress/gzip';
import {
  createDefaultScope,
  createResourceIR,
  mapLogRecordsToBatchIR,
  mapSpansToBatchIR,
  mapTelemetrySnapshotToMetricBatchIR,
} from './ir/mapper';
import type { AttributePrimitive, ProfileBatchIR, ResourceIR, ScopeIR } from './ir/types';
import {
  computeBackoffDelayMs,
  createOtlpHttpTransport,
  isRetryableHttpStatus,
} from './transport/otlp-http';

function describeErrorMessage(err: unknown): string {
  if (err instanceof Error) return err.message;
  if (typeof err === 'string') return err;
  if (typeof err === 'number' || typeof err === 'boolean' || typeof err === 'bigint') return String(err);
  return 'Non-Error value thrown';
}

export type OtlpProtocol = 'auto' | 'http/protobuf' | 'http/json';
export type CircuitBreakerState = 'closed' | 'open' | 'half-open';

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
  readonly profilesUrl?: string;
  readonly allowPrivateTargets?: boolean;
  readonly protocol?: OtlpProtocol;
  readonly compression?: 'gzip' | 'none';
  readonly headers?: Readonly<Record<string, string>>;
  readonly timeoutMs?: number;
  readonly maxRetries?: number;
  readonly baseRetryDelayMs?: number;
  readonly maxRetryDelayMs?: number;
  readonly maxBatchSize?: number;
  readonly maxQueueSize?: number;
  readonly flushIntervalMs?: number;
  readonly circuitBreakerThreshold?: number;
  readonly circuitBreakerCooldownMs?: number;
  readonly codec?: TelemetryWireCodec;
  readonly fallbackCodec?: TelemetryWireCodec;
  readonly compressor?: TelemetryCompressor;
  readonly transport?: TelemetryExporterTransport;
  readonly fetch?: FetchLike;
  readonly onExportError?: (error: unknown) => void;
}

export interface OtelSinkStats {
  readonly [key: string]: unknown;
  readonly activeCodecId: string;
  readonly downgradedToJson: boolean;
  readonly exportedSpans: number;
  readonly exportedBatches: number;
  readonly droppedSpans: number;
  readonly droppedLogs: number;
  readonly failedBatches: number;
  readonly codecFallbacks: number;
  readonly circuitState: CircuitBreakerState;
  readonly lastError?: string;
  readonly lastHttpStatus?: number;
  readonly rejectedSpans: number;
  readonly rejectedLogs: number;
  readonly rejectedDataPoints: number;
}

export type ProfileExportInput =
  | ProfileBatchIR
  | (Omit<ProfileBatchIR, 'resource' | 'scope'> & {
      readonly resource?: ResourceIR;
      readonly scope?: ScopeIR;
    });

export interface OtelSink extends TelemetrySink {
  readonly id: string;
  exportMetrics(
    snapshot: TelemetrySnapshot,
    exemplars?: readonly ExemplarRecord[],
  ): Promise<boolean>;
  exportLogs(records: readonly CorrelatedLogRecord[]): Promise<boolean>;
  exportProfiles(profile: ProfileExportInput): Promise<boolean>;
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

function isEphemeralRuntime(): boolean {
  const g = globalThis as unknown as {
    readonly EdgeRuntime?: unknown;
    readonly WebSocketPair?: unknown;
    readonly navigator?: { readonly userAgent?: string };
    readonly process?: {
      readonly env?: Readonly<Record<string, string | undefined>>;
      readonly versions?: { readonly bun?: string };
    };
    readonly Deno?: { readonly env?: { readonly get?: (key: string) => string | undefined } };
  };
  if (g.EdgeRuntime !== undefined || (g.WebSocketPair !== undefined && g.process?.versions?.bun === undefined)) {
    return true;
  }
  if (typeof g.navigator?.userAgent === 'string' && g.navigator.userAgent.includes('Cloudflare-Workers')) {
    return true;
  }
  const env = g.process?.env;
  if (env !== undefined && (env.AWS_LAMBDA_FUNCTION_NAME !== undefined || env.VERCEL_REGION !== undefined)) {
    return true;
  }
  try {
    if (g.Deno?.env?.get?.('DENO_DEPLOYMENT_ID')) return true;
  } catch (err) {
    void err;
  }
  return false;
}

export function createOtelSink(options: OtelSinkOptions): OtelSink {
  const protocol: OtlpProtocol = options.protocol ?? 'auto';
  const isProd = isProductionEnvironment(options.environment);
  const maxRetries = options.maxRetries ?? 3;
  const baseRetryDelayMs = options.baseRetryDelayMs ?? 200;
  const maxRetryDelayMs = options.maxRetryDelayMs ?? 5_000;
  const maxBatchSize = Math.max(1, options.maxBatchSize ?? 512);
  const maxQueueSize = Math.max(1, options.maxQueueSize ?? 2_048);
  const circuitBreakerThreshold = Math.max(1, options.circuitBreakerThreshold ?? 5);
  const circuitBreakerCooldownMs = Math.max(1, options.circuitBreakerCooldownMs ?? 30_000);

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
      profilesUrl: options.profilesUrl,
      allowPrivateTargets: options.allowPrivateTargets,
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
  let droppedLogs = 0;
  let failedBatches = 0;
  let codecFallbacks = 0;
  let rejectedSpans = 0;
  let rejectedLogs = 0;
  let rejectedDataPoints = 0;
  let lastError: string | undefined;
  let lastHttpStatus: number | undefined;
  let circuitState: CircuitBreakerState = 'closed';
  let consecutiveFailures = 0;
  let circuitOpenedAt = 0;
  let halfOpenProbeInFlight = false;
  let closed = false;
  let activeFlushPromise: Promise<void> | undefined;
  let trailingFlushNeeded = false;
  let trailingTimeoutMs = options.timeoutMs ?? 10_000;
  let flushScheduled = false;

  const defaultFlushInterval = isEphemeralRuntime() ? 0 : 2_000;
  const flushIntervalMs = Math.max(0, options.flushIntervalMs ?? defaultFlushInterval);
  const flushTimer =
    flushIntervalMs > 0
      ? setInterval(() => {
          if (!closed && (spanQueue.length > 0 || logQueue.length > 0)) {
            void flushQueue();
          }
        }, flushIntervalMs)
      : undefined;
  if (flushTimer !== undefined && typeof (flushTimer as { unref?: () => void }).unref === 'function') {
    (flushTimer as { unref: () => void }).unref();
  }

  function recordFailure(errMsg: string): void {
    lastError = errMsg;
    consecutiveFailures++;
    if (circuitState === 'half-open' || consecutiveFailures >= circuitBreakerThreshold) {
      circuitState = 'open';
      circuitOpenedAt = Date.now();
    }
    halfOpenProbeInFlight = false;
  }

  function recordSuccess(): void {
    consecutiveFailures = 0;
    circuitState = 'closed';
    halfOpenProbeInFlight = false;
  }

  async function sendEncoded(
    signal: TelemetrySignal,
    encodeFn: (codec: TelemetryWireCodec) => EncodedPayload,
    abortSignal: AbortSignal,
  ): Promise<boolean> {
    let isProbe = false;
    if (circuitState === 'open') {
      if (Date.now() - circuitOpenedAt >= circuitBreakerCooldownMs) {
        circuitState = 'half-open';
        halfOpenProbeInFlight = true;
        isProbe = true;
      } else {
        failedBatches++;
        return false;
      }
    } else if (circuitState === 'half-open') {
      if (halfOpenProbeInFlight) {
        failedBatches++;
        return false;
      }
      halfOpenProbeInFlight = true;
      isProbe = true;
    }

    let downgradedThisBatch = false;

    for (let attempt = 0; attempt <= maxRetries; attempt++) {
      if (abortSignal.aborted) {
        failedBatches++;
        recordFailure('OTLP export aborted');
        return false;
      }

      let encoded: EncodedPayload | undefined;
      let wireBytes: Uint8Array;
      let contentType: string;

      try {
        encoded = encodeFn(activeCodec);
        contentType = encoded.contentType;
        wireBytes = await compressor.compress(encoded.bytes);
      } catch (err) {
        const msg = describeErrorMessage(err);
        options.onExportError?.(err);
        failedBatches++;
        recordFailure(msg);
        return false;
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
        lastHttpStatus = res.status;

        if (res.status >= 200 && res.status < 300) {
          if (res.partialSuccess !== undefined) {
            const rSpans = res.partialSuccess.rejectedSpans ?? 0;
            const rLogs = res.partialSuccess.rejectedLogs ?? 0;
            const rPoints = res.partialSuccess.rejectedDataPoints ?? 0;
            rejectedSpans += rSpans;
            rejectedLogs += rLogs;
            rejectedDataPoints += rPoints;
            if (rSpans > 0 || rLogs > 0 || rPoints > 0) {
              const msg = `OTLP partialSuccess rejected (${signal}): spans=${String(rSpans)}, logs=${String(rLogs)}, dataPoints=${String(rPoints)}${res.partialSuccess.errorMessage ? ` - ${res.partialSuccess.errorMessage}` : ''}`;
              lastError = msg;
              options.onExportError?.(new Error(msg));
            }
          }
          exportedBatches++;
          recordSuccess();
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

        if (!isProbe && isRetryableHttpStatus(res.status) && attempt < maxRetries) {
          const delay = computeBackoffDelayMs(
            attempt,
            baseRetryDelayMs,
            maxRetryDelayMs,
            res.retryAfterMs,
          );
          await sleepMs(delay, abortSignal);
          continue;
        }

        const errMsg = `OTLP HTTP ${String(res.status)}${res.errorBody ? `: ${res.errorBody}` : ''}`;
        options.onExportError?.(new Error(errMsg));
        failedBatches++;
        recordFailure(errMsg);
        return false;
      } catch (err) {
        const errMsg = describeErrorMessage(err);
        options.onExportError?.(err);
        if (!isProbe && attempt < maxRetries) {
          const delay = computeBackoffDelayMs(attempt, baseRetryDelayMs, maxRetryDelayMs);
          await sleepMs(delay, abortSignal);
          continue;
        }
        failedBatches++;
        recordFailure(errMsg);
        return false;
      }
    }

    failedBatches++;
    recordFailure('OTLP export exhausted retries');
    return false;
  }

  function encodeLogsWithFallback(codec: TelemetryWireCodec, batch: ReturnType<typeof mapLogRecordsToBatchIR>): EncodedPayload {
    if (codec.encodeLogs) return codec.encodeLogs(batch);
    if (otlpJsonCodec.encodeLogs) return otlpJsonCodec.encodeLogs(batch);
    throw new OtelError('OTEL_CODEC_UNSUPPORTED', `Codec ${codec.id} does not support encodeLogs`);
  }

  function encodeProfilesWithFallback(codec: TelemetryWireCodec, batch: ProfileBatchIR): EncodedPayload {
    if (codec.encodeProfiles) return codec.encodeProfiles(batch);
    if (otlpJsonCodec.encodeProfiles) return otlpJsonCodec.encodeProfiles(batch);
    throw new OtelError('OTEL_CODEC_UNSUPPORTED', `Codec ${codec.id} does not support encodeProfiles`);
  }

  async function drainQueues(deadline: number): Promise<void> {
    if (spanQueue.length === 0 && logQueue.length === 0) return;

    const controller = new AbortController();
    const timer = setTimeout(() => {
      controller.abort();
    }, Math.max(0, deadline - Date.now()));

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
        } else {
          droppedSpans += slice.length;
        }
      }
      while (logQueue.length > 0 && !controller.signal.aborted) {
        const slice = logQueue.splice(0, maxBatchSize);
        const batch = mapLogRecordsToBatchIR(slice, resource);
        const ok = await sendEncoded(
          'logs',
          (codec) => encodeLogsWithFallback(codec, batch),
          controller.signal,
        );
        if (!ok) {
          droppedLogs += slice.length;
        }
      }
    } finally {
      clearTimeout(timer);
      if (closed) {
        if (spanQueue.length > 0) {
          droppedSpans += spanQueue.length;
          spanQueue.length = 0;
        }
        if (logQueue.length > 0) {
          droppedLogs += logQueue.length;
          logQueue.length = 0;
        }
      }
    }
  }

  async function flushQueue(timeoutMs = options.timeoutMs ?? 10_000): Promise<void> {
    if (activeFlushPromise !== undefined) {
      trailingFlushNeeded = true;
      if (timeoutMs > trailingTimeoutMs) {
        trailingTimeoutMs = timeoutMs;
      }
      await activeFlushPromise;
      return;
    }

    const deadline = Date.now() + timeoutMs;
    trailingTimeoutMs = timeoutMs;
    const hasPendingTrailing = (): boolean =>
      trailingFlushNeeded && (spanQueue.length > 0 || logQueue.length > 0);

    const run = (async (): Promise<void> => {
      do {
        trailingFlushNeeded = false;
        await drainQueues(deadline);
      } while (hasPendingTrailing());
    })();

    activeFlushPromise = run;
    try {
      await run;
    } finally {
      flushScheduled = false;
      if (activeFlushPromise === run) {
        activeFlushPromise = undefined;
      }
    }
  }

  function scheduleThresholdFlush(): void {
    if (flushScheduled || closed) return;
    flushScheduled = true;
    queueMicrotask(() => {
      flushScheduled = false;
      if (!closed && (spanQueue.length >= maxBatchSize || logQueue.length >= maxBatchSize)) {
        void flushQueue();
      }
    });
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
      if (spanQueue.length >= maxBatchSize) {
        scheduleThresholdFlush();
      }
    },

    onLog(record: CorrelatedLogRecord): void {
      if (closed || logQueue.length >= maxQueueSize) {
        droppedLogs++;
        return;
      }
      logQueue.push(record);
      if (logQueue.length >= maxBatchSize) {
        scheduleThresholdFlush();
      }
    },

    async exportMetrics(
      snapshot: TelemetrySnapshot,
      exemplars?: readonly ExemplarRecord[],
    ): Promise<boolean> {
      const batch = mapTelemetrySnapshotToMetricBatchIR(snapshot, resource, { exemplars });
      return sendEncoded(
        'metrics',
        (codec) => codec.encodeMetrics(batch),
        AbortSignal.timeout(options.timeoutMs ?? 10_000),
      );
    },

    async exportLogs(records: readonly CorrelatedLogRecord[]): Promise<boolean> {
      if (records.length === 0) return true;
      const batch = mapLogRecordsToBatchIR(records, resource);
      return sendEncoded(
        'logs',
        (codec) => encodeLogsWithFallback(codec, batch),
        AbortSignal.timeout(options.timeoutMs ?? 10_000),
      );
    },

    async exportProfiles(profile: ProfileExportInput): Promise<boolean> {
      const batch: ProfileBatchIR = {
        ...profile,
        resource: profile.resource ?? resource,
        scope: profile.scope ?? createDefaultScope(),
      };
      return sendEncoded(
        'profiles',
        (codec) => encodeProfilesWithFallback(codec, batch),
        AbortSignal.timeout(options.timeoutMs ?? 10_000),
      );
    },

    flush: flushQueue,

    async shutdown(timeoutMs = 3_000): Promise<void> {
      closed = true;
      if (flushTimer !== undefined) {
        clearInterval(flushTimer);
      }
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
        droppedLogs,
        failedBatches,
        codecFallbacks,
        circuitState,
        ...(lastError !== undefined ? { lastError } : {}),
        ...(lastHttpStatus !== undefined ? { lastHttpStatus } : {}),
        rejectedSpans,
        rejectedLogs,
        rejectedDataPoints,
      };
    },
  };
}

(globalThis as Record<symbol, unknown>)[OTEL_SINK_FACTORY_KEY] ??= createOtelSink;
