/**
 * @nextrush/runtime - Shared Web Context Base (F-08, ADR-0010)
 *
 * @remarks
 * Hot fields are ordered first inside `WebContextBase` so V8/JSC pack them
 * into Cache Line 0 (~14 slots on the hot path), while infrequently used slots
 * (`_record`, `_inHeaders`, `_bodySource`, `_cachedIp`, `_state`, `_abort`,
 * `_raw`, `_resStream`, `cookies`, `body`, `query`) materialize lazily via
 * `_cold` or prototype accessors.
 *
 * @packageDocumentation
 */

import { HttpError } from '@nextrush/errors';
import { BODY_READER, DISPATCH_SETTLED_SYNC, OUTGOING_RESPONSE } from '@nextrush/types';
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
import { getTargetUrl, parseTargetInto, TARGET_SLOT } from './request-target';
import { UNINITIALIZED_COOKIES } from './capabilities';
import {
  BodyConsumedError,
  BodyTooLargeError,
  createEmptyBodySource,
  WebBodySource,
} from './body-source';
import { exceedsUtf8Limit, utf8ByteLength } from './body-size-guard';
import {
  finishRecordResponse,
  HTML_CONTENT_TYPE,
  JSON_CONTENT_TYPE,
  STATIC_JSON_404_BODY,
  staticJsonInit,
  staticKindInit,
  TEXT_CONTENT_TYPE,
  writeHtmlResponse,
  writeJsonResponse,
  writeRedirectResponse,
  writeSendResponse,
} from './response-builder';
import { assertHeaderSafe, isBodylessResponse } from './header-guards';
import { isHeaderField, specialHeaderMask } from './outgoing-headers';
import { OutgoingResponse } from './outgoing-response';
import { serializeJson } from './serialize-json';
import { headersToRecord } from './headers';
import { applyResponseHeaders, assertResponseStatus, resolveResponseArgs } from './response-args';
import type { ClientAddress } from './request-inputs';
import { NULL_PROTO } from './null-proto';
import { EMPTY_QUERY, parseQueryRange } from './query';

const RES_COMMITTED = 1 << 0;
const RES_FLUSHED = 1 << 1;
const RES_BODYLESS_METHOD = 1 << 2;
const RES_SETTLED_SYNC = 1 << 3;
const RES_HAS_QUERY = 1 << 4;
const RES_KIND_SHIFT = 5;
const RES_KIND_JSON = 1 << RES_KIND_SHIFT;
const RES_KIND_TEXT = 2 << RES_KIND_SHIFT;
const RES_KIND_HTML = 3 << RES_KIND_SHIFT;
const RES_KIND_MASK = 3 << RES_KIND_SHIFT;
const RES_EAGER_RESPONSE = 1 << 7;
const RES_ADOPTED_RESPONSE = 1 << 8;
const RES_BODY_CONSUMED = 1 << 9;
const RES_FLUSHING = 1 << 10;

function kindContentType(flags: number): string {
  const kind = (flags & RES_KIND_MASK) >>> RES_KIND_SHIFT;
  if (kind === 2) return TEXT_CONTENT_TYPE;
  if (kind === 3) return HTML_CONTENT_TYPE;
  return JSON_CONTENT_TYPE;
}

/**
 * Shared empty params object built on {@link NULL_PROTO} to stay in fast-property mode.
 */
const EMPTY_PARAMS: RouteParams = Object.freeze(Object.create(NULL_PROTO)) as RouteParams;

/**
 * O(1) fast path for uppercase `'GET'` and `'POST'`; normalizes all other methods.
 */
function normalizeMethod(raw: string): HttpMethod {
  return (raw === 'GET' ? 'GET' : raw === 'POST' ? 'POST' : raw.toUpperCase()) as HttpMethod;
}

/** Shared resolved promise for `next()` when no dispatch thunk is wired (HP-7). */
const RESOLVED_NEXT: Promise<void> = Promise.resolve();

/** The `{ req, res }` shape every Web adapter's `ctx.raw` returns (`res` is always `undefined`). */
export type WebRawHttp = RawHttp<Request, undefined>;

/**
 * Streaming primitives wired once by each concrete Web context subclass.
 */
