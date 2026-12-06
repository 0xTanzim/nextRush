import type { Context } from '@nextrush/types';

import { TelemetryConfigError, isProductionEnvironment } from './errors';
import type { BaggagePolicy, TraceContext } from './types';

export const TRACEPARENT_LENGTH = 55;
export const TRACESTATE_MAX_BYTES = 512;
export const DEFAULT_BAGGAGE_MAX_BYTES = 1024;
export const DEFAULT_BAGGAGE_MAX_ENTRIES = 8;

const HEX_BYTES: readonly string[] = Array.from({ length: 256 }, (_, i) =>
  i.toString(16).padStart(2, '0'),
);

const CSPRNG_POOL_BYTES = 4096;
const csprngPool = new Uint8Array(CSPRNG_POOL_BYTES);
let csprngOffset = CSPRNG_POOL_BYTES;

function ensurePoolBytes(byteLength: number): number {
  const hasCrypto =
    typeof globalThis.crypto !== 'undefined' && typeof globalThis.crypto.getRandomValues === 'function';
  if (!hasCrypto || byteLength > CSPRNG_POOL_BYTES) {
    return -1;
  }
  if (csprngOffset + byteLength > CSPRNG_POOL_BYTES) {
    globalThis.crypto.getRandomValues(csprngPool);
    csprngOffset = 0;
  }
  const start = csprngOffset;
  csprngOffset += byteLength;
  return start;
}

function isLowerHexRange(str: string, start: number, end: number): { valid: boolean; allZero: boolean } {
  let allZero = true;
  for (let i = start; i < end; i++) {
    const c = str.charCodeAt(i);
    const isDigit = c >= 48 && c <= 57;
    const isLowerHex = c >= 97 && c <= 102;
    if (!isDigit && !isLowerHex) {
      return { valid: false, allZero: false };
    }
    if (c !== 48) {
      allZero = false;
    }
  }
  return { valid: true, allZero };
}

function parseHexByte(str: string, index: number): number {
  const hi = str.charCodeAt(index);
  const lo = str.charCodeAt(index + 1);
  const hVal = hi >= 97 ? hi - 87 : hi - 48;
  const lVal = lo >= 97 ? lo - 87 : lo - 48;
  return (hVal << 4) | lVal;
}

export interface ParsedTraceparent {
  readonly version: string;
  readonly traceId: string;
  readonly parentId: string;
  readonly traceFlags: number;
  readonly sampled: boolean;
}

export function parseTraceparent(header: string | undefined): ParsedTraceparent | undefined {
  if (typeof header !== 'string') return undefined;
  const trimmed = header.trim();
  if (trimmed.length !== TRACEPARENT_LENGTH) return undefined;
  if (
    trimmed.charCodeAt(2) !== 45 ||
    trimmed.charCodeAt(35) !== 45 ||
    trimmed.charCodeAt(52) !== 45
  ) {
    return undefined;
  }

  const ver = isLowerHexRange(trimmed, 0, 2);
  if (!ver.valid) return undefined;
  const version = trimmed.slice(0, 2);
  if (version === 'ff') return undefined;

  const tid = isLowerHexRange(trimmed, 3, 35);
  if (!tid.valid || tid.allZero) return undefined;

  const pid = isLowerHexRange(trimmed, 36, 52);
  if (!pid.valid || pid.allZero) return undefined;

  const flagsCheck = isLowerHexRange(trimmed, 53, 55);
  if (!flagsCheck.valid) return undefined;

  const traceFlags = parseHexByte(trimmed, 53);
  return {
    version,
    traceId: trimmed.slice(3, 35),
    parentId: trimmed.slice(36, 52),
    traceFlags,
    sampled: (traceFlags & 0x01) === 0x01,
  };
}

export function formatTraceparent(traceId: string, spanId: string, sampled: boolean): string {
  const flags = sampled ? '01' : '00';
  return `00-${traceId}-${spanId}-${flags}`;
}

