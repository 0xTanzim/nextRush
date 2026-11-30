/**
 * @nextrush/adapter-node - Node.js Body Source
 *
 * BodySource implementation for Node.js IncomingMessage streams.
 *
 * @packageDocumentation
 */

import { BadRequestError } from '@nextrush/errors';
import { BodyConsumedError, BodyTooLargeError, RequestAbortedError } from '@nextrush/runtime';
import type { BodySource, BodySourceOptions, NodeStreamLike, WebStreamLike } from '@nextrush/types';
import type { IncomingMessage, ServerResponse } from 'node:http';
import { Readable, Transform } from 'node:stream';

/**
 * Default body size limit (1MB)
 */
const DEFAULT_BODY_LIMIT = 1024 * 1024;
const EMPTY_NODE_BUFFER = Buffer.alloc(0);
const UTF8_DECODER = new TextDecoder('utf-8');
const RESOLVED_EMPTY_NODE_BUFFER: Promise<Uint8Array> = Promise.resolve(EMPTY_NODE_BUFFER);
const RESOLVED_UNDEFINED: Promise<undefined> = Promise.resolve(undefined);

function decodeUtf8NodeBuffer(buf: Uint8Array): string {
  return Buffer.isBuffer(buf) ? buf.toString('utf8') : UTF8_DECODER.decode(buf);
}

function parseJsonString(text: string): unknown {
  try {
    return JSON.parse(text);
  } catch {
    throw new BadRequestError('Invalid JSON in request body', {
      code: 'INVALID_JSON',
    });
  }
}

/**
 * Collapse collected chunks without copying a single exact-size chunk.
 *
 * @remarks
 * Node's HTTP parser allocates each `data` chunk in its own exactly-sized
 * backing buffer, so retaining that chunk pins no pool slab. A view into a
 * larger buffer is still concatenated: returning it would retain the whole
 * backing allocation for the lifetime of the request.
 */
function collectSingleOrMulti(first: Buffer | undefined, extra: Buffer[] | undefined): Buffer {
  if (extra !== undefined) {
    return Buffer.concat(extra);
  }
  if (first === undefined) {
    return EMPTY_NODE_BUFFER;
  }
  if (first.byteOffset === 0 && first.buffer.byteLength === first.byteLength) {
    return first;
  }
  return Buffer.concat([first]);
}

function chunkToBuffer(raw: unknown): Buffer {
  if (Buffer.isBuffer(raw)) {
    return raw;
  }
  if (typeof raw === 'string') {
    return Buffer.from(raw, 'utf8');
  }
  if (raw instanceof Uint8Array) {
    return Buffer.from(raw.buffer, raw.byteOffset, raw.byteLength);
  }
  if (raw instanceof ArrayBuffer) {
    return Buffer.from(raw);
  }
  throw new TypeError('Unexpected body chunk type');
}

/**
 * Node.js BodySource implementation
 *
 * @remarks
 * Reads the request body from a Node.js IncomingMessage stream.
 * Provides unified interface for body reading that works with
 * the NextRush body parser middleware.
 *
 * @example
 * ```typescript
 * import { NodeBodySource } from '@nextrush/adapter-node';
 *
 * const bodySource = new NodeBodySource(req);
 *
 * // Read as text
 * const text = await bodySource.text();
 *
 * // Read as JSON
 * const data = await bodySource.json();
 *
 * // Read as buffer
 * const buffer = await bodySource.buffer();
 * ```
 */
export class NodeBodySource implements BodySource {
  private readonly req: IncomingMessage;
  /**
   * BP-K: the paired response, when the source is created by a `NodeContext`.
   * Used only to advise `Connection: close` when an oversized body is rejected
   * without being fully read (see {@link closeConnectionOnOversizedBody}). The
   * cross-runtime `BodySource` contract (`buffer(limit?)`) never takes a response —
   * this is a Node-adapter-internal reference, optional so direct `buffer()` use
   * and the public `createNodeBodySource` factory keep working with no response.
   */
  private readonly res?: ServerResponse;
  private _consumed = false;
  private _cachedBuffer: Uint8Array | undefined;

  readonly contentLength: number | undefined;
  /** @internal */
  readonly _parsedContentLength = true;

  private _contentType: string | null | undefined = undefined;
  private readonly _limit: number;
  private readonly _encoding: Required<BodySourceOptions>['encoding'];

