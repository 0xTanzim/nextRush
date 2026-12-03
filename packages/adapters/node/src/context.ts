/**
 * @nextrush/adapter-node - Context Implementation
 *
 * Node.js-specific Context implementation that wraps
 * IncomingMessage and ServerResponse.
 *
 * @packageDocumentation
 */

import {
  createNullProtoBag,
  getRuntime,
  isBodylessResponse,
  LAST_RESORT_ERROR_STATUS,
  OutgoingResponse,
  resolveClientIp,
  unansweredErrorBody,
  WebContextBase,
  type WebStreamRunners,
} from '@nextrush/runtime';
import {
  runNDJSONStream,
  runSSEStream,
  runTextStream,
  StreamAbortedError,
} from '@nextrush/stream';
import type {
  AdapterContext,
  BodySource,
  IncomingHeaders,
  NodeStreamLike,
  ProxyTrust,
  RawHttp,
  ResponseBody,
  ResponseOptions,
  Runtime,
  WebStreamLike,
} from '@nextrush/types';
import { ServerResponse, type IncomingMessage, type OutgoingHttpHeaders } from 'node:http';
import { createEmptyBodySource, NodeBodySource } from './body-source';
import { pumpWebStreamToRes } from './stream-pump';

/**
 * Node.js-specific RawHttp type
 */
type NodeRawHttp = RawHttp<IncomingMessage, ServerResponse>;

/**
 * Options for NodeContext construction
 */
export interface NodeContextOptions {
  /**
   * Proxy-trust specification for `ctx.ip` resolution (RFC-030).
   * When `false`, IP is always read from the socket.
   * @default false
   */
  proxy?: ProxyTrust;
}

const NODE_STREAMS = Object.freeze({
  runTextStream,
  runSSEStream,
  runNDJSONStream,
}) as unknown as WebStreamRunners;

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

/** Node res state flags aligned with WebContextBase (`1:COMMITTED, 2:FLUSHED, 4:BODYLESS_METHOD, 32:KIND_JSON, 96:KIND_MASK, 1024:FLUSHING`). */
const NODE_RES_COMMITTED = 1 << 0;
const NODE_RES_FLUSHED = 1 << 1;
const NODE_RES_BODYLESS_METHOD = 1 << 2;
const NODE_RES_KIND_JSON = 1 << 5;
const NODE_RES_KIND_MASK = 3 << 5;
const NODE_RES_FLUSHING = 1 << 10;

/** The content types the Node response methods record. JSON carries no charset:
 * RFC 8259 defines none, and the Web adapters emit the same bare value. */
const JSON_CONTENT_TYPE = 'application/json';
/** Matches the Web adapters' value, which Deno's static-response fast path requires. */
const TEXT_CONTENT_TYPE = 'text/plain;charset=UTF-8';
const BINARY_CONTENT_TYPE = 'application/octet-stream';

const INTERNAL_ERROR_JSON = '{"error":"Internal Server Error"}';

function toNodeError(err: unknown): Error {
  return err instanceof Error ? err : new Error(String(err));
}

/**
 * Exact UTF-8 byte length without invoking Node's native `Buffer.byteLength` binding
 * on short ASCII payloads (threshold `24` aligns with V8 string-encoding crossover).
 */
function utf8ByteLength(str: string): number {
  const len = str.length;
  if (len > 24) return Buffer.byteLength(str);
  for (let i = 0; i < len; i++) {
    if (str.charCodeAt(i) >= 0x80) return Buffer.byteLength(str);
  }
  return len;
}

function writeJsonHead(
  res: ServerResponse,
  body: string,
  draining: boolean
): OutgoingHttpHeaders {
  const byteLen = String(utf8ByteLength(body));
  // eslint-disable-next-line @typescript-eslint/unbound-method
  const wh = res.writeHead as unknown as Record<symbol, boolean | undefined>;
  if (!draining && (wh[NEXTRUSH_DRAIN_WH] === true || wh === (ORIG_NODE_WRITE_HEAD as unknown))) {
    SHARED_JSON_HEAD['Content-Length'] = byteLen;
    return SHARED_JSON_HEAD;
  }
  const head = createNullProtoBag() as OutgoingHttpHeaders;
  head['Content-Type'] = JSON_CONTENT_TYPE;
  head['Content-Length'] = byteLen;
  if (draining) head.Connection = 'close';
  return head;
}

/**
 * Node.js Context implementation sharing lazy state/query/middleware core via {@link WebContextBase}.
 */
export class NodeContext extends WebContextBase<IncomingMessage, ServerResponse> implements AdapterContext {
  declare private readonly _res: ServerResponse;
  declare private readonly _drain: DrainStateRef | undefined;

  /**
   * The runtime environment identifier. Keep dynamic via `getRuntime()` for
   * tests that reset cached runtime detection.
   */
  override get runtime(): Runtime {
    return getRuntime();
  }

  protected override _replayFastHeaders(record: OutgoingResponse, bag: unknown): void {
    const fastHeaders = bag as OutgoingHttpHeaders;
    for (const field in fastHeaders) {
      const val = fastHeaders[field];
      if (val !== undefined) record.set(field, val);
    }
  }

  constructor(req: IncomingMessage, res: ServerResponse, options?: NodeContextOptions) {
    super(req as unknown as Request, '', 'node', NODE_STREAMS);
    this._res = res;
    this._drain = options
      ? (options as unknown as Record<symbol, DrainStateRef | undefined>)[DRAIN_STATE_KEY]
      : undefined;
    const proxy = options?.proxy;
    if (proxy !== undefined && proxy !== false) {
      this._setCachedIp(this.getClientIp(req, proxy));
    }
  }

