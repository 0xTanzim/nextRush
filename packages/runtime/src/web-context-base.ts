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
import { parseTargetInto, TARGET_SLOT } from './request-target';
import { UNINITIALIZED_COOKIES } from './capabilities';
import { createEmptyBodySource, WebBodySource } from './body-source';
import {
  finishRecordResponse,
  JSON_CONTENT_TYPE,
  STATIC_JSON_200_INIT,
  writeHtmlResponse,
  writeJsonResponse,
  writeRedirectResponse,
  writeSendResponse,
} from './response-builder';
import { sameHeaderName } from './outgoing-headers';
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
// [0:cachedIp, 1:inHeaders, 2:bodySource, 3:bodyLength, 4:cookies, 5:record, 6:resStream, 7:query, 8:state, 9:abort, 10:raw, 11:metaOverride]
type WebContextCold = [
  cachedIp?: string,
  inHeaders?: IncomingHeaders,
  bodySource?: BodySource,
  bodyLength?: number,
  cookies?: CookieCapability,
  record?: OutgoingResponse,
  resStream?: ReadableStream<Uint8Array>,
  query?: QueryParams,
  state?: ContextState,
  abort?: CombinedAbort,
  raw?: WebRawHttp,
  metaOverride?: WebRuntimeMeta,
];

/**
 * Shared Context shell for every Fetch-API adapter (Bun, Deno, Edge).
 */
export abstract class WebContextBase implements FetchContext {
  // Hot fields packed into Cache Line 0 (`declare` avoids per-instance class-field tax).
  // WHY: Removing _meta and [DISPATCH_SETTLED_SYNC] slots keeps hot fields <= 13-14 V8/JSC slots
  // inside L1D Cache Line 0 (64B) while preserving identical observable behavior.
  declare private readonly _method: HttpMethod;
  declare readonly path: string;
  declare readonly originalPath: string;
  declare readonly url: string;
  declare params: RouteParams;
  declare status: number;
  declare body: unknown;
  declare private _resFlags: number;
  declare private _next: (() => Promise<void>) | null;
  declare protected readonly _req: Request;
  declare private readonly _ipSource: ClientAddress;
  declare private readonly _qStart: number;
  declare private _resBody: string | null;
  declare private _resBuilt: Response | undefined;
  declare private _cold: WebContextCold | undefined;

  protected constructor(
    request: Request,
    ip: ClientAddress,
    runtime: Runtime,
    streamRunners: WebStreamRunners,
    platform?: PlatformId
  ) {
    const method = normalizeMethod(request.method);
    const qStart = parseTargetInto(request.url);

    this._method = method;
    this.path = TARGET_SLOT.path;
    this.originalPath = TARGET_SLOT.path;
    this.url = TARGET_SLOT.url;
    this.params = EMPTY_PARAMS;
    this.status = 200;
    this.body = undefined;
    // WHY: Inline 4-method check avoids Set.prototype.has() hash lookup on POST/PUT/PATCH/DELETE.
    this._resFlags =
      method === 'GET' || method === 'HEAD' || method === 'OPTIONS' || method === 'TRACE'
        ? RES_BODYLESS_METHOD
        : 0;
    this._next = null;
    this._req = request;
    this._ipSource = ip;
    this._qStart = qStart;
    this._resBody = null;
    this._resBuilt = undefined;
    if (cachedMeta === undefined) {
      cachedMeta = [runtime, platform, streamRunners];
      this._cold = undefined;
    } else if (
      cachedMeta[0] === runtime &&
      cachedMeta[1] === platform &&
      cachedMeta[2] === streamRunners
    ) {
      this._cold = undefined;
    } else {
      this._cold = [
        undefined,
        undefined,
        undefined,
        undefined,
        undefined,
        undefined,
        undefined,
        undefined,
        undefined,
        undefined,
        undefined,
        [runtime, platform, streamRunners],
      ];
    }
  }

  private _ensureCold(): WebContextCold {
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
    let src = cold[2];
    if (src !== undefined) return src;
    if ((this._resFlags & RES_BODYLESS_METHOD) !== 0) {
      return (cold[2] = createEmptyBodySource());
    }
    src = new WebBodySource(this._req);
    cold[2] = src;
    cold[3] = src.contentLength ?? -1;
    return src;
  }