export interface WebStreamRunners {
  runTextStream: (ctx: FetchContext, run: StreamRun<TextStreamWriter>) => Promise<void>;
  runSSEStream: (ctx: FetchContext, run: StreamRun<SSEStreamWriter>) => Promise<void>;
  runNDJSONStream: (ctx: FetchContext, run: StreamRun<NDJSONStreamWriter>) => Promise<void>;
}

type WebRuntimeMeta = readonly [Runtime, PlatformId | undefined, WebStreamRunners];

let cachedMeta: WebRuntimeMeta | undefined;

// Tuple layout for lazy cold fields (single-letter minified array index access).
// [0:bodySource, 1:inHeaders, 2:cachedIp, 3:bodyLength, 4:cookies, 5:record, 6:resStream, 7:query, 8:state, 9:abort, 10:raw, 11:metaOverride, 12:originalPathOverride, 13:fastHeaders]
type WebContextCold = [
  bodySource?: BodySource,
  inHeaders?: IncomingHeaders,
  cachedIp?: string,
  bodyLength?: number,
  cookies?: CookieCapability,
  record?: OutgoingResponse,
  resStream?: ReadableStream<Uint8Array>,
  query?: QueryParams,
  state?: ContextState,
  abort?: CombinedAbort,
  raw?: RawHttp,
  metaOverride?: WebRuntimeMeta,
  originalPathOverride?: string,
  fastHeaders?: unknown,
];

/**
 * Shared Context shell for every Fetch-API adapter (Bun, Deno, Edge).
 */
export abstract class WebContextBase<TRawReq = Request, TRawRes = undefined> implements FetchContext {
  // Hot fields packed into 11 slots (~96-104B) inside L1D Cache Line 0/1; cold slots
  // (originalPath, url, query, headers, ip, state, abort, raw, fastHeaders, record) materialize lazily.
  declare protected readonly _method: HttpMethod;
  declare readonly path: string;
  declare params: RouteParams;
  declare status: number;
  declare body: unknown;
  declare protected _resFlags: number;
  declare protected _next: (() => Promise<void>) | null;
  declare protected readonly _req: Request;
  declare protected readonly _ipSource: unknown;
  declare protected _resBody: string | Response | null;
  declare protected _cold: WebContextCold | undefined;

  protected constructor(
    request: Request,
    ip: unknown,
    runtime: Runtime,
    streamRunners: WebStreamRunners,
    platform?: PlatformId
  ) {
    const method = normalizeMethod(request.method);
    const qStart = parseTargetInto(request.url);

    this._method = method;
    this.path = TARGET_SLOT.path;
    this.params = EMPTY_PARAMS;
    this.status = 200;
    this.body = undefined;
    // WHY: Inline 4-method check avoids Set.prototype.has() hash lookup on POST/PUT/PATCH/DELETE.
    let flags =
      method === 'GET' || method === 'HEAD' || method === 'OPTIONS' || method === 'TRACE'
        ? RES_BODYLESS_METHOD
        : 0;
    if (qStart >= 0) flags |= RES_HAS_QUERY;
    this._resFlags = flags;
    this._next = null;
    this._req = request;
    this._ipSource = ip;
    this._resBody = null;
    if (
      cachedMeta?.[0] === runtime &&
      cachedMeta[1] === platform &&
      cachedMeta[2] === streamRunners
    ) {
      this._cold = undefined;
    } else if (cachedMeta === undefined) {
      cachedMeta = [runtime, platform, streamRunners];
      this._cold = undefined;
    } else {
      const cold: WebContextCold = [];
      cold[11] = [runtime, platform, streamRunners];
      this._cold = cold;
    }
  }

  protected _ensureCold(): WebContextCold {
    return (this._cold ??= []);
  }

  private _getMeta(): WebRuntimeMeta {
    const meta = this._cold?.[11] ?? cachedMeta;
    if (meta === undefined) {
      throw new Error('uninit');
    }
    return meta;
  }

  /**
   * Dispatch settled synchronously marker packed into `_resFlags` (`RES_SETTLED_SYNC`)
   * so steady-state instances pay zero extra Symbol own-property slot or constructor write.
   * @internal
   */
  get [DISPATCH_SETTLED_SYNC](): boolean | undefined {
    return (this._resFlags & RES_SETTLED_SYNC) !== 0 ? true : undefined;
  }

