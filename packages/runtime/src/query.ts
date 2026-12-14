import type { QueryParams } from '@nextrush/types';
import { createNullProtoBag } from './null-proto';

const MAX_QUERY_PARAMS = 256;

const MAX_QUERY_LENGTH = 2048;

export const EMPTY_QUERY: QueryParams = Object.freeze(createNullProtoBag());

function safeDecodeURIComponent(str: string): string {
  if (!str.includes('%') && !str.includes('+')) return str;
  try {
    return decodeURIComponent(str.replaceAll('+', ' '));
  } catch {
    return str;
  }
}

function isDeniedKey(key: string): boolean {
  return key === '__proto__' || key === 'constructor' || key === 'prototype';
}

function appendQueryParam(result: QueryParams, key: string, value: string): boolean {
  if (isDeniedKey(key)) return false;
  const existing = result[key];
  if (existing === undefined) {
    result[key] = value;
  } else if (Array.isArray(existing)) {
    existing.push(value);
  } else {
    result[key] = [existing, value];
  }
  return true;
}

export function parseQueryRange(src: string, startOffset: number): QueryParams {
  const len = src.length;
  const qLen = len - startOffset;
  if (qLen <= 0 || qLen > MAX_QUERY_LENGTH) return EMPTY_QUERY;

  const needsDecode = src.includes('%', startOffset) || src.includes('+', startOffset);
  if (!needsDecode) {
    const amp0 = src.indexOf('&', startOffset);
    const end0 = amp0 === -1 ? len : amp0;
    if (end0 > startOffset) {
      const eq0 = src.indexOf('=', startOffset);
      const hasEq0 = eq0 !== -1 && eq0 < end0;
      const k0 = hasEq0 ? src.slice(startOffset, eq0) : src.slice(startOffset, end0);
      if (k0.length > 0 && !isDeniedKey(k0)) {
        const v0 = hasEq0 ? src.slice(eq0 + 1, end0) : '';
        if (amp0 === -1) {
          const out = createNullProtoBag();
          appendQueryParam(out, k0, v0);
          return out;
        }
        const start1 = amp0 + 1;
        if (start1 >= len) {
          const out = createNullProtoBag();
          appendQueryParam(out, k0, v0);
          return out;
        }
        const amp1 = src.indexOf('&', start1);
        const end1 = amp1 === -1 ? len : amp1;
        if (end1 > start1) {
          const eq1 = src.indexOf('=', start1);
          const hasEq1 = eq1 !== -1 && eq1 < end1;
          const k1 = hasEq1 ? src.slice(start1, eq1) : src.slice(start1, end1);
          if (k1.length > 0 && k1 !== k0 && !isDeniedKey(k1)) {
            if (amp1 === -1 || amp1 + 1 >= len) {
              const out = createNullProtoBag();
              appendQueryParam(out, k0, v0);
              appendQueryParam(out, k1, hasEq1 ? src.slice(eq1 + 1, end1) : '');
              return out;
            }
          }
        }
      }
    }
  }

  const result: QueryParams = createNullProtoBag();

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

      if (key) {
        const rawVal = hasEq ? src.slice(eqIndex + 1, end) : '';
        const value = needsDecode && hasEq ? safeDecodeURIComponent(rawVal) : rawVal;
        if (appendQueryParam(result, key, value)) count++;
      }
    }

    start = end + 1;
  }

  return result;
}

export function parseQueryString(qs: string): QueryParams {
  if (!qs) return EMPTY_QUERY;
  return parseQueryRange(qs, 0);
}
