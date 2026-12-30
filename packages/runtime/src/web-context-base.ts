import { HttpError, toError } from '@nextrush/errors';
import {
  GET_RESPONSE_HEADER_KEY,
  OUTGOING_RESPONSE,
  REMOVE_RESPONSE_HEADER_KEY,
  SET_TRUSTED_HEADERS,
} from '@nextrush/http-codec/symbols';
import {
  RAW_ABORTED_KEY,
  RAW_SIGNAL_KEY,
  STREAM_SINK_KEY,
  TRY_SKIP_UNCOMPRESSED,
} from '@nextrush/stage-meta';
import type {
  BodySource,
  FetchContext,
  HttpMethod,
  IncomingHeaders,
  OutgoingResponseHandle,
  PlatformId,
  QueryParams,
  RawHttp,
  ResponseBody,
  ResponseOptions,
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
import {
  AbstractContextBase,
  ContextCold,
  CTX_BODY_CONSUMED,
  CTX_BODYLESS_METHOD,
  CTX_HAS_QUERY,
  CTX_TIMED_OUT,
} from './context-base';
import { headersToRecord } from './headers';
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

const WEB_RES_COMMITTED = 1 << 8;
const WEB_RES_FLUSHED = 1 << 9;
const WEB_RES_FLUSHING = 1 << 10;
const WEB_RES_KIND_JSON = 1 << 11;
const WEB_RES_KIND_TEXT = 2 << 11;
const WEB_RES_KIND_HTML = 3 << 11;
const WEB_RES_KIND_MASK = 3 << 11;
const WEB_TRUSTED_CL = 1 << 13;
const WEB_ADOPTED_HEADERS_COPIED = 1 << 14;
const WEB_LAZY_TRUSTED_CL = 1 << 15;

const decodeUtf8 = (bytes: Uint8Array): string => decodeTextBytes(bytes, 'utf-8');

let unsafeNativeTargetRequests: WeakMap<Request, string> | undefined;

export function markUnsafeNativeTargetRequest(request: Request, rawSegment: string): void {
  (unsafeNativeTargetRequests ??= new WeakMap()).set(request, rawSegment);
}

function normalizeMethod(raw: string): HttpMethod {
  return (raw === 'GET' ? 'GET' : raw === 'POST' ? 'POST' : raw.toUpperCase()) as HttpMethod;
}

function webKindContentType(kind: number): string {
  return kind === WEB_RES_KIND_TEXT
    ? TEXT_CONTENT_TYPE
    : kind === WEB_RES_KIND_HTML
      ? HTML_CONTENT_TYPE
      : JSON_CONTENT_TYPE;
}

export type WebRawHttp = RawHttp<Request, undefined>;

class WebContextCold extends ContextCold {
  inHeaders: IncomingHeaders | undefined = undefined;
  cachedUrl: string | undefined = undefined;
  resStream: ReadableStream<Uint8Array> | undefined = undefined;
  query: QueryParams | undefined = undefined;
  abort: CombinedAbort | undefined = undefined;
}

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
  extends AbstractContextBase<WebContextCold>
  implements FetchContext
{
  declare protected readonly _req: Request;
  declare readonly runtime: Runtime;
  declare readonly platform: PlatformId | undefined;
  declare protected _res: ResponseState | undefined;
  declare protected _resBody: string | null;
  declare protected _adoptedResponse: Response | undefined;
  declare protected _cachedResponse: Response | undefined;
  declare protected readonly _ipSource: unknown;
  declare protected readonly _maxBodySize: number | undefined;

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
    let flags = isBodyless ? CTX_BODYLESS_METHOD : 0;
    let contentLength = isBodyless ? 0 : -2;
    if (!isBodyless && trustedContentLength === true) {
      if (lazyWire) {
        flags |= WEB_TRUSTED_CL | WEB_LAZY_TRUSTED_CL;
      } else {
        const cl = parseContentLength(request.headers.get('content-length') ?? undefined);
        if (cl !== undefined) {
          flags |= WEB_TRUSTED_CL;
          contentLength = cl;
        } else {
          contentLength = -1;
        }
      }
    }
    if (qStart >= 0 || lazyWire) flags |= CTX_HAS_QUERY;

    const unsafeSeg =
      !hasKnownTarget && unsafeNativeTargetRequests !== undefined
        ? unsafeNativeTargetRequests.get(request)
        : undefined;
    const path = hasKnownTarget
      ? knownPath
      : unsafeSeg !== undefined
        ? `${TARGET_SLOT.path.endsWith('/') ? TARGET_SLOT.path : `${TARGET_SLOT.path}/`}${unsafeSeg}`
        : TARGET_SLOT.path;

    super(method, path, flags, contentLength);
    this._req = request;
    this.runtime = runtime;
    this.platform = platform;
    this._res = undefined;
    this._resBody = null;
    this._adoptedResponse = undefined;
    this._cachedResponse = undefined;
    this._ipSource = ip;
    this._maxBodySize = maxBodySize;
  }

  protected _createCold(): WebContextCold {
    return new WebContextCold();
  }

  override get status(): number {
    return this._res !== undefined ? this._res.status : this._status;
  }

  override set status(value: number) {
    if (this._res !== undefined) this._res.status = value;
    else this._status = value;
  }

  /** @internal */
  isAbortedWithoutAlloc(): boolean {
    return this._cold?.abort?.signal.aborted ?? this._req.signal.aborted;
  }

  /** @internal */
  get [RAW_ABORTED_KEY](): boolean {
    return this.isAbortedWithoutAlloc();
  }

  /** @internal */
  get [RAW_SIGNAL_KEY](): AbortSignal | undefined {
    return this._cold?.abort?.signal ?? this._req.signal;
  }

  get bodySource(): BodySource {
    const cold = this._ensureCold();
    const src = cold.bodySource;
    if (src !== undefined) return src;
    if ((this._resFlags & CTX_BODYLESS_METHOD) !== 0) {
      return (cold.bodySource = createEmptyBodySource());
    }
    const maxBodySize = this._maxBodySize;
    const trustedCl =
      (this._resFlags & WEB_TRUSTED_CL) !== 0
        ? (this._resFlags & WEB_LAZY_TRUSTED_CL) !== 0
          ? this._resolveLazyTrustedCl()
          : this._contentLength
        : undefined;
    const webSrc =
      maxBodySize === undefined
        ? new WebBodyTransport(this._req, undefined, trustedCl)
        : new WebBodyTransport(this._req, { limit: maxBodySize, hardLimit: maxBodySize }, trustedCl);
    if ((this._resFlags & CTX_BODY_CONSUMED) !== 0) webSrc._markConsumed();
    cold.bodySource = webSrc;
    this._contentLength = webSrc.contentLength ?? -1;
    return webSrc;
  }

  /** @internal */
  _readTextPromiseWithin(limit: number, reqHeaders?: Headers): Promise<string> | undefined {
    const cold = this._cold;
    if (cold?.bodySource !== undefined || (this._resFlags & CTX_BODYLESS_METHOD) !== 0) {
      return undefined;
    }
    if (
      (this._resFlags & CTX_BODY_CONSUMED) !== 0 ||
      (((this._resFlags & WEB_LAZY_TRUSTED_CL) === 0 || cold?.raw !== undefined) &&
        this._req.bodyUsed)
    ) {
      this._resFlags |= CTX_BODY_CONSUMED;
      throw new BodyConsumedError();
    }
    const effectiveLimit = resolveBodyLimit(this._maxBodySize, limit);
    const cl =
      reqHeaders !== undefined && (this._resFlags & WEB_LAZY_TRUSTED_CL) !== 0
        ? this._resolveLazyTrustedCl(reqHeaders)
        : this.bodyLength;
    if (cl === undefined) return undefined;
    if (cl > effectiveLimit) {
      throw new BodyTooLargeError(effectiveLimit, cl);
    }
    this._resFlags |= CTX_BODY_CONSUMED;
    if ((this._resFlags & WEB_TRUSTED_CL) !== 0) {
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

  private _resolveLazyTrustedCl(reqHeaders?: Headers): number | undefined {
    const cached = this._contentLength;
    if (cached >= -1) return cached === -1 ? undefined : cached;
    const cl = parseContentLength((reqHeaders ?? this._req.headers).get('content-length') ?? undefined);
    if (cl !== undefined) {
      this._contentLength = cl;
      return cl;
    }
    this._resFlags &= ~WEB_TRUSTED_CL;
    this._contentLength = -1;
    return undefined;
  }

  get bodyLength(): number | undefined {
    const cached = this._contentLength;
    if (cached >= -1) return cached === -1 ? undefined : cached;
    if ((this._resFlags & WEB_LAZY_TRUSTED_CL) !== 0) {
      return this._resolveLazyTrustedCl();
    }
    const record = this._cold?.inHeaders;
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

  get url(): string {
    const cached = this._cold?.cachedUrl;
    if (cached !== undefined) return cached;
    return (this._ensureCold().cachedUrl = getTargetUrl(this._req.url));
  }

  get query(): QueryParams {
    const cached = this._cold?.query;
    if (cached !== undefined) return cached;
    if ((this._resFlags & CTX_HAS_QUERY) === 0) return EMPTY_QUERY;
    const raw = this._req.url;
    const q = raw.indexOf('?');
    if (q < 0) return EMPTY_QUERY;
    const hash = raw.indexOf('#', q + 1);
    return (this._ensureCold().query = parseQueryRange(hash < 0 ? raw : raw.slice(0, hash), q + 1));
  }

  set query(value: QueryParams) {
    this._ensureCold().query = value;
  }

  /** @internal */
  protected _getCachedIp(): string | undefined {
    return this._cold?.cachedIp;
  }

  /** @internal */
  protected _setCachedIp(resolved: string): string {
    return (this._ensureCold().cachedIp = resolved);
  }

  get ip(): string {
    const cached = this._cold?.cachedIp;
    if (cached !== undefined) return cached;
    const src = this._ipSource as ClientAddress;
    return (this._ensureCold().cachedIp = typeof src === 'string' ? src : src());
  }

  private _syncAdoptedHeaders(res: ResponseState): void {
    const adopted = this._adoptedResponse;
    if (adopted !== undefined && (this._resFlags & WEB_ADOPTED_HEADERS_COPIED) === 0) {
      this._resFlags |= WEB_ADOPTED_HEADERS_COPIED;
      copyHeadersToState(adopted.headers, res);
    }
  }

  protected _ensureRecord(): ResponseState {
    let res = this._res;
    if (res === undefined) {
      res = new ResponseState();
      res.status = this._status;
      const flags = this._resFlags;
      if ((flags & WEB_RES_COMMITTED) !== 0) {
        const kind = flags & WEB_RES_KIND_MASK;
        if (kind !== 0) {
          res.setBody(this._resBody, webKindContentType(kind));
        } else {
          res.commit();
        }
      }
      this._syncAdoptedHeaders(res);
      if ((flags & (WEB_RES_FLUSHING | WEB_RES_FLUSHED)) !== 0) {
        res.enterFlush();
        if ((flags & WEB_RES_FLUSHED) !== 0) res.finishFlush(true);
      }
      this._res = res;
    } else {
      this._syncAdoptedHeaders(res);
    }
    return res;
  }

  private _commitInline(body: string, kindFlag: number): boolean {
    if (this._res === undefined && (this._resFlags & WEB_RES_FLUSHED) === 0) {
      this._resBody = body;
      this._resFlags = (this._resFlags & ~WEB_RES_KIND_MASK) | WEB_RES_COMMITTED | kindFlag;
      return true;
    }
    return false;
  }

  json(data: unknown, statusOrOptions?: number | ResponseOptions): void {
    if (!applyStatusOrOptions(this, statusOrOptions, 'json')) return;
    const serialized = serializeJson(data);
    if (this._commitInline(serialized, WEB_RES_KIND_JSON)) return;
    const rec = this._res ?? this._ensureRecord();
    commitRecordBody(rec, serialized, JSON_CONTENT_TYPE, rec.status);
  }

  /** @internal Zero-copy passthrough for handler-returned Web `Response`. */
  _adoptWebResponse(response: Response): boolean {
    const res = this._res;
    if (res !== undefined) {
      if (
        res.committed ||
        res.flushed ||
        res.hasExtraHeaders() ||
        res.contentType !== undefined
      ) {
        return false;
      }
      res.status = response.status;
      res.commit();
    } else {
      if ((this._resFlags & (WEB_RES_COMMITTED | WEB_RES_FLUSHED)) !== 0) {
        return false;
      }
      this._status = response.status;
      this._resFlags |= WEB_RES_COMMITTED;
    }
    this._adoptedResponse = response;
    return true;
  }

  /** @internal */
  _commitStaticNotFound(): void {
    if (this._res === undefined && (this._resFlags & WEB_RES_FLUSHED) === 0) {
      this._status = 404;
      this._resBody = STATIC_JSON_404_BODY;
      this._resFlags = (this._resFlags & ~WEB_RES_KIND_MASK) | WEB_RES_COMMITTED | WEB_RES_KIND_JSON;
      return;
    }
    commitRecordBody(this._res ?? this._ensureRecord(), STATIC_JSON_404_BODY, JSON_CONTENT_TYPE, 404);
  }

  send(data: ResponseBody, statusOrOptions?: number | ResponseOptions): void {
    if (!applyStatusOrOptions(this, statusOrOptions, 'send')) return;
    if (typeof data === 'string') {
      if (this._commitInline(data, WEB_RES_KIND_TEXT)) return;
      const rec = this._res ?? this._ensureRecord();
      commitRecordBody(rec, data, TEXT_CONTENT_TYPE, rec.status);
      return;
    }
    const rec = this._res ?? this._ensureRecord();
    const stream = writeSendResponse(this._method, rec, data, rec.status);
    if (stream !== undefined) this._ensureCold().resStream = stream;
  }

  html(content: string, statusOrOptions?: number | ResponseOptions): void {
    if (!applyStatusOrOptions(this, statusOrOptions, 'html')) return;
    if (this._commitInline(content, WEB_RES_KIND_HTML)) return;
    const rec = this._res ?? this._ensureRecord();
    commitRecordBody(rec, content, HTML_CONTENT_TYPE, rec.status);
  }

  redirect(url: string, status = 302): void {
    writeRedirectResponse(this._res ?? this._ensureRecord(), url, status);
  }

  get raw(): RawHttp<TRawReq, TRawRes> {
    const cold = this._ensureCold();
    return (cold.raw ??= { req: this._req, res: undefined }) as RawHttp<TRawReq, TRawRes>;
  }

  private _ensureAbort(): CombinedAbort {
    const cold = this._ensureCold();
    return (cold.abort ??= combineAbortSignal(this._req.signal));
  }

  get signal(): AbortSignal {
    return this._ensureAbort().signal;
  }

  /** @internal */
  triggerTimeout(reason?: unknown): void {
    this._resFlags |= CTX_TIMED_OUT;
    this._ensureAbort().abort(reason ?? new HttpError(504, 'Request timeout', { expose: true }));
  }

  /** @internal */
  sendStream(source: ReadableStream<Uint8Array>): Promise<void> {
    if (!this.responded) {
      if (isBodylessResponse(this._method, this.status)) {
        void source.cancel().catch((): undefined => undefined);
      } else {
        this._ensureCold().resStream = source;
      }
      this.markResponded();
    }
    return Promise.resolve();
  }

  /** @internal */
  [STREAM_SINK_KEY](): unknown {
    return undefined;
  }

  get headers(): IncomingHeaders {
    if ((this._resFlags & WEB_LAZY_TRUSTED_CL) !== 0 && this._contentLength === -2) {
      this._resolveLazyTrustedCl();
    }
    const cold = this._ensureCold();
    return (cold.inHeaders ??= headersToRecord(this._req.headers));
  }

  set headers(value: IncomingHeaders) {
    this._ensureCold().inHeaders = value;
  }

  [SET_TRUSTED_HEADERS](names: readonly string[], values: readonly string[]): void {
    this._ensureRecord().setTrustedBatch(names, values);
  }

  set(field: string, value: string | number | string[]): void {
    this._ensureRecord().set(field, value);
  }

  [GET_RESPONSE_HEADER_KEY](field: string): string | undefined {
    return this._ensureRecord().getHeader(field);
  }

  [REMOVE_RESPONSE_HEADER_KEY](field: string): void {
    this._ensureRecord().removeHeader(field);
  }

  get(field: string): string | undefined {
    const record = this._cold?.inHeaders;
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
    return this._ensureRecord().snapshotHeaders();
  }

  get responded(): boolean {
    return this._res !== undefined
      ? this._res.committed
      : (this._resFlags & WEB_RES_COMMITTED) !== 0;
  }

  /** @internal */
  [TRY_SKIP_UNCOMPRESSED](threshold: number): boolean {
    if (this._res !== undefined) {
      const body = this._res.body;
      return this._res.committed && typeof body === 'string' && body.length * 3 < threshold;
    }
    return (
      (this._resFlags & WEB_RES_COMMITTED) !== 0 &&
      this._resBody !== null &&
      this._resBody.length * 3 < threshold
    );
  }

  /** @internal */
  get [OUTGOING_RESPONSE](): OutgoingResponseHandle {
    return this._ensureRecord();
  }

  markResponded(): void {
    if (this._res !== undefined) this._res.commit();
    else if ((this._resFlags & WEB_RES_FLUSHED) === 0) this._resFlags |= WEB_RES_COMMITTED;
  }

  private _sealFastResponse(built: Response): Response {
    this._resFlags = (this._resFlags & ~WEB_RES_FLUSHING) | WEB_RES_FLUSHED;
    return (this._cachedResponse = built);
  }

  private _sealResponse(res: ResponseState, built: Response): Response {
    if (res.flushing) res.finishFlush(true);
    else if (res.enterFlush()) res.finishFlush(true);
    this._resFlags = (this._resFlags & ~WEB_RES_FLUSHING) | WEB_RES_FLUSHED;
    return (this._cachedResponse = built);
  }

  getResponse(): Response {
    if (this._cachedResponse !== undefined) return this._cachedResponse;

    const res = this._res;
    const adopted = this._adoptedResponse;
    if (res === undefined) {
      const stream = this._cold?.resStream;
      const flags = this._resFlags;
      if (adopted !== undefined && (flags & WEB_RES_KIND_MASK) === 0) {
        const status = this._status;
        if (!isBodylessResponse(this._method, status) && status === adopted.status) {
          return this._sealFastResponse(adopted);
        }
      } else if (
        stream === undefined &&
        (flags & (WEB_RES_COMMITTED | WEB_RES_FLUSHING | WEB_RES_FLUSHED)) === WEB_RES_COMMITTED
      ) {
        const status = this._status;
        if (status < 200) {
          // ax-allow: web-spec
          throw new RangeError(`Cannot build Response with 1xx status ${String(status)}`);
        }
        const kind = flags & WEB_RES_KIND_MASK;
        if (kind !== 0 && !isBodylessResponse(this._method, status) && this._resBody !== null) {
          const kindIdx = kind === WEB_RES_KIND_JSON ? 0 : kind === WEB_RES_KIND_TEXT ? 2 : 3;
          return this._sealFastResponse(new Response(this._resBody, staticKindInit(status, kindIdx)));
        }
      }
    }

    const record = this._ensureRecord();
    if (adopted !== undefined && record.body === null) {
      const status = record.status;
      const suppressBody = isBodylessResponse(this._method, status);
      if (
        !suppressBody &&
        !record.hasExtraHeaders() &&
        record.contentType === undefined &&
        status === adopted.status
      ) {
        return this._sealResponse(record, adopted);
      }
      this._syncAdoptedHeaders(record);
      const headers = new Headers();
      for (const [name, value] of record.extraHeaders()) headers.append(name, value);
      if (record.contentType !== undefined) headers.set('content-type', record.contentType);
      if (suppressBody) void adopted.body?.cancel().catch((): undefined => undefined);
      return this._sealResponse(
        record,
        new Response(suppressBody ? null : adopted.body, { status, headers })
      );
    }

    const stream = this._cold?.resStream;
    const built = finishRecordResponse(this._method, record.status, record, stream);
    if (record.flushed) {
      this._resFlags = (this._resFlags & ~WEB_RES_FLUSHING) | WEB_RES_FLUSHED;
      this._cachedResponse = built;
    }
    return built;
  }
}

export { SlimWebContext as WebContextBase };
