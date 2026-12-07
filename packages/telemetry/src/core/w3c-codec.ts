import type { Context } from '@nextrush/types';

import { TelemetryConfigError } from './errors';
import type { BaggagePolicy, TraceContext } from './types';

export const TRACEPARENT_LENGTH = 55;
export const TRACESTATE_MAX_BYTES = 512;
export const DEFAULT_BAGGAGE_MAX_BYTES = 1024;
export const DEFAULT_BAGGAGE_MAX_ENTRIES = 8;

const HEX_U8 = new Uint8Array(512);
for (let i = 0; i < 256; i++) {
  const hi = (i >>> 4) & 0xf;
  const lo = i & 0xf;
  HEX_U8[i << 1] = hi < 10 ? 48 + hi : 87 + hi;
  HEX_U8[(i << 1) + 1] = lo < 10 ? 48 + lo : 87 + lo;
}

const HEX_LUT = new Int8Array(128);
HEX_LUT.fill(-1);
for (let c = 48; c <= 57; c++) HEX_LUT[c] = c - 48;
for (let c = 97; c <= 102; c++) HEX_LUT[c] = c - 87;

const TCHAR_LUT = new Uint8Array(128);
const TCHAR_EXTRA = "!#$%&'*+-.^_`|~";
for (let i = 0; i < TCHAR_EXTRA.length; i++) TCHAR_LUT[TCHAR_EXTRA.charCodeAt(i)] = 1;
for (let c = 48; c <= 57; c++) TCHAR_LUT[c] = 1;
for (let c = 65; c <= 90; c++) TCHAR_LUT[c] = 1;
for (let c = 97; c <= 122; c++) TCHAR_LUT[c] = 1;

const CSPRNG_POOL_BYTES = 4096;
const csprngPool = new Uint8Array(CSPRNG_POOL_BYTES);
const csprngU32 = new Uint32Array(csprngPool.buffer);
const views16: readonly Uint8Array[] = Array.from({ length: 256 }, (_, i) =>
  csprngPool.subarray(i << 4, (i << 4) + 16),
);
const views8: readonly Uint8Array[] = Array.from({ length: 512 }, (_, i) =>
  csprngPool.subarray(i << 3, (i << 3) + 8),
);
let csprngOffset = CSPRNG_POOL_BYTES;

const HAS_TO_HEX = typeof (Uint8Array.prototype as { toHex?: () => string }).toHex === 'function';

const allowKeysCache = new WeakMap<readonly string[], Set<string>>();

function getAllowKeysSet(allowKeys: readonly string[] | undefined): Set<string> | undefined {
  if (!allowKeys || allowKeys.length === 0) return undefined;
  let cached = allowKeysCache.get(allowKeys);
  if (cached === undefined) {
    cached = new Set(allowKeys);
    allowKeysCache.set(allowKeys, cached);
  }
  return cached;
}

function formatBytesFallback(buf: Uint8Array, start: number, byteLength: number): string {
  const codes = new Array<number>(byteLength << 1);
  for (let i = 0; i < byteLength; i++) {
    const b = buf[start + i]!;
    const h = b << 1;
    codes[i << 1] = HEX_U8[h]!;
    codes[(i << 1) + 1] = HEX_U8[h + 1]!;
  }
  return String.fromCharCode(...codes);
}

function ensurePoolBytes(byteLength: number): number {
  const hasCrypto =
    typeof globalThis.crypto !== 'undefined' && typeof globalThis.crypto.getRandomValues === 'function';
  if (!hasCrypto || byteLength > CSPRNG_POOL_BYTES) {
    return -1;
  }
  const alignMask = byteLength === 16 ? 15 : byteLength === 8 ? 7 : 0;
  const aligned = alignMask > 0 ? (csprngOffset + alignMask) & ~alignMask : csprngOffset;
  if (aligned + byteLength > CSPRNG_POOL_BYTES) {
    globalThis.crypto.getRandomValues(csprngPool);
    csprngOffset = byteLength;
    return 0;
  }
  csprngOffset = aligned + byteLength;
  return aligned;
}

function checkLowerHexRange(str: string, start: number, end: number): number {
  let nz = 0;
  for (let i = start; i < end; i++) {
    const c = str.charCodeAt(i);
    if (c >= 128 || HEX_LUT[c]! < 0) {
      return 0;
    }
    nz |= c ^ 0x30;
  }
  return nz === 0 ? 1 : 2;
}

function parseHexByte(str: string, index: number): number {
  return (HEX_LUT[str.charCodeAt(index)]! << 4) | HEX_LUT[str.charCodeAt(index + 1)]!;
}

function hasControlChars(str: string): boolean {
  for (let i = 0; i < str.length; i++) {
    const c = str.charCodeAt(i);
    if (c < 0x20 || c === 0x7f) return true;
  }
  return false;
}