  constructor(req: IncomingMessage, options: BodySourceOptions = {}, res?: ServerResponse) {
    this.req = req;
    this.res = res;

    // Parse content-length header
    const contentLengthHeader = req.headers['content-length'];
    if (typeof contentLengthHeader === 'string') {
      const parsed = parseInt(contentLengthHeader, 10);
      this.contentLength = Number.isNaN(parsed) ? undefined : parsed;
    } else {
      this.contentLength = undefined;
    }

    this._limit = options.limit ?? DEFAULT_BODY_LIMIT;
    this._encoding = options.encoding ?? 'utf-8';
  }

  get contentType(): string | undefined {
    if (this._contentType === undefined) {
      const rawContentType = this.req.headers['content-type'];
      this._contentType = typeof rawContentType === 'string' ? rawContentType : null;
    }
    return this._contentType ?? undefined;
  }

  get consumed(): boolean {
    return this._consumed;
  }

  /**
   * BP-K: advise the client to close rather than reuse this connection.
   *
   * @remarks
   * Called when an oversized body is rejected without being fully read. Without
   * this, Node's keep-alive path DRAINS the remaining (already-rejected) body to
   * reuse the socket — wasting bandwidth/CPU on a request known to be over the
   * limit, and a small per-connection DoS lever. Setting `Connection: close`
   * *before* the error response is written (`writeHead` merges prior `setHeader`
   * values) makes Node flush the 413 and close, so the abandoned body is never
   * drained. No-op when there is no paired response (direct `buffer()` use / unit
   * tests) or headers are already sent.
   */
  private closeConnectionOnOversizedBody(): void {
    const res = this.res;
    if (res !== undefined && !res.headersSent) {
      res.setHeader('Connection', 'close');
    }
  }

  buffer(limit?: number): Promise<Uint8Array> {
    // Return cached buffer if available
    if (this._consumed && this._cachedBuffer) {
      return Promise.resolve(this._cachedBuffer);
    }

    if (this._consumed) {
      return Promise.reject(new BodyConsumedError());
    }

    // Effective limit: the caller-supplied per-read limit takes precedence over the
    // construction-time limit (RFC 017 — BodySource limit propagation), so a parser's
    // configured limit is enforced incrementally rather than a fixed adapter default.
    const effectiveLimit = limit ?? this._limit;

    // Check content-length limit before reading
    if (this.contentLength !== undefined && this.contentLength > effectiveLimit) {
      // BP-K: the client will still send the declared body; close rather than let
      // Node drain it for keep-alive.
      this.closeConnectionOnOversizedBody();
      return Promise.reject(new BodyTooLargeError(effectiveLimit, this.contentLength));
    }

    this._consumed = true;

    const req = this.req;
    const limit_ = effectiveLimit;

    // Already-ended guard (D3): if the stream was fully consumed before buffer() was
    // called, an `end` listener would never fire and the read would hang. The
    // `for await…of` form handled this implicitly; the event form must not.
    if (req.readableEnded) {
      this._cachedBuffer = EMPTY_NODE_BUFFER;
      return RESOLVED_EMPTY_NODE_BUFFER;
    }

    // RFC-047: a deferred read can start long after the request arrived, so the
    // client may already be gone. In that state no `data`/`end`/`close` event can
    // still arrive, and listeners attached below would never fire. Eager parsing
    // never sees this (it subscribes while the request is live); without the
    // check a lazy read would hang until the dispatch deadline.
    if (req.readableAborted || req.destroyed) {
      return Promise.reject(new RequestAbortedError());
    }

    // Accumulate via event listeners rather than `for await…of`: this avoids the
    // async-iterator + per-chunk promise allocation of iterating an IncomingMessage,
    // while a single-settle guard (D2) and explicit cleanup preserve every observable
    // behavior — limits, error propagation, client-disconnect rejection, and no leaks.
    return new Promise<Uint8Array>((resolve, reject) => {
      let firstChunk: Buffer | undefined;
      let extraChunks: Buffer[] | undefined;
      let totalLength = 0;
      let settled = false;

      const cleanup = (): void => {
        req.off('data', onData);
        req.off('end', onEnd);
        req.off('error', onError);
        req.off('close', onClose);
      };

      const settleResolve = (value: Buffer): void => {
        if (settled) return;
        settled = true;
        cleanup();
        this._cachedBuffer = value;
        resolve(value);
      };

      const settleReject = (err: Error): void => {
        if (settled) return;
        settled = true;
        cleanup();
        reject(err);
      };

      const onData = (rawChunk: unknown): void => {
        let chunk: Buffer;
        try {
          chunk = chunkToBuffer(rawChunk);
        } catch (err) {
          // Preserve the pre-change behavior: an unexpected chunk type rejects the read.
          settleReject(err as Error);
          req.destroy();
          return;
        }
        totalLength += chunk.length;

        // Streaming limit check on the running total (D5) — enforces the effective
        // (caller-supplied or construction-time) limit.
        if (totalLength > limit_) {
          this.closeConnectionOnOversizedBody();
          settleReject(new BodyTooLargeError(limit_, totalLength));
          req.pause();
          return;
        }

        if (extraChunks !== undefined) {
          extraChunks.push(chunk);
        } else if (firstChunk === undefined) {
          firstChunk = chunk;
        } else {
          extraChunks = [firstChunk, chunk];
        }
      };

      const onEnd = (): void => {
        settleResolve(collectSingleOrMulti(firstChunk, extraChunks));
      };

      const onError = (err: Error): void => {
        settleReject(err);
      };

      const onClose = (): void => {
        // Premature close with no prior `end` (client disconnect / abort): reject so the
        // read never stays pending (D4). A normal end removes this listener first.
        // F-10: typed as a client-side condition, not a generic Error, so
        // logs/metrics don't misattribute a client disconnect as a server fault.
        settleReject(new RequestAbortedError());
      };

      // Use `req.on` instead of `req.once`: `cleanup()` removes every listener
      // immediately upon settlement, skipping EventEmitter's `_onceWrap` wrappers.
      req.on('data', onData);
      req.on('end', onEnd);
      req.on('error', onError);
      req.on('close', onClose);
    });
  }

