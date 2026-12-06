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
}

export interface TelemetryCompressor {
  readonly encoding: 'identity' | 'gzip' | (string & {});
  compress(input: Uint8Array): Promise<Uint8Array>;
}

export interface TransportResponse {
  readonly status: number;
  readonly retryAfterMs?: number;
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
