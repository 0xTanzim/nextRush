/**
 * @nextrush/runtime - Shared Web Context Base (F-08, ADR-0010)
 *
 * @remarks
 * The Bun, Deno, and Edge contexts share the response *state machine*
 * ({@link WebResponseBuilder}) but, before this extraction, triplicated the
 * Context *shell* — field declarations, response-method delegation, the lazy
 * `raw`/`signal`/`triggerTimeout`, the streaming methods, and
 * `get`/`next`/`throw`/`assert` — as ~200 near-identical lines per adapter.
 * This class is that shell, defined once. Each adapter's context extends it
 * and supplies only its platform-specific `ip` (via the constructor) and any
 * extras (Edge's `env`/`waitUntil`/`executionContext`).
 *
 * This is a behavior-preserving extraction: every documented lazy-allocation
 * and identity guarantee (`ctx.raw === ctx.raw`, the `HP-*`/`F-*` hot-path
 * notes) and every cross-adapter behavior pinned by
 * `packages/adapters/conformance` is carried over unchanged.
 *
 * @packageDocumentation
 */

import { HttpError } from '@nextrush/errors';
import { BODY_READER, OUTGOING_RESPONSE } from '@nextrush/types';
import type {
  BodyReaderCarrier,
  BodySource,
  ContextState,
  CookieCapability,
  FetchContext,
  HttpMethod,
  IncomingHeaders,
  NDJSONStreamWriter,
  OutgoingResponseHandle,
  PlatformId,
  QueryParams,
  RawHttp,
  ResponseBody,
  ResponseOptions,
  RouteParams,
  Runtime,
  SSEStreamWriter,
  StreamRun,
  TextStreamWriter,
} from '@nextrush/types';
import { combineAbortSignal, type CombinedAbort } from './request-signal';
import { requestTargetFromUrl, requestTargetPathFast } from './request-target';
import { UNINITIALIZED_COOKIES } from './capabilities';
import { createEmptyBodySource } from './body-source';
import { WebBodySource } from './body-source';
import { WebResponseBuilder } from './response-builder';
import { applyResponseHeaders, assertResponseStatus, resolveResponseArgs } from './response-args';
import { METHODS_WITHOUT_BODY } from './constants';
import { RequestInputs, type ClientAddress } from './request-inputs';
import { NULL_PROTO } from './null-proto';
import { parseQueryString } from './query';

/**
 * Shared empty params object — avoids allocation per request (overwritten by
 * router). Built on {@link NULL_PROTO} because it is *read* on every
 * params-less request, where a dictionary-mode miss-read measured 2.2x slower.
 */
const EMPTY_PARAMS: RouteParams = Object.freeze(Object.create(NULL_PROTO)) as RouteParams;

/**
 * O(1) `(length << 8) | char0` HTTP method fast path with exact verification.
 * Avoids scanning/allocating `.toUpperCase()` strings on standard uppercase methods.
 */
function normalizeMethod(raw: string): HttpMethod {
  switch ((raw.length << 8) | raw.charCodeAt(0)) {
    case 0x347:
      if (raw === 'GET') return 'GET';
      break;
    case 0x450:
      if (raw === 'POST') return 'POST';
      break;
    case 0x350:
      if (raw === 'PUT') return 'PUT';
      break;
    case 0x550:
      if (raw === 'PATCH') return 'PATCH';
      break;
    case 0x644:
      if (raw === 'DELETE') return 'DELETE';
      break;
    case 0x448:
      if (raw === 'HEAD') return 'HEAD';
      break;
    case 0x74f:
      if (raw === 'OPTIONS') return 'OPTIONS';
      break;
  }
  return raw.toUpperCase() as HttpMethod;
}

/** Shared resolved promise for `next()` when no dispatch thunk is wired (HP-7). */
const RESOLVED_NEXT: Promise<void> = Promise.resolve();

/** The `{ req, res }` shape every Web adapter's `ctx.raw` returns (`res` is always `undefined`). */
export type WebRawHttp = RawHttp<Request, undefined>;

