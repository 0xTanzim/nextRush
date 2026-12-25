import { GET_RESPONSE_HEADER_KEY, OUTGOING_RESPONSE } from '@nextrush/http-codec/symbols';
import type { Context } from '@nextrush/types';
import { VARY_HEADER } from './constants.js';

export const VARY_SLOT = Symbol('nextrush.vary');
const PREFLIGHT_VARY_VALUE = 'Origin, Access-Control-Request-Method, Access-Control-Request-Headers';
type VaryCarrier = Context & { [VARY_SLOT]?: string };

export function readExistingVary(ctx: Context): string | undefined {
  const getter = (ctx as { [GET_RESPONSE_HEADER_KEY]?: (name: string) => unknown })[
    GET_RESPONSE_HEADER_KEY
  ];
  if (typeof getter === 'function') {
    const val = getter.call(ctx, 'vary');
    if (typeof val === 'string') return val;
    if (Array.isArray(val)) return val.join(', ');
    return undefined;
  }
  const record = ctx[OUTGOING_RESPONSE];
  if (record !== undefined) {
    return record.getHeader('vary');
  }
  const rawRes = (ctx as { raw?: { res?: { getHeader?: (name: string) => unknown } } }).raw?.res;
  if (typeof rawRes?.getHeader === 'function') {
    const val = rawRes.getHeader('vary');
    if (typeof val === 'string') return val;
    if (Array.isArray(val)) return val.join(', ');
  }
  return undefined;
}

export function normalizeHeaders(headers: string | string[] | undefined): string | undefined {
  if (!headers) return undefined;
  return Array.isArray(headers) ? headers.join(',') : headers;
}

function hasCommaToken(src: string, lowerTarget: string): boolean {
  const len = src.length;
  let pos = 0;
  while (pos < len) {
    let comma = src.indexOf(',', pos);
    if (comma === -1) comma = len;
    let s = pos;
    let e = comma;
    while (s < e && src.charCodeAt(s) <= 0x20) s++;
    while (e > s && src.charCodeAt(e - 1) <= 0x20) e--;
    if (s < e && sameAsciiLowerRange(src, s, e, lowerTarget)) {
      return true;
    }
    pos = comma + 1;
  }
  return false;
}

function normalizeExistingVary(raw: string): string {
  const len = raw.length;
  let out = '';
  let pos = 0;
  let count = 0;
  let seenLower: Set<string> | undefined;
  while (pos < len) {
    let comma = raw.indexOf(',', pos);
    if (comma === -1) comma = len;
    let s = pos;
    let e = comma;
    while (s < e && raw.charCodeAt(s) <= 0x20) s++;
    while (e > s && raw.charCodeAt(e - 1) <= 0x20) e--;
    if (s < e) {
      if (e - s === 1 && raw.charCodeAt(s) === 0x2a) return '*';
      const token = raw.slice(s, e);
      if (out === '') {
        out = token;
        count = 1;
      } else {
        const lower = token.toLowerCase();
        if (seenLower !== undefined) {
          if (!seenLower.has(lower)) {
            seenLower.add(lower);
            out = `${out}, ${token}`;
          }
        } else if (!hasCommaToken(out, lower)) {
          out = `${out}, ${token}`;
          count++;
          if (count > 4) {
            seenLower = new Set<string>();
            let p = 0;
            while (p < out.length) {
              let c = out.indexOf(',', p);
              if (c === -1) c = out.length;
              let ts = p;
              let te = c;
              while (ts < te && out.charCodeAt(ts) <= 0x20) ts++;
              while (te > ts && out.charCodeAt(te - 1) <= 0x20) te--;
              if (ts < te) seenLower.add(out.slice(ts, te).toLowerCase());
              p = c + 1;
            }
          }
        }
      }
    }
    pos = comma + 1;
  }
  return out;
}

export function appendVary(ctx: Context, header: string): void {
  const carrier = ctx as VaryCarrier;
  let tracked = carrier[VARY_SLOT];
  if (tracked === undefined) {
    const existing = readExistingVary(ctx);
    if (!existing) {
      carrier[VARY_SLOT] = header;
      ctx.set(VARY_HEADER, header);
      return;
    }
    const trimmed = existing.trim();
    if (trimmed === '') {
      carrier[VARY_SLOT] = header;
      ctx.set(VARY_HEADER, header);
      return;
    }
    tracked = !trimmed.includes(',') ? trimmed : normalizeExistingVary(trimmed);
    carrier[VARY_SLOT] = tracked;
  }

  if (tracked === '') {
    carrier[VARY_SLOT] = header;
    ctx.set(VARY_HEADER, header);
    return;
  }
  if (
    tracked === '*' ||
    tracked === header ||
    (tracked.includes('*') && hasCommaToken(tracked, '*'))
  ) {
    return;
  }

  const lower = header.toLowerCase();
  if (!tracked.includes(',')) {
    if (tracked.toLowerCase() === lower) return;
  } else if (hasCommaToken(tracked, lower)) {
    return;
  }

  const next = `${tracked}, ${header}`;
  carrier[VARY_SLOT] = next;
  ctx.set(VARY_HEADER, next);
}

/**
 * Set multiple Vary headers at once.
 *
 * @param ctx - Request context
 * @param headers - Array of header names to add
 *
 * @example
 * ```typescript
 * setVaryHeaders(ctx, ['Origin', 'Access-Control-Request-Method']);
 * ```
 */
export function setVaryHeaders(ctx: Context, headers: string[]): void {
  for (const header of headers) {
    appendVary(ctx, header);
  }
}

