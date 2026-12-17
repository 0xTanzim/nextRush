import type { StandardSchemaIssue, StandardSchemaV1 } from './standard-schema';
import { isThenable } from './thenable';

const DOT = 0x2e;
const SLASH = 0x2f;
const PERCENT = 0x25;
const HEX_TWO = 0x32;
const LOWER_E = 0x65;
const UPPER_E = 0x45;

function isDotComponent(path: string, start: number, end: number): boolean {
  let dots = 0;
  let i = start;

  while (i < end) {
    const code = path.charCodeAt(i);
    if (code === DOT) {
      dots++;
      i++;
      continue;
    }
    if (code === PERCENT && i + 3 <= end) {
      const h1 = path.charCodeAt(i + 1) | 0x20;
      const h2 = path.charCodeAt(i + 2) | 0x20;
      if (h1 === HEX_TWO && (h2 === LOWER_E || h2 === UPPER_E)) {
        dots++;
        i += 3;
        continue;
      }
      if ((h1 === HEX_TWO && h2 === 0x66) || (h1 === 0x35 && h2 === 0x63)) {
        return dots === 1 || dots === 2;
      }
    }
    return false;
  }

  return dots === 1 || dots === 2;
}

export function hasDotSegment(path: string): boolean {
  const len = path.length;
  let segStart = 0;

  for (let i = 0; i <= len; i++) {
    const code = i < len ? path.charCodeAt(i) : SLASH;
    if (code === 0x00 || code === 0x5c) return true;
    if (code === PERCENT && i + 2 < len) {
      const h1 = path.charCodeAt(i + 1) | 0x20;
      const h2 = path.charCodeAt(i + 2) | 0x20;
      if (
        (h1 === 0x30 && h2 === 0x30) ||
        (h1 === 0x63 && (h2 === 0x30 || h2 === 0x31)) ||
        (h1 === 0x35 && h2 === 0x63)
      ) {
        return true;
      }
      if (h1 === 0x32 && h2 === 0x66) {
        const segLen = i - segStart;
        if (segLen !== 0) {
          const first = path.charCodeAt(segStart);
          if ((first === DOT || first === PERCENT) && isDotComponent(path, segStart, i)) return true;
        }
        segStart = i + 3;
        i += 2;
        continue;
      }
    }
    if (code !== SLASH) continue;

    const segLen = i - segStart;
    if (segLen !== 0) {
      const first = path.charCodeAt(segStart);
      if ((first === DOT || first === PERCENT) && isDotComponent(path, segStart, i)) return true;
    }
    segStart = i + 1;
  }

  return false;
}

export function escapeHtml(value: string): string {
  return value
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#39;');
}

export function hasControlChar(value: string): boolean {
  for (let i = 0; i < value.length; i++) {
    const c = value.charCodeAt(i);
    if (c < 0x20 || c === 0x7f) return true;
  }
  return false;
}

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function isValidUuid(value: string): boolean {
  return UUID_RE.test(value);
}

interface Base64Uint8Array extends Uint8Array {
  toBase64?: (options?: { alphabet?: 'base64' | 'base64url'; omitPadding?: boolean }) => string;
}

interface Base64Uint8ArrayCtor {
  fromBase64?: (str: string, options?: { alphabet?: 'base64' | 'base64url' }) => Uint8Array;
}

const HAS_NATIVE_BASE64 =
  typeof (Uint8Array.prototype as Base64Uint8Array).toBase64 === 'function' &&
  typeof (Uint8Array as unknown as Base64Uint8ArrayCtor).fromBase64 === 'function';

const B64_CHARS = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';

export function toBase64(bytes: Uint8Array): string {
  if (HAS_NATIVE_BASE64) {
    return (bytes as Base64Uint8Array).toBase64!();
  }
  if (typeof globalThis.btoa === 'function') {
    const chunk = 8192;
    let binary = '';
    for (let i = 0; i < bytes.length; i += chunk) {
      binary += String.fromCharCode(...bytes.subarray(i, i + chunk));
    }
    return btoa(binary);
  }
  let result = '';
  for (let i = 0; i < bytes.length; i += 3) {
    const a = bytes[i]!;
    const b = bytes[i + 1] ?? 0;
    const c = bytes[i + 2] ?? 0;
    result += B64_CHARS[a >> 2] ?? '';
    result += B64_CHARS[((a & 3) << 4) | (b >> 4)] ?? '';
    result += i + 1 < bytes.length ? (B64_CHARS[((b & 15) << 2) | (c >> 6)] ?? '') : '=';
    result += i + 2 < bytes.length ? (B64_CHARS[c & 63] ?? '') : '=';
  }
  return result;
}