/**
 * The streaming/runtime primitives a concrete Web context wires in — the
 * pieces that are genuinely shared logic (`runTextStream`/`runSSEStream`/
 * `runNDJSONStream` from `@nextrush/stream`) but that `@nextrush/runtime`
 * cannot import directly without creating a `runtime` → `stream` dependency
 * edge that inverts the package hierarchy. Each adapter passes its own
 * `@nextrush/stream` imports through once, in its constructor call to `super`.
 */
export interface WebStreamRunners {
  runTextStream: (ctx: FetchContext, run: StreamRun<TextStreamWriter>) => Promise<void>;
  runSSEStream: (ctx: FetchContext, run: StreamRun<SSEStreamWriter>) => Promise<void>;
  runNDJSONStream: (ctx: FetchContext, run: StreamRun<NDJSONStreamWriter>) => Promise<void>;
}

/**
 * Shared Context shell for every Fetch-API adapter (Bun, Deno, Edge).
 *
 * @remarks
 * Subclasses supply the resolved `ip` and `runtime` at construction time (each
 * platform's IP/runtime-detection policy differs and is genuinely adapter-
 * specific — see each adapter's own constructor) and may add platform extras
 * (Edge's `env`/`waitUntil`). Every response method, the lazy `raw`/`signal`,
 * the streaming methods, and `get`/`next`/`throw`/`assert` live here, once.
 */
export abstract class WebContextBase implements FetchContext {
  // Hot fields ordered first to pack into V8/JSC Cache Line 0 (`declare` avoids
  // per-instance ES2025 `<class_fields_symbol>` pre-initialization overhead).
  declare readonly method: HttpMethod;
  declare readonly path: string;
  declare readonly originalPath: string;
  declare params: RouteParams;
  declare status: number;
  declare private readonly _response: WebResponseBuilder;
  declare private _next: (() => Promise<void>) | null;
  declare readonly url: string;
  declare protected readonly _req: Request;
  declare protected readonly _inputs: RequestInputs;
  declare private _bodySource: BodySource | undefined;
  declare readonly bodyLength: number | undefined;
  declare cookies: CookieCapability;

  // Cold fields (only touched on body/query/raw/state/abort/runtime/stream paths).
  declare body: unknown;
  declare readonly runtime: Runtime;
  declare readonly platform: PlatformId | undefined;
  declare private _query: QueryParams | undefined;
  declare private _state?: ContextState;
  declare private _abort?: CombinedAbort;
  declare private _raw?: WebRawHttp;
  declare private readonly _streamRunners: WebStreamRunners;

  /**
   * @param request - The platform Web `Request`.
   * @param ip - The resolved client IP, per the concrete adapter's own policy.
   * @param runtime - The resolved runtime identifier for this context.
   * @param streamRunners - The concrete `@nextrush/stream` runner functions
   *   (passed through by the subclass so this base never imports `@nextrush/stream`
   *   directly, preserving the package hierarchy).
   * @param platform - Named deployment platform, when known (RFC-026). Omitted
   *   by Bun/Deno (always `undefined`); Edge passes its detected or
   *   explicitly-supplied value.
   */
  protected constructor(
    request: Request,
    ip: ClientAddress,
    runtime: Runtime,
    streamRunners: WebStreamRunners,
    platform?: PlatformId
  ) {
    const method = normalizeMethod(request.method);
    const reqUrl = request.url;

    this.method = method;
    const fastPath = requestTargetPathFast(reqUrl);
    if (fastPath !== undefined) {
      this.path = fastPath;
      this.originalPath = fastPath;
      this.url = fastPath;
    } else {
      const target = requestTargetFromUrl(reqUrl);
      this.path = target.path;
      this.originalPath = target.path;
      this.url = target.search === '' ? target.path : target.path + target.search;
    }
    this.params = EMPTY_PARAMS;
    this.status = 200;
    this._response = new WebResponseBuilder(method);
    this._next = null;
    this._req = request;
    this._inputs = new RequestInputs(request, ip);

    if (METHODS_WITHOUT_BODY.has(method)) {
      this._bodySource = undefined;
      this.bodyLength = 0;
    } else {
      const bodySource = new WebBodySource(request);
      this._bodySource = bodySource;
      this.bodyLength = bodySource.contentLength;
    }

    this.cookies = UNINITIALIZED_COOKIES;
    this.body = undefined;
    this.runtime = runtime;
    this.platform = platform;
    this._query = undefined;
    this._state = undefined;
    this._abort = undefined;
    this._raw = undefined;
    this._streamRunners = streamRunners;
  }