  set [DISPATCH_SETTLED_SYNC](value: boolean | undefined) {
    if (value) this._resFlags |= RES_SETTLED_SYNC;
    else this._resFlags &= ~RES_SETTLED_SYNC;
  }

  /** Readonly HTTP method (Web Standards Fetch `Request.method` semantics). */
  get method(): HttpMethod {
    return this._method;
  }

  /** Active runtime identifier. */
  get runtime(): Runtime {
    return this._getMeta()[0];
  }

  /** Deployment platform identifier when known (RFC-026). */
  get platform(): PlatformId | undefined {
    return this._getMeta()[1];
  }

  /** Cookie store capability (lazy backing slot until activated). */
  get cookies(): CookieCapability {
    return this._cold?.[4] ?? UNINITIALIZED_COOKIES;
  }

  set cookies(value: CookieCapability) {
    this._ensureCold()[4] = value;
  }

  get bodySource(): BodySource {
    const cold = this._ensureCold();
    const src = cold[0];
    if (src !== undefined) return src;
    if ((this._resFlags & RES_BODYLESS_METHOD) !== 0) {
      return (cold[0] = createEmptyBodySource());
    }
    const webSrc = new WebBodySource(this._req);
    if ((this._resFlags & RES_BODY_CONSUMED) !== 0) webSrc._markConsumed();
    cold[0] = webSrc;
    cold[3] = webSrc.contentLength ?? -1;
    return webSrc;
  }

  /**
   * Direct bounded `request.text()` fast path for `body-parser` JSON reads without
   * allocating `_cold` or `WebBodySource` on normal `Content-Length <= limit` requests.
   * @internal
   */
  _readTextFastWithin<T>(
    limit: number,
    transform: (text: string) => T | PromiseLike<T>,
    onReadError: (err: unknown) => never
  ): Promise<T> | undefined {
    const cold = this._cold;
    if (cold?.[0] !== undefined || (this._resFlags & RES_BODYLESS_METHOD) !== 0) {
      return undefined;
    }
    if ((this._resFlags & RES_BODY_CONSUMED) !== 0) {
      return Promise.reject(new BodyConsumedError()).then(undefined, onReadError);
    }
    const clRaw = this._req.headers.get('content-length');
    if (clRaw === null) return undefined;
    const cl = parseInt(clRaw, 10);
    if (Number.isNaN(cl) || cl < 0) return undefined;
    if (cl > limit) {
      return Promise.reject(new BodyTooLargeError(limit, cl)).then(undefined, onReadError);
    }
    this._resFlags |= RES_BODY_CONSUMED;
    return this._req.text().then(
      (text) => {
        if (exceedsUtf8Limit(text, limit)) {
          onReadError(new BodyTooLargeError(limit, utf8ByteLength(text)));
        }
        return transform(text);
      },
      onReadError
    );
  }

  get bodyLength(): number | undefined {
    if ((this._resFlags & RES_BODYLESS_METHOD) !== 0) return 0;
    const cold = this._ensureCold();
    if (cold[0] !== undefined) return cold[0].contentLength;
    if (cold[3] !== undefined) return cold[3] === -1 ? undefined : cold[3];
    const parsed = parseInt(this.get('content-length') ?? '', 10);
    const len = Number.isNaN(parsed) ? undefined : parsed;
    cold[3] = len ?? -1;
    return len;
  }

  /** Lazily materialized per-request shared state bag. */
  get state(): ContextState {
    const cold = this._ensureCold();
    return (cold[8] ??= {});
  }

  set state(value: ContextState) {
    this._ensureCold()[8] = value;
  }

  /** Untouched incoming request path prior to router folding. */
  get originalPath(): string {
    return this._cold?.[12] ?? this.path;
  }

  set originalPath(value: string) {
    this._ensureCold()[12] = value;
  }

  /** Raw request target (`path` + query string). */
  get url(): string {
    return getTargetUrl(this._req.url);
  }