  /** Incoming request headers directly from `node:http`. */
  override get headers(): IncomingHeaders {
    return (this._req as unknown as IncomingMessage).headers;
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
    return (cold[0] ??=
      (this._resFlags & NODE_RES_BODYLESS_METHOD) !== 0
        ? createEmptyBodySource()
        : new NodeBodySource(this._req as unknown as IncomingMessage, undefined, this._res));
  }

  /** Node uses `NodeBodySource`; opt out of Web `Request.text()` fast path. */
  override _readTextFastWithin(): undefined {
    return undefined;
  }

  /** Node flushes via `ServerResponse`; opt out of Web `Response` pass-through. */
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

  // ===========================================================================
  // Response Flushing
  // ===========================================================================

  /**
   * Flush the recorded response to the socket exactly once.
   *
   * @remarks
   * Called by the adapter's request handler after the middleware chain settles.
   * A response nothing recorded is still answered: an error status gets the
   * framework's envelope, a success status the documented empty `text/plain`
   * response. This is the adapter finalizer of the three redundant layers that
   * keep a request from going unanswered.
   *
   * @internal
   */
  /** Cold path: populate unanswered response head/body only when handler never committed. */
  private commitDefaultUnanswered(record: OutgoingResponse): void {
    record.status = this.status;
    if (this.status >= LAST_RESORT_ERROR_STATUS) {
      record.setBody(JSON.stringify(unansweredErrorBody(this.status)), JSON_CONTENT_TYPE);
    } else if (!isBodylessResponse('', this.status)) {
      // F-09: a handler that resolves without responding must still carry an
      // explicit Content-Type. text/plain is the honest default: no body.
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
      let head = this._cold?.[13] as OutgoingHttpHeaders | undefined;
      if (!bodyless) {
        if (head !== undefined) {
          head['Content-Type'] = JSON_CONTENT_TYPE;
          head['Content-Length'] = String(utf8ByteLength(body));
        } else {
          head = writeJsonHead(res, body, draining);
        }
      }
      if (draining) {
        if (head !== undefined && head !== SHARED_JSON_HEAD) head.Connection ??= 'close';
        else if (bodyless) res.setHeader('Connection', 'close');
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

  /**
   * Apply the recorded head to the socket and freeze the record, for a path
   * that writes its body itself.
   *
   * @remarks
   * Unlike {@link flushResponse} this does not call `writeHead`: the headers go
   * on through `setHeader` and Node sends them with the first body write. That
   * keeps the pre-existing behaviour where a stream that errors before its
   * first chunk can still be answered with a 500 instead of a destroyed socket.
   */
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

  /**
   * The recorded headers in the shape `writeHead` accepts.
   *
   * @remarks
   * `Content-Length` is derived from the body actually written, so a rewrite can
   * never flush a length that disagrees with the bytes. It stays absent for an
   * unmeasurable body, which keeps chunked encoding. A string body is measured
   * with `utf8ByteLength` (exact length scan on short ASCII, `Buffer.byteLength`
   * otherwise) rather than encoding a copy.
   */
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

  /** Adapt a Node-style readable into the response, committing at the pipe. */
  private sendNodeStream(data: NodeStreamLike, hasContentType: boolean): void {
    const stream = data as {
      pipe(dest: ServerResponse): void;
      on(event: string, listener: (err: Error) => void): void;
      destroy?(err?: Error): void;
    };
    const res = this._res;

    // Wiring happens before committing: `.on` is only proven present by its own
    // call, so a duck-typed object carrying `pipe` and nothing else must not be
    // able to leave a response marked sent and never written.
    stream.on('error', (err: Error) => {
      this.writeStreamError(res, err);
    });
    res.on('close', () => {
      if (stream.destroy) stream.destroy();
    });

    this.prepareStreamOut(hasContentType);
    stream.pipe(res);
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
      if (err instanceof StreamAbortedError) return;
      this.writeStreamError(res, err, withJson);
      if (rethrow) throw toNodeError(err);
    });
  }

  // ===========================================================================
  // Response Streaming (see docs/RFC/request-data/003-stream.md)
  // ===========================================================================

  /**
   * Abort signal that fires when the client disconnects.
   *
   * @remarks
   * Lazily synthesized: the `AbortController` and its listeners are only created
   * on first access, keeping the non-streaming hot path allocation-free.
   */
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

  // ===========================================================================
  // Header Helpers
  // ===========================================================================

  protected override _setFastHeader(cold: unknown[], field: string, str: string): boolean {
    const bag = (cold[13] ??= createNullProtoBag()) as OutgoingHttpHeaders;
    if (!Object.hasOwn(bag, field)) {
      const flen = field.length;
      for (const k in bag) {
        if (k.length === flen) {
          let i = 0;
          while (i < flen && (k.charCodeAt(i) | 32) === (field.charCodeAt(i) | 32)) i++;
          if (i === flen) return false;
        }
      }
    }
    bag[field] = str;
    return true;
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
    const headers = (this._req as unknown as IncomingMessage).headers;
    const value = headers[field] ?? headers[field.toLowerCase()];
    return Array.isArray(value) ? value[0] : value;
  }
}

/**
 * Create a new NodeContext
 */
export function createNodeContext(
  req: IncomingMessage,
  res: ServerResponse,
  options?: NodeContextOptions
): NodeContext {
  return new NodeContext(req, res, options);
}