  /** Lazily materialized request body source (avoids allocating EmptyBodySource on GET/HEAD). */
  get bodySource(): BodySource {
    return (this._bodySource ??= createEmptyBodySource());
  }

  /** Lazily materialized per-request shared state bag. */
  get state(): ContextState {
    return (this._state ??= {});
  }

  set state(value: ContextState) {
    this._state = value;
  }

  /**
   * The parsed query bag, materialized on the first read and then memoized.
   *
   * @remarks
   * A query string is optional work: many requests carry one (`?utm=…`,
   * `?limit=…`) that the handler never reads, and middleware that does read it
   * (logging, validation) is enabled per app rather than per request. Parsing in
   * the constructor charged every query-bearing request for a bag it discarded.
   * The search is located in {@link url} — which already joins path and search —
   * instead of retaining a second string. A query-less context still resolves to
   * the shared frozen empty bag on its first read.
   */
  get query(): QueryParams {
    let parsed = this._query;
    if (parsed === undefined) {
      const queryMark = this.url.indexOf('?');
      parsed = parseQueryString(queryMark === -1 ? '' : this.url.slice(queryMark + 1));
      this._query = parsed;
    }
    return parsed;
  }

  /**
   * The resolved client IP, per the concrete adapter's own policy.
   *
   * @remarks
   * A getter (not a plain field) for two reasons: it resolves a lazily-supplied
   * address on first read and memoizes it (a handler that never reads `ctx.ip`
   * causes no platform lookup, and two reads cause one), and a subclass can
   * observe a read without changing the value — see {@link EdgeContext}'s
   * override, which warns once per context in development when this is `''`
   * because `trustProxy` is `false` (P2-3). Bun/Deno/Node never see that
   * override; they always return a real resolved IP here, unchanged in value or
   * behavior.
   */
  get ip(): string {
    return this._inputs.ip;
  }

  /**
   * Set the next function for middleware chaining
   * @internal
   */
  setNext(fn: () => Promise<void>): void {
    this._next = fn;
  }

  // ===========================================================================
  // Response Methods (delegated to the shared WebResponseBuilder)
  // ===========================================================================

  private _applyStatusOrOptions(
    statusOrOptions: number | ResponseOptions | undefined,
    method: 'json' | 'send' | 'html'
  ): void {
    if (statusOrOptions === undefined) return;
    if (typeof statusOrOptions === 'number') {
      assertResponseStatus(statusOrOptions, method);
      this.status = statusOrOptions;
      return;
    }
    const resolved = resolveResponseArgs(statusOrOptions, this.status, method);
    applyResponseHeaders(this, resolved.headers);
    this.status = resolved.status;
  }

  json(data: unknown, statusOrOptions?: number | ResponseOptions): void {
    if (this.responded) return;
    this._applyStatusOrOptions(statusOrOptions, 'json');
    this._response.json(data, this.status);
  }

  send(data: ResponseBody, statusOrOptions?: number | ResponseOptions): void {
    if (this.responded) return;
    this._applyStatusOrOptions(statusOrOptions, 'send');
    this._response.send(data, this.status);
  }

  html(content: string, statusOrOptions?: number | ResponseOptions): void {
    if (this.responded) return;
    this._applyStatusOrOptions(statusOrOptions, 'html');
    this._response.html(content, this.status);
  }

  redirect(url: string, status = 302): void {
    this._response.redirect(url, status);
  }

  // ===========================================================================
  // Response Streaming (see docs/RFC/request-data/003-stream.md)
  // ===========================================================================

  /**
   * Raw platform request/response handles.
   *
   * @remarks
   * HP-5-web: built lazily and memoized — the `{ req, res }` wrapper is
   * allocated only when a caller reads `ctx.raw`, which almost no handler does.
   * `res` is always `undefined` on the Web adapters, so the shape and identity
   * match the previous eager field exactly.
   */
  get raw(): WebRawHttp {
    return (this._raw ??= { req: this._req, res: undefined });
  }

