import type { Context } from '@nextrush/types';

import { TelemetryConfigError, isProductionEnvironment } from './errors';
import type { BaggagePolicy, TraceContext } from './types';

export const TRACEPARENT_LENGTH = 55;
export const TRACESTATE_MAX_BYTES = 512;
export const DEFAULT_BAGGAGE_MAX_BYTES = 1024;
export const DEFAULT_BAGGAGE_MAX_ENTRIES = 8;

const HEX_CHARS = '0123456789abcdef';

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
    out += (HEX_CHARS[b >>> 4] ?? '0') + (HEX_CHARS[b & 0x0f] ?? '0');
  }
  if (allZero) {
    return `${out.slice(0, -1)}1`;
  }
  return out;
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
