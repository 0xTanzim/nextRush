import { HttpError, NextRushError } from '@nextrush/errors';
import {
  GET_RESPONSE_HEADER_KEY,
  OUTGOING_RESPONSE,
  REMOVE_RESPONSE_HEADER_KEY,
  SET_TRUSTED_HEADERS,
} from '@nextrush/http-codec/symbols';
import {
  DISPATCH_SETTLED_SYNC,
  INGRESS_TIME_KEY,
  RAW_ABORTED_KEY,
  RAW_SIGNAL_KEY,
  STREAM_OBSERVER_KEY,
  TELEMETRY_CARRIER_KEY,
  TIMED_OUT_KEY,
  TRY_SKIP_UNCOMPRESSED,
} from '@nextrush/stage-meta';
import { SNAPSHOT_RESPONSE_HEADERS_KEY } from './symbols';
import type {
  BaseStreamWriter,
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
  SSEStreamOptions,
  SSEStreamWriter,
  StreamOptions,
  StreamRun,
  TextStreamWriter,
} from '@nextrush/types';
import { combineAbortSignal, type CombinedAbort } from './request-signal';
import { getTargetUrl, parseTargetInto, TARGET_SLOT } from './request-target';
import { UNINITIALIZED_COOKIES } from './capabilities';
import {
  assertTextWithinUtf8Limit,
  BodyConsumedError,
  BodyTooLargeError,
  createEmptyBodySource,
  parseContentLength,
  readStreamBounded,
  resolveBodyLimit,
  WebBodySource,
} from './body-source';
import { decodeTextBytes } from './text-decoder';
import {
  commitRecordBody,
  finishRecordResponse,
  HTML_CONTENT_TYPE,
  JSON_CONTENT_TYPE,
  STATIC_JSON_404_BODY,
  staticKindInit,
  TEXT_CONTENT_TYPE,
  writeRedirectResponse,
  writeSendResponse,
} from './response-builder';
import { assertHeaderSafe, isBodylessResponse } from './header-guards';
import { isHeaderField, specialHeaderMask } from './outgoing-headers';
import { OutgoingResponse } from './outgoing-response';
import { serializeJson } from './serialize-json';
import { headersToRecord } from './headers';
import { applyStatusOrOptions, readContextBody } from './response-args';
export type ClientAddress = string | (() => string);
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
const RES_META_SHIFT = 11;
const RES_META_MASK = 7 << RES_META_SHIFT;
const RES_HAS_TELEMETRY = 1 << 14;
const RES_SKIP_RESPONSE_CACHE = 1 << 15;
const RES_TIMED_OUT = 1 << 16;
const RES_ROUTE_MISS_404 = 1 << 17;
const RES_TRUSTED_CL = 1 << 18;
const FAST_RESPONSE_CACHE = new Map<string, { status: number; kind: number; template: Response }>();
const FAST_RESPONSE_CACHE_CAP = 64;
let lastMissBody: string | undefined;
let lastMissStatus = 0;
let lastMissKind = 0;

function kindContentType(flags: number): string {
  const k = (flags & RES_KIND_MASK) >>> RES_KIND_SHIFT;
  return k === 2 ? TEXT_CONTENT_TYPE : k === 3 ? HTML_CONTENT_TYPE : JSON_CONTENT_TYPE;
}

/**
 * Shared empty params object built on {@link NULL_PROTO} to stay in fast-property mode.
 */
const EMPTY_PARAMS: RouteParams = Object.freeze(Object.create(NULL_PROTO)) as RouteParams;
let unsafeNativeTargetRequests: WeakMap<Request, string> | undefined;

export function markUnsafeNativeTargetRequest(request: Request, rawSegment: string): void {
  (unsafeNativeTargetRequests ??= new WeakMap()).set(request, rawSegment);
}

/**
 * O(1) fast path for uppercase `'GET'` and `'POST'`; normalizes all other methods.
 */
function normalizeMethod(raw: string): HttpMethod {
  return (raw === 'GET' ? 'GET' : raw === 'POST' ? 'POST' : raw.toUpperCase()) as HttpMethod;
}

