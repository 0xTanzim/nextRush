import { HttpError, toError as coerceError } from '@nextrush/errors';
import {
  applyStatusOrOptions,
  assertHeaderSafe,
  BodyConsumedError,
  BodyTooLargeError,
  createNullProtoBag,
  EMPTY_QUERY,
  getRuntime,
  isBodylessResponse,
  LAST_RESORT_ERROR_STATUS,
  NULL_PROTO,
  OutgoingResponse,
  parseQueryRange,
  parseTargetInto,
  readContextBody,
  RequestAbortedError,
  resolveBodyLimit,
  resolveClientIp,
  sameHeaderName,
  serializeJson,
  specialHeaderMask,
  TARGET_SLOT,
  unansweredErrorBody,
  UNINITIALIZED_COOKIES,
  type WebStreamRunners,
} from '@nextrush/runtime';
import { hdrBit } from '@nextrush/http-codec/http';
import {
  GET_RESPONSE_HEADER_KEY,
  OUTGOING_RESPONSE,
  REMOVE_RESPONSE_HEADER_KEY,
  SET_TRUSTED_HEADERS,
} from '@nextrush/http-codec/symbols';
import { RESOLVED_PROMISE } from '@nextrush/http-codec/thenable';
import {
  DISPATCH_SETTLED_SYNC,
  INGRESS_TIME_KEY,
  RAW_ABORTED_KEY,
  RAW_CLOSE_TARGET_KEY,
  RAW_SIGNAL_KEY,
  STREAM_OBSERVER_KEY,
  TELEMETRY_CARRIER_KEY,
  TIMED_OUT_KEY,
  TRY_SKIP_UNCOMPRESSED,
} from '@nextrush/stage-meta';
import { STREAM_SINK_KEY } from '@nextrush/stream/symbols';
import type { AdapterContext, BaseStreamWriter, BodySource, ContextState, CookieCapability, IncomingHeaders, HttpMethod, NDJSONStreamWriter, NodeStreamLike, OutgoingResponseHandle, PlatformId, ProxyTrust, QueryParams, RawHttp, ResponseBody, ResponseOptions, RouteParams, Runtime, SSEStreamOptions, SSEStreamWriter, StreamOptions, StreamRun, TextStreamWriter, WebStreamLike } from '@nextrush/types';
import { ServerResponse, type IncomingMessage, type OutgoingHttpHeaders } from 'node:http';
import { pipeline } from 'node:stream';
import { createEmptyBodySource as createNodeEmptyBodySource, NodeBodySource } from './body-source';
import { createNodeStreamSink, pumpWebStreamToRes, recordStreamProgress, type NodeStreamSink } from './stream-pump';

let cachedNodeStreams: WebStreamRunners | Promise<WebStreamRunners> | undefined;
const NODE_STREAMS = (): WebStreamRunners | Promise<WebStreamRunners> => {
  if (cachedNodeStreams !== undefined) return cachedNodeStreams;
  const current = import('@nextrush/stream').then(
    (m) => {
      const runners = m as unknown as WebStreamRunners;
      if (cachedNodeStreams === current) cachedNodeStreams = runners;
      return runners;
    },
    (err: unknown) => {
      if (cachedNodeStreams === current) cachedNodeStreams = undefined;
      throw err;
    }
  );
  cachedNodeStreams = current;
  return current;
};

export { RAW_CLOSE_TARGET_KEY };
const FAST_BODY_STATE = Symbol('nextrush.fastBodyState');

const EMPTY_PARAMS: RouteParams = Object.freeze(Object.create(NULL_PROTO)) as RouteParams;
const RESOLVED_NEXT: Promise<void> = RESOLVED_PROMISE;

interface FastBodyReadState<T = unknown> {
  readonly resolve: (value: T | PromiseLike<T>) => void;
  readonly reject: (reason?: unknown) => void;
  readonly transform: (text: string) => T | PromiseLike<T>;
  readonly onReadError: (err: unknown) => never;
  readonly res: ServerResponse;
  readonly limit: number;
  readonly expectedLength: number;
  firstChunk: Buffer | undefined;
  extraChunks: Buffer[] | undefined;
  totalLength: number;
  settled: boolean;
}

type IncomingWithFastState = IncomingMessage & {
  [FAST_BODY_STATE]?: FastBodyReadState;
};

function cleanupFastRead(req: IncomingWithFastState, state: FastBodyReadState): boolean {
  if (state.settled) return false;
  state.settled = true;
  req[FAST_BODY_STATE] = undefined;
  req.off('data', onFastBodyData);
  req.off('end', onFastBodyEnd);
  req.off('error', onFastBodyAbort);
  if (req.httpVersionMajor >= 2) req.off('close', onFastBodyAbort);
  return true;
}

function failFastRead(state: FastBodyReadState, err: unknown): void {
  try {
    state.onReadError(err);
  } catch (mapped: unknown) {
    state.reject(toBodyReadError(mapped));
    return;
  }
  state.reject(toBodyReadError(err));
}

function onFastBodyAbort(this: IncomingWithFastState, err?: Error): void {
  const state = this[FAST_BODY_STATE];
  if (state !== undefined && cleanupFastRead(this, state)) {
    failFastRead(state, err ?? new RequestAbortedError());
  }
}

function onFastBodyData(this: IncomingWithFastState, rawChunk: unknown): void {
  const state = this[FAST_BODY_STATE];
  if (state === undefined) return;
  let chunk: Buffer;
  if (Buffer.isBuffer(rawChunk)) {
    chunk = rawChunk;
  } else if (typeof rawChunk === 'string') {
    chunk = Buffer.from(rawChunk, 'utf8');
  } else if (rawChunk instanceof Uint8Array) {
    chunk = Buffer.from(rawChunk);
  } else {
    if (cleanupFastRead(this, state)) failFastRead(state, new TypeError('Unexpected body chunk type'));
    this.destroy();
    return;
  }
  state.totalLength += chunk.length;
  if (state.totalLength > state.limit) {
    const res = state.res;
    if (cleanupFastRead(this, state)) {
      if (!res.headersSent && !(this.httpVersionMajor >= 2)) res.setHeader('Connection', 'close');
      failFastRead(state, new BodyTooLargeError(state.limit, state.totalLength));
    }
    this.pause();
    if (this.httpVersionMajor >= 2) {
      closeHttp2AfterResponseFinish(this, res);
    } else if (!res.writableEnded) {
      res.once('finish', () => {
        if (!this.destroyed) this.destroy();
      });
    } else if (!this.destroyed) {
      this.destroy();
    }
    return;
  }
  if (state.extraChunks !== undefined) state.extraChunks.push(chunk);
  else if (state.firstChunk === undefined) state.firstChunk = chunk;
  else state.extraChunks = [state.firstChunk, chunk];
  if (state.totalLength === state.expectedLength && cleanupFastRead(this, state)) {
    resolveFastBody(state);
  }
}