  /** Parsed query bag, materialized from `this._req.url` on first read when `RES_HAS_QUERY` is set. */
  get query(): QueryParams {
    const cold = this._cold;
    if (cold?.[7] !== undefined) return cold[7];
    if ((this._resFlags & RES_HAS_QUERY) === 0) return EMPTY_QUERY;
    const raw = this._req.url;
    const q = raw.indexOf('?');
    if (q < 0) return EMPTY_QUERY;
    const hash = raw.indexOf('#', q + 1);
    const parsed = parseQueryRange(hash < 0 ? raw : raw.slice(0, hash), q + 1);
    (cold ?? this._ensureCold())[7] = parsed;
    return parsed;
  }

  /** Resolved client IP, memoized on first read. */
  get ip(): string {
    const cold = this._cold;
    if (cold?.[2] !== undefined) return cold[2];
    const src = this._ipSource as ClientAddress;
    const resolved = typeof src === 'string' ? src : src();
    return ((cold ?? this._ensureCold())[2] = resolved);
  }

  /** @internal */
  protected _getCachedIp(): string | undefined {
    return this._cold?.[2];
  }

  /** @internal */
  protected _setCachedIp(resolved: string): string {
    return (this._ensureCold()[2] = resolved);
  }

  /**
   * Set the next function for middleware chaining
   * @internal
   */
  setNext(fn: () => Promise<void>): void {
    this._next = fn;
  }

  // ===========================================================================
  // Response Methods (flat 200 JSON fast path + lazy OutgoingResponse)
  // ===========================================================================

  /** @internal */
  protected _getEagerJsonBody(): string | null {
    return null;
  }

  protected _replayFastHeaders(record: OutgoingResponse, bag: unknown): void {
    (bag as Headers).forEach((value, key) => {
      record.set(key, value);
    });
  }

  protected _ensureRecord(): OutgoingResponse {
    const cold = this._ensureCold();
    let record = cold[5];
    if (record !== undefined) return record;

    record = new OutgoingResponse();
    const fastHeaders = cold[13];
    if (fastHeaders !== undefined) {
      cold[13] = undefined;
      this._replayFastHeaders(record, fastHeaders);
    }
    const flags = this._resFlags;
    if ((flags & RES_COMMITTED) !== 0) {
      if ((flags & RES_EAGER_RESPONSE) !== 0) {
        record.status = this.status;
        record.setBody(this._getEagerJsonBody(), JSON_CONTENT_TYPE);
        this._resFlags &= ~RES_EAGER_RESPONSE;
      } else if ((flags & RES_FLUSHED) === 0) {
        record.status = this.status;
        record.setBody(
          typeof this._resBody === 'string' ? this._resBody : null,
          kindContentType(flags)
        );
      }
    }
    if ((flags & (RES_FLUSHING | RES_FLUSHED)) !== 0) {
      record.enterFlush();
      if ((flags & RES_FLUSHED) !== 0) record.finishFlush(true);
    }
    cold[5] = record;
    return record;
  }

