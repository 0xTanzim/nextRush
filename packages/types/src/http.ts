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



export type CommonHttpMethod = 'GET' | 'POST' | 'PUT' | 'DELETE' | 'PATCH' | 'QUERY';

export type IncomingHeaders = Readonly<Record<string, string | string[] | undefined>>;

export type OutgoingHeaders = Record<string, string | number | string[]>;

export type HttpStatusCode =
  | 200
  | 201
  | 202
  | 204
  | 301
  | 302
  | 303
  | 304
  | 307
  | 308
  | 400
  | 401
  | 402
  | 403
  | 404
  | 405
  | 406
  | 407
  | 408
  | 409
  | 410
  | 411
  | 412
  | 413
  | 414
  | 415
  | 416
  | 417
  | 418
  | 422
  | 423
  | 424
  | 425
  | 426
  | 428
  | 429
  | 431
  | 451
  | 500
  | 501
  | 502
  | 503
  | 504
  | 505
  | 506
  | 507
  | 508
  | 510
  | 511;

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

export type ContentTypeValue =
  | 'application/json'
  | 'text/html'
  | 'text/plain'
  | 'application/xml'
  | 'application/x-www-form-urlencoded'
  | 'multipart/form-data'
  | 'application/octet-stream';