export function randomHexBytes(byteLength: number): string {
  const poolStart = ensurePoolBytes(byteLength);
  if (poolStart >= 0) {
    if (byteLength === 16) {
      const b0 = csprngPool[poolStart] ?? 0;
      const b1 = csprngPool[poolStart + 1] ?? 0;
      const b2 = csprngPool[poolStart + 2] ?? 0;
      const b3 = csprngPool[poolStart + 3] ?? 0;
      const b4 = csprngPool[poolStart + 4] ?? 0;
      const b5 = csprngPool[poolStart + 5] ?? 0;
      const b6 = csprngPool[poolStart + 6] ?? 0;
      const b7 = csprngPool[poolStart + 7] ?? 0;
      const b8 = csprngPool[poolStart + 8] ?? 0;
      const b9 = csprngPool[poolStart + 9] ?? 0;
      const b10 = csprngPool[poolStart + 10] ?? 0;
      const b11 = csprngPool[poolStart + 11] ?? 0;
      const b12 = csprngPool[poolStart + 12] ?? 0;
      const b13 = csprngPool[poolStart + 13] ?? 0;
      const b14 = csprngPool[poolStart + 14] ?? 0;
      const b15 = csprngPool[poolStart + 15] ?? 0;
      if ((b0 | b1 | b2 | b3 | b4 | b5 | b6 | b7 | b8 | b9 | b10 | b11 | b12 | b13 | b14 | b15) === 0) {
        return '00000000000000000000000000000001';
      }
      return (
        (HEX_BYTES[b0] ?? '00') +
        (HEX_BYTES[b1] ?? '00') +
        (HEX_BYTES[b2] ?? '00') +
        (HEX_BYTES[b3] ?? '00') +
        (HEX_BYTES[b4] ?? '00') +
        (HEX_BYTES[b5] ?? '00') +
        (HEX_BYTES[b6] ?? '00') +
        (HEX_BYTES[b7] ?? '00') +
        (HEX_BYTES[b8] ?? '00') +
        (HEX_BYTES[b9] ?? '00') +
        (HEX_BYTES[b10] ?? '00') +
        (HEX_BYTES[b11] ?? '00') +
        (HEX_BYTES[b12] ?? '00') +
        (HEX_BYTES[b13] ?? '00') +
        (HEX_BYTES[b14] ?? '00') +
        (HEX_BYTES[b15] ?? '00')
      );
    }
    if (byteLength === 8) {
      const b0 = csprngPool[poolStart] ?? 0;
      const b1 = csprngPool[poolStart + 1] ?? 0;
      const b2 = csprngPool[poolStart + 2] ?? 0;
      const b3 = csprngPool[poolStart + 3] ?? 0;
      const b4 = csprngPool[poolStart + 4] ?? 0;
      const b5 = csprngPool[poolStart + 5] ?? 0;
      const b6 = csprngPool[poolStart + 6] ?? 0;
      const b7 = csprngPool[poolStart + 7] ?? 0;
      if ((b0 | b1 | b2 | b3 | b4 | b5 | b6 | b7) === 0) {
        return '0000000000000001';
      }
      return (
        (HEX_BYTES[b0] ?? '00') +
        (HEX_BYTES[b1] ?? '00') +
        (HEX_BYTES[b2] ?? '00') +
        (HEX_BYTES[b3] ?? '00') +
        (HEX_BYTES[b4] ?? '00') +
        (HEX_BYTES[b5] ?? '00') +
        (HEX_BYTES[b6] ?? '00') +
        (HEX_BYTES[b7] ?? '00')
      );
    }
    let allZero = true;
    let out = '';
    for (let i = 0; i < byteLength; i++) {
      const b = csprngPool[poolStart + i] ?? 0;
      if (b !== 0) allZero = false;
      out += HEX_BYTES[b] ?? '00';
    }
    return allZero && out.length > 0 ? `${out.slice(0, -1)}1` : out;
  }

  const bytes = new Uint8Array(byteLength);
  if (typeof globalThis.crypto !== 'undefined' && typeof globalThis.crypto.getRandomValues === 'function') {
    globalThis.crypto.getRandomValues(bytes);
  } else {
    for (let i = 0; i < byteLength; i++) {
      bytes[i] = (Math.random() * 256) | 0;
    }
  }
  let allZero = true;
  let out = '';
  for (let i = 0; i < byteLength; i++) {
    const b = bytes[i] ?? 0;
    if (b !== 0) allZero = false;
    out += HEX_BYTES[b] ?? '00';
  }
  if (allZero && out.length > 0) {
    return `${out.slice(0, -1)}1`;
  }
  return out;
}

export class LazyTraceContext implements TraceContext {
  private _traceId: string | undefined;
  private _spanId: string | undefined;
  readonly traceFlags: number;
  readonly sampled: boolean;

  constructor(traceFlags: number, sampled: boolean) {
    this.traceFlags = traceFlags;
    this.sampled = sampled;
  }

  get traceId(): string {
    return (this._traceId ??= generateTraceId());
  }

  get spanId(): string {
    return (this._spanId ??= generateSpanId());
  }

  materialize(): TraceContext {
    return {
      traceId: this.traceId,
      spanId: this.spanId,
      traceFlags: this.traceFlags,
      sampled: this.sampled,
    };
  }
}

export function generateTraceId(): string {
  return randomHexBytes(16);
}

export function generateSpanId(): string {
  return randomHexBytes(8);
}