function isValidTcharKey(key: string): boolean {
  if (key.length === 0) return false;
  for (let i = 0; i < key.length; i++) {
    const c = key.charCodeAt(i);
    if (c >= 128 || TCHAR_LUT[c] === 0) return false;
  }
  return true;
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
  let candidate = header;
  if (
    header.length !== TRACEPARENT_LENGTH ||
    header.charCodeAt(0) <= 0x20 ||
    header.charCodeAt(TRACEPARENT_LENGTH - 1) <= 0x20
  ) {
    candidate = header.trim();
    if (candidate.length !== TRACEPARENT_LENGTH) return undefined;
  }

  if (
    candidate.charCodeAt(2) !== 45 ||
    candidate.charCodeAt(35) !== 45 ||
    candidate.charCodeAt(52) !== 45
  ) {
    return undefined;
  }

  if (checkLowerHexRange(candidate, 0, 2) === 0) return undefined;
  const version = candidate.slice(0, 2);
  if (version === 'ff') return undefined;

  if (checkLowerHexRange(candidate, 3, 35) !== 2) return undefined;
  if (checkLowerHexRange(candidate, 36, 52) !== 2) return undefined;
  if (checkLowerHexRange(candidate, 53, 55) === 0) return undefined;

  const traceFlags = parseHexByte(candidate, 53);
  return {
    version,
    traceId: candidate.slice(3, 35),
    parentId: candidate.slice(36, 52),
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
      const u32Idx = poolStart >>> 2;
      if ((csprngU32[u32Idx]! | csprngU32[u32Idx + 1]! | csprngU32[u32Idx + 2]! | csprngU32[u32Idx + 3]!) === 0) {
        return '00000000000000000000000000000001';
      }
      if (HAS_TO_HEX) {
        return (views16[poolStart >>> 4] as Uint8Array & { toHex(): string }).toHex();
      }
      return formatBytesFallback(csprngPool, poolStart, 16);
    }
    if (byteLength === 8) {
      const u32Idx = poolStart >>> 2;
      if ((csprngU32[u32Idx]! | csprngU32[u32Idx + 1]!) === 0) {
        return '0000000000000001';
      }
      if (HAS_TO_HEX) {
        return (views8[poolStart >>> 3] as Uint8Array & { toHex(): string }).toHex();
      }
      return formatBytesFallback(csprngPool, poolStart, 8);
    }
    let allZero = true;
    for (let i = 0; i < byteLength; i++) {
      if (csprngPool[poolStart + i]! !== 0) {
        allZero = false;
        break;
      }
    }
    const out = formatBytesFallback(csprngPool, poolStart, byteLength);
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
  for (let i = 0; i < byteLength; i++) {
    if (bytes[i]! !== 0) {
      allZero = false;
      break;
    }
  }
  const out = HAS_TO_HEX
    ? (bytes as Uint8Array & { toHex(): string }).toHex()
    : formatBytesFallback(bytes, 0, byteLength);
  return allZero && out.length > 0 ? `${out.slice(0, -1)}1` : out;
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
  for (let i = 0; i < header.length; i++) {
    const c = header.charCodeAt(i);
    if (c < 0x20 || c === 0x7f || c > 0x7e) {
      return undefined;
    }
  }
  const trimmed = header.trim();
  if (trimmed.length === 0) return undefined;
  if (trimmed.length > maxBytes) {
    return trimmed.slice(0, maxBytes);
  }
  return trimmed;
}

export function validateBaggagePolicy(policy: BaggagePolicy | undefined, _environment?: string): void {
  if (policy?.acceptInbound !== true) return;
  const hasTrust = typeof policy.isTrustedRequest === 'function';
  const hasAllowKeys = Array.isArray(policy.allowKeys) && policy.allowKeys.length > 0;
  if (!hasTrust && !hasAllowKeys) {
    throw new TelemetryConfigError(
      'TELEMETRY_UNSAFE_BAGGAGE',
      'baggage.acceptInbound=true without isTrustedRequest or allowKeys risks header-injection and memory abuse.',
      'Set baggage.acceptInbound: false (default), or provide baggage.isTrustedRequest(ctx) and/or a non-empty baggage.allowKeys allowlist.',
    );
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
  if (hasControlChars(header)) {
    return undefined;
  }

  const maxEntries = policy.maxEntries ?? DEFAULT_BAGGAGE_MAX_ENTRIES;
  const allowSet = getAllowKeysSet(policy.allowKeys);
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
    if (!isValidTcharKey(key)) continue;
    if (allowSet !== undefined && !allowSet.has(key)) continue;

    let decoded = val;
    try {
      decoded = decodeURIComponent(val);
    } catch {
      decoded = val;
    }
    if (hasControlChars(decoded)) continue;
    out.set(key, decoded);
  }

  return out.size > 0 ? out : undefined;
}

export function serializeBaggage(
  baggage: ReadonlyMap<string, string> | undefined,
  allowKeys?: readonly string[],
  maxBytes = DEFAULT_BAGGAGE_MAX_BYTES,
): string | undefined {
  if (!baggage || baggage.size === 0) return undefined;
  const allowSet = getAllowKeysSet(allowKeys);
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
