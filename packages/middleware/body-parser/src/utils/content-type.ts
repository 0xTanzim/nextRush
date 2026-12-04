/**
 * @nextrush/body-parser - Content-Type Utilities
 *
 * Content-type parsing and matching.
 *
 * @packageDocumentation
 */

import { PATTERNS, SUPPORTED_CHARSETS } from '../constants.js';
import type { SupportedCharset } from '../types.js';

/**
 * Extract content-type from headers.
 *
 * @param headers - Request headers object
 * @returns Content-type string or undefined
 */
export function getContentType(
  headers: Readonly<Record<string, string | string[] | undefined>>
): string | undefined {
  const ct = headers['content-type'];
  if (Array.isArray(ct)) {
    return ct[0];
  }
  return ct;
}

/**
 * Extract content-length from headers.
 *
 * @param headers - Request headers object
 * @returns Content-length number or undefined
 */
export function getContentLength(
  headers: Readonly<Record<string, string | string[] | undefined>>
): number | undefined {
  const cl = headers['content-length'];
  return parseContentLength(Array.isArray(cl) ? cl[0] : cl);
}

/**
 * Parse a content-length value already read from the request.
 *
 * @param value - Raw `content-length` header value
 * @returns Parsed length, or undefined when absent/invalid
 */
export function parseContentLength(value: string | undefined): number | undefined {
  if (!value || value.length === 0) {
    return undefined;
  }

  let acc = 0;
  for (let i = 0; i < value.length; i++) {
    const d = value.charCodeAt(i) - 48;
    if (d < 0 || d > 9) {
      return undefined;
    }
    acc = acc * 10 + d;
  }
  return Number.isSafeInteger(acc) ? acc : undefined;
}

/**
 * Check if content-type is JSON (fast path).
 *
 * @param contentType - Content-type header value
 * @returns True if JSON content type
 */
export function isJsonContentType(contentType: string | undefined): boolean {
  if (!contentType) {
    return false;
  }
  if (
    contentType === 'application/json' ||
    contentType === 'application/json; charset=utf-8'
  ) {
    return true;
  }
  if ((contentType.charCodeAt(0) | 0x20) !== 0x61) {
    return false;
  }
  if (contentType.startsWith('application/')) {
    const semi = contentType.indexOf(';', 12);
    const end = semi === -1 ? contentType.length : semi;
    if (end === 16 && contentType.startsWith('json', 12)) {
      return true;
    }
    if (end >= 17 && contentType.startsWith('+json', end - 5)) {
      return true;
    }
    if (end > 12 && (contentType.charCodeAt(end - 1) | 0x20) !== 0x6e) {
      return false;
    }
  }
  return PATTERNS.JSON_CONTENT_TYPE.test(contentType);
}

/**
 * Check if content-type matches any of the given types.
 *
 * Supports:
 * - Exact match: 'application/json'
 * - Wildcard: 'text/*'
 * - Universal: '*​/*'
 *
 * @param contentType - Content-type header value
 * @param types - Array of types to match against
 * @returns True if content-type matches any type
 */
export function matchContentType(
  contentType: string | undefined,
  types: readonly string[]
): boolean {
  if (!contentType) {
    return false;
  }

  // Fast path for single exact-type matchers (common in json/urlencoded routes)
  if (types.length === 1) {
    const single = types[0];
    if (single !== undefined && single !== '*/*' && !single.endsWith('/*')) {
      if (contentType === single) return true;
      const sLen = single.length;
      if (
        contentType.length > sLen &&
        contentType.charCodeAt(sLen) === 0x3b &&
        contentType.startsWith(single)
      ) {
        return true;
      }
    }
  }

  const semicolonIndex = contentType.indexOf(';');
  const rawBase = semicolonIndex === -1 ? contentType : contentType.slice(0, semicolonIndex);
  const baseType = rawBase.trim().toLowerCase();

  for (const type of types) {
    if (type === '*/*') {
      return true;
    }

    if (type.endsWith('/*')) {
      const prefix = type.slice(0, -1); // Keep the '/' → 'text/'
      if (baseType.startsWith(prefix)) {
        return true;
      }
      continue;
    }

    if (baseType === type) {
      return true;
    }
  }

  return false;
}

/**
 * Extract charset from content-type header.
 *
 * @param contentType - Content-type header value
 * @returns Charset string or undefined
 */
export function extractCharset(contentType: string | undefined): string | undefined {
  if (!contentType) {
    return undefined;
  }

  const match = PATTERNS.CHARSET.exec(contentType);
  if (match?.[1]) {
    return match[1].toLowerCase();
  }

  return undefined;
}

/**
 * Validate and normalize charset.
 *
 * @param charset - Charset to validate
 * @param defaultCharset - Default charset if invalid
 * @returns Valid charset
 */
export function normalizeCharset(
  charset: string | undefined,
  defaultCharset: SupportedCharset
): SupportedCharset {
  if (!charset) {
    return defaultCharset;
  }

  const normalized = charset.toLowerCase();

  if (SUPPORTED_CHARSETS.has(normalized)) {
    return normalized as SupportedCharset;
  }

  return defaultCharset;
}

/**
 * Check if charset is supported.
 *
 * @param charset - Charset to check
 * @returns True if charset is supported
 */
export function isCharsetSupported(charset: string): boolean {
  return SUPPORTED_CHARSETS.has(charset.toLowerCase());
}
