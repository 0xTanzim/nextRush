/**
 * @nextrush/body-parser - URL Decode Utilities
 *
 * URL-encoded string parsing with security guards.
 *
 * @packageDocumentation
 */

import { DEFAULT_PARAMETER_LIMITS } from '../constants.js';
import { Errors } from '../errors.js';
import type { ParsedUrlEncoded } from '../types.js';

/**
 * Prototype for every per-request key/value container this parser builds.
 *
 * `Object.create(null)` puts the object into V8 dictionary mode; inheriting a
 * null-prototype base via a monomorphic constructor keeps fast properties and
 * identical prototype-pollution isolation.
 *
 * @see docs/adr/request-data/ADR-0021-fast-property-request-containers.md
 */
const NULL_PROTO: object = Object.create(null) as object;

function UrlEncodedBagFn(): void {
  return;
}
UrlEncodedBagFn.prototype = NULL_PROTO;

/** Allocate a fast-property container inheriting {@link NULL_PROTO} (`@internal`). */
export function createUrlEncodedBag(): Record<string, unknown> {
  return new (UrlEncodedBagFn as unknown as new () => Record<string, unknown>)();
}

/**
 * Safely decode a URI component.
 *
 * Returns original string on decode failure instead of throwing.
 *
 * @param str - String to decode
 * @returns Decoded string
 */
export function safeDecodeURIComponent(str: string): string {
  if (!str.includes('%') && !str.includes('+')) {
    return str;
  }
  try {
    // Replace + with space before decoding (skip regex when no + present)
    const decoded = str.includes('+') ? str.replace(/\+/g, ' ') : str;
    return decodeURIComponent(decoded);
  } catch {
    return str;
  }
}

function extractBracketParts(cleanKey: string, maxBrackets: number, isArrayPush: boolean): string[] {
  const firstOpen = cleanKey.indexOf('[');
  if (firstOpen === -1 && cleanKey.indexOf(']') === -1) {
    return cleanKey.length > 0 ? [cleanKey] : [];
  }
  const parts: string[] = [];
  const len = cleanKey.length;
  let start = 0;
  let openCount = 0;
  for (let i = 0; i < len; i++) {
    const c = cleanKey.charCodeAt(i);
    if (c === 0x5b || c === 0x5d) {
      if (c === 0x5b) {
        openCount++;
        const depthSoFar = 1 + openCount + (isArrayPush ? 1 : 0);
        if (depthSoFar > maxBrackets) {
          throw Errors.depthExceeded(depthSoFar, maxBrackets);
        }
      }
      if (i > start) parts.push(cleanKey.slice(start, i));
      start = i + 1;
    }
  }
  if (start < len) parts.push(cleanKey.slice(start));
  return parts;
}

function isAsciiDigits(value: string): boolean {
  const len = value.length;
  if (len === 0) return false;
  for (let i = 0; i < len; i++) {
    const c = value.charCodeAt(i);
    if (c < 48 || c > 57) return false;
  }
  return true;
}

function isForbiddenKey(key: string): boolean {
  return key === '__proto__' || key === 'constructor' || key === 'prototype';
}

/**
 * Set a nested value in an object using bracket notation.
 *
 * Handles patterns like:
 * - `user[name]` -> `{ user: { name: value } }`
 * - `users[0]` -> `{ users: [value] }`
 * - `user[profile][name]` -> `{ user: { profile: { name: value } } }`
 *
 * @param obj - Target object
 * @param key - Key with bracket notation
 * @param value - Value to set
 * @param maxDepth - Maximum nesting depth
 * @throws BodyParserError on prototype pollution attempt or depth exceeded
 */