/** Shared resolved promise for `next()` when no dispatch thunk is wired (HP-7). */
const RESOLVED_NEXT: Promise<void> = /* @__PURE__ */ Promise.resolve();

/** The `{ req, res }` shape every Web adapter's `ctx.raw` returns (`res` is always `undefined`). */
export type WebRawHttp = RawHttp<Request, undefined>;

/**
 * Streaming primitives wired once by each concrete Web context subclass.
 */
export interface WebStreamRunners {
  runTextStream: (
    ctx: FetchContext,
    run: StreamRun<TextStreamWriter>,
    options?: StreamOptions
  ) => Promise<void>;
  runSSEStream: (
    ctx: FetchContext,
    run: StreamRun<SSEStreamWriter>,
    options?: SSEStreamOptions
  ) => Promise<void>;
  runNDJSONStream: (
    ctx: FetchContext,
    run: StreamRun<NDJSONStreamWriter>,
    options?: StreamOptions
  ) => Promise<void>;
}

export type WebStreamRunnersOrLoader =
  | WebStreamRunners
  | (() => WebStreamRunners | Promise<WebStreamRunners>);

type WebRuntimeMeta = readonly [Runtime, PlatformId | undefined, WebStreamRunnersOrLoader];

let cachedMeta0: WebRuntimeMeta | undefined;
const extraMetaSlots: WebRuntimeMeta[] = [];

function matchMetaSlot(
  runtime: Runtime,
  platform: PlatformId | undefined,
  streamRunners: WebStreamRunnersOrLoader
): number {
  if (
    cachedMeta0?.[0] === runtime &&
    cachedMeta0[1] === platform &&
    cachedMeta0[2] === streamRunners
  ) {
    return 1;
  }
  if (cachedMeta0 === undefined) {
    cachedMeta0 = [runtime, platform, streamRunners];
    return 1;
  }
  for (let i = 0; i < extraMetaSlots.length; i++) {
    const m = extraMetaSlots[i]!;
    if (m[0] === runtime && m[1] === platform && m[2] === streamRunners) {
      return i + 2;
    }
  }
  if (extraMetaSlots.length < 6) {
    extraMetaSlots.push([runtime, platform, streamRunners]);
    return extraMetaSlots.length + 1;
  }
  return 0;
}

function initMetaSlow(
  runtime: Runtime,
  platform: PlatformId | undefined,
  streamRunners: WebStreamRunnersOrLoader
): WebContextCold {
  const cold = createWebContextCold();
  cold[11] = [runtime, platform, streamRunners];
  return cold;
}

function createWebContextCold(): WebContextCold {
  return [undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined,
    undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined,
    undefined, undefined, undefined];
}

type WebContextCold = [
  bodySource?: BodySource,
  inHeaders?: IncomingHeaders,
  cachedIp?: string,
  cachedUrl?: string,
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
  telCarrier?: unknown,
  telStreamObs?: unknown,
  telCtx?: unknown,
  ingressMs?: number,
  canonicalValuePath?: string,
  canonicalForPath?: string,
  guardCache?: unknown,
];

function rejectMapped<T>(err: Error, onReadError: (err: unknown) => never): Promise<T> {
  return Promise.reject(err).then(undefined, onReadError);
}

function copyHeadersToRecord(headers: Headers, record: OutgoingResponse): void {
  const getSetCookie = (headers as { getSetCookie?: () => string[] }).getSetCookie;
  const hasGetSetCookie = typeof getSetCookie === 'function';
  if (hasGetSetCookie) {
    for (const cookie of getSetCookie.call(headers)) {
      record.set('set-cookie', cookie);
    }
  }
  headers.forEach((value, key) => {
    if (hasGetSetCookie && isHeaderField(key, 'set-cookie', 0x73)) return;
    record.set(key, value);
  });
}

/**
 * Shared Context shell for every Fetch-API adapter (Bun, Deno, Edge).
 */
