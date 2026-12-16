export type HttpMethod =
  | 'GET'
  | 'POST'
  | 'PUT'
  | 'DELETE'
  | 'PATCH'
  | 'QUERY'
  | 'HEAD'
  | 'OPTIONS'
  | 'TRACE'
  | 'CONNECT';

export function methodToId(method: string): number {
  switch (method) {
    case 'GET':
      return 0;
    case 'POST':
      return 1;
    case 'PUT':
      return 2;
    case 'DELETE':
      return 3;
    case 'PATCH':
      return 4;
    case 'HEAD':
      return 5;
    case 'OPTIONS':
      return 6;
    case 'CONNECT':
      return 7;
    case 'TRACE':
      return 8;
    case 'QUERY':
      return 9;
    default:
      return -1;
  }
}

export function isBodylessMethod(method: string): boolean {
  return method === 'GET' || method === 'HEAD' || method === 'OPTIONS' || method === 'TRACE';
}

export type CommonHttpMethod = 'GET' | 'POST' | 'PUT' | 'DELETE' | 'PATCH' | 'QUERY';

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

export type IncomingHeaders = Readonly<Record<string, string | string[] | undefined>>;

export type OutgoingHeaders = Record<string, string | number | string[]>;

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

export type HttpStatusCode = (typeof HttpStatus)[keyof typeof HttpStatus];

export type ParsedBody =
  | string
  | Uint8Array
  | Record<string, unknown>
  | unknown[]
  | null
  | undefined;

export type ResponseBody =
  | string
  | Uint8Array
  | ArrayBuffer
  | NodeStreamLike
  | WebStreamLike
  | Record<string, unknown>
  | unknown[]
  | null
  | undefined;

/**
 * Response header map accepted by the per-call response options.
 *
 * @remarks
 * Mirrors what `ctx.set()` already accepts — a scalar replaces the field and
 * `set-cookie` accumulates — so the options path cannot introduce header
 * semantics the rest of the framework does not already have. A DOM `HeadersInit`
 * is deliberately not used: it would collapse multi-value fields and normalize
 * casing, and this package compiles without the DOM lib.
 */
export type ResponseHeaders = Record<string, string | number | string[]>;

/**
 * Per-call response options for `ctx.json()`, `ctx.html()` and `ctx.send()`.
 *
 * @remarks
 * - `status` overrides the carried `ctx.status` for this response and is
 *   recorded back onto `ctx.status`, so post-handler middleware observes the
 *   status that was actually sent. Accepted range is 200-599.
 * - `headers` merges into the recorded response headers. `Content-Length` is
 *   rejected because the framework derives it from the body.
 */
export interface ResponseOptions {
  status?: number;
  headers?: ResponseHeaders;
}

/**
 * Structural interface for Node.js-compatible readable streams.
 * Matches Node.js `Readable` and `IncomingMessage` without importing `@types/node`.
 */
export interface NodeStreamLike {
  pipe(destination: unknown): unknown;
}

export interface WebStreamLike {
  getReader(): unknown;
  readonly locked: boolean;
}

export interface RawHttp<TReq = unknown, TRes = unknown> {
  readonly req: TReq;
  readonly res: TRes;
}

export const ContentType = {
  JSON: 'application/json',
  HTML: 'text/html',
  TEXT: 'text/plain',
  XML: 'application/xml',
  FORM: 'application/x-www-form-urlencoded',
  MULTIPART: 'multipart/form-data',
  OCTET_STREAM: 'application/octet-stream',
} as const;

export type ContentTypeValue = (typeof ContentType)[keyof typeof ContentType];