function resolveFastBody(state: FastBodyReadState): void {
  const text =
    state.extraChunks !== undefined
      ? Buffer.concat(state.extraChunks).toString('utf8')
      : state.firstChunk !== undefined
        ? state.firstChunk.toString('utf8')
        : '';
  try {
    state.resolve(state.transform(text));
  } catch (err: unknown) {
    failFastRead(state, err);
  }
}

function onFastBodyEnd(this: IncomingWithFastState): void {
  const state = this[FAST_BODY_STATE];
  if (state === undefined || !cleanupFastRead(this, state)) return;
  if (state.totalLength !== state.expectedLength) {
    failFastRead(state, new RequestAbortedError());
    return;
  }
  resolveFastBody(state);
}

function toBodyReadError(err: unknown): Error {
  if (err instanceof Error) return err;
  return new Error(typeof err === 'string' ? err : 'Request body read failed');
}

type NodeRawHttp = RawHttp<IncomingMessage, ServerResponse>;

interface Http2CompatStream {
  readonly closed?: boolean;
  readonly destroyed?: boolean;
  readonly readableEnded?: boolean;
  readonly writableFinished?: boolean;
  once?(event: string, listener: () => void): void;
  close?(code?: number): void;
}

/** @internal */
export function closeHttp2AfterResponseFinish(req: IncomingMessage, res: ServerResponse): void {
  if (req.httpVersionMajor < 2) return;
  const stream = (res as unknown as { stream?: Http2CompatStream }).stream;
  if (stream === undefined || stream.closed === true || stream.destroyed === true) return;
  const closeStream = (): void => {
    if (
      stream.closed !== true &&
      stream.destroyed !== true &&
      stream.readableEnded !== true &&
      typeof stream.close === 'function'
    ) {
      stream.close(0);
    }
  };
  if (stream.writableFinished === true) {
    closeStream();
  } else if (typeof stream.once === 'function') {
    stream.once('finish', closeStream);
  }
}

export interface NodeContextOptions {
  proxy?: ProxyTrust;
  maxBodySize?: number;
}

const NEXTRUSH_DRAIN_WH = Symbol.for('nextrush.drainWriteHead');
export const DRAIN_STATE_KEY = Symbol.for('nextrush.drainState');

export interface DrainStateRef {
  draining: boolean;
}

function attachDrainWriteHead(res: ServerResponse, drainState: DrainStateRef): void {
  // eslint-disable-next-line @typescript-eslint/unbound-method
  const existing = res.writeHead as unknown as Record<symbol, boolean | undefined>;
  if (existing[NEXTRUSH_DRAIN_WH] === true) return;
  // eslint-disable-next-line @typescript-eslint/unbound-method
  const base = res.writeHead as (...args: unknown[]) => ServerResponse;
  const wrapped = function (this: ServerResponse, ...args: unknown[]): ServerResponse {
    if (drainState.draining && !this.headersSent && this.req.httpVersionMajor < 2) {
      this.setHeader('Connection', 'close');
    }
    return base.apply(this, args);
  };
  (wrapped as unknown as Record<symbol, boolean>)[NEXTRUSH_DRAIN_WH] = true;
  (res as { writeHead: unknown }).writeHead = wrapped;
}

// eslint-disable-next-line @typescript-eslint/unbound-method
const ORIG_NODE_WRITE_HEAD = ServerResponse.prototype.writeHead;

const NODE_RES_COMMITTED = 1 << 0;
const NODE_RES_FLUSHED = 1 << 1;
const NODE_RES_BODYLESS_METHOD = 1 << 2;
const NODE_RES_SETTLED_SYNC = 1 << 3;
const NODE_RES_HAS_QUERY = 1 << 4;
const NODE_RES_KIND_JSON = 1 << 5;
const NODE_RES_KIND_TEXT = 2 << 5;
const NODE_RES_KIND_HTML = 3 << 5;
const NODE_RES_KIND_MASK = 3 << 5;
const NODE_RES_ROUTE_MISS_404 = 1 << 7;
const NODE_RES_HEADERS_OVERRIDE = 1 << 8;
const NODE_RES_BODY_CONSUMED = 1 << 9;
const NODE_RES_FLUSHING = 1 << 10;
const NODE_RES_SETTLE_DONE = 1 << 11;
const NODE_RES_ERROR_SETTLING = 1 << 12;
const NODE_RES_HAS_TELEMETRY = 1 << 14;
const NODE_RES_TIMED_OUT = 1 << 16;
const NODE_RES_QSTART_SHIFT = 18;
const NODE_RES_QSTART_MASK = 0xfff << NODE_RES_QSTART_SHIFT;

const JSON_CONTENT_TYPE = 'application/json';
const TEXT_CONTENT_TYPE = 'text/plain;charset=UTF-8';
const HTML_CONTENT_TYPE = 'text/html; charset=utf-8';
const BINARY_CONTENT_TYPE = 'application/octet-stream';

const INTERNAL_ERROR_JSON =
  '{"schema":"nextrush.error.v1","error":"HttpError","code":"INTERNAL_SERVER_ERROR","message":"Internal Server Error","status":500}';

function normalizeMethod(raw: string | undefined): HttpMethod {
  if (raw === 'GET') return 'GET';
  if (raw === 'POST') return 'POST';
  return (raw ? raw.toUpperCase() : 'GET') as HttpMethod;
}

const CONTENT_LENGTH_STR: string[] = Array.from({ length: 257 }, (_, i) => String(i));

function contentLengthHeader(len: number): string {
  return len <= 256 ? CONTENT_LENGTH_STR[len]! : String(len);
}

function utf8ByteLength(str: string): number {
  const len = str.length;
  if (len > 18) return Buffer.byteLength(str);
  for (let i = 0; i < len; i++) {
    if (str.charCodeAt(i) >= 0x80) return Buffer.byteLength(str);
  }
  return len;
}

function isNativeWriteHead(res: ServerResponse): boolean {
  // eslint-disable-next-line @typescript-eslint/unbound-method
  const wh = res.writeHead as unknown;
  return (
    wh === (ORIG_NODE_WRITE_HEAD as unknown) ||
    (wh as Record<symbol, boolean | undefined>)[NEXTRUSH_DRAIN_WH] === true
  );
}

function kindContentType(flags: number): string {
  const k = flags & NODE_RES_KIND_MASK;
  return k === NODE_RES_KIND_TEXT
    ? TEXT_CONTENT_TYPE
    : k === NODE_RES_KIND_HTML
      ? HTML_CONTENT_TYPE
      : JSON_CONTENT_TYPE;
}