  /**
   * Read the body as text when Content-Length proves it fits within `limit`.
   * Decodes single-pass via `Buffer.toString('utf8')` when encoding is UTF-8.
   * @internal
   */
  readTextIfProvenWithin(limit: number): Promise<string | undefined> {
    if (this._consumed) return Promise.reject(new BodyConsumedError());
    if (this._encoding !== 'utf-8') return RESOLVED_UNDEFINED;
    if (this.contentLength === undefined || this.contentLength > limit) return RESOLVED_UNDEFINED;

    return this.buffer(limit).then(decodeUtf8NodeBuffer);
  }

  text(): Promise<string> {
    const encoding = this._encoding;
    if (encoding === 'utf-8' || encoding === 'utf8') {
      return this.buffer().then(decodeUtf8NodeBuffer);
    }
    return this.buffer().then((buffer) => new TextDecoder(encoding).decode(buffer));
  }

  json<T = unknown>(): Promise<T> {
    return this.text().then(parseJsonString) as Promise<T>;
  }

  stream(): NodeStreamLike | WebStreamLike {
    if (this._consumed) {
      throw new BodyConsumedError();
    }
    this._consumed = true;

    // Wrap with size enforcement
    const limit = this._limit;
    let totalBytes = 0;

    const sizeCheck = new Transform({
      transform(chunk: Buffer, _encoding, callback) {
        totalBytes += chunk.length;
        if (totalBytes > limit) {
          callback(new BodyTooLargeError(limit, totalBytes));
          return;
        }
        callback(null, chunk);
      },
    });

    return this.req.pipe(sizeCheck);
  }
}

/**
 * Create a Node.js body source from an IncomingMessage
 *
 * @param req - Node.js IncomingMessage
 * @param options - Body source options
 * @returns NodeBodySource instance
 */
export function createNodeBodySource(
  req: IncomingMessage,
  options?: BodySourceOptions
): BodySource {
  return new NodeBodySource(req, options);
}

/**
 * Empty body source for requests without a body
 */
export class EmptyBodySource implements BodySource {
  readonly consumed = false;
  readonly contentLength = 0;
  readonly contentType = undefined;

  text(): Promise<string> {
    return Promise.resolve('');
  }

  buffer(): Promise<Uint8Array> {
    return Promise.resolve(EMPTY_BUFFER);
  }

  json<T = unknown>(): Promise<T> {
    return Promise.reject(
      new BadRequestError('Request body is empty — cannot parse as JSON', {
        code: 'EMPTY_BODY_JSON',
      })
    );
  }

  stream(): NodeStreamLike | WebStreamLike {
    return Readable.from([]);
  }
}

/** Pre-allocated empty buffer — avoids allocation per request */
const EMPTY_BUFFER = new Uint8Array(0);

/** Singleton empty body source — stateless, safe to share across requests */
const EMPTY_BODY_SOURCE: BodySource = new EmptyBodySource();

/**
 * Create an empty body source (returns shared singleton)
 */
export function createEmptyBodySource(): BodySource {
  return EMPTY_BODY_SOURCE;
}