  /** @internal */
  protected _applyStatusOrOptions(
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

  /** @internal */
  protected _tryCommitEagerJson(
    data: unknown,
    build: (payload: unknown, init: ResponseInit) => Response
  ): boolean {
    const cold = this._cold;
    const status = this.status;
    if (
      cold?.[5] !== undefined ||
      cold?.[13] !== undefined ||
      (this._resFlags & RES_FLUSHED) !== 0 ||
      status < 200 ||
      status === 204 ||
      status === 304 ||
      this._method === 'HEAD'
    ) {
      return false;
    }
    let res: Response;
    try {
      res = build(data, staticJsonInit(status));
    } catch {
      serializeJson(data);
      throw new TypeError('Response JSON serialization failed');
    }
    this._resBody = res;
    this._resFlags = (this._resFlags & ~RES_KIND_MASK) | RES_COMMITTED | RES_EAGER_RESPONSE;
    return true;
  }

  /** @internal */
  private _commitFastKind(body: string, kindFlag: number): boolean {
    if (this._cold?.[5] === undefined && (this._resFlags & RES_FLUSHED) === 0) {
      this._resBody = body;
      this._resFlags = (this._resFlags & ~(RES_KIND_MASK | RES_EAGER_RESPONSE)) | RES_COMMITTED | kindFlag;
      return true;
    }
    return false;
  }

  /** @internal */
  protected _commitJsonFast(data: unknown): void {
    const serialized = serializeJson(data);
    if (this._commitFastKind(serialized, RES_KIND_JSON)) return;
    const rec = this._ensureRecord();
    if (rec.committed) return;
    rec.status = this.status;
    rec.setBody(serialized, JSON_CONTENT_TYPE);
  }

  json(data: unknown, statusOrOptions?: number | ResponseOptions): void {
    if (this.responded) return;
    this._applyStatusOrOptions(statusOrOptions, 'json');
    this._commitJsonFast(data);
  }

  /** @internal Zero-copy passthrough for handler-returned Web `Response`. */
  _adoptWebResponse(response: Response): boolean {
    const cold = this._cold;
    if (
      this.responded ||
      cold?.[5] !== undefined ||
      cold?.[13] !== undefined ||
      (this._resFlags & RES_FLUSHED) !== 0
    ) {
      return false;
    }
    this.status = response.status;
    this._resBody = response;
    this._resFlags =
      (this._resFlags & ~RES_KIND_MASK) | RES_COMMITTED | RES_EAGER_RESPONSE | RES_ADOPTED_RESPONSE;
    return true;
  }

  /** @internal Commit pre-encoded default 404 body without object/stringify allocation. */
  _commitStaticNotFound(): void {
    if (this._commitFastKind(STATIC_JSON_404_BODY, RES_KIND_JSON)) return;
    writeJsonResponse(this._ensureRecord(), { error: 'Not Found' }, 404);
  }

  send(data: ResponseBody, statusOrOptions?: number | ResponseOptions): void {
    if (this.responded) return;
    this._applyStatusOrOptions(statusOrOptions, 'send');
    if (typeof data === 'string' && this._commitFastKind(data, RES_KIND_TEXT)) return;
    const stream = writeSendResponse(this._method, this._ensureRecord(), data, this.status);
    if (stream !== undefined) this._ensureCold()[6] = stream;
  }

  html(content: string, statusOrOptions?: number | ResponseOptions): void {
    if (this.responded) return;
    this._applyStatusOrOptions(statusOrOptions, 'html');
    if (this._commitFastKind(content, RES_KIND_HTML)) return;
    writeHtmlResponse(this._ensureRecord(), content, this.status);
  }

  redirect(url: string, status = 302): void {
    writeRedirectResponse(this._ensureRecord(), url, status);
  }

  // ===========================================================================
  // Response Streaming (see docs/RFC/request-data/003-stream.md)
  // ===========================================================================

  /** Raw platform request/response handles, built lazily and memoized. */
  get raw(): RawHttp<TRawReq, TRawRes> {
    const cold = this._ensureCold();
    return (cold[10] ??= { req: this._req, res: undefined }) as RawHttp<TRawReq, TRawRes>;
  }

  private _ensureAbort(): CombinedAbort {
    const cold = this._ensureCold();
    return (cold[9] ??= combineAbortSignal(this._req.signal));
  }

  /** Abort signal combining the request signal and timeout cancellation (F-08). */
  get signal(): AbortSignal {
    return this._ensureAbort().signal;
  }

  /**
   * Abort the in-flight request via `ctx.signal` (e.g. on timeout).
   * @internal
   */
  triggerTimeout(reason?: unknown): void {
    this._ensureAbort().abort(reason ?? new Error('Request timeout'));
  }

  /** @internal Wire a byte stream as the response body (drained by the runtime). */
  sendStream(source: ReadableStream<Uint8Array>): Promise<void> {
    const cold = this._ensureCold();
    const rec = this._ensureRecord();
    if (!rec.committed) {
      rec.status = this.status;
      cold[6] = source;
      rec.commit();
    }
    return Promise.resolve();
  }

  stream(run: StreamRun<TextStreamWriter>): Promise<void> {
    return this._getMeta()[2].runTextStream(this, run);
  }

  sse(run: StreamRun<SSEStreamWriter>): Promise<void> {
    return this._getMeta()[2].runSSEStream(this, run);
  }

  ndjson(run: StreamRun<NDJSONStreamWriter>): Promise<void> {
    return this._getMeta()[2].runNDJSONStream(this, run);
  }

  /** Incoming request headers, as a record — built on first read. */
  get headers(): IncomingHeaders {
    const cold = this._ensureCold();
    return (cold[1] ??= headersToRecord(this._req.headers));
  }

  // ===========================================================================
  // Header Helpers
  // ===========================================================================

  protected _setFastHeader(cold: unknown[], field: string, str: string): boolean {
    ((cold[13] ??= new Headers()) as Headers).set(field, str);
    return true;
  }

  set(field: string, value: string | number | string[]): void {
    const rec = this._cold?.[5];
    if (rec !== undefined) {
      rec.set(field, value);
      return;
    }
    assertHeaderSafe(field, value);
    if (typeof value === 'object' || specialHeaderMask(field) !== 0) {
      this._ensureRecord().set(field, value);
      return;
    }
    const str = typeof value === 'string' ? value : String(value);
    if (!this._setFastHeader(this._ensureCold(), field, str)) {
      this._ensureRecord().set(field, str);
    }
  }

  /** Read one incoming header directly unless the record was already materialized. */
  get(field: string): string | undefined {
    const record = this._cold?.[1];
    if (record === undefined) {
      const headers = this._req.headers;
      if (isHeaderField(field, 'set-cookie', 0x73)) {
        const getSetCookie = (headers as { getSetCookie?: () => string[] }).getSetCookie;
        if (typeof getSetCookie === 'function') return getSetCookie.call(headers)[0];
      }
      return headers.get(field) ?? undefined;
    }
    const value = record[field.toLowerCase()];
    return Array.isArray(value) ? value[0] : value;
  }

  // ===========================================================================
  // Request Body
  // ===========================================================================

  readBody<T = unknown>(): Promise<T> {
    const reader = (this as BodyReaderCarrier)[BODY_READER];
    if (reader === undefined) return Promise.resolve(this.body as T);
    return reader.read<T>();
  }

  // ===========================================================================
  // Middleware
  // ===========================================================================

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
    const rec = this._cold?.[5];
    return rec !== undefined ? rec.committed : (this._resFlags & RES_COMMITTED) !== 0;
  }

