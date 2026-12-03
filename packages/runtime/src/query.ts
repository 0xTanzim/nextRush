/**
 * @nextrush/runtime - Secure Query String Parser
 *
 * Hardened query string parser safe for all runtimes.
 * Protects against prototype pollution, parameter flooding, and malformed URIs.
 *
 * @packageDocumentation
 */

import type { QueryParams } from '@nextrush/types';
import { createNullProtoBag } from './null-proto';

/** Maximum number of query parameters to parse */
const MAX_QUERY_PARAMS = 256;

/** Maximum raw query string length in characters */
const MAX_QUERY_LENGTH = 2048;

/** Reject prototype-pollution query keys; V8/JSC short-circuit on length mismatch before chars. */
function isDeniedKey(key: string): boolean {
  return key === '__proto__' || key === 'constructor' || key === 'prototype';
}

/**
 * Shared frozen empty query returned for empty or over-limit inputs (`@internal`).
 */
export const EMPTY_QUERY: QueryParams = Object.freeze(createNullProtoBag());

/**
 * Safely decode a URI component, returning the original string on failure.
 * Replaces '+' with space before decoding (form-encoded convention).
 */
function safeDecodeURIComponent(str: string): string {
  if (!str.includes('%') && !str.includes('+')) return str;
  try {
    return decodeURIComponent(str.replaceAll('+', ' '));
  } catch {
    return str;
  }
}

function appendQueryParam(result: QueryParams, key: string, value: string): void {
  const existing = result[key];
  if (existing === undefined) {
    result[key] = value;
  } else if (Array.isArray(existing)) {
    existing.push(value);
  } else {
    result[key] = [existing, value];
  }
}

/**
 * Parse a query substring `[startOffset, src.length)` without slicing a
 * throwaway query string first (`@internal`).
 */
export function parseQueryRange(src: string, startOffset: number): QueryParams {
  const len = src.length;
  const qLen = len - startOffset;
  if (qLen <= 0 || qLen > MAX_QUERY_LENGTH) return EMPTY_QUERY;

  const result: QueryParams = createNullProtoBag();
  const needsDecode = src.includes('%', startOffset) || src.includes('+', startOffset);

  let count = 0;
  let start = startOffset;

  while (start < len && count < MAX_QUERY_PARAMS) {
    let end = src.indexOf('&', start);
    if (end === -1) end = len;

    if (end > start) {
      const eqIndex = src.indexOf('=', start);
      const hasEq = eqIndex !== -1 && eqIndex < end;

      const rawKey = hasEq ? src.slice(start, eqIndex) : src.slice(start, end);
      const key = needsDecode ? safeDecodeURIComponent(rawKey) : rawKey;

      if (key && !isDeniedKey(key)) {
        const rawVal = hasEq ? src.slice(eqIndex + 1, end) : '';
        const value = needsDecode && hasEq ? safeDecodeURIComponent(rawVal) : rawVal;
        appendQueryParam(result, key, value);
        count++;
      }
    }

    start = end + 1;
  }

  return result;
}

/**
 * Parse a query string into a record of key-value pairs.
 *
 * @param qs - Query string without leading '?'
 * @returns Parsed query parameters, exposing no inherited members
 */
export function parseQueryString(qs: string): QueryParams {
  if (!qs) return EMPTY_QUERY;
  return parseQueryRange(qs, 0);
}
