import { toError as coerceError } from '@nextrush/errors';
import {
  BodyConsumedError,
  BodyTooLargeError,
  createNullProtoBag,
  getRuntime,
  isBodylessResponse,
  LAST_RESORT_ERROR_STATUS,
  OutgoingResponse,
  RequestAbortedError,
  resolveClientIp,
  unansweredErrorBody,
  WebContextBase,
  type WebStreamRunners,
} from '@nextrush/runtime';
let cachedNodeStreams: WebStreamRunners | Promise<WebStreamRunners> | undefined;
const NODE_STREAMS = (): WebStreamRunners | Promise<WebStreamRunners> =>
  (cachedNodeStreams ??= import('@nextrush/stream').then(
    (m) => (cachedNodeStreams = m as unknown as WebStreamRunners)
  ));

const STREAM_SINK_KEY = Symbol.for('nr.streamSink');
const RAW_ABORTED_KEY = Symbol.for('nr.rawAborted');
const RAW_SIGNAL_KEY = Symbol.for('nr.rawSignal');
const RAW_CLOSE_TARGET_KEY = Symbol.for('nr.rawCloseTarget');
import {
  hdrBit,
  type AdapterContext,
  type BodySource,
  type IncomingHeaders,
  type NodeStreamLike,
  type ProxyTrust,
  type RawHttp,
  type ResponseBody,
  type ResponseOptions,
  type Runtime,
  type WebStreamLike,
} from '@nextrush/types';
import { ServerResponse, type IncomingMessage, type OutgoingHttpHeaders } from 'node:http';
import { pipeline } from 'node:stream';
import { createEmptyBodySource, NodeBodySource } from './body-source';
import { createNodeStreamSink, pumpWebStreamToRes, type NodeStreamSink } from './stream-pump';

const FAST_BODY_STATE = Symbol('nextrush.fastBodyState');

interface FastBodyReadState<T = unknown> {
  readonly resolve: (value: T | PromiseLike<T>) => void;
  readonly reject: (reason?: unknown) => void;
  readonly transform: (text: string) => T | PromiseLike<T>;
  readonly onReadError: (err: unknown) => never;
  readonly res: ServerResponse;
  readonly limit: number;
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
  req.off('close', onFastBodyAbort);
  return true;
}

