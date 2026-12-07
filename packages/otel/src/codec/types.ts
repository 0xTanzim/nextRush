import type {
  LogBatchIR,
  MetricBatchIR,
  ProfileBatchIR,
  SpanBatchIR,
} from '../ir/types';

export type TelemetrySignal = 'traces' | 'metrics' | 'logs' | 'profiles';

export interface EncodedPayload {
  /** BORROWED view backed by a pooled slab; consume or copy before calling release(). */
  readonly bytes: Uint8Array;
  readonly contentType: string;
  readonly release: () => void;
}

export interface TelemetryWireCodec {
  readonly id: string;
  readonly contentType: string;
  readonly schemaUrl: string;
  encodeTraces(batch: SpanBatchIR): EncodedPayload;
  encodeMetrics(batch: MetricBatchIR): EncodedPayload;
  encodeLogs?(batch: LogBatchIR): EncodedPayload;
  encodeProfiles?(batch: ProfileBatchIR): EncodedPayload;
  decodeTraces?(bytes: Uint8Array): SpanBatchIR;
  decodeMetrics?(bytes: Uint8Array): MetricBatchIR;
  decodeLogs?(bytes: Uint8Array): LogBatchIR;
  decodeProfiles?(bytes: Uint8Array): ProfileBatchIR;
}

export interface TelemetryCompressor {
  readonly encoding: 'identity' | 'gzip' | (string & {});
  compress(input: Uint8Array): Promise<Uint8Array>;
}

export interface PartialSuccessSummary {
  readonly rejectedSpans?: number;
  readonly rejectedLogs?: number;
  readonly rejectedDataPoints?: number;
  readonly errorMessage?: string;
}

export interface TransportResponse {
  readonly status: number;
  readonly retryAfterMs?: number;
  readonly errorBody?: string;
  readonly partialSuccess?: PartialSuccessSummary;
}

export interface TelemetryExporterTransport {
  readonly id: string;
  send(
    signal: TelemetrySignal,
    payload: Uint8Array,
    headers: Readonly<Record<string, string>>,
    abortSignal: AbortSignal,
  ): Promise<TransportResponse>;
  close?(timeoutMs: number): Promise<void>;
}