export function setNestedValue(
  obj: Record<string, unknown>,
  key: string,
  value: string,
  maxDepth: number = DEFAULT_PARAMETER_LIMITS.MAX_DEPTH
): void {
  // `key[]` is append-to-array notation. Strip the trailing `[]` and remember
  // to push rather than assign (BP-3).
  const isArrayPush = key.endsWith('[]');
  const cleanKey = isArrayPush ? key.slice(0, -2) : key;

  // Split key into parts: 'user[profile][name]' -> ['user', 'profile', 'name']
  // Enforces bracket depth before full traversal so empty `[]` chains cannot bypass maxDepth.
  const parts = extractBracketParts(cleanKey, maxDepth, isArrayPush);

  // Check depth limit (an array push adds one implicit level)
  const effectiveDepth = parts.length + (isArrayPush ? 1 : 0);
  if (effectiveDepth > maxDepth) {
    throw Errors.depthExceeded(effectiveDepth, maxDepth);
  }

  // Validate all parts for prototype pollution
  for (const part of parts) {
    if (isForbiddenKey(part)) {
      throw Errors.invalidParameter(part);
    }
  }

  if (parts.length === 0) {
    return;
  }

  let current: Record<string, unknown> = obj;

  for (let i = 0; i < parts.length - 1; i++) {
    const part = parts[i];
    if (part === undefined) {
      continue;
    }
    if (Array.isArray(current)) {
      const index = parseInt(part, 10);
      if (!(index >= 0 && index < 1000)) {
        return;
      }
    }

    const nextPart = parts[i + 1];
    const isNextNumeric = nextPart !== undefined && isAsciiDigits(nextPart);
    const existing = current[part];

    if (typeof existing !== 'object' || existing === null) {
      current[part] = isNextNumeric ? [] : createUrlEncodedBag();
    }

    current = current[part] as Record<string, unknown>;
  }

  const lastPart = parts[parts.length - 1];
  if (lastPart === undefined) {
    return;
  }

  if (isArrayPush) {
    const existing = current[lastPart];
    if (Array.isArray(existing)) {
      existing.push(value);
    } else {
      current[lastPart] = [value];
    }
    return;
  }

  if (Array.isArray(current)) {
    const index = parseInt(lastPart, 10);
    if (!Number.isNaN(index) && index >= 0 && index < 1000) {
      // Limit array index to prevent sparse array memory abuse
      (current as unknown[])[index] = value;
    }
  } else {
    current[lastPart] = value;
  }
}

/**
 * Parse URL-encoded string to object.
 *
 * @param str - URL-encoded string
 * @param extended - Enable nested object parsing
 * @param parameterLimit - Maximum number of parameters
 * @param depth - Maximum nesting depth
 * @returns Parsed object
 * @throws BodyParserError on limit exceeded or invalid input
 */
export function parseUrlEncoded(
  str: string,
  extended = true,
  parameterLimit: number = DEFAULT_PARAMETER_LIMITS.MAX_PARAMS,
  depth: number = DEFAULT_PARAMETER_LIMITS.MAX_DEPTH
): ParsedUrlEncoded {
  const result = createUrlEncodedBag();

  const len = str.length;
  if (!str || len === 0) {
    return result;
  }

  // Flat-ASCII fast path: no '%', '+', or '[' means no decoding and no nested brackets.
  if (!str.includes('%') && !str.includes('+') && (!extended || !str.includes('['))) {
    let pos = 0;
    let paramCount = 0;
    while (pos <= len) {
      const amp = str.indexOf('&', pos);
      const end = amp === -1 ? len : amp;
      paramCount++;
      if (paramCount > parameterLimit) {
        let total = paramCount;
        let scan = amp;
        while (scan !== -1) {
          total++;
          scan = str.indexOf('&', scan + 1);
        }
        throw Errors.tooManyParameters(total, parameterLimit);
      }
      if (end > pos) {
        const eqIndex = str.indexOf('=', pos);
        const hasEq = eqIndex !== -1 && eqIndex < end;
        const key = hasEq ? str.slice(pos, eqIndex) : str.slice(pos, end);
        if (key.length > 0) {
          if (isForbiddenKey(key)) {
            throw Errors.invalidParameter(key);
          }
          const value = hasEq ? str.slice(eqIndex + 1, end) : '';
          const existing = result[key];
          if (existing === undefined) {
            result[key] = value;
          } else if (Array.isArray(existing)) {
            existing.push(value);
          } else {
            result[key] = [existing, value];
          }
        }
      }
      if (amp === -1) break;
      pos = amp + 1;
    }
    return result;
  }

  let pos = 0;
  let paramCount = 0;

  while (pos <= len) {
    const amp = str.indexOf('&', pos);
    const end = amp === -1 ? len : amp;
    paramCount++;
    if (paramCount > parameterLimit) {
      // Count remaining `&` segments only for exact count in diagnostic error
      let total = paramCount;
      let scan = amp;
      while (scan !== -1) {
        total++;
        scan = str.indexOf('&', scan + 1);
      }
      throw Errors.tooManyParameters(total, parameterLimit);
    }

    if (end > pos) {
      const eqIndex = str.indexOf('=', pos);
      const hasEq = eqIndex !== -1 && eqIndex < end;
      const key = hasEq
        ? safeDecodeURIComponent(str.slice(pos, eqIndex))
        : safeDecodeURIComponent(str.slice(pos, end));

      if (key.length > 0) {
        if (isForbiddenKey(key)) {
          throw Errors.invalidParameter(key);
        }

        const value = hasEq ? safeDecodeURIComponent(str.slice(eqIndex + 1, end)) : '';

        if (extended && key.includes('[')) {
          setNestedValue(result, key, value, depth);
        } else {
          const existing = result[key];
          if (existing !== undefined) {
            if (Array.isArray(existing)) {
              existing.push(value);
            } else {
              result[key] = [existing, value];
            }
          } else {
            result[key] = value;
          }
        }
      }
    }

    if (amp === -1) break;
    pos = amp + 1;
  }

  return result;
}