class NodeContextCold {
  bodySource: BodySource | undefined = undefined;
  cachedIp: string | undefined = undefined;
  cookies: CookieCapability | undefined = undefined;
  state: ContextState | undefined = undefined;
  abortCtrl: AbortController | undefined = undefined;
  raw: NodeRawHttp | undefined = undefined;
  originalPath: string | undefined = undefined;
  headersOverride: IncomingHeaders | undefined = undefined;
  canonicalValuePath: string | undefined = undefined;
  canonicalForPath: string | undefined = undefined;
  guardCache: unknown = undefined;
  telCarrier: unknown = undefined;
  telStreamObs: unknown = undefined;
  ingressMs = -1;
}

export class NodeContext implements AdapterContext {
  declare private _resFlags: number;
  declare private readonly _req: IncomingMessage;
  declare private readonly _res: ServerResponse;
  declare private readonly _method: HttpMethod;
  declare path: string;
  declare status: number;
  declare params: RouteParams;
  declare private _resBody: string | null;
  declare body: unknown;
  declare private _next: (() => Promise<void>) | null;
  declare private _record: OutgoingResponse | undefined;
  declare private _fastHeaders: string[] | undefined;
  declare private _fastHdrMask: number;
  declare private readonly _drain: DrainStateRef | undefined;
  declare private _contentLength: number;
  declare private _cold: NodeContextCold | undefined;
  declare private _query: QueryParams | undefined;
  /** @internal */
  declare _publishedCanonicalPath: string | undefined;
  declare private _maxBodySize: number | undefined;
  /** @internal */
  declare _settleDeadlineId: number;

  constructor(
    req: IncomingMessage,
    res: ServerResponse,
    options?: NodeContextOptions,
    knownMethod?: HttpMethod,
    knownPath?: string,
    knownQueryStart?: number
  ) {
    const hasKnown = knownMethod !== undefined && knownPath !== undefined;
    const method = hasKnown ? knownMethod : normalizeMethod(req.method);
    const qStart = hasKnown ? (knownQueryStart ?? -1) : parseTargetInto(req.url ?? '/');
    const isBodyless =
      method === 'GET' || method === 'HEAD' || method === 'OPTIONS' || method === 'TRACE';
    let flags = isBodyless ? NODE_RES_BODYLESS_METHOD : 0;
    if (qStart >= 0) {
      flags |= NODE_RES_HAS_QUERY;
      if (qStart > 0 && qStart < 4096) flags |= qStart << NODE_RES_QSTART_SHIFT;
    }

    this._resFlags = flags;
    this._req = req;
    this._res = res;
    this._method = method;
    this.path = hasKnown ? knownPath : TARGET_SLOT.path;
    this.status = 200;
    this.params = EMPTY_PARAMS;
    this._resBody = null;
    this.body = undefined;
    this._next = null;
    this._record = undefined;
    this._fastHeaders = undefined;
    this._fastHdrMask = 0;
    this._drain = options
      ? (options as unknown as Record<symbol, DrainStateRef | undefined>)[DRAIN_STATE_KEY]
      : undefined;
    this._contentLength = isBodyless ? 0 : -2;
    this._cold = undefined;
    this._query = undefined;
    this._publishedCanonicalPath = undefined;
    this._settleDeadlineId = 0;
    this._maxBodySize = options?.maxBodySize;

    const proxy = options?.proxy;
    if (proxy !== undefined && proxy !== false) {
      this._ensureCold().cachedIp = this.getClientIp(req, proxy);
    }
  }

  private _ensureCold(): NodeContextCold {
    return (this._cold ??= new NodeContextCold());
  }

  /** @internal */
  get _routeMiss404(): boolean {
    return (this._resFlags & NODE_RES_ROUTE_MISS_404) !== 0;
  }

  set _routeMiss404(value: boolean) {
    if (value) this._resFlags |= NODE_RES_ROUTE_MISS_404;
    else this._resFlags &= ~NODE_RES_ROUTE_MISS_404;
  }

  /** @internal */
  get _canonicalValuePath(): string | undefined {
    return this._cold?.canonicalValuePath;
  }

  set _canonicalValuePath(value: string | undefined) {
    if (value !== undefined) this._ensureCold().canonicalValuePath = value;
    else if (this._cold !== undefined) this._cold.canonicalValuePath = undefined;
  }

  /** @internal */
  get _canonicalForPath(): string | undefined {
    return this._cold?.canonicalForPath;
  }

  set _canonicalForPath(value: string | undefined) {
    if (value !== undefined) this._ensureCold().canonicalForPath = value;
    else if (this._cold !== undefined) this._cold.canonicalForPath = undefined;
  }

  /** @internal */
  get _guardCache(): unknown {
    return this._cold?.guardCache;
  }

  set _guardCache(value: unknown) {
    if (value !== undefined) this._ensureCold().guardCache = value;
    else if (this._cold !== undefined) this._cold.guardCache = undefined;
  }

  get method(): HttpMethod {
    return this._method;
  }

  get runtime(): Runtime {
    return getRuntime();
  }

  get platform(): PlatformId | undefined {
    return undefined;
  }

  get headers(): IncomingHeaders {
    return (this._resFlags & NODE_RES_HEADERS_OVERRIDE) !== 0
      ? this._cold!.headersOverride!
      : this._req.headers;
  }

  set headers(value: IncomingHeaders) {
    this._resFlags |= NODE_RES_HEADERS_OVERRIDE;
    this._ensureCold().headersOverride = value;
  }

  get url(): string {
    return this._req.url ?? '/';
  }

  get originalPath(): string {
    return this._cold?.originalPath ?? this.path;
  }

  set originalPath(value: string) {
    this._ensureCold().originalPath = value;
  }

  get query(): QueryParams {
    const cached = this._query;
    if (cached !== undefined) return cached;
    const flags = this._resFlags;
    if ((flags & NODE_RES_HAS_QUERY) === 0) return EMPTY_QUERY;
    const raw = this._req.url ?? '/';
    const packed = (flags & NODE_RES_QSTART_MASK) >>> NODE_RES_QSTART_SHIFT;
    const q = packed > 0 && raw.charCodeAt(packed) === 0x3f ? packed : raw.indexOf('?');
    if (q < 0) return EMPTY_QUERY;
    const hash = raw.indexOf('#', q + 1);
    return (this._query = parseQueryRange(hash < 0 ? raw : raw.slice(0, hash), q + 1));
  }

  set query(value: QueryParams) {
    this._query = value;
  }

  get ip(): string {
    const cold = this._ensureCold();
    return cold.cachedIp ?? (cold.cachedIp = this._req.socket.remoteAddress ?? '');
  }

  get cookies(): CookieCapability {
    return this._cold?.cookies ?? UNINITIALIZED_COOKIES;
  }

  set cookies(value: CookieCapability) {
    this._ensureCold().cookies = value;
  }

  get state(): ContextState {
    return (this._ensureCold().state ??= {});
  }

  set state(value: ContextState) {
    this._ensureCold().state = value;
  }