export abstract class WebContextBase<TRawReq = Request, TRawRes = undefined> implements FetchContext {
  declare protected _resFlags: number;
  declare protected readonly _req: Request;
  declare protected readonly _method: HttpMethod;
  declare readonly path: string;
  declare protected _resBody: string | Response | null;
  declare protected _cold: WebContextCold | undefined;
  declare status: number;
  declare protected _contentLength: number;
  declare params: RouteParams;
  declare protected _next: (() => Promise<void>) | null;
  declare body: unknown;
  declare protected readonly _ipSource: unknown;
  declare protected readonly _maxBodySize: number | undefined;
  /** @internal */
  declare _publishedCanonicalPath: string | undefined;

  protected constructor(
    request: Request,
    ip: unknown,
    runtime: Runtime,
    streamRunners: WebStreamRunnersOrLoader,
    platform?: PlatformId,
    maxBodySize?: number,
    knownMethod?: HttpMethod,
    knownPath?: string,
    trustedContentLength?: boolean
  ) {
    const url = request.url;
    const hasKnownTarget =
      knownMethod !== undefined &&
      knownPath !== undefined &&
      !url.includes('?') &&
      !url.includes('#');
    const method = hasKnownTarget ? knownMethod : normalizeMethod(request.method);
    const qStart = hasKnownTarget ? -1 : parseTargetInto(url);
    const isBodyless =
      method === 'GET' || method === 'HEAD' || method === 'OPTIONS' || method === 'TRACE';
    let flags = isBodyless ? RES_BODYLESS_METHOD : 0;
    let contentLength = isBodyless ? 0 : -2;
    if (!isBodyless && trustedContentLength === true) {
      const cl = parseContentLength(request.headers.get('content-length') ?? undefined);
      if (cl !== undefined) {
        flags |= RES_TRUSTED_CL;
        contentLength = cl;
      } else {
        contentLength = -1;
      }
    }
    if (qStart >= 0) flags |= RES_HAS_QUERY;
    const metaSlot = matchMetaSlot(runtime, platform, streamRunners);
    flags |= metaSlot << RES_META_SHIFT;
    if (runtime === 'bun') flags |= RES_SKIP_RESPONSE_CACHE; // capability-exempt: measured Bun Response.clone (782ns) costs more than construct (651ns), so the template cache is a pessimization there

    this._resFlags = flags;
    this._req = request;
    this._method = method;
    const unsafeSeg =
      !hasKnownTarget && unsafeNativeTargetRequests !== undefined
        ? unsafeNativeTargetRequests.get(request)
        : undefined;
    this.path = hasKnownTarget
      ? knownPath
      : unsafeSeg !== undefined
        ? `${TARGET_SLOT.path.endsWith('/') ? TARGET_SLOT.path : `${TARGET_SLOT.path}/`}${unsafeSeg}`
        : TARGET_SLOT.path;
    this._resBody = null;
    this._cold = metaSlot === 0 ? initMetaSlow(runtime, platform, streamRunners) : undefined;
    this.status = 200;
    this._contentLength = contentLength;
    this.params = EMPTY_PARAMS;
    this._next = null;
    this.body = undefined;
    this._ipSource = ip;
    this._maxBodySize = maxBodySize;
    this._publishedCanonicalPath = undefined;
  }

  /** @internal */
  get _routeMiss404(): boolean {
    return (this._resFlags & RES_ROUTE_MISS_404) !== 0;
  }

  set _routeMiss404(value: boolean) {
    if (value) this._resFlags |= RES_ROUTE_MISS_404;
    else this._resFlags &= ~RES_ROUTE_MISS_404;
  }

  /** @internal */
  get _canonicalValuePath(): string | undefined {
    return this._cold?.[18];
  }

  set _canonicalValuePath(value: string | undefined) {
    if (value !== undefined) this._ensureCold()[18] = value;
    else if (this._cold !== undefined) this._cold[18] = undefined;
  }

  /** @internal */
  get _canonicalForPath(): string | undefined {
    return this._cold?.[19];
  }