export function parseTracestate(header: string | undefined, maxBytes = TRACESTATE_MAX_BYTES): string | undefined {
  if (typeof header !== 'string') return undefined;
  const trimmed = header.trim();
  if (trimmed.length === 0) return undefined;
  if (trimmed.length > maxBytes) {
    return trimmed.slice(0, maxBytes);
  }
  return trimmed;
}

export function validateBaggagePolicy(policy: BaggagePolicy | undefined, environment?: string): void {
  if (policy?.acceptInbound !== true) return;
  if (isProductionEnvironment(environment)) {
    const hasTrust = typeof policy.isTrustedRequest === 'function';
    const hasAllowKeys = Array.isArray(policy.allowKeys) && policy.allowKeys.length > 0;
    if (!hasTrust && !hasAllowKeys) {
      throw new TelemetryConfigError(
        'TELEMETRY_UNSAFE_BAGGAGE',
        'baggage.acceptInbound=true in production without isTrustedRequest or allowKeys risks header-injection and memory abuse.',
        'Set baggage.acceptInbound: false (default), or provide baggage.isTrustedRequest(ctx) and/or a non-empty baggage.allowKeys allowlist.',
      );
    }
  }
}

export function parseBaggage(
  header: string | undefined,
  policy: BaggagePolicy | undefined,
  ctx?: Context,
): ReadonlyMap<string, string> | undefined {
  if (policy?.acceptInbound !== true) {
    return undefined;
  }
  if (typeof policy.isTrustedRequest === 'function' && ctx !== undefined) {
    if (!policy.isTrustedRequest(ctx)) {
      return undefined;
    }
  }
  if (typeof header !== 'string' || header.length === 0) {
    return undefined;
  }

  const maxBytes = policy.maxBytes ?? DEFAULT_BAGGAGE_MAX_BYTES;
  if (header.length > maxBytes) {
    return undefined;
  }

  const maxEntries = policy.maxEntries ?? DEFAULT_BAGGAGE_MAX_ENTRIES;
  const allowSet = policy.allowKeys && policy.allowKeys.length > 0 ? new Set(policy.allowKeys) : undefined;
  const out = new Map<string, string>();

  const parts = header.split(',');
  for (const part of parts) {
    if (out.size >= maxEntries) break;
    const rawPair = part.trim();
    if (rawPair.length === 0) continue;

    const semi = rawPair.indexOf(';');
    const kv = semi === -1 ? rawPair : rawPair.slice(0, semi);
    const eq = kv.indexOf('=');
    if (eq <= 0) continue;

    const key = kv.slice(0, eq).trim();
    const val = kv.slice(eq + 1).trim();
    if (key.length === 0) continue;
    if (allowSet !== undefined && !allowSet.has(key)) continue;

    try {
      out.set(key, decodeURIComponent(val));
    } catch {
      out.set(key, val);
    }
  }

  return out.size > 0 ? out : undefined;
}

export function serializeBaggage(
  baggage: ReadonlyMap<string, string> | undefined,
  allowKeys?: readonly string[],
  maxBytes = DEFAULT_BAGGAGE_MAX_BYTES,
): string | undefined {
  if (!baggage || baggage.size === 0) return undefined;
  const allowSet = allowKeys && allowKeys.length > 0 ? new Set(allowKeys) : undefined;
  const parts: string[] = [];
  let totalLen = 0;

  for (const [key, value] of baggage) {
    if (allowSet !== undefined && !allowSet.has(key)) continue;
    const encoded = `${encodeURIComponent(key)}=${encodeURIComponent(value)}`;
    const nextLen = totalLen + (parts.length > 0 ? 1 : 0) + encoded.length;
    if (nextLen > maxBytes) break;
    parts.push(encoded);
    totalLen = nextLen;
  }

  return parts.length > 0 ? parts.join(',') : undefined;
}

export function extractTraceContextFromHeaders(
  traceparentHeader: string | undefined,
  tracestateHeader: string | undefined,
  baggageHeader: string | undefined,
  baggagePolicy: BaggagePolicy | undefined,
  ctx?: Context,
): TraceContext {
  const parsed = parseTraceparent(traceparentHeader);
  const traceId = parsed ? parsed.traceId : generateTraceId();
  const spanId = generateSpanId();
  const sampled = parsed ? parsed.sampled : true;
  const traceFlags = parsed ? parsed.traceFlags : 0x01;
  const traceState = parseTracestate(tracestateHeader);
  const baggage = parseBaggage(baggageHeader, baggagePolicy, ctx);

  return {
    traceId,
    spanId,
    traceFlags,
    sampled,
    ...(parsed ? { parentSpanId: parsed.parentId } : {}),
    ...(traceState !== undefined ? { traceState } : {}),
    ...(baggage !== undefined ? { baggage } : {}),
  };
}
