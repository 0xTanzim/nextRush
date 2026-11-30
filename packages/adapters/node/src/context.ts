/**
 * @nextrush/adapter-node - Context Implementation
 *
 * Node.js-specific Context implementation that wraps
 * IncomingMessage and ServerResponse.
 *
 * @packageDocumentation
 */

import { HttpError } from '@nextrush/errors';
import {
  applyResponseHeaders,
  assertResponseStatus,
  createNullProtoBag,
  EMPTY_QUERY,
  getRuntime,
  isBodylessResponse,
  LAST_RESORT_ERROR_STATUS,
  METHODS_WITHOUT_BODY,
  OutgoingResponse,
  parseQueryRange,
  resolveClientIp,
  resolveResponseArgs,
  serializeJson,
  unansweredErrorBody,
  UNINITIALIZED_COOKIES,
} from '@nextrush/runtime';
import {
  runNDJSONStream,
  runSSEStream,
  runTextStream,
  StreamAbortedError,
} from '@nextrush/stream';
import type {
    AdapterContext,
    BodyReaderCarrier,
    BodySource,
    ContextState,
    CookieCapability,
    HttpMethod,
    IncomingHeaders,
    NDJSONStreamWriter,
    NodeStreamLike,
    OutgoingResponseHandle,
    PlatformId,
    ProxyTrust,
    QueryParams,
    RawHttp,
    ResponseBody,
    ResponseOptions,
    RouteParams,
    Runtime,
    SSEStreamWriter,
    StreamRun,
    TextStreamWriter,
    WebStreamLike,
} from '@nextrush/types';
import { BODY_READER, DISPATCH_SETTLED_SYNC, OUTGOING_RESPONSE } from '@nextrush/types';
import { ServerResponse, type IncomingMessage, type OutgoingHttpHeaders } from 'node:http';
import { createEmptyBodySource, NodeBodySource } from './body-source';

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

const EMPTY_PARAMS = Object.freeze(createNullProtoBag()) as RouteParams;

const NEXTRUSH_DRAIN_WH = Symbol.for('nextrush.drainWriteHead');
// eslint-disable-next-line @typescript-eslint/unbound-method
const ORIG_NODE_WRITE_HEAD = ServerResponse.prototype.writeHead;
const SHARED_JSON_HEAD: OutgoingHttpHeaders = {
  'Content-Type': 'application/json',
  'Content-Length': '0',
};

/** Shared resolved promise for `next()` when no dispatch thunk is wired (HP-7). */
const RESOLVED_NEXT: Promise<void> = Promise.resolve();

const NODE_RES_COMMITTED = 1;
const NODE_RES_FLUSHING = 2;
const NODE_RES_FLUSHED = 4;

/** The content types the Node response methods record. JSON carries no charset:
 * RFC 8259 defines none, and the Web adapters emit the same bare value. */
const JSON_CONTENT_TYPE = 'application/json';
/** Matches the Web adapters' value, which Deno's static-response fast path requires. */
const TEXT_CONTENT_TYPE = 'text/plain;charset=UTF-8';
const HTML_CONTENT_TYPE = 'text/html; charset=utf-8';
const BINARY_CONTENT_TYPE = 'application/octet-stream';

/**
 * Wait for `res` to drain, settling early if the response socket disconnects
 * first (F-01 / design.md D5).
 *
 * @remarks
 * `res.once('drain', ...)` alone never fires once the underlying socket is
 * destroyed — a byte pump parked on it after a backpressured `res.write()`
 * returns `false` hangs forever, so a disconnect during backpressure never
 * settles the streaming handler's promise (no `finally` runs, no cleanup).
 * This races the drain wait against `res` `'close'`/`'error'`, exactly the
 * `settled`-guarded pattern already proven in
 * `packages/middleware/static/src/send-file.ts`'s `streamToResponse`, adapted
 * here as a small internal helper shared by both Node byte-pump call sites
 * (`sendStream()` and the Web-`ReadableStream` branch of `send()`) instead of
 * duplicated inline. Rejects with {@link StreamAbortedError} on disconnect so
 * callers unwind through the same path as any other stream-abort — no new
 * error type, no `@nextrush/stream` API change.
 */