export function appendPreflightVary(ctx: Context): void {
  const carrier = ctx as VaryCarrier;
  if (carrier[VARY_SLOT] === 'Origin') {
    carrier[VARY_SLOT] = PREFLIGHT_VARY_VALUE;
    ctx.set(VARY_HEADER, PREFLIGHT_VARY_VALUE);
    return;
  }
  appendVary(ctx, 'Access-Control-Request-Method');
  appendVary(ctx, 'Access-Control-Request-Headers');
}

function sameAsciiLowerRange(src: string, start: number, end: number, lowerTarget: string): boolean {
  const len = end - start;
  if (len !== lowerTarget.length) return false;
  for (let i = 0; i < len; i++) {
    const c = src.charCodeAt(start + i);
    const lc = c >= 65 && c <= 90 ? c + 32 : c;
    if (lc !== lowerTarget.charCodeAt(i)) return false;
  }
  return true;
}

/**
 * Intersect the client's requested preflight headers against an allowlist
 * (SEC-10), preserving the allowlist's casing and order rather than the
 * request's. `Authorization` is included only when the caller has already
 * decided credentials are enabled — this function only performs the
 * intersection, it does not know about `credentials`.
 *
 * @param requestedHeaders - Raw `Access-Control-Request-Headers` value.
 * @param allowlist - The configured or default allowed header set.
 * @returns A comma-joined allowed-headers string, or `undefined` when the
 *   intersection is empty (the header must then be omitted entirely, not
 *   sent as an empty value).
 *
 * @example
 * ```typescript
 * intersectRequestedHeaders('Content-Type, X-Anything', ['Content-Type', 'Accept'])
 * // 'Content-Type'
 * ```
 */
export function intersectRequestedHeaders(
  requestedHeaders: string | undefined,
  allowlist: readonly string[],
  preLoweredAllowlist?: readonly string[],
  allowIndexMap?: ReadonlyMap<string, number>
): string | undefined {
  if (!requestedHeaders) return undefined;
  const len = requestedHeaders.length;
  if (len === 0) return undefined;

  const n = allowlist.length;
  if (n === 0) return undefined;
  const overflowFlags = n > 31 ? new Uint8Array(n) : undefined;
  let indexMap = allowIndexMap;
  if (indexMap === undefined && n >= 8) {
    const built = new Map<string, number>();
    for (let i = 0; i < n; i++) {
      const lower = preLoweredAllowlist !== undefined ? preLoweredAllowlist[i]! : allowlist[i]!.toLowerCase();
      if (!built.has(lower)) built.set(lower, i);
    }
    indexMap = built;
  }
  const lowerList = indexMap === undefined ? (preLoweredAllowlist ?? allowlist.map((h) => h.toLowerCase())) : undefined;

  let matchedMask = 0;
  let hasMatch = false;
  let pos = 0;
  while (pos < len) {
    let comma = requestedHeaders.indexOf(',', pos);
    if (comma === -1) comma = len;
    let s = pos;
    let e = comma;
    while (s < e && requestedHeaders.charCodeAt(s) <= 0x20) s++;
    while (e > s && requestedHeaders.charCodeAt(e - 1) <= 0x20) e--;
    if (s < e) {
      if (indexMap !== undefined) {
        const idx = indexMap.get(requestedHeaders.slice(s, e).toLowerCase());
        if (idx !== undefined) {
          if (overflowFlags) overflowFlags[idx] = 1;
          else matchedMask |= 1 << idx;
          hasMatch = true;
        }
      } else {
        for (let i = 0; i < n; i++) {
          const seen = overflowFlags ? overflowFlags[i] === 1 : (matchedMask & (1 << i)) !== 0;
          if (!seen && sameAsciiLowerRange(requestedHeaders, s, e, lowerList![i]!)) {
            if (overflowFlags) overflowFlags[i] = 1;
            else matchedMask |= 1 << i;
            hasMatch = true;
            break;
          }
        }
      }
    }
    pos = comma + 1;
  }

  if (!hasMatch) return undefined;
  let result = '';
  for (let i = 0; i < n; i++) {
    const seen = overflowFlags ? overflowFlags[i] === 1 : (matchedMask & (1 << i)) !== 0;
    if (seen) {
      result = result === '' ? allowlist[i]! : `${result},${allowlist[i]!}`;
    }
  }
  return result;
}

/**
 * Build a method list string from array or string.
 *
 * @param methods - HTTP methods
 * @returns Comma-separated uppercase method string
 *
 * @example
 * ```typescript
 * buildMethodList(['get', 'post']) // 'GET,POST'
 * buildMethodList('GET,POST,PUT') // 'GET,POST,PUT'
 * ```
 */
export function buildMethodList(methods: string | string[]): string {
  if (typeof methods === 'string') {
    return methods.toUpperCase();
  }
  return methods.map((m) => m.toUpperCase()).join(',');
}

/**
 * Parse a header list into an array.
 *
 * @param header - Comma-separated header value
 * @returns Array of trimmed header names
 *
 * @example
 * ```typescript
 * parseHeaderList('Content-Type, Authorization') // ['Content-Type', 'Authorization']
 * ```
 */
export function parseHeaderList(header: string | undefined): string[] {
  if (!header) return [];
  return header
    .split(',')
    .map((h) => h.trim())
    .filter(Boolean);
}

/**
 * Check if a header value contains a specific item (case-insensitive).
 *
 * @param headerValue - Comma-separated header value
 * @param item - Item to search for
 * @returns True if item is in the header value
 *
 * @example
 * ```typescript
 * headerContains('GET, POST, PUT', 'post') // true
 * headerContains('Origin', 'Referer') // false
 * ```
 */
export function headerContains(headerValue: string | undefined, item: string): boolean {
  if (!headerValue) return false;
  return hasCommaToken(headerValue, item.toLowerCase());
}
