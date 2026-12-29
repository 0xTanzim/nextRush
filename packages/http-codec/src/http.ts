import type { HttpMethod } from '@nextrush/types';

// TRACE (XST risk) and CONNECT (tunneling) are excluded from default routing.
export const HTTP_METHODS = [
  'GET',
  'POST',
  'PUT',
  'DELETE',
  'PATCH',
  'QUERY',
  'HEAD',
  'OPTIONS',
] as const satisfies readonly HttpMethod[];

export const HttpStatus = {
  OK: 200,
  CREATED: 201,
  ACCEPTED: 202,
  NO_CONTENT: 204,

  MOVED_PERMANENTLY: 301,
  FOUND: 302,
  SEE_OTHER: 303,
  NOT_MODIFIED: 304,
  TEMPORARY_REDIRECT: 307,
  PERMANENT_REDIRECT: 308,

  BAD_REQUEST: 400,
  UNAUTHORIZED: 401,
  PAYMENT_REQUIRED: 402,
  FORBIDDEN: 403,
  NOT_FOUND: 404,
  METHOD_NOT_ALLOWED: 405,
  NOT_ACCEPTABLE: 406,
  PROXY_AUTH_REQUIRED: 407,
  REQUEST_TIMEOUT: 408,
  CONFLICT: 409,
  GONE: 410,
  LENGTH_REQUIRED: 411,
  PRECONDITION_FAILED: 412,
  PAYLOAD_TOO_LARGE: 413,
  URI_TOO_LONG: 414,
  UNSUPPORTED_MEDIA_TYPE: 415,
  RANGE_NOT_SATISFIABLE: 416,
  EXPECTATION_FAILED: 417,
  IM_A_TEAPOT: 418,
  UNPROCESSABLE_ENTITY: 422,
  LOCKED: 423,
  FAILED_DEPENDENCY: 424,
  TOO_EARLY: 425,
  UPGRADE_REQUIRED: 426,
  PRECONDITION_REQUIRED: 428,
  TOO_MANY_REQUESTS: 429,
  REQUEST_HEADER_FIELDS_TOO_LARGE: 431,
  UNAVAILABLE_FOR_LEGAL_REASONS: 451,

  INTERNAL_SERVER_ERROR: 500,
  NOT_IMPLEMENTED: 501,
  BAD_GATEWAY: 502,
  SERVICE_UNAVAILABLE: 503,
  GATEWAY_TIMEOUT: 504,
  HTTP_VERSION_NOT_SUPPORTED: 505,
  VARIANT_ALSO_NEGOTIATES: 506,
  INSUFFICIENT_STORAGE: 507,
  LOOP_DETECTED: 508,
  NOT_EXTENDED: 510,
  NETWORK_AUTH_REQUIRED: 511,
} as const;

export const ContentType = {
  JSON: 'application/json',
  HTML: 'text/html',
  TEXT: 'text/plain',
  XML: 'application/xml',
  FORM: 'application/x-www-form-urlencoded',
  MULTIPART: 'multipart/form-data',
  OCTET_STREAM: 'application/octet-stream',
} as const;

export function methodToId(method: string): number {
  switch (method) {
    case 'GET': return 0;
    case 'POST': return 1;
    case 'PUT': return 2;
    case 'DELETE': return 3;
    case 'PATCH': return 4;
    case 'HEAD': return 5;
    case 'OPTIONS': return 6;
    case 'CONNECT': return 7;
    case 'TRACE': return 8;
    case 'QUERY': return 9;
    default: return -1;
  }
}

export function parseContentLength(raw: string | undefined): number | undefined {
  if (raw === undefined || raw.length === 0) return undefined;
  let value = 0;
  for (let i = 0; i < raw.length; i++) {
    const code = raw.charCodeAt(i);
    if (code < 0x30 || code > 0x39) return undefined;
    value = value * 10 + (code - 0x30);
    if (!Number.isSafeInteger(value)) return undefined;
  }
  return value;
}