  set _canonicalForPath(value: string | undefined) {
    if (value !== undefined) this._ensureCold()[19] = value;
    else if (this._cold !== undefined) this._cold[19] = undefined;
  }

  /** @internal */
  get _guardCache(): unknown {
    return this._cold?.[20];
  }

  set _guardCache(value: unknown) {
    if (value !== undefined) this._ensureCold()[20] = value;
    else if (this._cold !== undefined) this._cold[20] = undefined;
  }

  protected _ensureCold(): WebContextCold {
    return (this._cold ??= createWebContextCold());
  }

  private _getMeta(): WebRuntimeMeta {
    const slot = (this._resFlags & RES_META_MASK) >>> RES_META_SHIFT;
    const meta =
      slot === 1
        ? cachedMeta0
        : slot > 1
          ? extraMetaSlots[slot - 2]
          : this._cold?.[11];
    if (meta === undefined) {
      throw new NextRushError('uninit', { code: 'WEB_CONTEXT_UNINITIALIZED', status: 500 });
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

  /** @internal */
  get _telActive(): boolean {
    return (this._resFlags & RES_HAS_TELEMETRY) !== 0;
  }

  get [TELEMETRY_CARRIER_KEY](): unknown {
    return (this._resFlags & RES_HAS_TELEMETRY) !== 0 ? this._cold?.[14] : undefined;
  }

  set [TELEMETRY_CARRIER_KEY](value: unknown) {
    this._resFlags |= RES_HAS_TELEMETRY;
    this._ensureCold()[14] = value;
  }

  get [STREAM_OBSERVER_KEY](): unknown {
    return (this._resFlags & RES_HAS_TELEMETRY) !== 0 ? this._cold?.[15] : undefined;
  }

  set [STREAM_OBSERVER_KEY](value: unknown) {
    this._resFlags |= RES_HAS_TELEMETRY;
    this._ensureCold()[15] = value;
  }

  get [INGRESS_TIME_KEY](): number | undefined {
    if ((this._resFlags & RES_HAS_TELEMETRY) === 0) return undefined;
    const ms = this._cold?.[17];
    return ms !== undefined && ms >= 0 ? ms : undefined;
  }

  set [INGRESS_TIME_KEY](value: number | undefined) {
    this._resFlags |= RES_HAS_TELEMETRY;
    this._ensureCold()[17] = value;
  }

  /** @internal */
  isAbortedWithoutAlloc(): boolean {
    return this._cold?.[9]?.signal.aborted ?? this._req.signal.aborted;
  }

  /** @internal */
  get [RAW_ABORTED_KEY](): boolean {
    return this.isAbortedWithoutAlloc();
  }

  /** @internal */
  get [RAW_SIGNAL_KEY](): AbortSignal | undefined {
    return this._cold?.[9]?.signal ?? this._req.signal;
  }

  /** @internal */
  get [TIMED_OUT_KEY](): boolean {
    return (this._resFlags & RES_TIMED_OUT) !== 0;
  }

  _peekState(): ContextState | undefined {
    return this._cold?.[8];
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
    const maxBodySize = this._maxBodySize;
    const trustedCl = (this._resFlags & RES_TRUSTED_CL) !== 0 ? this._contentLength : undefined;
    const webSrc =
      maxBodySize === undefined
        ? new WebBodySource(this._req, undefined, trustedCl)
        : new WebBodySource(this._req, { limit: maxBodySize, hardLimit: maxBodySize }, trustedCl);
    if ((this._resFlags & RES_BODY_CONSUMED) !== 0) webSrc._markConsumed();
    cold[0] = webSrc;
    this._contentLength = webSrc.contentLength ?? -1;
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
    if ((this._resFlags & RES_BODY_CONSUMED) !== 0 || this._req.bodyUsed) {
      this._resFlags |= RES_BODY_CONSUMED;
      return rejectMapped(new BodyConsumedError(), onReadError);
    }
    const maxBodySize = this._maxBodySize;
    const effectiveLimit = resolveBodyLimit(maxBodySize, limit);
    const cl = this.bodyLength;
    if (cl === undefined) return undefined;
    if (cl > effectiveLimit) return rejectMapped(new BodyTooLargeError(effectiveLimit, cl), onReadError);
    this._resFlags |= RES_BODY_CONSUMED;
    if ((this._resFlags & RES_TRUSTED_CL) !== 0) {
      return this._req.text().then(transform, onReadError);
    }
    const body = this._req.body;
    if (body !== null && typeof body.getReader === 'function') {
      return readStreamBounded(body, effectiveLimit).then(
        (bytes) => transform(decodeTextBytes(bytes, 'utf-8')),
        onReadError
      );
    }
    return this._req.text().then(
      (text) => {
        assertTextWithinUtf8Limit(text, effectiveLimit, onReadError);
        return transform(text);
      },
      onReadError
    );
  }

  get bodyLength(): number | undefined {
    const cached = this._contentLength;
    if (cached >= -1) return cached === -1 ? undefined : cached;
    const record = this._cold?.[1];
    let raw: string | undefined;
    if (record === undefined) {
      raw = this._req.headers.get('content-length') ?? undefined;
    } else {
      const value = record['content-length'];
      raw = Array.isArray(value) ? (value.length === 1 ? value[0] : undefined) : value;
    }
    const len = parseContentLength(raw) ?? -1;
    this._contentLength = len;
    return len === -1 ? undefined : len;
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

  /** Raw request target (`path` + query string), memoized per context. */
  get url(): string {
    const cached = this._cold?.[3];
    if (cached !== undefined) return cached;
    return (this._ensureCold()[3] = getTargetUrl(this._req.url));
  }

  /** Parsed query bag, materialized from `this._req.url` on first read when `RES_HAS_QUERY` is set. */
  get query(): QueryParams {
    const cached = this._cold?.[7];
    if (cached !== undefined) return cached;
    if ((this._resFlags & RES_HAS_QUERY) === 0) return EMPTY_QUERY;
    const raw = this._req.url;
    const q = raw.indexOf('?');
    if (q < 0) return EMPTY_QUERY;
    const hash = raw.indexOf('#', q + 1);
    return (this._ensureCold()[7] = parseQueryRange(
      hash < 0 ? raw : raw.slice(0, hash),
      q + 1
    ));
  }

  set query(value: QueryParams) {
    this._ensureCold()[7] = value;
  }

  /** Resolved client IP, memoized on first read. */
  get ip(): string {
    const cached = this._cold?.[2];
    if (cached !== undefined) return cached;
    const src = this._ipSource as ClientAddress;
    return this._setCachedIp(typeof src === 'string' ? src : src());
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
    if (fastHeaders !== undefined) cold[13] = undefined;
    const flags = this._resFlags;
    if ((flags & RES_ADOPTED_RESPONSE) !== 0) {
      const adopted = this._resBody as Response;
      record.status = this.status;
      copyHeadersToRecord(adopted.headers, record);
      if (fastHeaders !== undefined) this._replayFastHeaders(record, fastHeaders);
      record.setBody(null);
      this._resFlags &= ~RES_EAGER_RESPONSE;
    } else {
      if (fastHeaders !== undefined) this._replayFastHeaders(record, fastHeaders);
      if (
        (flags & RES_COMMITTED) !== 0 &&
        ((flags & RES_FLUSHED) === 0 || (flags & RES_EAGER_RESPONSE) !== 0)
      ) {
        const eager = (flags & RES_EAGER_RESPONSE) !== 0;
        record.status = this.status;
        record.setBody(
          eager
            ? this._getEagerJsonBody()
            : typeof this._resBody === 'string'
              ? this._resBody
              : null,
          eager ? JSON_CONTENT_TYPE : kindContentType(flags)
        );
        if (eager) this._resFlags &= ~RES_EAGER_RESPONSE;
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
  ): boolean {
    return applyStatusOrOptions(this, statusOrOptions, method);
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
      res = build(data, staticKindInit(status, 0));
    } catch {
      serializeJson(data);
      // ax-allow: web-spec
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
    commitRecordBody(this._ensureRecord(), serialized, JSON_CONTENT_TYPE, this.status);
  }

  json(data: unknown, statusOrOptions?: number | ResponseOptions): void {
    if (!this._applyStatusOrOptions(statusOrOptions, 'json')) return;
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
    commitRecordBody(this._ensureRecord(), STATIC_JSON_404_BODY, JSON_CONTENT_TYPE, 404);
  }

  send(data: ResponseBody, statusOrOptions?: number | ResponseOptions): void {
    if (!this._applyStatusOrOptions(statusOrOptions, 'send')) return;
    if (typeof data === 'string' && this._commitFastKind(data, RES_KIND_TEXT)) return;
    const stream = writeSendResponse(this._method, this._ensureRecord(), data, this.status);
    if (stream !== undefined) this._ensureCold()[6] = stream;
  }

  html(content: string, statusOrOptions?: number | ResponseOptions): void {
    if (!this._applyStatusOrOptions(statusOrOptions, 'html')) return;
    if (this._commitFastKind(content, RES_KIND_HTML)) return;
    commitRecordBody(this._ensureRecord(), content, HTML_CONTENT_TYPE, this.status);
  }

  redirect(url: string, status = 302): void {
    writeRedirectResponse(this._ensureRecord(), url, status);
  }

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
    this._resFlags |= RES_TIMED_OUT;
    this._ensureAbort().abort(reason ?? new Error('Request timeout'));
  }

  /** @internal Wire a byte stream as the response body (drained by the runtime). */
  sendStream(source: ReadableStream<Uint8Array>): Promise<void> {
    const cold = this._ensureCold();
    const rec = this._ensureRecord();
    if (!rec.committed) {
      rec.status = this.status;
      if (isBodylessResponse(this._method, this.status)) {
        void source.cancel().catch((): undefined => undefined);
      } else {
        cold[6] = source;
      }
      rec.commit();
    }
    return Promise.resolve();
  }

  private _stream<W extends BaseStreamWriter>(
    key: keyof WebStreamRunners,
    run: StreamRun<W>,
    options?: StreamOptions
  ): Promise<void> {
    const r = this._getMeta()[2];
    const resolved = typeof r === 'function' ? r() : r;
    if (typeof (resolved as Promise<WebStreamRunners>).then !== 'function') {
      const fn = (resolved as WebStreamRunners)[key] as unknown as (
        c: FetchContext,
        r: StreamRun<W>,
        o?: StreamOptions
      ) => Promise<void>;
      return options === undefined ? fn(this, run) : fn(this, run, options);
    }
    return (resolved as Promise<WebStreamRunners>).then((m) => {
      const fn = m[key] as unknown as (
        c: FetchContext,
        r: StreamRun<W>,
        o?: StreamOptions
      ) => Promise<void>;
      return options === undefined ? fn(this, run) : fn(this, run, options);
    });
  }

  stream(run: StreamRun<TextStreamWriter>, options?: StreamOptions): Promise<void> {
    return this._stream('runTextStream', run, options);
  }

  sse(run: StreamRun<SSEStreamWriter>, options?: SSEStreamOptions): Promise<void> {
    return this._stream('runSSEStream', run, options);
  }

  ndjson(run: StreamRun<NDJSONStreamWriter>, options?: StreamOptions): Promise<void> {
    return this._stream('runNDJSONStream', run, options);
  }

  /** Incoming request headers, as a record — built on first read. */
  get headers(): IncomingHeaders {
    const cold = this._ensureCold();
    return (cold[1] ??= headersToRecord(this._req.headers));
  }

  set headers(value: IncomingHeaders) {
    this._ensureCold()[1] = value;
  }

  [SET_TRUSTED_HEADERS](
    names: readonly string[],
    values: readonly string[],
    mask = -1,
    tpl?: unknown
  ): void {
    const existing = this._cold;
    const rec = existing?.[5];
    if (rec !== undefined) {
      for (let i = 0; i < names.length; i++) rec.set(names[i]!, values[i]!);
      return;
    }
    this._setFastBatch(existing ?? this._ensureCold(), names, values, mask, tpl);
  }

  protected _setFastBatch(
    cold: unknown[],
    names: readonly string[],
    values: readonly string[],
    _mask: number,
    tpl?: unknown
  ): void {
    if (tpl instanceof Headers) {
      const prev = cold[13] as Headers | undefined;
      if (prev === undefined) {
        cold[13] = new Headers(tpl);
        return;
      }
      const cloned = new Headers(tpl);
      prev.forEach((v, k) => {
        if (!cloned.has(k)) cloned.set(k, v);
      });
      cold[13] = cloned;
      return;
    }
    for (let i = 0; i < names.length; i++) this._setFastHeader(cold, names[i]!, values[i]!);
  }

  protected _setFastHeader(cold: unknown[], field: string, str: string): void {
    ((cold[13] ??= new Headers()) as Headers).set(field, str);
  }

  set(field: string, value: string | number | string[]): void {
    const cold = this._cold;
    if (cold?.[5] !== undefined || typeof value !== 'string' || specialHeaderMask(field) !== 0) {
      this._ensureRecord().set(field, value);
      return;
    }
    assertHeaderSafe(field, value);
    this._setFastHeader(cold ?? this._ensureCold(), field, value);
  }

  [GET_RESPONSE_HEADER_KEY](field: string): string | undefined {
    const cold = this._cold;
    if (cold?.[5] !== undefined) {
      return cold[5].getHeader(field);
    }
    const fast = cold?.[13] as Headers | undefined;
    return fast?.get(field) ?? undefined;
  }

  [REMOVE_RESPONSE_HEADER_KEY](field: string): void {
    const cold = this._cold;
    if (cold?.[5] !== undefined) {
      cold[5].removeHeader(field);
    }
    const fast = cold?.[13] as Headers | undefined;
    fast?.delete(field);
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

  [SNAPSHOT_RESPONSE_HEADERS_KEY](): Record<string, string> {
    const out = Object.create(null) as Record<string, string>;
    const cold = this._cold;
    if (cold !== undefined) {
      const rec = cold[5];
      if (rec !== undefined) {
        if (typeof rec.contentType === 'string' && rec.contentType.length > 0) {
          out['content-type'] = rec.contentType;
        }
        for (const [k, v] of rec.extraHeaders()) {
          out[k.toLowerCase()] = Array.isArray(v) ? v.join(', ') : v;
        }
        return out;
      }
      const fastHeaders = cold[13];
      if (fastHeaders instanceof Headers) {
        fastHeaders.forEach((v, k) => {
          out[k.toLowerCase()] = v;
        });
        return out;
      }
    }
    return out;
  }

  readBody<T = unknown>(): Promise<T> {
    return readContextBody<T>(this);
  }

  next(): Promise<void> {
    return this._next ? this._next() : RESOLVED_NEXT;
  }

  throw(status: number, message?: string): never {
    throw new HttpError(status, message);
  }

  assert(condition: unknown, status: number, message?: string): asserts condition {
    if (!condition) this.throw(status, message);
  }

  /** Whether a response has been committed. */
  get responded(): boolean {
    const rec = this._cold?.[5];
    return rec !== undefined ? rec.committed : (this._resFlags & RES_COMMITTED) !== 0;
  }

  /** @internal */
  [TRY_SKIP_UNCOMPRESSED](threshold: number): boolean {
    return (
      this._cold?.[5] === undefined &&
      (this._resFlags & RES_COMMITTED) !== 0 &&
      typeof this._resBody === 'string' &&
      this._resBody.length * 3 < threshold
    );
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

  protected _mergeFastHeaders(merged: Headers, fastHeaders: unknown): void {
    const h = fastHeaders as Headers;
    const cookies = typeof h.getSetCookie === 'function' ? h.getSetCookie() : undefined;
    if (cookies !== undefined && cookies.length > 0) {
      for (const cookie of cookies) merged.append('set-cookie', cookie);
    }
    h.forEach((value, key) => {
      if (key.toLowerCase() === 'set-cookie') {
        if (cookies === undefined) merged.append(key, value);
        return;
      }
      merged.set(key, value);
    });
  }

  protected _buildFastResponse(
    bodyStr: string | null,
    status: number,
    contentType: string,
    fastHeaders: unknown
  ): Response {
    const h = fastHeaders as Headers;
    h.set('content-type', contentType);
    return new Response(bodyStr, { status, headers: h });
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
      !isBodylessResponse(this._method, this.status)
    ) {
      const status = this.status;
      const fastHeaders = cold?.[13];
      if ((flags & RES_EAGER_RESPONSE) !== 0 && fastHeaders === undefined) {
        return this._sealResponse(flags, this._resBody as Response);
      }
      if ((flags & RES_ADOPTED_RESPONSE) !== 0 && fastHeaders !== undefined) {
        const adopted = this._resBody as Response;
        const merged = new Headers(adopted.headers);
        this._mergeFastHeaders(merged, fastHeaders);
        return this._sealResponse(flags, new Response(adopted.body, { status, headers: merged }));
      }
      const bodyStr =
        (flags & RES_EAGER_RESPONSE) !== 0 ? this._getEagerJsonBody() : (this._resBody as string | null);
      if (fastHeaders === undefined) {
        const kind = (flags & RES_KIND_MASK) >>> RES_KIND_SHIFT;
        if ((flags & RES_SKIP_RESPONSE_CACHE) === 0 && kind === 1 && cold?.[6] === undefined && typeof bodyStr === 'string' && bodyStr.length <= 4096) {
          const hit = FAST_RESPONSE_CACHE.get(bodyStr);
          if (hit?.status === status && hit.kind === kind) {
            try {
              return this._sealResponse(flags, hit.template.clone());
            } catch {
              FAST_RESPONSE_CACHE.delete(bodyStr);
              return this._sealResponse(
                flags,
                new Response(bodyStr, staticKindInit(status, kind))
              );
            }
          }
          const built = new Response(bodyStr, staticKindInit(status, kind));
          if (bodyStr === lastMissBody && status === lastMissStatus && kind === lastMissKind) {
            try {
              const first = built.clone();
              if (FAST_RESPONSE_CACHE.size >= FAST_RESPONSE_CACHE_CAP) {
                const oldest = FAST_RESPONSE_CACHE.keys().next().value;
                if (oldest !== undefined) FAST_RESPONSE_CACHE.delete(oldest);
              }
              FAST_RESPONSE_CACHE.set(bodyStr, { status, kind, template: built });
              return this._sealResponse(flags, first);
            } catch {
              return this._sealResponse(flags, built);
            }
          }
          lastMissBody = bodyStr;
          lastMissStatus = status;
          lastMissKind = kind;
          return this._sealResponse(flags, built);
        }
        return this._sealResponse(flags, new Response(bodyStr, staticKindInit(status, kind)));
      }
      return this._sealResponse(
        flags,
        this._buildFastResponse(bodyStr, status, kindContentType(flags), fastHeaders)
      );
    }

    const guaranteed = this._ensureRecord();
    if ((this._resFlags & RES_ADOPTED_RESPONSE) !== 0 && guaranteed.body === null) {
      const adopted = this._resBody as Response;
      const status = this.status;
      const headers = new Headers();
      for (const [name, value] of guaranteed.extraHeaders()) headers.append(name, value);
      if (guaranteed.contentType !== undefined) headers.set('content-type', guaranteed.contentType);
      const suppressBody = isBodylessResponse(this._method, status);
      if (suppressBody) {
        void adopted.body?.cancel().catch((): undefined => undefined);
      }
      const response = new Response(suppressBody ? null : adopted.body, {
        status,
        headers,
      });
      return this._sealResponse(this._resFlags, response);
    }
    const built = finishRecordResponse(this._method, this.status, guaranteed, cold?.[6]);
    if (guaranteed.flushed) this._resBody = built;
    return built;
  }
}