  get bodyLength(): number | undefined {
    if ((this._resFlags & RES_BODYLESS_METHOD) !== 0) return 0;
    const cold = this._ensureCold();
    if (cold[2] !== undefined) return cold[2].contentLength;
    if (cold[3] !== undefined) return cold[3] === -1 ? undefined : cold[3];
    const parsed = parseInt(this._req.headers.get('content-length') ?? '', 10);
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

  /** Parsed query bag, materialized from Smi `_qStart` offset on first read. */
  get query(): QueryParams {
    const cold = this._cold;
    if (cold?.[7] !== undefined) return cold[7];
    if (this._qStart < 0) return EMPTY_QUERY;
    const parsed = parseQueryRange(this.url, this._qStart + 1);
    (cold ?? this._ensureCold())[7] = parsed;
    return parsed;
  }

  /** Resolved client IP, memoized on first read. */
  get ip(): string {
    const cold = this._cold;
    if (cold?.[0] !== undefined) return cold[0];
    const resolved = typeof this._ipSource === 'string' ? this._ipSource : this._ipSource();
    return ((cold ?? this._ensureCold())[0] = resolved);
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

  private _ensureRecord(): OutgoingResponse {
    const cold = this._ensureCold();
    let record = cold[5];
    if (record !== undefined) return record;

    record = new OutgoingResponse();
    if ((this._resFlags & RES_COMMITTED) !== 0) {
      record.status = 200;
      record.setBody(this._resBody, JSON_CONTENT_TYPE);
    }
    if ((this._resFlags & RES_FLUSHED) !== 0) {
      record.enterFlush();
      record.finishFlush(true);
    }
    cold[5] = record;
    return record;
  }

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
    if (
      this._cold?.[5] === undefined &&
      this.status === 200 &&
      (this._resFlags & RES_FLUSHED) === 0
    ) {
      this._resBody = serializeJson(data);
      this._resFlags |= RES_COMMITTED;
      return;
    }
    writeJsonResponse(this._ensureRecord(), data, this.status);
  }

  send(data: ResponseBody, statusOrOptions?: number | ResponseOptions): void {
    if (this.responded) return;
    this._applyStatusOrOptions(statusOrOptions, 'send');
    const stream = writeSendResponse(this._method, this._ensureRecord(), data, this.status);
    if (stream !== undefined) this._ensureCold()[6] = stream;
  }

  html(content: string, statusOrOptions?: number | ResponseOptions): void {
    if (this.responded) return;
    this._applyStatusOrOptions(statusOrOptions, 'html');
    writeHtmlResponse(this._ensureRecord(), content, this.status);
  }

  redirect(url: string, status = 302): void {
    writeRedirectResponse(this._ensureRecord(), url, status);
  }

  // ===========================================================================
  // Response Streaming (see docs/RFC/request-data/003-stream.md)
  // ===========================================================================

  /** Raw platform request/response handles, built lazily and memoized. */
  get raw(): WebRawHttp {
    const cold = this._ensureCold();
    return (cold[10] ??= { req: this._req, res: undefined });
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

  set(field: string, value: string | number | string[]): void {
    this._ensureRecord().set(field, value);
  }

  /** Read one incoming header directly unless the record was already materialized. */
  get(field: string): string | undefined {
    const record = this._cold?.[1];
    if (record === undefined) {
      const headers = this._req.headers;
      if (
        field.length === 10 &&
        (field.charCodeAt(0) | 0x20) === 0x73 &&
        sameHeaderName(field, 'set-cookie')
      ) {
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

  /** Build the Web `Response` accumulated by the context. */
  getResponse(): Response {
    if (this._resBuilt !== undefined) return this._resBuilt;

    const cold = this._cold;
    const rec = cold?.[5];
    const ct = this.status === 200 && this._method !== 'HEAD';
    if (rec === undefined && (this._resFlags & RES_COMMITTED) !== 0 && ct) {
      this._resFlags |= RES_FLUSHED;
      return (this._resBuilt = new Response(this._resBody, STATIC_JSON_200_INIT));
    }

    const guaranteed = this._ensureRecord();
    const built = finishRecordResponse(this._method, this.status, guaranteed, cold?.[6]);
    if (guaranteed.flushed) this._resBuilt = built;
    return built;
  }
}