  _peekState(): ContextState | undefined {
    return this._cold?.state;
  }

  get bodyLength(): number | undefined {
    const cached = this._contentLength;
    if (cached >= -1) return cached === -1 ? undefined : cached;
    const rawVal: unknown =
      (this._resFlags & NODE_RES_HEADERS_OVERRIDE) !== 0
        ? this.get('content-length')
        : this._req.headers['content-length'];
    const raw =
      typeof rawVal === 'string'
        ? rawVal
        : Array.isArray(rawVal) && typeof rawVal[0] === 'string'
          ? rawVal[0]
          : undefined;
    const parsed = raw ? +raw : -1;
    const len = Number.isInteger(parsed) && parsed >= 0 ? parsed : -1;
    this._contentLength = len;
    return len === -1 ? undefined : len;
  }

  get bodySource(): BodySource {
    const cold = this._ensureCold();
    if (cold.bodySource !== undefined) return cold.bodySource;
    if ((this._resFlags & NODE_RES_BODYLESS_METHOD) !== 0) {
      return (cold.bodySource = createNodeEmptyBodySource());
    }
    const maxBodySize = this._maxBodySize;
    const src =
      maxBodySize === undefined
        ? new NodeBodySource(this._req, undefined, this._res)
        : new NodeBodySource(
            this._req,
            { limit: maxBodySize, hardLimit: maxBodySize },
            this._res
          );
    if ((this._resFlags & NODE_RES_BODY_CONSUMED) !== 0) {
      src._markConsumed();
    }
    return (cold.bodySource = src);
  }

  /** @internal */
  get [DISPATCH_SETTLED_SYNC](): boolean | undefined {
    return (this._resFlags & NODE_RES_SETTLED_SYNC) !== 0 ? true : undefined;
  }

  set [DISPATCH_SETTLED_SYNC](value: boolean | undefined) {
    if (value) this._resFlags |= NODE_RES_SETTLED_SYNC;
    else this._resFlags &= ~NODE_RES_SETTLED_SYNC;
  }

  /** @internal */
  get _telActive(): boolean {
    return (this._resFlags & NODE_RES_HAS_TELEMETRY) !== 0;
  }

  get [TELEMETRY_CARRIER_KEY](): unknown {
    return (this._resFlags & NODE_RES_HAS_TELEMETRY) !== 0 ? this._cold?.telCarrier : undefined;
  }

  set [TELEMETRY_CARRIER_KEY](value: unknown) {
    this._resFlags |= NODE_RES_HAS_TELEMETRY;
    this._ensureCold().telCarrier = value;
  }

  get [STREAM_OBSERVER_KEY](): unknown {
    return (this._resFlags & NODE_RES_HAS_TELEMETRY) !== 0 ? this._cold?.telStreamObs : undefined;
  }

  set [STREAM_OBSERVER_KEY](value: unknown) {
    this._resFlags |= NODE_RES_HAS_TELEMETRY;
    this._ensureCold().telStreamObs = value;
  }

  get [INGRESS_TIME_KEY](): number | undefined {
    if ((this._resFlags & NODE_RES_HAS_TELEMETRY) === 0) return undefined;
    const ms = this._cold?.ingressMs ?? -1;
    return ms >= 0 ? ms : undefined;
  }

  set [INGRESS_TIME_KEY](value: number | undefined) {
    this._resFlags |= NODE_RES_HAS_TELEMETRY;
    this._ensureCold().ingressMs = value ?? -1;
  }

  /** @internal */
  get [TIMED_OUT_KEY](): boolean | undefined {
    return (this._resFlags & NODE_RES_TIMED_OUT) !== 0 ? true : undefined;
  }

  set [TIMED_OUT_KEY](value: boolean | undefined) {
    if (value) this._resFlags |= NODE_RES_TIMED_OUT;
    else this._resFlags &= ~NODE_RES_TIMED_OUT;
  }

