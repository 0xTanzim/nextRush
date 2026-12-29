import { HttpError, toError } from '@nextrush/errors';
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
  STREAM_SINK_KEY,
  TELEMETRY_CARRIER_KEY,
  TIMED_OUT_KEY,
  TRY_SKIP_UNCOMPRESSED,
} from '@nextrush/stage-meta';
import type {
  BodySource,
  ContextState,
  CookieCapability,
  FetchContext,
  HttpMethod,
  IncomingHeaders,
  OutgoingResponseHandle,
  PlatformId,
  QueryParams,
  RawHttp,
  ResponseBody,
  ResponseOptions,
  RouteParams,
  Runtime,
} from '@nextrush/types';
import {
  assertTextWithinUtf8Limit,
  BodyConsumedError,
  BodyTooLargeError,
  createEmptyBodySource,
  parseContentLength,
  readStreamBounded,
  resolveBodyLimit,
} from './body-transport';
import { UNINITIALIZED_COOKIES } from './capabilities';
import { headersToRecord } from './headers';
import { NULL_PROTO } from './null-proto';
import { EMPTY_QUERY, parseQueryRange } from './query';
import { combineAbortSignal, type CombinedAbort } from './request-signal';
import { getTargetUrl, parseTargetInto, TARGET_SLOT } from './request-target';
import {
  applyStatusOrOptions,
  commitRecordBody,
  HTML_CONTENT_TYPE,
  isBodylessResponse,
  isHeaderField,
  JSON_CONTENT_TYPE,
  readContextBody,
  ResponseState,
  STATIC_JSON_404_BODY,
  TEXT_CONTENT_TYPE,
  writeRedirectResponse,
  writeSendResponse,
} from './response-state';
import { serializeJson } from './serialize-json';
import { SNAPSHOT_RESPONSE_HEADERS_KEY } from './symbols';
import { decodeTextBytes } from './text-decoder';
import { WebBodyTransport } from './web-body-transport';
import { finishRecordResponse, staticKindInit } from './web-response';

export type ClientAddress = string | (() => string);

const RES_BODYLESS_METHOD = 1 << 0;
const RES_SETTLED_SYNC = 1 << 1;
const RES_HAS_QUERY = 1 << 2;
const RES_BODY_CONSUMED = 1 << 3;
const RES_HAS_TELEMETRY = 1 << 4;
const RES_SKIP_RESPONSE_CACHE = 1 << 5;
const RES_TIMED_OUT = 1 << 6;
const RES_ROUTE_MISS_404 = 1 << 7;
const RES_TRUSTED_CL = 1 << 8;
const RES_ADOPTED_HEADERS_COPIED = 1 << 9;
const RES_LAZY_TRUSTED_CL = 1 << 10;
const RES_CACHE_HIT = 1 << 11;
const RES_CACHE_PROBED = 1 << 12;

const decodeUtf8 = (bytes: Uint8Array): string => decodeTextBytes(bytes, 'utf-8');

const FAST_RESPONSE_CACHE = new Map<string, { status: number; template: Response }>();
const FAST_RESPONSE_CACHE_CAP = 64;
let lastMissBody: string | undefined;
let lastMissStatus = 0;

const EMPTY_PARAMS: RouteParams = Object.freeze(Object.create(NULL_PROTO)) as RouteParams;
let unsafeNativeTargetRequests: WeakMap<Request, string> | undefined;

export function markUnsafeNativeTargetRequest(request: Request, rawSegment: string): void {
  (unsafeNativeTargetRequests ??= new WeakMap()).set(request, rawSegment);
}

function normalizeMethod(raw: string): HttpMethod {
  return (raw === 'GET' ? 'GET' : raw === 'POST' ? 'POST' : raw.toUpperCase()) as HttpMethod;
}

const RESOLVED_NEXT: Promise<void> = /* @__PURE__ */ Promise.resolve();

export type WebRawHttp = RawHttp<Request, undefined>;

function createWebContextCold(): WebContextCold {
  return [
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
    undefined,
    undefined,
    undefined,
    undefined,
    undefined,
    undefined,
    undefined,
  ];
}