  /**
   * Abort signal — combines the platform request signal (client disconnect)
   * with an adapter-owned controller that fires on request timeout (F-08).
   */
  get signal(): AbortSignal {
    this._abort ??= combineAbortSignal(this._req.signal);
    return this._abort.signal;
  }

  /**
   * Abort the in-flight request via `ctx.signal` (e.g. on timeout).
   * @internal
   */
  triggerTimeout(reason?: unknown): void {
    this._abort ??= combineAbortSignal(this._req.signal);
    this._abort.abort(reason ?? new Error('Request timeout'));
  }

  /** @internal Wire a byte stream as the response body (drained by the runtime). */
  sendStream(source: ReadableStream<Uint8Array>): Promise<void> {
    this._response.sendStream(source, this.status);
    return Promise.resolve();
  }

  stream(run: StreamRun<TextStreamWriter>): Promise<void> {
    return this._streamRunners.runTextStream(this, run);
  }

  sse(run: StreamRun<SSEStreamWriter>): Promise<void> {
    return this._streamRunners.runSSEStream(this, run);
  }

  ndjson(run: StreamRun<NDJSONStreamWriter>): Promise<void> {
    return this._streamRunners.runNDJSONStream(this, run);
  }

  /** Incoming request headers, as a record — built on first read (see {@link RequestInputs}). */
  get headers(): IncomingHeaders {
    return this._inputs.headers;
  }

  // ===========================================================================
  // Header Helpers
  // ===========================================================================

  set(field: string, value: string | number | string[]): void {
    this._response.set(field, value);
  }

  /** Read one incoming header; never builds the record (see {@link RequestInputs}). */
  get(field: string): string | undefined {
    return this._inputs.get(field);
  }

  // ===========================================================================
  // Request Body
  // ===========================================================================

  /**
   * Read the request body, parsing it once and caching the result (RFC-047).
   *
   * @remarks
   * Delegates to the reader a body parser installed in lazy mode; with eager
   * parsing (the default) the body is already parsed, so this resolves from it
   * without touching the body source.
   *
   * The slot is only present on contexts a lazy parser claimed, so an eager
   * request allocates nothing and keeps the context's existing shape.
   */
  readBody<T = unknown>(): Promise<T> {
    const reader = (this as BodyReaderCarrier)[BODY_READER];
    if (reader === undefined) return Promise.resolve(this.body as T);
    return reader.read<T>();
  }

  // ===========================================================================
  // Middleware
  // ===========================================================================

  /**
   * Advance the middleware chain.
   *
   * @remarks
   * HP-7 trim: forwards the composer's dispatch thunk directly instead of
   * wrapping it in an extra `async` frame. The thunk always returns a promise
   * and never throws synchronously (the composer converts sync throws to
   * `Promise.reject`), so ordering, rejection propagation, and the
   * `Promise<void>` contract are preserved. Unwired → a cached resolved promise.
   */
  next(): Promise<void> {
    return this._next ? this._next() : RESOLVED_NEXT;
  }

  // ===========================================================================
  // Error Helpers
  // ===========================================================================

  throw(status: number, message?: string): never {
    throw new HttpError(status, message);
  }

  assert(condition: unknown, status: number, message?: string): asserts condition {
    if (!condition) {
      throw new HttpError(status, message);
    }
  }

  // ===========================================================================
  // Response Building
  // ===========================================================================

  /** Whether a response has been committed. */
  get responded(): boolean {
    return this._response.responded;
  }

  /**
   * The response the adapter will flush, for middleware that runs after the
   * handler and rewrites it (compression, timer).
   *
   * @internal Carries no semver guarantee and is not part of the documented
   * `Context` surface; {@link OUTGOING_RESPONSE} is the only key.
   */
  get [OUTGOING_RESPONSE](): OutgoingResponseHandle {
    return this._response.record;
  }

  /** Mark the response as committed (for streaming scenarios). */
  markResponded(): void {
    this._response.markResponded();
  }

  /** Build the Web `Response` accumulated by the context. */
  getResponse(): Response {
    return this._response.getResponse(this.status);
  }
}