  /** @internal */
  setNext(fn: () => Promise<void>): void {
    this._next = fn;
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

  readBody<T = unknown>(): Promise<T> {
    return readContextBody<T>(this);
  }

  get responded(): boolean {
    const rec = this._record;
    return rec !== undefined ? rec.committed : (this._resFlags & NODE_RES_COMMITTED) !== 0;
  }

  markResponded(): void {
    this._ensureRecord().commit();
  }

  /** @internal */
  get [OUTGOING_RESPONSE](): OutgoingResponseHandle {
    return this._ensureRecord();
  }

  /** @internal */
  [TRY_SKIP_UNCOMPRESSED](threshold: number): boolean {
    return (
      this._record === undefined &&
      (this._resFlags & NODE_RES_COMMITTED) !== 0 &&
      typeof this._resBody === 'string' &&
      this._resBody.length * 3 < threshold
    );
  }

  _readTextFastWithin<T>(
    limit: number,
    transform: (text: string) => T | PromiseLike<T>,
    onReadError: (err: unknown) => never
  ): Promise<T> | undefined {
    if (this._cold?.bodySource !== undefined || (this._resFlags & NODE_RES_BODYLESS_METHOD) !== 0) {
      return undefined;
    }
    if ((this._resFlags & NODE_RES_BODY_CONSUMED) !== 0) {
      try {
        onReadError(new BodyConsumedError());
      } catch (mapped: unknown) {
        return Promise.reject(toBodyReadError(mapped));
      }
    }
    const maxBodySize = this._maxBodySize;
    const effectiveLimit = resolveBodyLimit(maxBodySize, limit);
    const req = this._req;
    const rawCl = req.headers['content-length'];
    if (typeof rawCl !== 'string' || rawCl.length === 0) return undefined;
    let cl = 0;
    for (let i = 0; i < rawCl.length; i++) {
      const code = rawCl.charCodeAt(i);
      if (code < 0x30 || code > 0x39) return undefined;
      cl = cl * 10 + (code - 0x30);
    }
    if (cl > effectiveLimit) {
      try {
        onReadError(new BodyTooLargeError(effectiveLimit, cl));
      } catch (mapped: unknown) {
        return Promise.reject(toBodyReadError(mapped));
      }
    }
    if (req.readableAborted || req.destroyed) {
      try {
        onReadError(new RequestAbortedError());
      } catch (mapped: unknown) {
        return Promise.reject(toBodyReadError(mapped));
      }
    }
    this._resFlags |= NODE_RES_BODY_CONSUMED;
    if (req.readableEnded) {
      try {
        return Promise.resolve(transform(''));
      } catch (err: unknown) {
        try {
          onReadError(err);
        } catch (mapped: unknown) {
          return Promise.reject(toBodyReadError(mapped));
        }
      }
    }

    const res = this._res;
    let resolve!: (value: T | PromiseLike<T>) => void;
    let reject!: (reason?: unknown) => void;
    const promise = new Promise<T>((resolvePromise, rejectPromise) => {
      resolve = resolvePromise;
      reject = rejectPromise;
    });
    const reqWithState = req as IncomingWithFastState;
    reqWithState[FAST_BODY_STATE] = {
      resolve: resolve as (value: unknown) => void,
      reject,
      transform,
      onReadError,
      res,
      limit: effectiveLimit,
      expectedLength: cl,
      firstChunk: undefined,
      extraChunks: undefined,
      totalLength: 0,
      settled: false,
    };
    reqWithState.on('data', onFastBodyData);
    reqWithState.on('end', onFastBodyEnd);
    reqWithState.on('error', onFastBodyAbort);
    if (req.httpVersionMajor >= 2) reqWithState.on('close', onFastBodyAbort);
    return promise;
  }

  _adoptWebResponse(response: Response): boolean {
    if (this.responded || this._res.headersSent) {
      void response.body?.cancel().catch((): undefined => undefined);
      return true;
    }

    this.status = response.status;
    const headers = response.headers;
    const hasGetSetCookie = typeof headers.getSetCookie === 'function';
    if (hasGetSetCookie) {
      const cookies = headers.getSetCookie();
      for (const cookie of cookies) {
        this.set('set-cookie', cookie);
      }
    }
    headers.forEach((value, name) => {
      const lower = name.toLowerCase();
      if (lower === 'set-cookie') {
        if (!hasGetSetCookie) this.set('set-cookie', value);
        return;
      }
      if (
        lower === 'content-encoding' ||
        lower === 'content-length' ||
        lower === 'transfer-encoding'
      ) {
        return;
      }
      this.set(name, value);
    });

    const body = response.body;
    if (body === null || isBodylessResponse(this._method, response.status)) {
      if (body !== null) {
        void body.cancel().catch((): undefined => undefined);
      }
      this.send(null);
      return true;
    }

    this.send(body);
    return true;
  }

  private getClientIp(req: IncomingMessage, proxy: ProxyTrust): string {
    const directIp = req.socket.remoteAddress ?? '';
    return resolveClientIp(
      (name) => {
        const value = req.headers[name];
        return Array.isArray(value) ? value.join(', ') : value;
      },
      { trust: proxy, directIp, peerIp: directIp }
    );
  }

  get raw(): NodeRawHttp {
    const cold = this._ensureCold();
    let pair = cold.raw;
    if (pair === undefined) {
      if (this._drain !== undefined && !(this._req.httpVersionMajor >= 2)) {
        attachDrainWriteHead(this._res, this._drain);
      }
      pair = cold.raw = { req: this._req, res: this._res };
    }
    return pair;
  }

  private _ensureRecord(): OutgoingResponse {
    let record = this._record;
    if (record !== undefined) return record;
    record = new OutgoingResponse();
    const fastHeaders = this._fastHeaders;
    if (fastHeaders !== undefined) {
      this._fastHeaders = undefined;
      for (let i = 0; i < fastHeaders.length; i += 2) {
        record.set(fastHeaders[i]!, fastHeaders[i + 1]!);
      }
    }
    const flags = this._resFlags;
    if ((flags & NODE_RES_COMMITTED) !== 0 && (flags & NODE_RES_FLUSHED) === 0) {
      record.status = this.status;
      record.setBody(this._resBody, kindContentType(flags));
    }
    if ((flags & (NODE_RES_FLUSHING | NODE_RES_FLUSHED)) !== 0) {
      record.enterFlush();
      if ((flags & NODE_RES_FLUSHED) !== 0) record.finishFlush(true);
    }
    this._record = record;
    return record;
  }

  private _applyStatusOrOptions(
    statusOrOptions: number | ResponseOptions | undefined,
    method: 'json' | 'send' | 'html'
  ): boolean {
    return applyStatusOrOptions(this, statusOrOptions, method);
  }

  private _commitFastKind(body: string, kindFlag: number): boolean {
    if (this._record === undefined && (this._resFlags & NODE_RES_FLUSHED) === 0) {
      this._resBody = body;
      this._resFlags = (this._resFlags & ~NODE_RES_KIND_MASK) | NODE_RES_COMMITTED | kindFlag;
      return true;
    }
    return false;
  }

  private prepareStreamOut(hasContentType: boolean): void {
    if (!hasContentType) this._ensureRecord().set('Content-Type', BINARY_CONTENT_TYPE);
    this.applyRecordHead();
  }

  json(data: unknown, statusOrOptions?: number | ResponseOptions): void {
    if (this._res.headersSent) return;
    if ((this._resFlags & NODE_RES_FLUSHING) !== 0) this._ensureRecord();
    if (!this._applyStatusOrOptions(statusOrOptions, 'json')) return;
    const serialized = serializeJson(data);
    if (this._commitFastKind(serialized, NODE_RES_KIND_JSON)) return;
    const rec = this._ensureRecord();
    rec.status = this.status;
    rec.setBody(serialized, JSON_CONTENT_TYPE);
  }

  send(data: ResponseBody, statusOrOptions?: number | ResponseOptions): void {
    if (this.responded || this._res.headersSent) return;
    this._applyStatusOrOptions(statusOrOptions, 'send');

    const outgoing = this._ensureRecord();
    outgoing.status = this.status;
    const hasCt = outgoing.hasHeader('Content-Type') || this._res.hasHeader('Content-Type');
    if (data === null || data === undefined) {
      outgoing.setBody(null);
      return;
    }
    if (typeof data === 'string') {
      outgoing.setBody(data, hasCt ? undefined : TEXT_CONTENT_TYPE);
      return;
    }
    const binCt = hasCt ? undefined : BINARY_CONTENT_TYPE;
    if (data instanceof Uint8Array || data instanceof ArrayBuffer) {
      outgoing.setBody(
        Buffer.isBuffer(data)
          ? data
          : data instanceof Uint8Array
            ? Buffer.from(data.buffer, data.byteOffset, data.byteLength)
            : Buffer.from(data),
        binCt
      );
      return;
    }
    const bodyless = isBodylessResponse(this._method, outgoing.status);
    if (typeof (data as NodeStreamLike).pipe === 'function') {
      if (bodyless) {
        (data as NodeStreamLike & { destroy?: () => void }).destroy?.();
        outgoing.setBody(null);
      } else {
        this.sendNodeStream(data as NodeStreamLike, hasCt);
      }
      return;
    }
    if (typeof (data as WebStreamLike).getReader === 'function' && 'locked' in (data as WebStreamLike)) {
      if (bodyless) {
        void (data as ReadableStream<Uint8Array>).cancel().catch((): undefined => undefined);
        outgoing.setBody(null);
      } else {
        const reader = (data as ReadableStream<Uint8Array>).getReader();
        this.prepareStreamOut(hasCt);
        void this._pumpWebStream(this._res, reader, true, false);
      }
      return;
    }
    if (typeof data === 'object') {
      this.json(data);
      return;
    }
    outgoing.setBody(String(data), hasCt ? undefined : TEXT_CONTENT_TYPE);
  }

  html(content: string, statusOrOptions?: number | ResponseOptions): void {
    if (this._res.headersSent) return;
    if (!this._applyStatusOrOptions(statusOrOptions, 'html')) return;
    if (this._commitFastKind(content, NODE_RES_KIND_HTML)) return;
    const rec = this._ensureRecord();
    rec.status = this.status;
    rec.setBody(content, HTML_CONTENT_TYPE);
  }

  redirect(url: string, status: 301 | 302 | 303 | 307 | 308 = 302): void {
    if (this._res.headersSent || this.responded) return;
    const rec = this._ensureRecord();
    rec.status = status;
    rec.set('Location', url);
    rec.setBody(`Redirecting to ${url}`, TEXT_CONTENT_TYPE);
  }

  private _stream<W extends BaseStreamWriter>(
    key: keyof WebStreamRunners,
    run: StreamRun<W>,
    options?: StreamOptions
  ): Promise<void> {
    const resolved = NODE_STREAMS();
    if (typeof (resolved as Promise<WebStreamRunners>).then !== 'function') {
      const fn = (resolved as WebStreamRunners)[key] as unknown as (
        c: NodeContext,
        r: StreamRun<W>,
        o?: StreamOptions
      ) => Promise<void>;
      return options === undefined ? fn(this, run) : fn(this, run, options);
    }
    return (resolved as Promise<WebStreamRunners>).then((m) => {
      const fn = m[key] as unknown as (
        c: NodeContext,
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

  /** @internal */
  private commitDefaultUnanswered(record: OutgoingResponse): void {
    record.status = this.status;
    if (this.status >= LAST_RESORT_ERROR_STATUS) {
      record.setBody(JSON.stringify(unansweredErrorBody(this.status)), JSON_CONTENT_TYPE);
    } else if (!isBodylessResponse('', this.status)) {
      record.set('Content-Type', TEXT_CONTENT_TYPE);
      record.commit();
    } else {
      record.commit();
    }
  }

  private writeHeadAndEnd(
    res: ServerResponse,
    status: number,
    head: OutgoingHttpHeaders | undefined,
    body: string | Uint8Array | null,
    bodyless?: boolean
  ): void {
    if (head !== undefined) res.writeHead(status, head);
    else res.writeHead(status);
    if (body === null || (bodyless ?? isBodylessResponse(this._method, status))) res.end();
    else res.end(body);
    if (status >= 400 && this._req.httpVersionMajor >= 2) {
      closeHttp2AfterResponseFinish(this._req, res);
    }
  }

  private flushBareJson(res: ServerResponse, flags: number): void {
    const body = this._resBody ?? '';
    const status = this.status;
    this._resFlags = flags | NODE_RES_FLUSHING;
    let nextFlags = flags & ~NODE_RES_FLUSHING;
    try {
      const drain = this._drain;
      const draining = (drain?.draining ?? false) && !(this._req.httpVersionMajor >= 2);
      const statusBodyless = isBodylessResponse('', status);
      const suppressBody = statusBodyless || this._method === 'HEAD';
      const arr = this._fastHeaders;
      let head: OutgoingHttpHeaders | undefined;
      if (arr !== undefined) {
        if (!statusBodyless) {
          arr.push('Content-Type', JSON_CONTENT_TYPE, 'Content-Length', contentLengthHeader(utf8ByteLength(body)));
        }
        if (draining) arr.push('Connection', 'close');
        if (isNativeWriteHead(res)) {
          head = arr as unknown as OutgoingHttpHeaders;
        } else {
          head = createNullProtoBag();
          for (let i = 0; i < arr.length; i += 2) head[arr[i]!] = arr[i + 1]!;
        }
      } else if (!statusBodyless) {
        const byteLen = contentLengthHeader(utf8ByteLength(body));
        if (!draining && isNativeWriteHead(res)) {
          head = { 'Content-Type': JSON_CONTENT_TYPE, 'Content-Length': byteLen };
        } else {
          head = createNullProtoBag();
          head['Content-Type'] = JSON_CONTENT_TYPE;
          head['Content-Length'] = byteLen;
          if (draining) head.Connection = 'close';
        }
      } else if (draining) {
        res.setHeader('Connection', 'close');
      }
      this.writeHeadAndEnd(res, status, head, suppressBody ? null : body, suppressBody);
      nextFlags = (flags & ~NODE_RES_FLUSHING) | NODE_RES_FLUSHED;
    } finally {
      this._resFlags = nextFlags;
    }
  }

  flushResponse(): void {
    const res = this._res;
    if (res.headersSent) return;
    const flags = this._resFlags;
    if (
      this._record === undefined &&
      (flags &
        (NODE_RES_COMMITTED | NODE_RES_FLUSHING | NODE_RES_FLUSHED | NODE_RES_KIND_MASK)) ===
        (NODE_RES_COMMITTED | NODE_RES_KIND_JSON) &&
      this._resBody !== null
    ) {
      this.flushBareJson(res, flags);
      return;
    }
    this.flushSlowResponse(res);
  }

  private flushSlowResponse(res: ServerResponse): void {
    const record = this._ensureRecord();
    if (!record.committed) this.commitDefaultUnanswered(record);
    if (!record.enterFlush()) return;
    let succeeded = false;
    try {
      const body = record.body;
      const head = this.nodeHeaders(
        record,
        body,
        this._drain?.draining === true && !(this._req.httpVersionMajor >= 2)
      );
      this.writeHeadAndEnd(res, record.status, head, body);
      succeeded = true;
    } finally {
      record.finishFlush(succeeded);
    }
  }

  private applyRecordHead(): void {
    const res = this._res;
    const out = this._ensureRecord();
    out.status = this.status;
    out.commit();
    if (
      this._drain?.draining === true &&
      !(this._req.httpVersionMajor >= 2) &&
      !res.hasHeader('Connection')
    ) {
      res.setHeader('Connection', 'close');
    }
    out.flush((record) => {
      res.statusCode = record.status;
      if (record.contentType !== undefined && !res.hasHeader('Content-Type')) {
        res.setHeader('Content-Type', record.contentType);
      }
      const n = record.extraHeaderCount();
      if (n > 0) {
        const names = record.extraHeaderNames();
        const values = record.extraHeaderValues();
        if (!record.hasMultiHeaders()) {
          for (let i = 0; i < n; i++) {
            const name = names[i];
            const val = values[i];
            if (name !== undefined && val !== undefined && !res.hasHeader(name)) {
              res.setHeader(name, val);
            }
          }
        } else {
          let addedFromRecord: Set<string> | undefined;
          for (let i = 0; i < n; i++) {
            const name = names[i];
            const val = values[i];
            if (name === undefined || val === undefined) continue;
            if (
              name.length === 10 &&
              (name.charCodeAt(0) | 0x20) === 0x73 &&
              sameHeaderName(name, 'set-cookie')
            ) {
              res.appendHeader(name, val);
              continue;
            }
            const lower = name.toLowerCase();
            if (!res.hasHeader(name)) {
              res.setHeader(name, val);
              (addedFromRecord ??= new Set()).add(lower);
            } else if (addedFromRecord?.has(lower)) {
              res.appendHeader(name, val);
            }
          }
        }
      }
    });
  }

  private nodeHeaders(
    record: OutgoingResponse,
    body: string | Uint8Array | null,
    draining = false
  ): OutgoingHttpHeaders {
    const headers = createNullProtoBag() as OutgoingHttpHeaders;
    const noBodyStatus = isBodylessResponse('', record.status);

    const contentType = record.contentType;
    if ((!noBodyStatus || record.hasExplicitContentType()) && contentType !== undefined) {
      headers['Content-Type'] = contentType;
    }

    const extraCount = record.extraHeaderCount();
    if (extraCount > 0) {
      const names = record.extraHeaderNames();
      const values = record.extraHeaderValues();
      const simple =
        !record.hasMultiHeaders() && (contentType === undefined || !record.hasExplicitContentType());
      for (let i = 0; i < extraCount; i++) {
        const name = names[i];
        const value = values[i];
        if (name === undefined || value === undefined) continue;
        if (simple || !Object.hasOwn(headers, name)) {
          headers[name] = value;
          continue;
        }
        const existing = headers[name];
        headers[name] = Array.isArray(existing) ? [...existing, value] : [String(existing), value];
      }
    }

    if (!noBodyStatus && body !== null) {
      headers['Content-Length'] = String(
        typeof body === 'string' ? utf8ByteLength(body) : body.byteLength
      );
    }
    if (draining && !(this._req.httpVersionMajor >= 2) && headers.Connection === undefined) {
      headers.Connection = 'close';
    }

    return headers;
  }

  private sendNodeStream(data: NodeStreamLike, hasContentType: boolean): void {
    const stream = data as unknown as NodeJS.ReadableStream;
    if (typeof (stream as { on?: unknown }).on !== 'function') {
      // ax-allow: web-spec
      throw new TypeError('Invalid Node stream');
    }
    const res = this._res;
    this.prepareStreamOut(hasContentType);
    recordStreamProgress(res);
    const onData = (): void => {
      recordStreamProgress(res);
    };
    stream.on('data', onData);
    pipeline(stream, res, (err) => {
      if (typeof (stream as { off?: unknown }).off === 'function') {
        (stream as unknown as { off(ev: string, fn: () => void): void }).off('data', onData);
      } else if (typeof (stream as { removeListener?: unknown }).removeListener === 'function') {
        (stream as unknown as { removeListener(ev: string, fn: () => void): void }).removeListener('data', onData);
      }
      if (err && err.name !== 'AbortError' && err.code !== 'ERR_STREAM_PREMATURE_CLOSE') {
        this.writeStreamError(res, err);
      }
    });
  }

  private writeStreamError(res: ServerResponse, err: unknown, withJson = true): void {
    if (res.headersSent) {
      res.destroy(coerceError(err));
      return;
    }
    res.statusCode = 500;
    if (withJson) {
      res.setHeader('Content-Type', JSON_CONTENT_TYPE);
      res.end(INTERNAL_ERROR_JSON);
    } else {
      res.end();
    }
  }

  private _pumpWebStream(
    res: ServerResponse,
    reader: ReadableStreamDefaultReader<Uint8Array>,
    withJson: boolean,
    rethrow: boolean
  ): Promise<void> {
    return pumpWebStreamToRes(res, reader).catch((err: unknown) => {
      if (err instanceof Error && err.name === 'StreamAbortedError') return;
      this.writeStreamError(res, err, withJson);
      if (rethrow) throw coerceError(err);
    });
  }

  /** @internal */
  isAbortedWithoutAlloc(): boolean {
    const ctrl = this._cold?.abortCtrl;
    if (ctrl !== undefined) return ctrl.signal.aborted;
    const req = this._req;
    return (this._res.destroyed && !this._res.writableFinished) || (req.destroyed && !req.complete);
  }

  /** @internal */
  get [RAW_ABORTED_KEY](): boolean {
    return this.isAbortedWithoutAlloc();
  }

  /** @internal */
  _canFlushSync(): boolean {
    return (
      (this._record !== undefined
        ? this._record.committed
        : (this._resFlags & NODE_RES_COMMITTED) !== 0) ||
      (this._resFlags & NODE_RES_SETTLED_SYNC) !== 0
    );
  }

  /** @internal */
  get _resSettleDone(): boolean {
    return (this._resFlags & NODE_RES_SETTLE_DONE) !== 0;
  }

  /** @internal */
  _beginNodeErrorSettle(): boolean {
    if ((this._resFlags & (NODE_RES_SETTLE_DONE | NODE_RES_ERROR_SETTLING)) !== 0) return false;
    this._resFlags |= NODE_RES_ERROR_SETTLING;
    return true;
  }

  /** @internal */
  _claimNodeSettle(): number {
    if ((this._resFlags & NODE_RES_SETTLE_DONE) !== 0) return -1;
    this._resFlags |= NODE_RES_SETTLE_DONE;
    const id = this._settleDeadlineId;
    this._settleDeadlineId = 0;
    return id;
  }

  /** @internal */
  _isAwaitingClientBody(): boolean {
    if ((this._resFlags & NODE_RES_BODYLESS_METHOD) !== 0) return false;
    const req = this._req;
    if (req.complete || req.readableEnded) return false;
    const stream = (req as unknown as { stream?: Http2CompatStream }).stream;
    if (stream?.readableEnded === true) return false;
    return (
      this._cold?.bodySource !== undefined ||
      (req as IncomingWithFastState)[FAST_BODY_STATE] !== undefined ||
      req.listenerCount('data') > 0
    );
  }

  /** @internal */
  _markSlowBodyClose(): void {
    const req = this._req;
    if (req.httpVersionMajor >= 2) return;
    const res = this._res;
    if (!res.headersSent && !res.hasHeader('Connection')) {
      res.setHeader('Connection', 'close');
    }
    if (!res.writableEnded) {
      res.once('finish', () => {
        if (!req.destroyed) req.destroy();
      });
    } else if (!req.destroyed) {
      req.destroy();
    }
  }

  /** @internal */
  get [RAW_SIGNAL_KEY](): AbortSignal | undefined {
    return this._cold?.abortCtrl?.signal;
  }

  /** @internal */
  get [RAW_CLOSE_TARGET_KEY](): ServerResponse {
    return this._res;
  }

  private static readonly _timeoutReasons = new WeakMap<NodeContext, unknown>();
  private static readonly _abortCleanups = new WeakMap<NodeContext, () => void>();

  get signal(): AbortSignal {
    const cold = this._ensureCold();
    let controller = cold.abortCtrl;
    if (controller === undefined) {
      const ctrl = new AbortController();
      cold.abortCtrl = ctrl;
      controller = ctrl;
      if ((this._resFlags & NODE_RES_TIMED_OUT) !== 0) {
        const reason = NodeContext._timeoutReasons.get(this);
        ctrl.abort(reason ?? new Error('Request timeout'));
        return ctrl.signal;
      }
      const req = this._req;
      const res = this._res;
      const cleanup = (): void => {
        if (typeof res.off === 'function') res.off('close', onResClose);
        else if (typeof res.removeListener === 'function') res.removeListener('close', onResClose);
        if (typeof req.off === 'function') req.off('close', onReqClose);
        else if (typeof req.removeListener === 'function') req.removeListener('close', onReqClose);
        NodeContext._abortCleanups.delete(this);
      };
      const onResClose = (): void => {
        cleanup();
        if (!res.writableFinished && !ctrl.signal.aborted) ctrl.abort();
      };
      const onReqClose = (): void => {
        if (!req.complete) {
          cleanup();
          if (!ctrl.signal.aborted) ctrl.abort();
        }
      };
      NodeContext._abortCleanups.set(this, cleanup);
      res.on('close', onResClose);
      req.on('close', onReqClose);
    }
    return controller.signal;
  }

  triggerTimeout(reason?: unknown): void {
    this._resFlags |= NODE_RES_TIMED_OUT;
    if (reason !== undefined) {
      NodeContext._timeoutReasons.set(this, reason);
    }
    NodeContext._abortCleanups.get(this)?.();
    const controller = this._cold?.abortCtrl;
    if (controller !== undefined && !controller.signal.aborted) {
      controller.abort(reason ?? new Error('Request timeout'));
    }
  }

  sendStream(source: ReadableStream<Uint8Array>): Promise<void> {
    if (this.responded || this._res.headersSent) return Promise.resolve();
    const reader = source.getReader();
    this.applyRecordHead();
    return this._pumpWebStream(this._res, reader, false, true);
  }

  /** @internal */
  [STREAM_SINK_KEY](): NodeStreamSink | undefined {
    if (this.sendStream !== NodeContext.prototype.sendStream) return undefined;
    if (this.responded || this._res.headersSent) return undefined;
    return createNodeStreamSink(this._res, () => {
      this.applyRecordHead();
    });
  }

  [SET_TRUSTED_HEADERS](names: readonly string[], values: readonly string[], mask = -1): void {
    const rec = this._record;
    if (rec !== undefined) {
      for (let i = 0; i < names.length; i++) rec.set(names[i]!, values[i]!);
      return;
    }
    if ((this._resFlags & (NODE_RES_FLUSHING | NODE_RES_FLUSHED)) !== 0) {
      for (let i = 0; i < names.length; i++) this.set(names[i]!, values[i]!);
      return;
    }
    if ((this._fastHdrMask & mask) === 0 && mask !== -1) {
      const arr = (this._fastHeaders ??= []);
      this._fastHdrMask |= mask;
      for (let i = 0; i < names.length; i++) arr.push(names[i]!, values[i]!);
      return;
    }
    for (let i = 0; i < names.length; i++) this._setFastHeader(names[i]!, values[i]!);
  }

  private _setFastHeader(field: string, str: string): void {
    const arr = (this._fastHeaders ??= []);
    const bit = hdrBit(field);
    if ((this._fastHdrMask & bit) !== 0) {
      for (let i = 0; i < arr.length; i += 2) {
        if (sameHeaderName(arr[i]!, field)) {
          arr[i] = field;
          arr[i + 1] = str;
          return;
        }
      }
    }
    this._fastHdrMask |= bit;
    arr.push(field, str);
  }

  set(field: string, value: string | number | string[]): void {
    const out =
      this._record ??
      ((this._resFlags & (NODE_RES_FLUSHING | NODE_RES_FLUSHED)) !== 0
        ? this._ensureRecord()
        : undefined);
    if (out !== undefined) {
      if (out.set(field, value) && out.flushing) {
        if (
          !Array.isArray(value) &&
          field.length === 10 &&
          (field.charCodeAt(0) | 32) === 0x73 &&
          sameHeaderName(field, 'set-cookie')
        ) {
          this._res.appendHeader(field, String(value));
        } else {
          this._res.setHeader(field, value);
        }
      }
      return;
    }
    if (typeof value !== 'string' || specialHeaderMask(field) !== 0) {
      this._ensureRecord().set(field, value);
      return;
    }
    assertHeaderSafe(field, value);
    this._setFastHeader(field, value);
  }

  [GET_RESPONSE_HEADER_KEY](field: string): string | number | string[] | undefined {
    const rec = this._record;
    if (rec !== undefined) {
      const val = rec.getHeader(field);
      if (val !== undefined) return val;
    } else if (this._fastHdrMask !== 0) {
      const bit = hdrBit(field);
      if ((this._fastHdrMask & bit) !== 0) {
        const arr = this._fastHeaders;
        if (arr !== undefined) {
          for (let i = 0; i < arr.length; i += 2) {
            if (sameHeaderName(arr[i]!, field)) return arr[i + 1];
          }
        }
      }
    }
    return this._res.getHeader(field);
  }

  [REMOVE_RESPONSE_HEADER_KEY](field: string): void {
    const rec =
      this._record ?? (this._fastHdrMask !== 0 ? this._ensureRecord() : undefined);
    rec?.removeHeader(field);
    this._res.removeHeader(field);
  }

  get(field: string): string | undefined {
    if ((this._resFlags & NODE_RES_HEADERS_OVERRIDE) !== 0) {
      const override = this._cold!.headersOverride!;
      const lower = field.toLowerCase();
      const direct = Object.hasOwn(override, field)
        ? override[field]
        : Object.hasOwn(override, lower)
          ? override[lower]
          : undefined;
      if (direct !== undefined) return Array.isArray(direct) ? direct[0] : direct;
      for (const key of Object.keys(override)) {
        if (key.toLowerCase() === lower) {
          const value = override[key];
          return Array.isArray(value) ? value[0] : value;
        }
      }
      return undefined;
    }
    const headers = this._req.headers;
    let value = headers[field];
    if (value === undefined) {
      const lower = field.toLowerCase();
      if (lower !== field) value = headers[lower];
    }
    return Array.isArray(value) ? value[0] : value;
  }
}

export function createNodeContext(
  req: IncomingMessage,
  res: ServerResponse,
  options?: NodeContextOptions,
  knownMethod?: HttpMethod,
  knownPath?: string,
  knownQueryStart?: number
): NodeContext {
  return new NodeContext(req, res, options, knownMethod, knownPath, knownQueryStart);
}
