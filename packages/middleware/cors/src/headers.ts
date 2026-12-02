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
// WHY: Store the first Vary value as a raw string in WeakMap so simple requests pay 0 Set/Array allocations;
// upgrade lazily to a Set only if a second distinct Vary token is appended on the same context.
const varyTracker = new WeakMap<object, string | Set<string>>();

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
  const tracked = varyTracker.get(ctx);
  if (tracked === undefined) {
    varyTracker.set(ctx, header);
    ctx.set(VARY_HEADER, header);
    return;
  }

  if (typeof tracked === 'string') {
    if (tracked === '*' || tracked === header) return;
    const lower = header.toLowerCase();
    if (tracked.toLowerCase() === lower) return;
    const set = new Set<string>();
    set.add(tracked);
    set.add(header);
    varyTracker.set(ctx, set);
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
export function intersectRequestedHeaders(
  requestedHeaders: string | undefined,
  allowlist: readonly string[]
): string | undefined {
  const requested = parseHeaderList(requestedHeaders);
  if (requested.length === 0) return undefined;

  const requestedLower = new Set(requested.map((h) => h.toLowerCase()));
  const allowed = allowlist.filter((h) => requestedLower.has(h.toLowerCase()));

  return allowed.length > 0 ? allowed.join(',') : undefined;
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
