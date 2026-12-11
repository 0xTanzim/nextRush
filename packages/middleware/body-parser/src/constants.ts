import type { Middleware } from '@nextrush/types';

export const DEFAULT_LIMITS = {
  JSON: 1024 * 1024,
  URLENCODED: 100 * 1024,
  TEXT: 100 * 1024,
  RAW: 100 * 1024,
} as const;

export const DEFAULT_PARAMETER_LIMITS = {
  MAX_PARAMS: 1000,
  MAX_DEPTH: 20,
} as const;

export const DEFAULT_JSON_MAX_DEPTH = 64;

export const DEFAULT_CONTENT_TYPES = {
  JSON: ['application/json'] as readonly string[],
  URLENCODED: ['application/x-www-form-urlencoded'] as readonly string[],
  TEXT: ['text/plain'] as readonly string[],
  RAW: ['application/octet-stream'] as readonly string[],
} as const;

// DELETE is excluded (permits a body); duplicated from @nextrush/runtime to avoid a runtime dependency.
export const BODYLESS_METHODS = new Set(['GET', 'HEAD', 'OPTIONS', 'TRACE']);

export function isBodylessMethod(method: string): boolean {
  return method === 'GET' || method === 'HEAD' || method === 'OPTIONS' || method === 'TRACE';
}

export const SIZE_UNITS: Readonly<Record<string, number>> = {
  b: 1,
  kb: 1024,
  mb: 1024 * 1024,
  gb: 1024 * 1024 * 1024,
};

export const SUPPORTED_CHARSETS = new Set([
  'utf8',
  'utf-8',
  'ascii',
  'latin1',
  'binary',
  'base64',
  'hex',
  'ucs2',
  'ucs-2',
  'utf16le',
  'utf-16le',
]);

export const FORBIDDEN_KEYS = new Set(['__proto__', 'constructor', 'prototype']);

export const PATTERNS = {
  JSON_CONTENT_TYPE: /^application\/(?:json|[^;]*\+json)(?:;|$)/i,
  SIZE_LIMIT: /^(\d+(?:\.\d+)?)\s*(b|kb|mb|gb)?$/i,
  CHARSET: /charset=([^\s;]+)/i,
  ARRAY_NOTATION: /\[\]$/,
  NESTED_NOTATION: /\[|\]/,
} as const;

export const SKIP_ON_BODYLESS = Symbol.for('nextrush.skipOnBodyless');

export function markSkipOnBodyless(mw: Middleware): Middleware {
  (mw as unknown as Record<symbol, boolean>)[SKIP_ON_BODYLESS] = true;
  return mw;
}

const BASE_KEYS = 'limit,type,rawBody,verify,lazy';

export const ALLOWED_BODY_PARSER_KEYS = ',limit,json,urlencoded,text,raw,onUnsupportedContentType,lazy,';
export const ALLOWED_JSON_KEYS = `,${BASE_KEYS},reviver,strict,maxDepth,`;
export const ALLOWED_URLENCODED_KEYS = `,${BASE_KEYS},extended,parameterLimit,depth,`;
export const ALLOWED_TEXT_KEYS = `,${BASE_KEYS},defaultCharset,`;
export const ALLOWED_RAW_KEYS = `,${BASE_KEYS},`;

export function assertOptionKeys(
  options: unknown,
  allowed: string,
  apiName: string
): void {
  if (typeof options !== 'object' || options === null || Array.isArray(options)) {
    // ax-allow: web-spec
    throw new TypeError(`${apiName}() expects an options object`);
  }
  for (const key of Object.keys(options)) {
    if (!allowed.includes(`,${key},`)) {
      // ax-allow: web-spec
      throw new TypeError(
        `${apiName}(): unknown option "${key}". Allowed: ${allowed.slice(1, -1)}`
      );
    }
  }
}
