import { OtelError } from '../errors';
import type { FetchLike } from '@nextrush/telemetry';
import type {
  PartialSuccessSummary,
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
  readonly allowPrivateTargets?: boolean;
  readonly fetch?: FetchLike;
}

const DEFAULT_TIMEOUT_MS = 10_000;
const MAX_RESPONSE_BODY_BYTES = 8_192;
const RETRYABLE_STATUSES = new Set([429, 502, 503, 504]);
const TEXT_DECODER = new TextDecoder();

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

function parseIpv4(host: string): number | null {
  const parts = host.split('.');
  if (parts.length !== 4) return null;
  let value = 0;
  for (const part of parts) {
    if (!/^\d{1,3}$/.test(part)) return null;
    const n = Number(part);
    if (n < 0 || n > 255) return null;
    value = (value << 8) | n;
  }
  return value >>> 0;
}

function isLoopbackIpv4(ip: number): boolean {
  return (ip >>> 24) === 127;
}

function isBlockedPrivateIpv4(ip: number): boolean {
  const first = ip >>> 24;
  const second = (ip >>> 16) & 0xff;
  if (first === 0) return true;
  if (first === 10) return true;
  if (first === 100 && second >= 64 && second <= 127) return true;
  if (first === 169 && second === 254) return true;
  if (first === 172 && second >= 16 && second <= 31) return true;
  if (first === 192 && second === 168) return true;
  return false;
}

function isBlockedHost(hostname: string, allowPrivateTargets: boolean): boolean {
  const normalized = hostname.toLowerCase();
  const bare = normalized.startsWith('[') && normalized.endsWith(']')
    ? normalized.slice(1, -1)
    : normalized;

  if (bare === 'localhost' || bare === '::1') {
    return false;
  }

  const ipv4 = parseIpv4(bare);
  if (ipv4 !== null) {
    if (isLoopbackIpv4(ipv4)) return false;
    return !allowPrivateTargets && isBlockedPrivateIpv4(ipv4);
  }

  if (allowPrivateTargets) {
    return false;
  }

  if (bare === 'metadata.google.internal' || bare === 'metadata.goog') {
    return true;
  }

  if (bare.includes(':')) {
    if (bare === '::' || bare === '0:0:0:0:0:0:0:0') return true;
    if (bare.startsWith('fe80:') || bare.startsWith('fe9') || bare.startsWith('fea') || bare.startsWith('feb')) {
      return true;
    }
    if (bare.startsWith('fc') || bare.startsWith('fd')) {
      return true;
    }
    if (bare.startsWith('::ffff:')) {
      const mapped = bare.slice(7);
      const mappedIpv4 = parseIpv4(mapped);
      if (mappedIpv4 !== null) {
        return !isLoopbackIpv4(mappedIpv4) && isBlockedPrivateIpv4(mappedIpv4);
      }
      const hexParts = mapped.split(':');
      if (hexParts.length === 2) {
        const hi = Number.parseInt(hexParts[0] ?? '', 16);
        const lo = Number.parseInt(hexParts[1] ?? '', 16);
        if (Number.isFinite(hi) && Number.isFinite(lo)) {
          const combined = ((hi << 16) | lo) >>> 0;
          return !isLoopbackIpv4(combined) && isBlockedPrivateIpv4(combined);
        }
      }
    }
  }

  return false;
}

function validateOtlpTargetUrl(rawUrl: string, allowPrivateTargets: boolean): URL {
  const parsed = new URL(rawUrl);
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    throw new OtelError(
      'OTEL_INVALID_TARGET_SCHEME',
      `OTLP target URL scheme "${parsed.protocol}" is not allowed; expected http: or https:`,
      { status: 400 },
    );
  }
  if (isBlockedHost(parsed.hostname, allowPrivateTargets)) {
    throw new OtelError(
      'OTEL_SSRF_BLOCKED_HOST',
      `OTLP target host "${parsed.hostname}" is blocked by SSRF policy`,
      { status: 400 },
    );
  }
  return parsed;
}

async function readBoundedBody(res: Response, maxBytes = MAX_RESPONSE_BODY_BYTES): Promise<Uint8Array> {
  const body = res.body;
  if (body === null) return new Uint8Array(0);
  const reader = body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;

  try {
    while (total < maxBytes) {
      const step = await reader.read();
      if (step.done) break;
      const chunk = step.value;
      if (chunk.byteLength === 0) continue;
      const remaining = maxBytes - total;
      if (chunk.byteLength > remaining) {
        chunks.push(chunk.subarray(0, remaining));
        total += remaining;
        await reader.cancel().catch(() => undefined);
        break;
      }
      chunks.push(chunk);
      total += chunk.byteLength;
    }
  } catch {
    return new Uint8Array(0);
  } finally {
    reader.releaseLock();
  }

  if (chunks.length === 0) return new Uint8Array(0);
  if (chunks.length === 1 && chunks[0] !== undefined) return chunks[0];
  const out = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    out.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return out;
}