function failFastRead(state: FastBodyReadState, err: unknown): void {
  try {
    state.onReadError(err);
  } catch (mapped: unknown) {
    state.reject(toError(mapped));
    return;
  }
  state.reject(toError(err));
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
    chunk = Buffer.from(rawChunk.buffer, rawChunk.byteOffset, rawChunk.byteLength);
  } else {
    if (cleanupFastRead(this, state)) failFastRead(state, new TypeError('Unexpected body chunk type'));
    this.destroy();
    return;
  }
  state.totalLength += chunk.length;
  if (state.totalLength > state.limit) {
    const res = state.res;
    if (cleanupFastRead(this, state)) {
      if (!res.headersSent) res.setHeader('Connection', 'close');
      failFastRead(state, new BodyTooLargeError(state.limit, state.totalLength));
    }
    this.pause();
    if (!res.writableEnded) {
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
}

function onFastBodyEnd(this: IncomingWithFastState): void {
  const state = this[FAST_BODY_STATE];
  if (state === undefined || !cleanupFastRead(this, state)) return;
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

function toError(err: unknown): Error {
  if (err instanceof Error) return err;
  return new Error(typeof err === 'string' ? err : 'Request body read failed');
}

type NodeRawHttp = RawHttp<IncomingMessage, ServerResponse>;

export interface NodeContextOptions {
  proxy?: ProxyTrust;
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
    if (drainState.draining && !this.headersSent) this.setHeader('Connection', 'close');
    return base.apply(this, args);
  };
  (wrapped as unknown as Record<symbol, boolean>)[NEXTRUSH_DRAIN_WH] = true;
  (res as { writeHead: unknown }).writeHead = wrapped;
}

// eslint-disable-next-line @typescript-eslint/unbound-method
const ORIG_NODE_WRITE_HEAD = ServerResponse.prototype.writeHead;
const SHARED_JSON_HEAD = Object.assign(createNullProtoBag(), {
  'Content-Type': 'application/json',
  'Content-Length': '0',
}) as OutgoingHttpHeaders;

const NODE_RES_COMMITTED = 1 << 0;
const NODE_RES_FLUSHED = 1 << 1;
const NODE_RES_BODYLESS_METHOD = 1 << 2;
const NODE_RES_KIND_JSON = 1 << 5;
const NODE_RES_KIND_MASK = 3 << 5;
const NODE_RES_BODY_CONSUMED = 1 << 9;
const NODE_RES_FLUSHING = 1 << 10;

const JSON_CONTENT_TYPE = 'application/json';
const TEXT_CONTENT_TYPE = 'text/plain;charset=UTF-8';
const BINARY_CONTENT_TYPE = 'application/octet-stream';

const INTERNAL_ERROR_JSON = '{"error":"Internal Server Error"}';

function toNodeError(err: unknown): Error {
  return coerceError(err);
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

export class NodeContext extends WebContextBase<IncomingMessage, ServerResponse> implements AdapterContext {
  declare private readonly _res: ServerResponse;
  declare private readonly _drain: DrainStateRef | undefined;
  declare private _fastHdrMask: number;
  declare private _headersOverride: IncomingHeaders | undefined;

  override get runtime(): Runtime {
    return getRuntime();
  }

  protected override _replayFastHeaders(record: OutgoingResponse, bag: unknown): void {
    const arr = bag as string[];
    for (let i = 0; i < arr.length; i += 2) {
      record.set(arr[i]!, arr[i + 1]!);
    }
  }

  constructor(req: IncomingMessage, res: ServerResponse, options?: NodeContextOptions) {
    super(req as unknown as Request, '', 'node', NODE_STREAMS);
    this._res = res;
    this._drain = options
      ? (options as unknown as Record<symbol, DrainStateRef | undefined>)[DRAIN_STATE_KEY]
      : undefined;
    this._fastHdrMask = 0;
    const proxy = options?.proxy;
    if (proxy !== undefined && proxy !== false) {
      this._setCachedIp(this.getClientIp(req, proxy));
    }
  }

  /** Incoming request headers directly from `node:http`. */
  override get headers(): IncomingHeaders {
    return this._headersOverride ?? (this._req as unknown as IncomingMessage).headers;
  }

  override set headers(value: IncomingHeaders) {
    this._headersOverride = value;
  }

  /** Raw request URL (`path` + query string). */
  override get url(): string {
    return (this._req as unknown as IncomingMessage).url ?? '/';
  }

  /** Client IP address resolved lazily on first read when `proxy` is `false`. */
  override get ip(): string {
    return (
      this._getCachedIp() ??
      this._setCachedIp((this._req as unknown as IncomingMessage).socket.remoteAddress ?? '')
    );
  }

  override get bodySource(): BodySource {
    const cold = this._ensureCold();
    if (cold[0] !== undefined) return cold[0];
    if ((this._resFlags & NODE_RES_BODYLESS_METHOD) !== 0) {
      return (cold[0] = createEmptyBodySource());
    }
    const src = new NodeBodySource(this._req as unknown as IncomingMessage, undefined, this._res);
    if ((this._resFlags & NODE_RES_BODY_CONSUMED) !== 0) {
      src._markConsumed();
    }
    return (cold[0] = src);
  }

  override _readTextFastWithin<T>(
    limit: number,
    transform: (text: string) => T | PromiseLike<T>,
    onReadError: (err: unknown) => never
  ): Promise<T> | undefined {
    if (this._cold?.[0] !== undefined || (this._resFlags & NODE_RES_BODYLESS_METHOD) !== 0) {
      return undefined;
    }
    if ((this._resFlags & NODE_RES_BODY_CONSUMED) !== 0) {
      try {
        onReadError(new BodyConsumedError());
      } catch (mapped: unknown) {
        return Promise.reject(toError(mapped));
      }
    }
    const req = this._req as unknown as IncomingMessage;
    const rawCl = req.headers['content-length'];
    if (typeof rawCl !== 'string' || rawCl.length === 0) return undefined;
    let cl = 0;
    for (let i = 0; i < rawCl.length; i++) {
      const code = rawCl.charCodeAt(i);
      if (code < 0x30 || code > 0x39) return undefined;
      cl = cl * 10 + (code - 0x30);
    }
    if (cl > limit) {
      try {
        onReadError(new BodyTooLargeError(limit, cl));
      } catch (mapped: unknown) {
        return Promise.reject(toError(mapped));
      }
    }
    if (req.readableAborted || req.destroyed) {
      try {
        onReadError(new RequestAbortedError());
      } catch (mapped: unknown) {
        return Promise.reject(toError(mapped));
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
          return Promise.reject(toError(mapped));
        }
      }
    }

    const res = this._res;
    const { promise, resolve, reject } = Promise.withResolvers<T>();
    const reqWithState = req as IncomingWithFastState;
    reqWithState[FAST_BODY_STATE] = {
      resolve: resolve as (value: unknown) => void,
      reject,
      transform: transform,
      onReadError,
      res,
      limit,
      firstChunk: undefined,
      extraChunks: undefined,
      totalLength: 0,
      settled: false,
    };
    reqWithState.on('data', onFastBodyData);
    reqWithState.on('end', onFastBodyEnd);
    reqWithState.on('error', onFastBodyAbort);
    reqWithState.on('close', onFastBodyAbort);
    return promise;
  }

  override _adoptWebResponse(): boolean {
    return false;
  }

  private getClientIp(req: IncomingMessage, proxy: ProxyTrust): string {
    const directIp = req.socket.remoteAddress ?? '';
    return resolveClientIp(
      (name) => {
        const value = req.headers[name];
        return Array.isArray(value) ? value[0] : value;
      },
      { trust: proxy, directIp, peerIp: directIp }
    );
  }

  override get raw(): NodeRawHttp {
    const cold = this._ensureCold();
    let pair = cold[10] as NodeRawHttp | undefined;
    if (pair === undefined) {
      if (this._drain !== undefined) attachDrainWriteHead(this._res, this._drain);
      pair = cold[10] = { req: this._req as unknown as IncomingMessage, res: this._res };
    }
    return pair;
  }

  private prepareStreamOut(hasContentType: boolean): void {
    if (!hasContentType) this._ensureRecord().set('Content-Type', BINARY_CONTENT_TYPE);
    this.applyRecordHead();
  }

  override json(data: unknown, statusOrOptions?: number | ResponseOptions): void {
    if (this._res.headersSent) return;
    if ((this._resFlags & NODE_RES_FLUSHING) !== 0) this._ensureRecord();
    super.json(data, statusOrOptions);
  }

  override send(data: ResponseBody, statusOrOptions?: number | ResponseOptions): void {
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
    const bodyless = isBodylessResponse(this.method, outgoing.status);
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

  override html(content: string, statusOrOptions?: number | ResponseOptions): void {
    if (!this._res.headersSent) super.html(content, statusOrOptions);
  }

  override redirect(url: string, status: 301 | 302 | 303 | 307 | 308 = 302): void {
    if (!this._res.headersSent) super.redirect(url, status);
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
    body: string | Uint8Array | null
  ): void {
    if (head !== undefined) res.writeHead(status, head);
    else res.writeHead(status);
    if (body === null || isBodylessResponse(this._method, status)) res.end();
    else res.end(body);
  }

  private flushBareJson(res: ServerResponse, flags: number): void {
    const body = this._resBody as string;
    const status = this.status;
    this._resFlags = flags | NODE_RES_FLUSHING;
    let nextFlags = flags & ~NODE_RES_FLUSHING;
    try {
      const draining = this._drain?.draining === true;
      const bodyless = isBodylessResponse('', status);
      const arr = this._cold?.[13] as string[] | undefined;
      let head: OutgoingHttpHeaders | undefined;
      if (arr !== undefined) {
        if (!bodyless) {
          arr.push('Content-Type', JSON_CONTENT_TYPE, 'Content-Length', String(utf8ByteLength(body)));
        }
        if (draining) arr.push('Connection', 'close');
        if (isNativeWriteHead(res)) {
          head = arr as unknown as OutgoingHttpHeaders;
        } else {
          head = createNullProtoBag();
          for (let i = 0; i < arr.length; i += 2) head[arr[i]!] = arr[i + 1]!;
        }
      } else if (!bodyless) {
        const byteLen = String(utf8ByteLength(body));
        if (!draining && isNativeWriteHead(res)) {
          SHARED_JSON_HEAD['Content-Length'] = byteLen;
          head = SHARED_JSON_HEAD;
        } else {
          head = createNullProtoBag();
          head['Content-Type'] = JSON_CONTENT_TYPE;
          head['Content-Length'] = byteLen;
          if (draining) head.Connection = 'close';
        }
      } else if (draining) {
        res.setHeader('Connection', 'close');
      }
      this.writeHeadAndEnd(res, status, head, bodyless ? null : body);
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
      this._cold?.[5] === undefined &&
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
      const head = this.nodeHeaders(record, body, this._drain?.draining === true);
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
    if (this._drain?.draining === true && !res.hasHeader('Connection')) {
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
        for (let i = 0; i < n; i++) {
          const name = names[i];
          const val = values[i];
          if (name !== undefined && val !== undefined && !res.hasHeader(name)) {
            res.setHeader(name, val);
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
    if (draining && headers.Connection === undefined) {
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
    pipeline(stream, res, (err) => {
      if (err && err.name !== 'AbortError' && err.code !== 'ERR_STREAM_PREMATURE_CLOSE') {
        this.writeStreamError(res, err);
      }
    });
  }

  private writeStreamError(res: ServerResponse, err: unknown, withJson = true): void {
    if (res.headersSent) {
      res.destroy(toNodeError(err));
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
      if (rethrow) throw toNodeError(err);
    });
  }

  /** @internal */
  override isAbortedWithoutAlloc(): boolean {
    const ctrl = this._cold?.[9];
    if (ctrl !== undefined) return ctrl.signal.aborted;
    const req = this._req as unknown as IncomingMessage;
    return (this._res.destroyed && !this._res.writableFinished) || (req.destroyed && !req.complete);
  }

  /** @internal */
  get [RAW_ABORTED_KEY](): boolean {
    return this.isAbortedWithoutAlloc();
  }

  /** @internal */
  get [RAW_SIGNAL_KEY](): AbortSignal | undefined {
    return this._cold?.[9]?.signal;
  }

  /** @internal */
  get [RAW_CLOSE_TARGET_KEY](): ServerResponse {
    return this._res;
  }

  override get signal(): AbortSignal {
    const cold = this._ensureCold();
    let controller = cold[9];
    if (controller === undefined) {
      const ctrl = new AbortController();
      cold[9] = ctrl;
      controller = ctrl;
      const req = this._req as unknown as IncomingMessage;
      this._res.on('close', () => {
        if (!this._res.writableFinished) ctrl.abort();
      });
      req.on('close', () => {
        if (!req.complete) ctrl.abort();
      });
    }
    return controller.signal;
  }

  override triggerTimeout(reason?: unknown): void {
    void this.signal;
    const controller = this._cold?.[9];
    if (controller !== undefined && !controller.signal.aborted) {
      controller.abort(reason ?? new Error('Request timeout'));
    }
  }

  override sendStream(source: ReadableStream<Uint8Array>): Promise<void> {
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

  protected override _setFastBatch(
    cold: unknown[],
    names: readonly string[],
    values: readonly string[],
    mask: number
  ): void {
    if ((this._resFlags & (NODE_RES_FLUSHING | NODE_RES_FLUSHED)) !== 0) {
      for (let i = 0; i < names.length; i++) this.set(names[i]!, values[i]!);
      return;
    }
    if ((this._fastHdrMask & mask) === 0 && mask !== -1) {
      const arr = (cold[13] ??= []) as string[];
      this._fastHdrMask |= mask;
      for (let i = 0; i < names.length; i++) arr.push(names[i]!, values[i]!);
      return;
    }
    for (let i = 0; i < names.length; i++) this._setFastHeader(cold, names[i]!, values[i]!);
  }

  protected override _setFastHeader(cold: unknown[], field: string, str: string): void {
    const arr = (cold[13] ??= []) as string[];
    const bit = hdrBit(field);
    if ((this._fastHdrMask & bit) !== 0) {
      const fLen = field.length;
      let low: string | undefined;
      for (let i = 0; i < arr.length; i += 2) {
        const k = arr[i]!;
        if (k.length === fLen && k.toLowerCase() === (low ??= field.toLowerCase())) {
          arr[i] = field;
          arr[i + 1] = str;
          return;
        }
      }
    }
    this._fastHdrMask |= bit;
    arr.push(field, str);
  }

  override set(field: string, value: string | number | string[]): void {
    const out =
      this._cold?.[5] ??
      ((this._resFlags & (NODE_RES_FLUSHING | NODE_RES_FLUSHED)) !== 0
        ? this._ensureRecord()
        : undefined);
    if (out !== undefined) {
      if (out.set(field, value) && out.flushing) {
        if (
          !Array.isArray(value) &&
          field.length === 10 &&
          (field.charCodeAt(0) | 32) === 0x73 &&
          field.toLowerCase() === 'set-cookie'
        ) {
          this._res.appendHeader(field, String(value));
        } else {
          this._res.setHeader(field, value);
        }
      }
      return;
    }
    super.set(field, value);
  }

  override get(field: string): string | undefined {
    const override = this._headersOverride;
    if (override !== undefined) {
      const hasOwn = (k: string): boolean => Object.prototype.hasOwnProperty.call(override, k);
      const direct = hasOwn(field)
        ? override[field]
        : hasOwn(field.toLowerCase())
          ? override[field.toLowerCase()]
          : undefined;
      if (direct !== undefined) return Array.isArray(direct) ? direct[0] : direct;
      const lower = field.toLowerCase();
      for (const key of Object.keys(override)) {
        if (key.toLowerCase() === lower) {
          const value = override[key];
          return Array.isArray(value) ? value[0] : value;
        }
      }
      return undefined;
    }
    const headers = (this._req as unknown as IncomingMessage).headers;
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
  options?: NodeContextOptions
): NodeContext {
  return new NodeContext(req, res, options);
}