/** Wait for `res` to drain, settling early on disconnect. */
async function pumpWebStreamToRes(
  res: ServerResponse,
  reader: ReadableStreamDefaultReader<Uint8Array>
): Promise<void> {
  res.on('close', () => {
    void reader.cancel().catch((): undefined => undefined);
  });
  for (;;) {
    const { done, value } = await reader.read();
    if (done) {
      res.end();
      return;
    }
    if (!res.write(value)) {
      await waitForDrainOrDisconnect(res);
    }
  }
}

const INTERNAL_ERROR_JSON = '{"error":"Internal Server Error"}';

function toNodeError(err: unknown): Error {
  return err instanceof Error ? err : new Error(String(err));
}

function waitForDrainOrDisconnect(res: ServerResponse): Promise<void> {
  if (!res.writableNeedDrain && !res.destroyed) {
    // Already drained (or never actually needed to wait) — the common case
    // when this is called defensively; avoids a listener round-trip.
    return Promise.resolve();
  }
  return new Promise<void>((resolve, reject) => {
    let settled = false;
    const onDrain = (): void => {
      settle(resolve);
    };
    const onDisconnect = (): void => {
      settle(() => {
        reject(new StreamAbortedError());
      });
    };

    function settle(fn: () => void): void {
      if (settled) return;
      settled = true;
      res.off('drain', onDrain);
      res.off('close', onDisconnect);
      res.off('error', onDisconnect);
      fn();
    }

    res.once('drain', onDrain);
    res.once('close', onDisconnect);
    res.once('error', onDisconnect);
  });
}