  /**
   * @internal
   */
  get [OUTGOING_RESPONSE](): OutgoingResponseHandle {
    return this._ensureRecord();
  }

  /** Mark the response as committed (for streaming scenarios). */
  markResponded(): void {
    this._ensureRecord().commit();
  }

  private _sealResponse(flags: number, built: Response): Response {
    this._resFlags = flags | RES_FLUSHED;
    this._resBody = built;
    return built;
  }

  /** Build the Web `Response` accumulated by the context. */
  getResponse(): Response {
    const flags = this._resFlags;
    if ((flags & RES_FLUSHED) !== 0 && typeof this._resBody !== 'string' && this._resBody !== null) {
      return this._resBody;
    }

    const cold = this._cold;
    if (
      cold?.[5] === undefined &&
      (flags & RES_COMMITTED) !== 0 &&
      this._method !== 'HEAD' &&
      !isBodylessResponse(this._method, this.status)
    ) {
      const status = this.status;
      const fastHeaders = cold?.[13] as Headers | undefined;
      if ((flags & RES_EAGER_RESPONSE) !== 0 && fastHeaders === undefined) {
        this._resFlags = flags | RES_FLUSHED;
        return this._resBody as Response;
      }
      if ((flags & RES_ADOPTED_RESPONSE) !== 0 && fastHeaders !== undefined) {
        const adopted = this._resBody as Response;
        const merged = new Headers(adopted.headers);
        fastHeaders.forEach((value, key) => {
          merged.set(key, value);
        });
        return this._sealResponse(flags, new Response(adopted.body, { status, headers: merged }));
      }
      const bodyStr =
        (flags & RES_EAGER_RESPONSE) !== 0 ? this._getEagerJsonBody() : (this._resBody as string | null);
      if (fastHeaders === undefined) {
        return this._sealResponse(
          flags,
          new Response(bodyStr, staticKindInit(status, (flags & RES_KIND_MASK) >>> RES_KIND_SHIFT))
        );
      }
      fastHeaders.set('content-type', kindContentType(flags));
      return this._sealResponse(flags, new Response(bodyStr, { status, headers: fastHeaders }));
    }

    const guaranteed = this._ensureRecord();
    const built = finishRecordResponse(this._method, this.status, guaranteed, cold?.[6]);
    if (guaranteed.flushed) this._resBody = built;
    return built;
  }
}