function parsePartialSuccess(text: string): PartialSuccessSummary | undefined {
  if (text.length === 0) return undefined;
  try {
    const parsed = JSON.parse(text) as {
      partialSuccess?: {
        rejectedSpans?: number | string;
        rejectedLogs?: number | string;
        rejectedDataPoints?: number | string;
        errorMessage?: string;
      };
    };
    const ps = parsed.partialSuccess;
    if (ps === undefined || typeof ps !== 'object') return undefined;
    const rejectedSpans = ps.rejectedSpans !== undefined ? Number(ps.rejectedSpans) : 0;
    const rejectedLogs = ps.rejectedLogs !== undefined ? Number(ps.rejectedLogs) : 0;
    const rejectedDataPoints = ps.rejectedDataPoints !== undefined ? Number(ps.rejectedDataPoints) : 0;
    const errorMessage = typeof ps.errorMessage === 'string' && ps.errorMessage.length > 0 ? ps.errorMessage : undefined;
    if (
      (Number.isFinite(rejectedSpans) && rejectedSpans > 0) ||
      (Number.isFinite(rejectedLogs) && rejectedLogs > 0) ||
      (Number.isFinite(rejectedDataPoints) && rejectedDataPoints > 0) ||
      errorMessage !== undefined
    ) {
      return {
        ...(Number.isFinite(rejectedSpans) && rejectedSpans > 0 ? { rejectedSpans } : {}),
        ...(Number.isFinite(rejectedLogs) && rejectedLogs > 0 ? { rejectedLogs } : {}),
        ...(Number.isFinite(rejectedDataPoints) && rejectedDataPoints > 0 ? { rejectedDataPoints } : {}),
        ...(errorMessage !== undefined ? { errorMessage } : {}),
      };
    }
  } catch (err) {
    void err;
  }
  return undefined;
}

export function createOtlpHttpTransport(
  options: OtlpHttpTransportOptions,
): TelemetryExporterTransport {
  const timeoutMs = options.timeoutMs ?? DEFAULT_TIMEOUT_MS;
  const fetchImpl: FetchLike = options.fetch ?? globalThis.fetch;
  const baseHeaders = options.headers ?? {};
  const allowPrivateTargets = options.allowPrivateTargets === true;

  return {
    id: 'otlp-http',

    async send(
      signal: TelemetrySignal,
      payload: Uint8Array,
      headers: Readonly<Record<string, string>>,
      abortSignal: AbortSignal,
    ): Promise<TransportResponse> {
      const url = resolveSignalUrl(options, signal);
      validateOtlpTargetUrl(url, allowPrivateTargets);

      const timeoutSignal = AbortSignal.timeout(timeoutMs);
      const combinedSignal = AbortSignal.any([abortSignal, timeoutSignal]);

      const mergedHeaders: Record<string, string> = {
        ...baseHeaders,
        ...headers,
      };

      const canUseDirectly =
        payload.byteOffset === 0 &&
        payload.byteLength === payload.buffer.byteLength &&
        !(typeof SharedArrayBuffer !== 'undefined' && payload.buffer instanceof SharedArrayBuffer);
      const body: Uint8Array<ArrayBuffer> = canUseDirectly
        ? (payload as Uint8Array<ArrayBuffer>)
        : new Uint8Array(payload);

      const res = await fetchImpl(url, {
        method: 'POST',
        headers: mergedHeaders,
        body,
        signal: combinedSignal,
        redirect: 'manual',
      });

      const retryAfterMs = parseRetryAfterMs(res.headers.get('retry-after'));

      if (res.status >= 400) {
        const rawErr = await readBoundedBody(res);
        const errorBody = rawErr.byteLength > 0 ? TEXT_DECODER.decode(rawErr) : undefined;
        return {
          status: res.status,
          retryAfterMs,
          ...(errorBody !== undefined ? { errorBody } : {}),
        };
      }

      if (res.status >= 200 && res.status < 300) {
        const contentType = res.headers.get('content-type') ?? '';
        if (contentType.includes('application/json') && res.body !== null) {
          const raw = await readBoundedBody(res);
          const partialSuccess = parsePartialSuccess(TEXT_DECODER.decode(raw));
          return {
            status: res.status,
            retryAfterMs,
            ...(partialSuccess !== undefined ? { partialSuccess } : {}),
          };
        }
      }

      try {
        await res.body?.cancel();
      } catch (err) {
        void err;
      }

      return {
        status: res.status,
        retryAfterMs,
      };
    },
  };
}