function isNoBodyStatus(status: number): boolean {
  return status === 204 || status === 304 || (status >= 100 && status < 200);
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

function measureBodyBytes(body: string | Uint8Array): string {
  return String(typeof body === 'string' ? utf8ByteLength(body) : body.byteLength);
}

function simpleHead(contentType: string, body: string | Uint8Array): OutgoingHttpHeaders {
  return {
    'Content-Type': contentType,
    'Content-Length': measureBodyBytes(body),
  };
}

function writeJsonHead(res: ServerResponse, body: string): OutgoingHttpHeaders {
  const len = String(utf8ByteLength(body));
  // eslint-disable-next-line @typescript-eslint/unbound-method
  const wh = res.writeHead as unknown as Record<symbol, boolean | undefined>;
  if (wh[NEXTRUSH_DRAIN_WH] === true || wh === (ORIG_NODE_WRITE_HEAD as unknown)) {
    SHARED_JSON_HEAD['Content-Length'] = len;
    return SHARED_JSON_HEAD;
  }
  // APM hooks or test spies may retain/inspect the header object across writes.
  return { 'Content-Type': JSON_CONTENT_TYPE, 'Content-Length': len };
}

type NodeContextCold = [
  bodySource: BodySource | undefined,
  raw: NodeRawHttp | undefined,
  abortController: AbortController | undefined,
  query: QueryParams | undefined,
];

/**
 * Node.js Context implementation
 */
export class NodeContext implements AdapterContext {
  // Hot fields ordered first to pack tightly into V8 in-object slots.
  // `declare` skips redundant ES2025 class-field initializer calls and duplicate writes.
  declare private readonly _method: HttpMethod;
  declare readonly path: string;
  declare readonly originalPath: string;
  declare readonly headers: IncomingHeaders;
  declare params: RouteParams;
  declare status: number;
  declare body: unknown;
  declare private readonly _res: ServerResponse;
  declare private _outgoing?: OutgoingResponse;
  declare private _resFlags: number;
  declare private _resBody: string | null;
  declare private _qStart: number;
  declare private _next: (() => Promise<void>) | null;
  declare readonly url: string;
  declare readonly ip: string;

  // Warm/cold fields: `cookies` (own slot per RFC-034) and `_state` (direct lazy slot for middleware)
  // avoid tuple allocation on stateful middleware chains; rarer accessors pack into `_cold`.
  declare private readonly _req: IncomingMessage;
  declare cookies: CookieCapability;
  declare private _state: ContextState | undefined;
  declare private _cold: NodeContextCold | undefined;

  /** HTTP request method (`readonly` getter prevents downstream mutation). */
  get method(): HttpMethod {
    return this._method;
  }

  /** Node adapter has no edge/serverless platform id (`undefined` without consuming an instance slot). */
  get platform(): PlatformId | undefined {
    return undefined;
  }

  private _ensureCold(): NodeContextCold {
    return (this._cold ??= [undefined, undefined, undefined, undefined]);
  }

  /**
   * The runtime environment identifier. Resolved via `@nextrush/runtime` getter so
   * hot context construction pays zero slot-write or function-call cost while keeping
   * `resetRuntimeCache()` dynamic in tests.
   */
  get runtime(): Runtime {
    return getRuntime();
  }

  /**
   * The response the adapter will flush, for middleware that runs after the
   * handler and rewrites it (compression, timer).
   *
   * @internal Carries no semver guarantee and is not part of the documented
   * `Context` surface; {@link OUTGOING_RESPONSE} is the only key.
   */
  get [OUTGOING_RESPONSE](): OutgoingResponseHandle {
    return this._ensureOutgoing();
  }

  private _ensureOutgoing(): OutgoingResponse {
    let out = this._outgoing;
    if (out === undefined) {
      out = new OutgoingResponse();
      if ((this._resFlags & NODE_RES_COMMITTED) !== 0) {
        out.status = this.status;
        out.setBody(this._resBody, JSON_CONTENT_TYPE);
        if ((this._resFlags & (NODE_RES_FLUSHING | NODE_RES_FLUSHED)) !== 0) {
          out.enterFlush();
          if ((this._resFlags & NODE_RES_FLUSHED) !== 0) out.finishFlush(true);
        }
      }
      this._outgoing = out;
    }
    return out;
  }

  constructor(req: IncomingMessage, res: ServerResponse, options?: NodeContextOptions) {
    this._req = req;
    this._res = res;
    const rawMethod = req.method;
    this._method = (
      rawMethod === 'GET'
        ? 'GET'
        : rawMethod === 'POST'
          ? 'POST'
          : (rawMethod?.toUpperCase() ?? 'GET')
    ) as HttpMethod;
    const url = (this.url = req.url ?? '/');

    // Locate query boundary (`-1` means query-less -> returns shared EMPTY_QUERY).
    const questionIndex = url.indexOf('?');
    this._qStart = questionIndex;
    this.path = questionIndex !== -1 ? url.slice(0, questionIndex) : url;
    this.originalPath = this.path;
    this.params = EMPTY_PARAMS;
    this.status = 200;
    this.body = undefined;
    this._outgoing = undefined;
    this._resFlags = 0;
    this._resBody = null;
    this._next = null;
    this.headers = req.headers;

    const proxy = options?.proxy;
    this.ip =
      proxy === undefined || proxy === false
        ? (req.socket.remoteAddress ?? '')
        : this.getClientIp(req, proxy);
    this.cookies = UNINITIALIZED_COOKIES;
    this._state = undefined;
    this._cold = undefined;
    (this as unknown as { [DISPATCH_SETTLED_SYNC]?: boolean })[DISPATCH_SETTLED_SYNC] = undefined;
  }

  /**
   * The parsed query bag, materialized on the first read and then memoized.
   *
   * @remarks
   * A query string is optional work: many requests carry one that the handler
   * never reads. The constructor only records `_qStart` (`-1` when absent); parsing
   * waits for the first read via `parseQueryRange`, and query-less requests return
   * the shared frozen `EMPTY_QUERY` without allocating.
   */
  get query(): QueryParams {
    if (this._qStart < 0) return EMPTY_QUERY;
    const cold = this._ensureCold();
    let parsed = cold[3];
    if (parsed === undefined) {
      parsed = parseQueryRange(this.url, this._qStart + 1);
      cold[3] = parsed;
    }
    return parsed;
  }

  /**
   * Cross-runtime request body source (BP-F).
   *
   * @remarks
   * Built lazily and memoized, mirroring the lazy `_cold` slots:
   * a body-method request (`POST`/`PUT`/`PATCH`/…) whose body is never
   * read allocates no `NodeBodySource` and attaches no stream listeners. Bodyless
   * methods (per the runtime `METHODS_WITHOUT_BODY` policy) resolve to the shared
   * `EmptyBodySource` singleton. Identity is stable across reads
   * (`ctx.bodySource === ctx.bodySource`).
   */
  get bodySource(): BodySource {
    const cold = this._ensureCold();
    return (cold[0] ??=
      this._method === 'GET' || METHODS_WITHOUT_BODY.has(this._method)
        ? createEmptyBodySource()
        : new NodeBodySource(this._req, undefined, this._res));
  }

  /**
   * Resolve the client IP via the shared cross-adapter policy (audit F-11, RFC-030).
   *
   * @remarks
   * HP-1 trim: when `proxy` is `false` (default) the socket address IS the
   * client IP, so it is returned directly — no header-lookup closure, no
   * {@link resolveClientIp} call — byte-identical to the policy's own
   * `trust: false` branch. Otherwise resolution goes through the shared
   * policy so precedence/validation match Bun/Deno/Edge. The socket address
   * doubles as both `directIp` and `peerIp` (Node's peer IS the direct
   * connection) and is read eagerly, so `ctx.ip` stays stable even after the
   * socket is torn down.
   */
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

  /**
   * The raw `{ req, res }` pair (HP-5).
   *
   * @remarks
   * Built lazily and memoized: the wrapper object is allocated only on first
   * read and the same object is returned thereafter (`ctx.raw === ctx.raw`),
   * matching the identity of the former eager field. Internal response methods
   * use the private `_req`/`_res` fields instead, so a request that never reads
   * `ctx.raw` allocates no wrapper at all.
   */
  get raw(): NodeRawHttp {
    const cold = this._ensureCold();
    return (cold[1] ??= { req: this._req, res: this._res });
  }

  /**
   * Per-request shared state (NF-2).
   *
   * @remarks
   * Materialized lazily and memoized: the `{}` object is allocated only on first
   * access (`??=`) and the same object is returned thereafter
   * (`ctx.state === ctx.state`), matching the identity of the former eager
   * `state = {}` field. A request that never reads `state` (the Hello-World /
   * route-params / POST hot paths) allocates no object at all. The setter
   * preserves whole-object reassignment (`ctx.state = {...}`); reads and
   * symbol-keyed writes (the `createPrefixMount` path) both go through the
   * getter, so behavior is identical to the eager object.
   */
  get state(): ContextState {
    return (this._state ??= {});
  }

  set state(value: ContextState) {
    this._state = value;
  }

  /**
   * Set the next function for middleware chaining
   * @internal
   */
  setNext(fn: () => Promise<void>): void {
    this._next = fn;
  }

  // ===========================================================================
  // Response Methods
  // ===========================================================================

  /**
   * Whether the response can no longer be changed: either this context already
   * answered, or the platform has already begun sending the headers. Every
   * response method and `set()` gates on this one check, so a write that arrives
   * too late has a single meaning on this adapter instead of one per method.
   */
  private isCommitted(): boolean {
    return this.responded || this._res.headersSent;
  }

  private applyStatusOrOptions(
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

  private commitRecorded(contentType: string, body: string, status = this.status): void {
    const out = this._ensureOutgoing();
    out.status = status;
    out.setBody(body, contentType);
  }

  private prepareStreamOut(hasContentType: boolean): void {
    if (!hasContentType) this._ensureOutgoing().set('Content-Type', BINARY_CONTENT_TYPE);
    this.applyRecordHead();
  }

  json(data: unknown, statusOrOptions?: number | ResponseOptions): void {
    if (this.isCommitted()) return;
    if (statusOrOptions === undefined && this._outgoing === undefined) {
      this._resBody = serializeJson(data);
      this._resFlags = NODE_RES_COMMITTED;
      return;
    }
    this.applyStatusOrOptions(statusOrOptions, 'json');

    // Serialize before committing: a value JSON cannot represent throws here,
    // with the response still unwritten, so the application error handler can
    // still answer. Marking it committed first is what used to turn a
    // serialization failure into a socket that hung.
    this.commitRecorded(JSON_CONTENT_TYPE, serializeJson(data));
  }

  send(data: ResponseBody, statusOrOptions?: number | ResponseOptions): void {
    if (this.isCommitted()) return;
    this.applyStatusOrOptions(statusOrOptions, 'send');

    const outgoing = this._ensureOutgoing();
    outgoing.status = this.status;
    const hasContentType =
      outgoing.hasHeader('Content-Type') || this._res.hasHeader('Content-Type');

    if (data === null || data === undefined) {
      outgoing.setBody(null);
      return;
    }

    const binCt = hasContentType ? undefined : BINARY_CONTENT_TYPE;
    if (typeof data === 'string') {
      outgoing.setBody(data, hasContentType ? undefined : TEXT_CONTENT_TYPE);
      return;
    }

    if (Buffer.isBuffer(data) || data instanceof Uint8Array || data instanceof ArrayBuffer) {
      const buf = Buffer.isBuffer(data)
        ? data
        : data instanceof Uint8Array
          ? Buffer.from(data.buffer, data.byteOffset, data.byteLength)
          : Buffer.from(data);
      outgoing.setBody(buf, binCt);
      return;
    }

    const bodyless = isBodylessResponse(this.method, outgoing.status);
    if (typeof (data as NodeStreamLike).pipe === 'function') {
      if (bodyless) {
        (data as NodeStreamLike & { destroy?: () => void }).destroy?.();
        outgoing.setBody(null);
      } else {
        this.sendNodeStream(data as NodeStreamLike, hasContentType);
      }
      return;
    }

    if (
      typeof (data as WebStreamLike).getReader === 'function' &&
      'locked' in (data as WebStreamLike)
    ) {
      if (bodyless) {
        void (data as ReadableStream<Uint8Array>).cancel().catch((): undefined => undefined);
        outgoing.setBody(null);
      } else {
        this.sendWebStream(data as ReadableStream<Uint8Array>, hasContentType);
      }
      return;
    }

    if (typeof data === 'object') {
      this.json(data);
      return;
    }

    outgoing.setBody(String(data), hasContentType ? undefined : TEXT_CONTENT_TYPE);
  }

  html(content: string, statusOrOptions?: number | ResponseOptions): void {
    if (this.isCommitted()) return;
    this.applyStatusOrOptions(statusOrOptions, 'html');
    this.commitRecorded(HTML_CONTENT_TYPE, content);
  }

  redirect(url: string, status = 302): void {
    if (this.isCommitted()) return;
    this._ensureOutgoing().set('Location', url);
    this.commitRecorded(TEXT_CONTENT_TYPE, `Redirecting to ${url}`, status);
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
    } else if (!isNoBodyStatus(this.status)) {
      // F-09: a handler that resolves without responding must still carry an
      // explicit Content-Type. text/plain is the honest default: no body.
      record.set('Content-Type', TEXT_CONTENT_TYPE);
      record.commit();
    } else {
      record.commit();
    }
  }

  flushResponse(): void {
    const res = this._res;
    // A direct `ctx.raw.res` writer (the static middleware, a hand-rolled
    // stream) has already committed; there is nothing left to flush.
    if (res.headersSent) return;

    if (
      this._outgoing === undefined &&
      (this._resFlags & (NODE_RES_COMMITTED | NODE_RES_FLUSHING | NODE_RES_FLUSHED)) ===
        NODE_RES_COMMITTED
    ) {
      const body = this._resBody;
      const status = this.status;
      if (body !== null) {
        this._resFlags |= NODE_RES_FLUSHING;
        let nextFlags = NODE_RES_COMMITTED;
        try {
          if (isNoBodyStatus(status)) {
            res.writeHead(status);
            res.end();
          } else {
            res.writeHead(status, writeJsonHead(res, body));
            if (this._method === 'HEAD') res.end();
            else res.end(body);
          }
          nextFlags = NODE_RES_COMMITTED | NODE_RES_FLUSHED;
        } finally {
          this._resFlags = nextFlags;
        }
        return;
      }
    }

    const record = this._ensureOutgoing();
    if (!record.committed) {
      this.commitDefaultUnanswered(record);
    }

    if (record.enterFlush()) {
      let succeeded = false;
      try {
        const body = record.body;
        const contentType = record.contentType;
        const noBodyStatus = isNoBodyStatus(record.status);
        const head =
          !noBodyStatus && !record.hasExtraHeaders() && contentType !== undefined && body !== null
            ? simpleHead(contentType, body)
            : this.nodeHeaders(record, body);
        res.writeHead(record.status, head);

        if (body === null || isBodylessResponse(this._method, record.status)) {
          res.end();
        } else {
          // Write the recorded form through unchanged. A string body stays a
          // string, which is what the pre-record path did: `res.end` encodes it
          // inside Node, so an untouched response allocates no intermediate byte
          // array (RFC-041 §14.2). Only a rewritten body is already bytes.
          res.end(body);
        }
        succeeded = true;
      } finally {
        record.finishFlush(succeeded);
      }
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
    const out = this._ensureOutgoing();
    out.status = this.status;
    out.commit();
    out.flush((record) => {
      res.statusCode = record.status;
      const contentType = record.contentType;
      if (contentType !== undefined && !res.hasHeader('Content-Type')) {
        res.setHeader('Content-Type', contentType);
      }
      const extraCount = record.extraHeaderCount();
      if (extraCount > 0) {
        const names = record.extraHeaderNames();
        const values = record.extraHeaderValues();
        for (let i = 0; i < extraCount; i++) {
          const name = names[i];
          const value = values[i];
          if (name !== undefined && value !== undefined && !res.hasHeader(name)) {
            res.setHeader(name, value);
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
    body: string | Uint8Array | null
  ): OutgoingHttpHeaders {
    const headers = createNullProtoBag() as OutgoingHttpHeaders;
    const noBodyStatus = isNoBodyStatus(record.status);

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
      headers['Content-Length'] = measureBodyBytes(body);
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

  /** Pump a Web `ReadableStream` into the response, committing at the pump. */
  private sendWebStream(data: ReadableStream<Uint8Array>, hasContentType: boolean): void {
    // Acquiring the reader can throw (a locked or disturbed stream), so it
    // happens before the response looks committed.
    const reader = data.getReader();
    const res = this._res;

    this.prepareStreamOut(hasContentType);

    pumpWebStreamToRes(res, reader).catch((err: unknown) => {
      if (err instanceof StreamAbortedError) return;
      this.writeStreamError(res, err);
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
  get signal(): AbortSignal {
    const cold = this._ensureCold();
    let controller = cold[2];
    if (controller === undefined) {
      const ctrl = new AbortController();
      cold[2] = ctrl;
      controller = ctrl;
      const abort = (): void => {
        if (!ctrl.signal.aborted) ctrl.abort();
      };
      // A normal response also emits 'close' after 'finish'. Only a premature
      // close means the client is gone; aborting a completed request makes the
      // signal lie and forces the stream teardown path on every normal stream.
      this._res.on('close', () => {
        if (!this._res.writableFinished) abort();
      });
      // F-10: `req 'aborted'` is deprecated (Node 16+). A request stream that
      // closes before completing is the client-disconnect signal it replaced.
      // `req.destroyed` alone cannot stand in for that: a fully received
      // request is also destroyed when a normal connection tears down.
      this._req.on('close', () => {
        if (!this._req.complete) abort();
      });
    }
    return controller.signal;
  }

  /**
   * Abort the in-flight request via `ctx.signal` (F-04).
   *
   * @remarks
   * Mirrors the Web adapters' `triggerTimeout` so a handler-level timeout race
   * can cooperatively cancel a still-running Node handler. Reads `ctx.signal`
   * first to ensure the (lazily-created) `AbortController` exists, then aborts
   * it directly — the client-disconnect listeners wired by the `signal` getter
   * are unaffected (they no-op once already aborted).
   *
   * @internal
   */
  triggerTimeout(reason?: unknown): void {
    void this.signal; // ensure controller slot is materialized
    const controller = this._cold?.[2];
    if (controller !== undefined && !controller.signal.aborted) {
      controller.abort(reason ?? new Error('Request timeout'));
    }
  }

  /**
   * @internal Stream a byte source to the client (Node eager pump). Resolves
   * when the stream is fully flushed; rejects on a non-abort transport error.
   */
  sendStream(source: ReadableStream<Uint8Array>): Promise<void> {
    if (this.isCommitted()) return Promise.resolve();

    const res = this._res;
    // Acquiring the reader can throw (an already-locked or disturbed stream), so
    // it happens before the response looks committed — otherwise the throw would
    // leave a response that is marked sent and was never written.
    const reader = source.getReader();
    this.applyRecordHead();

    return pumpWebStreamToRes(res, reader).catch((err: unknown) => {
      if (err instanceof StreamAbortedError) return;
      this.writeStreamError(res, err, false);
      throw toNodeError(err);
    });
  }

  stream(run: StreamRun<TextStreamWriter>): Promise<void> {
    return runTextStream(this, run);
  }

  sse(run: StreamRun<SSEStreamWriter>): Promise<void> {
    return runSSEStream(this, run);
  }

  ndjson(run: StreamRun<NDJSONStreamWriter>): Promise<void> {
    return runNDJSONStream(this, run);
  }

  // ===========================================================================
  // Header Helpers
  // ===========================================================================

  set(field: string, value: string | number | string[]): void {
    // Validates the field/value grammar, and discards (once per process) a
    // write that arrives after the response was flushed.
    const out = this._ensureOutgoing();
    const accepted = out.set(field, value);
    if (!accepted || !out.flushing) return;

    // A write made *while* the flush runs — the position Node invokes an
    // `on-headers` bridge listener, after the head was serialized from the
    // record but before it reached the socket — must still land.
    this.writeHeaderToResponse(field, value);
  }

  /** Write one header straight to the socket, preserving `Set-Cookie` accumulation. */
  private writeHeaderToResponse(field: string, value: string | number | string[]): void {
    const res = this._res;

    // An array value means "set exactly these", so it replaces; a scalar
    // `Set-Cookie` accumulates, matching the record and the Web adapters.
    if (
      !Array.isArray(value) &&
      field.length === 10 &&
      (field.charCodeAt(0) | 0x20) === 0x73 /* 's' */ &&
      field.toLowerCase() === 'set-cookie'
    ) {
      res.appendHeader(field, String(value));
      return;
    }

    res.setHeader(field, value);
  }

  get(field: string): string | undefined {
    const headers = this.headers;
    const value = headers[field] ?? headers[field.toLowerCase()];
    return Array.isArray(value) ? value[0] : value;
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
   * without touching the body source — and without allocating the lazily-built
   * `NodeBodySource`.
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
   * `Promise<void>` contract are preserved. Unwired → a cached resolved promise
   * (the same no-op as before, without a per-call allocation).
   */
  next(): Promise<void> {
    return this._next ? this._next() : RESOLVED_NEXT;
  }

  // ===========================================================================
  // Error Helpers
  // ===========================================================================

  /**
   * Throw an HTTP error
   */
  throw(status: number, message?: string): never {
    throw new HttpError(status, message);
  }

  /**
   * Assert a condition, throw if falsy
   */
  assert(condition: unknown, status: number, message?: string): asserts condition {
    if (!condition) {
      throw new HttpError(status, message);
    }
  }

  /**
   * Check if response has been sent
   */
  get responded(): boolean {
    const out = this._outgoing;
    return out !== undefined ? out.committed : (this._resFlags & NODE_RES_COMMITTED) !== 0;
  }

  /**
   * Mark response as sent (for streaming scenarios)
   */
  markResponded(): void {
    this._ensureOutgoing().commit();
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
