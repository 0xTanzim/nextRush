import type { FetchLike } from '@nextrush/telemetry';
import type {
  TelemetryExporterTransport,
  TelemetrySignal,
  TransportResponse,
} from '../codec/types';

export interface OtlpHttpTransportOptions {
  readonly endpoint: string;
  readonly tracesUrl?: string;
  readonly metricsUrl?: string;
  readonly logsUrl?: string;
  readonly profilesUrl?: string;
  readonly headers?: Readonly<Record<string, string>>;
  readonly timeoutMs?: number;
  readonly fetch?: FetchLike;
}

const DEFAULT_TIMEOUT_MS = 10_000;
const RETRYABLE_STATUSES = new Set([429, 502, 503, 504]);

export function isRetryableHttpStatus(status: number): boolean {
  return RETRYABLE_STATUSES.has(status);
}

export function parseRetryAfterMs(headerValue: string | null): number | undefined {
  if (headerValue === null) return undefined;
  const trimmed = headerValue.trim();
  if (trimmed.length === 0) return undefined;

  const seconds = Number(trimmed);
  if (Number.isFinite(seconds) && seconds >= 0) {
    return Math.round(seconds * 1000);
  }

  const targetMs = Date.parse(trimmed);
  if (Number.isFinite(targetMs)) {
    return Math.max(0, targetMs - Date.now());
  }
  return undefined;
}

export function computeBackoffDelayMs(
  attempt: number,
  baseDelayMs = 200,
  maxDelayMs = 5_000,
  retryAfterMs?: number,
  randomFn: () => number = Math.random,
): number {
  if (retryAfterMs !== undefined && Number.isFinite(retryAfterMs) && retryAfterMs >= 0) {
    return Math.min(retryAfterMs, maxDelayMs);
  }
  const exp = Math.min(maxDelayMs, baseDelayMs * 2 ** attempt);
  const half = exp * 0.5;
  return Math.round(half + randomFn() * half);
}

function resolveSignalUrl(options: OtlpHttpTransportOptions, signal: TelemetrySignal): string {
  if (signal === 'traces' && options.tracesUrl !== undefined) return options.tracesUrl;
  if (signal === 'metrics' && options.metricsUrl !== undefined) return options.metricsUrl;
  if (signal === 'logs' && options.logsUrl !== undefined) return options.logsUrl;
  if (signal === 'profiles' && options.profilesUrl !== undefined) return options.profilesUrl;

  const base = options.endpoint.endsWith('/')
    ? options.endpoint.slice(0, -1)
    : options.endpoint;
  return `${base}/v1/${signal}`;
}

export function createOtlpHttpTransport(
  options: OtlpHttpTransportOptions,
): TelemetryExporterTransport {
  const timeoutMs = options.timeoutMs ?? DEFAULT_TIMEOUT_MS;
  const fetchImpl: FetchLike = options.fetch ?? globalThis.fetch;
  const baseHeaders = options.headers ?? {};

  return {
    id: 'otlp-http',

    async send(
      signal: TelemetrySignal,
      payload: Uint8Array,
      headers: Readonly<Record<string, string>>,
      abortSignal: AbortSignal,
    ): Promise<TransportResponse> {
      const url = resolveSignalUrl(options, signal);
      const timeoutSignal = AbortSignal.timeout(timeoutMs);
      const combinedSignal = AbortSignal.any([abortSignal, timeoutSignal]);

      const mergedHeaders: Record<string, string> = {
        ...baseHeaders,
        ...headers,
      };

      const bodyCopy = new Uint8Array(payload.byteLength);
      bodyCopy.set(payload);

      const res = await fetchImpl(url, {
        method: 'POST',
        headers: mergedHeaders,
        body: bodyCopy,
        signal: combinedSignal,
      });

      const retryAfterMs = parseRetryAfterMs(res.headers.get('retry-after'));
      try {
        await res.body?.cancel();
      } catch {
        // Ignore stream cancel errors after reading status/headers.
      }

      return {
        status: res.status,
        retryAfterMs,
      };
    },
  };
}
