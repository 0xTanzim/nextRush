import { DEFAULT_PARAMETER_LIMITS } from '../constants.js';
import { Errors } from '../errors.js';
import type { ParsedUrlEncoded } from '../types.js';

// Inherit a null-prototype base via a monomorphic constructor to keep fast properties while preventing prototype pollution.
const NULL_PROTO: object = Object.freeze(Object.create(null) as object);

function UrlEncodedBagFn(): void {
  return;
}
UrlEncodedBagFn.prototype = NULL_PROTO;

export function createUrlEncodedBag(): Record<string, unknown> {
  return new (UrlEncodedBagFn as unknown as new () => Record<string, unknown>)();
}

export function safeDecodeURIComponent(str: string): string {
  if (!str.includes('%') && !str.includes('+')) {
    return str;
  }
  try {
    const decoded = str.includes('+') ? str.replace(/\+/g, ' ') : str;
    return decodeURIComponent(decoded);
  } catch {
    return str;
  }
}

function extractBracketParts(cleanKey: string, maxBrackets: number, isArrayPush: boolean): string[] {
  const firstOpen = cleanKey.indexOf('[');
  if (firstOpen === -1 && !cleanKey.includes(']')) {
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

export function setNestedValue(
  obj: Record<string, unknown>,
  key: string,
  value: string,
  maxDepth: number = DEFAULT_PARAMETER_LIMITS.MAX_DEPTH
): void {
  const isArrayPush = key.endsWith('[]');
  const cleanKey = isArrayPush ? key.slice(0, -2) : key;

  const parts = extractBracketParts(cleanKey, maxDepth, isArrayPush);

  const effectiveDepth = parts.length + (isArrayPush ? 1 : 0);
  if (effectiveDepth > maxDepth) {
    throw Errors.depthExceeded(effectiveDepth, maxDepth);
  }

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
    if (part === undefined || isForbiddenKey(part)) {
      continue;
    }
    if (Array.isArray(current)) {
      if (!isAsciiDigits(part)) return;
      const index = Number(part);
      if (!(index >= 0 && index < 1000)) {
        return;
      }
      const nextPart = parts[i + 1];
      const isNextNumeric = nextPart !== undefined && isAsciiDigits(nextPart);
      const existing = (current as unknown[])[index];
      if (typeof existing !== 'object' || existing === null) {
        current[index] = isNextNumeric ? [] : createUrlEncodedBag();
      }
      current = current[index] as Record<string, unknown>;
      continue;
    }

    const nextPart = parts[i + 1];
    const isNextNumeric = nextPart !== undefined && isAsciiDigits(nextPart);
    const existing = Object.hasOwn(current, part) ? current[part] : undefined;

    if (typeof existing !== 'object' || existing === null) {
      Object.defineProperty(current, part, {
        value: isNextNumeric ? [] : createUrlEncodedBag(),
        enumerable: true,
        configurable: true,
        writable: true,
      });
    }

    current = current[part] as Record<string, unknown>;
  }

  const lastPart = parts[parts.length - 1];
  if (lastPart === undefined || isForbiddenKey(lastPart)) {
    return;
  }

  if (Array.isArray(current)) {
    if (!isAsciiDigits(lastPart)) return;
    const index = Number(lastPart);
    if (index >= 0 && index < 1000) {
      if (isArrayPush) {
        const existing = (current as unknown[])[index];
        if (Array.isArray(existing)) {
          existing.push(value);
        } else {
          current[index] = [value];
        }
      } else {
        (current as unknown[])[index] = value;
      }
    }
    return;
  }

  if (isArrayPush) {
    const existing = Object.hasOwn(current, lastPart) ? current[lastPart] : undefined;
    if (Array.isArray(existing)) {
      existing.push(value);
    } else {
      Object.defineProperty(current, lastPart, {
        value: [value],
        enumerable: true,
        configurable: true,
        writable: true,
      });
    }
    return;
  }

  Object.defineProperty(current, lastPart, {
    value,
    enumerable: true,
    configurable: true,
    writable: true,
  });
}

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
