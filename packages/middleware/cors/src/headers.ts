/**
 * @nextrush/cors - Header utilities
 *
 * Utilities for manipulating CORS-related HTTP headers.
 * Handles header normalization, Vary management, and header construction.
 *
 * @packageDocumentation
 */

import type { Context } from '@nextrush/types';
import { VARY_HEADER } from './constants.js';

/**
 * Per-context tracker for Vary header values.
 * Uses WeakMap so context objects can be garbage collected normally.
 * This avoids reading response headers via ctx.get() (which reads request headers).
 */
export const VARY_SLOT = Symbol('nextrush.vary');
const PREFLIGHT_VARY_VALUE = 'Origin, Access-Control-Request-Method, Access-Control-Request-Headers';
type VaryCarrier = Context & { [VARY_SLOT]?: string | Set<string> };

/**
 * Normalize header list to comma-separated string.
 *
 * @param headers - Header(s) to normalize
 * @returns Comma-separated string or undefined
 *
 * @example
 * ```typescript
 * normalizeHeaders(['Content-Type', 'Authorization']) // 'Content-Type,Authorization'
 * normalizeHeaders('Content-Type') // 'Content-Type'
 * normalizeHeaders(undefined) // undefined
 * ```
 */
export function normalizeHeaders(headers: string | string[] | undefined): string | undefined {
  if (!headers) return undefined;
  return Array.isArray(headers) ? headers.join(',') : headers;
}

/**
 * Append value to Vary header without duplicates.
 *
 * Uses a per-context WeakMap to track accumulated values, since ctx.get()
 * reads request headers and cannot see previously set response headers.
 *
 * @param ctx - Request context
 * @param header - Header name to add to Vary
 *
 * @example
 * ```typescript
 * appendVary(ctx, 'Origin');
 * appendVary(ctx, 'Access-Control-Request-Method');
 * // Vary: Origin, Access-Control-Request-Method
 * ```
 */
export function appendVary(ctx: Context, header: string): void {
  const carrier = ctx as VaryCarrier;
  const tracked = carrier[VARY_SLOT];
  if (tracked === undefined) {
    carrier[VARY_SLOT] = header;
    ctx.set(VARY_HEADER, header);
    return;
  }

  if (typeof tracked === 'string') {
    if (tracked === '*' || tracked === header) return;
    if (tracked === PREFLIGHT_VARY_VALUE) {
      const lower = header.toLowerCase();
      if (
        lower === 'origin' ||
        lower === 'access-control-request-method' ||
        lower === 'access-control-request-headers'
      ) {
        return;
      }
      const set = new Set<string>([
        'Origin',
        'Access-Control-Request-Method',
        'Access-Control-Request-Headers',
        header,
      ]);
      carrier[VARY_SLOT] = set;
      ctx.set(VARY_HEADER, `${PREFLIGHT_VARY_VALUE}, ${header}`);
      return;
    }
    const lower = header.toLowerCase();
    if (tracked.toLowerCase() === lower) return;
    const set = new Set<string>();
    set.add(tracked);
    set.add(header);
    carrier[VARY_SLOT] = set;
    ctx.set(VARY_HEADER, `${tracked}, ${header}`);
    return;
  }

  // Check for wildcard
  if (tracked.has('*')) return;

  const lower = header.toLowerCase();
  for (const existing of tracked) {
    if (existing.toLowerCase() === lower) return;
  }

  tracked.add(header);
  ctx.set(VARY_HEADER, [...tracked].join(', '));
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
/** @internal Fast preflight Vary emission avoiding 2 redundant Set/join calls when only Origin was tracked. */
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

export function intersectRequestedHeaders(
  requestedHeaders: string | undefined,
  allowlist: readonly string[],
  preLoweredAllowlist?: readonly string[]
): string | undefined {
  if (!requestedHeaders) return undefined;
  const len = requestedHeaders.length;
  if (len === 0) return undefined;

  const n = allowlist.length;
  if (n === 0) return undefined;
  const lowerList = preLoweredAllowlist ?? allowlist.map((h) => h.toLowerCase());
  const overflowFlags = n > 31 ? new Uint8Array(n) : undefined;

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
      for (let i = 0; i < n; i++) {
        const seen = overflowFlags ? overflowFlags[i] === 1 : (matchedMask & (1 << i)) !== 0;
        if (!seen && sameAsciiLowerRange(requestedHeaders, s, e, lowerList[i]!)) {
          if (overflowFlags) overflowFlags[i] = 1;
          else matchedMask |= 1 << i;
          hasMatch = true;
          break;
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
  const items = headerValue.split(',').map((h) => h.trim().toLowerCase());
  return items.includes(item.toLowerCase());
}