type WebContextCold = [
  bodySource?: BodySource,
  inHeaders?: IncomingHeaders,
  cachedIp?: string,
  cachedUrl?: string,
  cookies?: CookieCapability,
  resStream?: ReadableStream<Uint8Array>,
  query?: QueryParams,
  state?: ContextState,
  abort?: CombinedAbort,
  raw?: RawHttp,
  originalPathOverride?: string,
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

function copyHeadersToState(headers: Headers, state: ResponseState): void {
  const getSetCookie = (headers as { getSetCookie?: () => string[] }).getSetCookie;
  const hasGetSetCookie = typeof getSetCookie === 'function';
  if (hasGetSetCookie) {
    for (const cookie of getSetCookie.call(headers)) {
      state.set('set-cookie', cookie);
    }
  }
  headers.forEach((value, key) => {
    if (hasGetSetCookie && isHeaderField(key, 'set-cookie', 0x73)) return;
    state.set(key, value);
  });
}

export abstract class SlimWebContext<TRawReq = Request, TRawRes = undefined>
  implements FetchContext
{
  declare protected _resFlags: number;
  declare protected readonly _req: Request;
  declare protected readonly _method: HttpMethod;
  declare readonly path: string;
  declare readonly runtime: Runtime;
  declare readonly platform: PlatformId | undefined;
  declare protected readonly _res: ResponseState;
  declare protected _adoptedResponse: Response | undefined;
  declare protected _cachedResponse: Response | undefined;
  declare protected _cold: WebContextCold | undefined;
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
    platform?: PlatformId,
    maxBodySize?: number,
    knownMethod?: HttpMethod,
    knownPath?: string,
    trustedContentLength?: boolean,
    deferWireHeaderRead?: boolean
  ) {
    const lazyWire =
      deferWireHeaderRead === true &&
      trustedContentLength === true &&
      knownMethod !== undefined &&
      knownPath !== undefined;
    const hasKnownTarget =
      knownMethod !== undefined &&
      knownPath !== undefined &&
      (lazyWire || (!request.url.includes('?') && !request.url.includes('#')));
    const method: HttpMethod = hasKnownTarget ? knownMethod : normalizeMethod(request.method);
    const qStart = hasKnownTarget ? -1 : parseTargetInto(request.url);
    const isBodyless =
      method === 'GET' || method === 'HEAD' || method === 'OPTIONS' || method === 'TRACE';
    let flags = isBodyless ? RES_BODYLESS_METHOD : 0;
    let contentLength = isBodyless ? 0 : -2;
    if (!isBodyless && trustedContentLength === true) {
      if (lazyWire) {
        flags |= RES_TRUSTED_CL | RES_LAZY_TRUSTED_CL;
      } else {
        const cl = parseContentLength(request.headers.get('content-length') ?? undefined);
        if (cl !== undefined) {
          flags |= RES_TRUSTED_CL;
          contentLength = cl;
        } else {
          contentLength = -1;
        }
      }
    }
    if (qStart >= 0 || lazyWire) flags |= RES_HAS_QUERY;
    // capability-exempt: Deno's Response constructor mutates/reads headers differently when cached Response instances are reused
    if (runtime === 'deno') flags |= RES_SKIP_RESPONSE_CACHE;

    this._resFlags = flags;
    this._req = request;
    this._method = method;
    this.runtime = runtime;
    this.platform = platform;
    const unsafeSeg =
      !hasKnownTarget && unsafeNativeTargetRequests !== undefined
        ? unsafeNativeTargetRequests.get(request)
        : undefined;
    this.path = hasKnownTarget
      ? knownPath
      : unsafeSeg !== undefined
        ? `${TARGET_SLOT.path.endsWith('/') ? TARGET_SLOT.path : `${TARGET_SLOT.path}/`}${unsafeSeg}`
        : TARGET_SLOT.path;
    this._res = new ResponseState();
    this._adoptedResponse = undefined;
    this._cachedResponse = undefined;
    this._cold = undefined;
    this._contentLength = contentLength;
    this.params = EMPTY_PARAMS;
    this._next = null;
    this.body = undefined;
    this._ipSource = ip;
    this._maxBodySize = maxBodySize;
    this._publishedCanonicalPath = undefined;
  }

  get status(): number {
    return this._res.status;
  }

  set status(value: number) {
    this._res.status = value;
  }

  private _setFlag(bit: number, value: unknown): void {
    this._resFlags = value ? this._resFlags | bit : this._resFlags & ~bit;
  }

  /** @internal */
  get _routeMiss404(): boolean {
    return (this._resFlags & RES_ROUTE_MISS_404) !== 0;
  }

  set _routeMiss404(value: boolean) {
    this._setFlag(RES_ROUTE_MISS_404, value);
  }

  private _setCold(idx: number, value: unknown): void {
    if (value !== undefined) this._ensureCold()[idx] = value;
    else if (this._cold !== undefined) this._cold[idx] = undefined;
  }

  /** @internal */
  get _canonicalValuePath(): string | undefined {
    return this._cold?.[15];
  }

  set _canonicalValuePath(value: string | undefined) {
    this._setCold(15, value);
  }

  /** @internal */
  get _canonicalForPath(): string | undefined {
    return this._cold?.[16];
  }

  set _canonicalForPath(value: string | undefined) {
    this._setCold(16, value);
  }

  /** @internal */
  get _guardCache(): unknown {
    return this._cold?.[17];
  }

  set _guardCache(value: unknown) {
    this._setCold(17, value);
  }

  protected _ensureCold(): WebContextCold {
    return (this._cold ??= createWebContextCold());
  }

  /** @internal */
  get [DISPATCH_SETTLED_SYNC](): boolean | undefined {
    return (this._resFlags & RES_SETTLED_SYNC) !== 0 ? true : undefined;
  }

  set [DISPATCH_SETTLED_SYNC](value: boolean | undefined) {
    this._setFlag(RES_SETTLED_SYNC, value);
  }

  /** @internal */
  get _telActive(): boolean {
    return (this._resFlags & RES_HAS_TELEMETRY) !== 0;
  }

  private _setTel(idx: number, value: unknown): void {
    this._resFlags |= RES_HAS_TELEMETRY;
    this._ensureCold()[idx] = value;
  }

  get [TELEMETRY_CARRIER_KEY](): unknown {
    return this._telActive ? this._cold?.[11] : undefined;
  }

  set [TELEMETRY_CARRIER_KEY](value: unknown) {
    this._setTel(11, value);
  }

  get [STREAM_OBSERVER_KEY](): unknown {
    return this._telActive ? this._cold?.[12] : undefined;
  }

  set [STREAM_OBSERVER_KEY](value: unknown) {
    this._setTel(12, value);
  }

  get [INGRESS_TIME_KEY](): number | undefined {
    const ms = this._telActive ? this._cold?.[14] : undefined;
    return ms !== undefined && ms >= 0 ? ms : undefined;
  }

  set [INGRESS_TIME_KEY](value: number | undefined) {
    this._setTel(14, value);
  }

  /** @internal */
  isAbortedWithoutAlloc(): boolean {
    return this._cold?.[8]?.signal.aborted ?? this._req.signal.aborted;
  }

  /** @internal */
  get [RAW_ABORTED_KEY](): boolean {
    return this.isAbortedWithoutAlloc();
  }

  /** @internal */
  get [RAW_SIGNAL_KEY](): AbortSignal | undefined {
    return this._cold?.[8]?.signal ?? this._req.signal;
  }

  /** @internal */
  get [TIMED_OUT_KEY](): boolean {
    return (this._resFlags & RES_TIMED_OUT) !== 0;
  }

  _peekState(): ContextState | undefined {
    return this._cold?.[7];
  }

  get method(): HttpMethod {
    return this._method;
  }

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
    const trustedCl =
      (this._resFlags & RES_TRUSTED_CL) !== 0
        ? (this._resFlags & RES_LAZY_TRUSTED_CL) !== 0
          ? this._resolveLazyTrustedCl()
          : this._contentLength
        : undefined;
    const webSrc =
      maxBodySize === undefined
        ? new WebBodyTransport(this._req, undefined, trustedCl)
        : new WebBodyTransport(this._req, { limit: maxBodySize, hardLimit: maxBodySize }, trustedCl);
    if ((this._resFlags & RES_BODY_CONSUMED) !== 0) webSrc._markConsumed();
    cold[0] = webSrc;
    this._contentLength = webSrc.contentLength ?? -1;
    return webSrc;
  }

  /** @internal */
  _readTextPromiseWithin(limit: number): Promise<string> | undefined {
    const cold = this._cold;
    if (cold?.[0] !== undefined || (this._resFlags & RES_BODYLESS_METHOD) !== 0) {
      return undefined;
    }
    if (
      (this._resFlags & RES_BODY_CONSUMED) !== 0 ||
      (((this._resFlags & RES_LAZY_TRUSTED_CL) === 0 || cold?.[9] !== undefined) &&
        this._req.bodyUsed)
    ) {
      this._resFlags |= RES_BODY_CONSUMED;
      throw new BodyConsumedError();
    }
    const effectiveLimit = resolveBodyLimit(this._maxBodySize, limit);
    const cl = this.bodyLength;
    if (cl === undefined) return undefined;
    if (cl > effectiveLimit) {
      throw new BodyTooLargeError(effectiveLimit, cl);
    }
    this._resFlags |= RES_BODY_CONSUMED;
    if ((this._resFlags & RES_TRUSTED_CL) !== 0) {
      return this._req.text();
    }
    const body = this._req.body;
    if (body !== null && typeof body.getReader === 'function') {
      return readStreamBounded(body, effectiveLimit).then(decodeUtf8);
    }
    return this._req.text().then((text) => {
      assertTextWithinUtf8Limit(text, effectiveLimit);
      return text;
    });
  }

  /** @internal */
  _readTextFastWithin<T>(
    limit: number,
    transform: (text: string) => T | PromiseLike<T>,
    onReadError: (err: unknown) => never
  ): Promise<T> | undefined {
    let raw: Promise<string> | undefined;
    try {
      raw = this._readTextPromiseWithin(limit);
    } catch (err: unknown) {
      return rejectMapped(toError(err), onReadError);
    }
    return raw === undefined ? undefined : raw.then(transform, onReadError);
  }

  private _resolveLazyTrustedCl(): number | undefined {
    const cached = this._contentLength;
    if (cached >= -1) return cached === -1 ? undefined : cached;
    const cl = parseContentLength(this._req.headers.get('content-length') ?? undefined);
    if (cl !== undefined) {
      this._contentLength = cl;
      return cl;
    }
    this._resFlags &= ~RES_TRUSTED_CL;
    this._contentLength = -1;
    return undefined;
  }

  get bodyLength(): number | undefined {
    const cached = this._contentLength;
    if (cached >= -1) return cached === -1 ? undefined : cached;
    if ((this._resFlags & RES_LAZY_TRUSTED_CL) !== 0) {
      return this._resolveLazyTrustedCl();
    }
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

  get state(): ContextState {
    const cold = this._ensureCold();
    return (cold[7] ??= {});
  }

  set state(value: ContextState) {
    this._ensureCold()[7] = value;
  }

  get originalPath(): string {
    return this._cold?.[10] ?? this.path;
  }

  set originalPath(value: string) {
    this._ensureCold()[10] = value;
  }

  get url(): string {
    const cached = this._cold?.[3];
    if (cached !== undefined) return cached;
    return (this._ensureCold()[3] = getTargetUrl(this._req.url));
  }

  get query(): QueryParams {
    const cached = this._cold?.[6];
    if (cached !== undefined) return cached;
    if ((this._resFlags & RES_HAS_QUERY) === 0) return EMPTY_QUERY;
    const raw = this._req.url;
    const q = raw.indexOf('?');
    if (q < 0) return EMPTY_QUERY;
    const hash = raw.indexOf('#', q + 1);
    return (this._ensureCold()[6] = parseQueryRange(hash < 0 ? raw : raw.slice(0, hash), q + 1));
  }

  set query(value: QueryParams) {
    this._ensureCold()[6] = value;
  }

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

  /** @internal */
  setNext(fn: () => Promise<void>): void {
    this._next = fn;
  }

  private _syncAdoptedHeaders(): void {
    const adopted = this._adoptedResponse;
    if (adopted !== undefined && (this._resFlags & RES_ADOPTED_HEADERS_COPIED) === 0) {
      this._resFlags |= RES_ADOPTED_HEADERS_COPIED;
      copyHeadersToState(adopted.headers, this._res);
    }
  }

  protected _ensureRecord(): ResponseState {
    this._syncAdoptedHeaders();
    return this._res;
  }

  json(data: unknown, statusOrOptions?: number | ResponseOptions): void {
    if (!applyStatusOrOptions(this, statusOrOptions, 'json')) return;
    commitRecordBody(this._res, serializeJson(data), JSON_CONTENT_TYPE, this._res.status);
  }

  /** @internal Zero-copy passthrough for handler-returned Web `Response`. */
  _adoptWebResponse(response: Response): boolean {
    if (
      this._res.committed ||
      this._res.flushed ||
      this._res.hasExtraHeaders() ||
      this._res.contentType !== undefined
    ) {
      return false;
    }
    this._res.status = response.status;
    this._res.commit();
    this._adoptedResponse = response;
    return true;
  }

  /** @internal */
  _commitStaticNotFound(): void {
    commitRecordBody(this._res, STATIC_JSON_404_BODY, JSON_CONTENT_TYPE, 404);
  }

  send(data: ResponseBody, statusOrOptions?: number | ResponseOptions): void {
    if (!applyStatusOrOptions(this, statusOrOptions, 'send')) return;
    if (typeof data === 'string') {
      commitRecordBody(this._res, data, TEXT_CONTENT_TYPE, this._res.status);
      return;
    }
    const stream = writeSendResponse(this._method, this._res, data, this._res.status);
    if (stream !== undefined) this._ensureCold()[5] = stream;
  }

  html(content: string, statusOrOptions?: number | ResponseOptions): void {
    if (!applyStatusOrOptions(this, statusOrOptions, 'html')) return;
    commitRecordBody(this._res, content, HTML_CONTENT_TYPE, this._res.status);
  }

  redirect(url: string, status = 302): void {
    writeRedirectResponse(this._res, url, status);
  }

  get raw(): RawHttp<TRawReq, TRawRes> {
    const cold = this._ensureCold();
    return (cold[9] ??= { req: this._req, res: undefined }) as RawHttp<TRawReq, TRawRes>;
  }

  private _ensureAbort(): CombinedAbort {
    const cold = this._ensureCold();
    return (cold[8] ??= combineAbortSignal(this._req.signal));
  }

  get signal(): AbortSignal {
    return this._ensureAbort().signal;
  }

  /** @internal */
  triggerTimeout(reason?: unknown): void {
    this._resFlags |= RES_TIMED_OUT;
    this._ensureAbort().abort(reason ?? new HttpError(504, 'Request timeout', { expose: true }));
  }

  /** @internal */
  sendStream(source: ReadableStream<Uint8Array>): Promise<void> {
    if (!this._res.committed) {
      if (isBodylessResponse(this._method, this._res.status)) {
        void source.cancel().catch((): undefined => undefined);
      } else {
        this._ensureCold()[5] = source;
      }
      this._res.commit();
    }
    return Promise.resolve();
  }

  /** @internal */
  [STREAM_SINK_KEY](): unknown {
    return undefined;
  }

  get headers(): IncomingHeaders {
    if ((this._resFlags & RES_LAZY_TRUSTED_CL) !== 0 && this._contentLength === -2) {
      this._resolveLazyTrustedCl();
    }
    const cold = this._ensureCold();
    return (cold[1] ??= headersToRecord(this._req.headers));
  }

  set headers(value: IncomingHeaders) {
    this._ensureCold()[1] = value;
  }

  [SET_TRUSTED_HEADERS](names: readonly string[], values: readonly string[]): void {
    this._syncAdoptedHeaders();
    this._res.setTrustedBatch(names, values);
  }

  set(field: string, value: string | number | string[]): void {
    this._syncAdoptedHeaders();
    this._res.set(field, value);
  }

  [GET_RESPONSE_HEADER_KEY](field: string): string | undefined {
    this._syncAdoptedHeaders();
    return this._res.getHeader(field);
  }

  [REMOVE_RESPONSE_HEADER_KEY](field: string): void {
    this._syncAdoptedHeaders();
    this._res.removeHeader(field);
  }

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
    this._syncAdoptedHeaders();
    return this._res.snapshotHeaders();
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

  get responded(): boolean {
    return this._res.committed;
  }

  /** @internal */
  [TRY_SKIP_UNCOMPRESSED](threshold: number): boolean {
    const body = this._res.body;
    return this._res.committed && typeof body === 'string' && body.length * 3 < threshold;
  }

  /** @internal */
  get [OUTGOING_RESPONSE](): OutgoingResponseHandle {
    this._syncAdoptedHeaders();
    return this._res;
  }

  markResponded(): void {
    this._res.commit();
  }

  private _sealResponse(built: Response): Response {
    if (this._res.flushing) this._res.finishFlush(true);
    else if (this._res.enterFlush()) this._res.finishFlush(true);
    return (this._cachedResponse = built);
  }

  /** @internal */
  _skipResponseCache(): void {
    this._resFlags |= RES_SKIP_RESPONSE_CACHE;
  }

  /** @internal */
  _responseCacheOutcome(): number {
    const flags = this._resFlags;
    if ((flags & RES_CACHE_PROBED) === 0) return 0;
    return (flags & RES_CACHE_HIT) !== 0 ? 1 : 2;
  }

  getResponse(): Response {
    if (this._cachedResponse !== undefined) return this._cachedResponse;

    const res = this._res;
    const adopted = this._adoptedResponse;
    if (adopted !== undefined && res.body === null) {
      const status = res.status;
      const suppressBody = isBodylessResponse(this._method, status);
      if (
        !suppressBody &&
        !res.hasExtraHeaders() &&
        res.contentType === undefined &&
        status === adopted.status
      ) {
        return this._sealResponse(adopted);
      }
      this._syncAdoptedHeaders();
      const headers = new Headers();
      for (const [name, value] of res.extraHeaders()) headers.append(name, value);
      if (res.contentType !== undefined) headers.set('content-type', res.contentType);
      if (suppressBody) void adopted.body?.cancel().catch((): undefined => undefined);
      return this._sealResponse(new Response(suppressBody ? null : adopted.body, { status, headers }));
    }

    const stream = this._cold?.[5];
    if (
      res.committed &&
      !res.hasExtraHeaders() &&
      stream === undefined &&
      res.contentType === JSON_CONTENT_TYPE &&
      typeof res.body === 'string' &&
      !isBodylessResponse(this._method, res.status) &&
      res.enterFlush()
    ) {
      const bodyStr = res.body;
      const status = res.status;
      if (bodyStr.length <= 1024 && (this._resFlags & RES_SKIP_RESPONSE_CACHE) === 0) {
        const hit = FAST_RESPONSE_CACHE.get(bodyStr);
        if (hit?.status === status) {
          try {
            const cloned = hit.template.clone();
            this._resFlags |= RES_CACHE_HIT | RES_CACHE_PROBED;
            return this._sealResponse(cloned);
          } catch {
            FAST_RESPONSE_CACHE.delete(bodyStr);
          }
        }
        this._resFlags |= RES_CACHE_PROBED;
        const built = new Response(bodyStr, staticKindInit(status, 0));
        if (bodyStr === lastMissBody && status === lastMissStatus) {
          try {
            const first = built.clone();
            if (FAST_RESPONSE_CACHE.size >= FAST_RESPONSE_CACHE_CAP) {
              const oldest = FAST_RESPONSE_CACHE.keys().next().value;
              if (oldest !== undefined) FAST_RESPONSE_CACHE.delete(oldest);
            }
            FAST_RESPONSE_CACHE.set(bodyStr, { status, template: built });
            return this._sealResponse(first);
          } catch {
            return this._sealResponse(built);
          }
        }
        lastMissBody = bodyStr;
        lastMissStatus = status;
        return this._sealResponse(built);
      }
      return this._sealResponse(new Response(bodyStr, staticKindInit(status, 0)));
    }

    const built = finishRecordResponse(this._method, res.status, res, stream);
    if (res.flushed) this._cachedResponse = built;
    return built;
  }
}

export { SlimWebContext as WebContextBase };