export function toBase64Url(bytes: Uint8Array): string {
  if (HAS_NATIVE_BASE64) {
    return (bytes as Base64Uint8Array).toBase64!({ alphabet: 'base64url', omitPadding: true });
  }
  return toBase64(bytes).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

export function fromBase64Url(str: string): Uint8Array {
  if (HAS_NATIVE_BASE64) {
    return (Uint8Array as unknown as Base64Uint8ArrayCtor).fromBase64!(str, {
      alphabet: 'base64url',
    });
  }
  const padding = (4 - (str.length % 4)) % 4;
  const base64 = str.replace(/-/g, '+').replace(/_/g, '/') + '='.repeat(padding);
  const binary = atob(base64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  return bytes;
}

const SIZE_LIMIT_RE = /^(\d+(?:\.\d+)?)\s*(b|kb|mb|gb)?$/i;
const SIZE_UNITS: Readonly<Record<string, number>> = {
  b: 1,
  kb: 1024,
  mb: 1024 * 1024,
  gb: 1024 * 1024 * 1024,
};

function badSizeLimit(limit: unknown, label: string): never {
  throw new TypeError(
    `Invalid ${label} size limit: ${String(limit)}. Expected finite non-negative number or b/kb/mb/gb string.`
  );
}

export function parseSizeLimit(
  limit: number | string | undefined,
  defaultLimit: number,
  label = 'nextrush'
): number {
  if (limit === undefined) return defaultLimit;
  if (typeof limit === 'number') {
    if (!Number.isFinite(limit) || limit < 0) badSizeLimit(limit, label);
    return Math.floor(limit);
  }
  if (typeof limit !== 'string') badSizeLimit(limit, label);
  const match = SIZE_LIMIT_RE.exec(limit.trim());
  if (!match) badSizeLimit(limit, label);
  const value = Number.parseFloat(match[1] ?? '0');
  const multiplier = SIZE_UNITS[(match[2] ?? 'b').toLowerCase()];
  if (!Number.isFinite(value) || multiplier === undefined) badSizeLimit(limit, label);
  const bytes = Math.floor(value * multiplier);
  if (!Number.isFinite(bytes) || bytes < 0) badSizeLimit(limit, label);
  return bytes;
}

export function formatBytes(bytes: number): string {
  if (bytes === 0) return '0 B';
  const units = ['B', 'KB', 'MB', 'GB'];
  const base = 1024;
  const exponent = Math.min(Math.floor(Math.log(bytes) / Math.log(base)), units.length - 1);
  const value = bytes / Math.pow(base, exponent);
  const unit = units[exponent] ?? 'B';
  return `${value.toFixed(exponent === 0 ? 0 : 2)} ${unit}`;
}

const UTF8_ENCODER = new TextEncoder();

export interface HmacKeyCache {
  getOrImport(secret: string): CryptoKey | Promise<CryptoKey>;
  clear(): void;
}

export function createHmacKeyCache(
  maxKeys = 10,
  hash: 'SHA-256' | 'SHA-512' = 'SHA-256'
): HmacKeyCache {
  const cache = new Map<string, CryptoKey | Promise<CryptoKey>>();
  return {
    getOrImport(secret: string): CryptoKey | Promise<CryptoKey> {
      const cached = cache.get(secret);
      if (cached !== undefined) return cached;
      const pending = crypto.subtle
        .importKey('raw', UTF8_ENCODER.encode(secret), { name: 'HMAC', hash }, false, [
          'sign',
          'verify',
        ])
        .then(
          (key) => {
            if (cache.get(secret) === pending) cache.set(secret, key);
            return key;
          },
          (err: unknown) => {
            if (cache.get(secret) === pending) cache.delete(secret);
            throw err;
          }
        );
      if (cache.size >= maxKeys) {
        const oldest = cache.keys().next().value;
        if (oldest !== undefined) cache.delete(oldest);
      }
      cache.set(secret, pending);
      return pending;
    },
    clear(): void {
      cache.clear();
    },
  };
}

const IPV4_RE = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/;
const HEX4_RE = /^[\da-fA-F]{1,4}$/;

export function parseIpv4Int(value: string): number | undefined {
  const m = IPV4_RE.exec(value);
  if (!m) return undefined;
  for (let i = 1; i <= 4; i++) {
    const part = m[i]!;
    if (part.length > 1 && part.charCodeAt(0) === 48) return undefined;
  }
  const a = Number(m[1]),
    b = Number(m[2]),
    c = Number(m[3]),
    d = Number(m[4]);
  return (a | b | c | d) > 255 ? undefined : ((a << 24) | (b << 16) | (c << 8) | d) >>> 0;
}

export function isValidIpv4(ip: string): boolean {
  return parseIpv4Int(ip) !== undefined;
}

export function parseIpv6Groups(ip: string): number[] | undefined {
  let clean = ip.startsWith('[') && ip.endsWith(']') ? ip.slice(1, -1) : ip;
  const zoneIdx = clean.indexOf('%');
  if (zoneIdx !== -1) clean = clean.slice(0, zoneIdx);
  const halves = clean.split('::');
  if (halves.length > 2) return undefined;
  const head = halves[0] ? halves[0].split(':') : [];
  const tail = halves.length === 2 ? (halves[1] ? halves[1].split(':') : []) : undefined;
  const parts = tail ? head.concat(tail) : clean.split(':');
  const last = parts[parts.length - 1];
  const hasDot = last?.includes('.') ?? false;
  const v4 = hasDot ? parseIpv4Int(last!) : undefined;
  if (hasDot && v4 === undefined) return undefined;
  if (tail && v4 !== undefined && head.length > 0 && tail.length === 0) return undefined;
  const slots = parts.length + (v4 !== undefined ? 1 : 0);
  if (tail ? slots > 7 : slots !== 8) return undefined;
  const out: number[] = [];
  const pushPart = (p: string, isLast: boolean): boolean => {
    if (isLast && v4 !== undefined) {
      out.push((v4 >>> 16) & 0xffff, v4 & 0xffff);
      return true;
    }
    if (!HEX4_RE.test(p)) return false;
    out.push(Number.parseInt(p, 16));
    return true;
  };
  for (let i = 0; i < head.length; i++) {
    if (!pushPart(head[i]!, !tail && i === head.length - 1)) return undefined;
  }
  if (tail) {
    for (let k = 8 - slots; k > 0; k--) out.push(0);
    for (let i = 0; i < tail.length; i++) {
      if (!pushPart(tail[i]!, i === tail.length - 1)) return undefined;
    }
  }
  return out.length === 8 ? out : undefined;
}

export function isValidIpv6(ip: string): boolean {
  return parseIpv6Groups(ip) !== undefined;
}

function extractMappedIpv4Int(groups: readonly number[]): number | undefined {
  if (
    groups[0] === 0 &&
    groups[1] === 0 &&
    groups[2] === 0 &&
    groups[3] === 0 &&
    groups[4] === 0 &&
    groups[5] === 0xffff
  ) {
    return ((groups[6]! << 16) | groups[7]!) >>> 0;
  }
  return undefined;
}

export function isIpInCidr(ip: string, cidr: string): boolean {
  const slash = cidr.indexOf('/');
  if (slash === -1) return ip === cidr;
  const netStr = cidr.slice(0, slash);
  const prefixStr = cidr.slice(slash + 1);
  if (!/^\d{1,3}$/.test(prefixStr)) return false;
  if (prefixStr.length > 1 && prefixStr.charCodeAt(0) === 48) return false;
  const prefix = Number(prefixStr);
  if (!Number.isInteger(prefix) || prefix < 0) return false;
  const net4 = parseIpv4Int(netStr);
  if (net4 !== undefined && prefix <= 32) {
    let ip4 = parseIpv4Int(ip);
    if (ip4 === undefined) {
      const ip6 = parseIpv6Groups(ip);
      if (ip6 !== undefined) ip4 = extractMappedIpv4Int(ip6);
    }
    if (ip4 === undefined) return false;
    const mask = prefix === 0 ? 0 : (~0 << (32 - prefix)) >>> 0;
    return ((ip4 & mask) >>> 0) === ((net4 & mask) >>> 0);
  }
  const ip6 = parseIpv6Groups(ip);
  const net6 = parseIpv6Groups(netStr);
  if (ip6 !== undefined && net6 !== undefined && prefix <= 128) {
    let rem = prefix;
    for (let i = 0; i < 8 && rem > 0; i++) {
      const bits = rem >= 16 ? 16 : rem;
      const mask = (0xffff << (16 - bits)) & 0xffff;
      if ((ip6[i]! & mask) !== (net6[i]! & mask)) return false;
      rem -= bits;
    }
    return true;
  }
  return false;
}

export interface FormattedStandardIssue {
  readonly path: string;
  readonly message: string;
}

export function formatStandardIssuePath(
  path: StandardSchemaIssue['path'],
  prefix?: string
): string {
  if (!path || path.length === 0) return prefix ?? '';
  let out = prefix ?? '';
  for (const segment of path) {
    const key = typeof segment === 'object' ? segment.key : segment;
    const rendered = String(key);
    if (typeof key === 'number') {
      out += `[${rendered}]`;
    } else if (out.length === 0) {
      out = rendered;
    } else {
      out += `.${rendered}`;
    }
  }
  return out;
}

export function formatStandardIssues(
  issues: readonly StandardSchemaIssue[],
  prefix?: string
): FormattedStandardIssue[] {
  const mapped = new Array<FormattedStandardIssue>(issues.length);
  for (let i = 0; i < issues.length; i++) {
    const issue = issues[i]!;
    mapped[i] = {
      path: formatStandardIssuePath(issue.path, prefix),
      message: issue.message,
    };
  }
  return mapped;
}

export function runStandardSchemaSyncOrAsync<T>(
  schema: StandardSchemaV1<unknown, T>,
  value: unknown,
  onSuccess: (val: T) => unknown,
  onIssues: (issues: readonly StandardSchemaIssue[]) => unknown
): unknown {
  const result = schema['~standard'].validate(value);
  if (isThenable(result)) {
    return Promise.resolve(result).then((resolved) =>
      resolved.issues ? onIssues(resolved.issues) : onSuccess(resolved.value)
    );
  }
  return result.issues ? onIssues(result.issues) : onSuccess(result.value);
}

function isLoopbackIpv4(ip: number): boolean {
  return (ip >>> 24) === 127;
}

function isBlockedPrivateIpv4(ip: number): boolean {
  const first = ip >>> 24;
  const second = (ip >>> 16) & 0xff;
  if (first === 0 || first === 10) return true;
  if (first === 100 && second >= 64 && second <= 127) return true;
  if (first === 169 && second === 254) return true;
  if (first === 172 && second >= 16 && second <= 31) return true;
  if (first === 192 && second === 168) return true;
  return false;
}

export function isPrivateOrMetadataHost(
  rawHost: string | undefined,
  options?: { readonly allowLoopback?: boolean }
): boolean {
  if (!rawHost) return false;
  const allowLoopback = options?.allowLoopback === true;
  const normalized = rawHost.toLowerCase();
  const bare =
    normalized.startsWith('[') && normalized.endsWith(']')
      ? normalized.slice(1, -1)
      : normalized;

  if (bare === 'localhost' || bare.endsWith('.localhost') || bare === '::1') {
    return !allowLoopback;
  }

  const ipv4 = parseIpv4Int(bare);
  if (ipv4 !== undefined) {
    if (isLoopbackIpv4(ipv4)) return !allowLoopback;
    return isBlockedPrivateIpv4(ipv4);
  }

  if (bare === 'metadata.google.internal' || bare === 'metadata.goog') {
    return true;
  }

  if (bare.includes(':')) {
    if (bare === '::' || bare === '0:0:0:0:0:0:0:0') return true;
    if (
      bare.startsWith('fe80:') ||
      bare.startsWith('fe9') ||
      bare.startsWith('fea') ||
      bare.startsWith('feb')
    ) {
      return true;
    }
    if (bare.startsWith('fc') || bare.startsWith('fd')) {
      return true;
    }
    if (bare.startsWith('::ffff:')) {
      const mapped = bare.slice(7);
      const mappedIpv4 = parseIpv4Int(mapped);
      if (mappedIpv4 !== undefined) {
        if (isLoopbackIpv4(mappedIpv4)) return !allowLoopback;
        return isBlockedPrivateIpv4(mappedIpv4);
      }
      const hexParts = mapped.split(':');
      if (hexParts.length === 2) {
        const hi = Number.parseInt(hexParts[0] ?? '', 16);
        const lo = Number.parseInt(hexParts[1] ?? '', 16);
        if (Number.isFinite(hi) && Number.isFinite(lo)) {
          const combined = ((hi << 16) | lo) >>> 0;
          if (isLoopbackIpv4(combined)) return !allowLoopback;
          return isBlockedPrivateIpv4(combined);
        }
      }
    }
  }

  return false;
}

export function monotonicNowMs(): number {
  return typeof performance !== 'undefined' && typeof performance.now === 'function'
    ? performance.now()
    : Date.now();
}

export function isForbiddenProtoKey(key: string): boolean {
  return key === '__proto__' || key === 'constructor' || key === 'prototype';
}

export function isForbiddenTemplateKey(key: string): boolean {
  return (
    key === '__proto__' ||
    key === 'constructor' ||
    key === 'prototype' ||
    key === '__defineGetter__' ||
    key === '__defineSetter__' ||
    key === '__lookupGetter__' ||
    key === '__lookupSetter__'
  );
}

export function utf8ByteLength(text: string): number {
  let bytes = 0;
  for (let i = 0; i < text.length; i++) {
    const code = text.charCodeAt(i);
    if (code < 0x80) {
      bytes += 1;
    } else if (code < 0x800) {
      bytes += 2;
    } else if (code >= 0xd800 && code <= 0xdbff) {
      if (i + 1 < text.length) {
        const next = text.charCodeAt(i + 1);
        if (next >= 0xdc00 && next <= 0xdfff) {
          bytes += 4;
          i++;
          continue;
        }
      }
      bytes += 3;
    } else {
      bytes += 3;
    }
  }
  return bytes;
}

export function isNodeReadable(
  value: unknown
): value is { pipe: (...args: unknown[]) => unknown } & AsyncIterable<unknown> {
  if (typeof value !== 'object' || value === null) return false;
  const candidate = value as { pipe?: unknown; [Symbol.asyncIterator]?: unknown };
  return (
    typeof candidate.pipe === 'function' &&
    typeof candidate[Symbol.asyncIterator] === 'function'
  );
}

const HTTP_TOKEN_RE = /^[!#$%&'*+.^_`|~\w-]+$/;

export function isSafeHttpToken(name: string): boolean {
  return name.length > 0 && HTTP_TOKEN_RE.test(name);
}

export function hasCtlChar(value: string, allowHtab = false): boolean {
  for (let i = 0; i < value.length; i++) {
    const c = value.charCodeAt(i);
    if (c < 0x20 || c === 0x7f) {
      if (allowHtab && c === 0x09) continue;
      return true;
    }
  }
  return false;
}

export function isEphemeralRuntime(): boolean {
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
  } catch {
    return false;
  }
  return false;
}

export function isWildcardShadowing(earlierPattern: string, laterPattern: string): boolean {
  if (earlierPattern === laterPattern) return false;
  const starIdx = earlierPattern.indexOf('*');
  if (starIdx === -1) return false;
  const prefix = earlierPattern.slice(0, starIdx);
  return laterPattern.startsWith(prefix);
}

export function normalizeExplainPath(rawPath: string): string {
  const qIdx = rawPath.indexOf('?');
  const pathOnly = qIdx === -1 ? rawPath : rawPath.slice(0, qIdx);
  if (pathOnly === '' || pathOnly === '/') return '/';
  const withSlash = pathOnly.startsWith('/') ? pathOnly : `/${pathOnly}`;
  return withSlash.length > 1 && withSlash.endsWith('/') ? withSlash.slice(0, -1) : withSlash;
}