export function isBodylessMethod(method: string): boolean {
  return method === 'GET' || method === 'HEAD' || method === 'OPTIONS' || method === 'TRACE';
}

export function isMutatingMethod(method: string): boolean {
  const m = method.toUpperCase();
  return m === 'POST' || m === 'PUT' || m === 'PATCH' || m === 'DELETE';
}

export function hdrBit(field: string): number {
  return 1 << (((field.length * 7) ^ (field.charCodeAt(0) | 32)) & 31);
}

export function isCookieOws(code: number): boolean {
  return code === 0x20 || code === 0x09;
}

const HTTP_TOKEN_RE = /^[!#$%&'*+\-.^_`|~0-9A-Za-z]+$/;

export function isHttpToken(name: string): boolean {
  return HTTP_TOKEN_RE.test(name);
}

const H_TOKEN = 1;
const H_VALUE = 2;
const HEADER_CHAR_LUT = new Uint8Array(256);
for (let c = 0; c < 256; c++) {
  if (c === 9 || (c >= 0x20 && (c < 0x7f || c > 0x9f))) HEADER_CHAR_LUT[c] = H_VALUE;
  if ((c > 47 && c < 58) || (c > 64 && c < 91) || (c > 96 && c < 123)) {
    HEADER_CHAR_LUT[c] = H_TOKEN | H_VALUE;
  }
}
for (const ch of "!#$%&'*+-.^_`|~") {
  HEADER_CHAR_LUT[ch.charCodeAt(0)] = H_TOKEN | H_VALUE;
}

const MAX_VALIDATED_FIELD_CACHE = 256;
const VALIDATED_FIELD_NAMES = new Set<string>();

function raiseHeaderError(
  kind: 'field' | 'value',
  createError?: (kind: 'field' | 'value', message: string) => Error,
): never {
  const message = `Header ${kind} contains invalid characters`;
  if (createError !== undefined) throw createError(kind, message);
  // ax-allow: web-spec
  throw new TypeError(message);
}

function assertHeaderValue(
  value: string,
  createError?: (kind: 'field' | 'value', message: string) => Error,
): void {
  const len = value.length;
  if (len === 0) return;
  const first = value.charCodeAt(0);
  const last = value.charCodeAt(len - 1);
  if (first === 0x20 || first === 0x09 || last === 0x20 || last === 0x09) {
    raiseHeaderError('value', createError);
  }
  let ok = H_VALUE;
  for (let i = 0; i < len; i++) {
    const c = value.charCodeAt(i);
    ok &= c > 0xff ? 0 : (HEADER_CHAR_LUT[c] ?? 0);
  }
  if (ok === 0) raiseHeaderError('value', createError);
}

function validateAndCacheHeaderName(
  name: string,
  createError?: (kind: 'field' | 'value', message: string) => Error,
): void {
  if (name.length === 0) raiseHeaderError('field', createError);
  for (let i = 0; i < name.length; i++) {
    const c = name.charCodeAt(i);
    if (c > 0x7f || ((HEADER_CHAR_LUT[c] ?? 0) & H_TOKEN) === 0) {
      raiseHeaderError('field', createError);
    }
  }
  if (VALIDATED_FIELD_NAMES.size < MAX_VALIDATED_FIELD_CACHE) {
    VALIDATED_FIELD_NAMES.add(name);
  }
}

function assertHeaderValues(
  values: readonly string[],
  createError?: (kind: 'field' | 'value', message: string) => Error,
): void {
  for (const item of values) {
    assertHeaderValue(item, createError);
  }
}

export function assertHeaderSafe(
  name: string,
  value: string | number | readonly string[],
  createError?: (kind: 'field' | 'value', message: string) => Error,
): void {
  if (!VALIDATED_FIELD_NAMES.has(name)) {
    validateAndCacheHeaderName(name, createError);
  }
  if (typeof value === 'string') {
    assertHeaderValue(value, createError);
  } else if (typeof value !== 'number') {
    assertHeaderValues(value, createError);
  }
}
