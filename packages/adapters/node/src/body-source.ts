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
const RESOLVED_EMPTY_NODE_BUFFER: Promise<Uint8Array> = Promise.resolve(EMPTY_NODE_BUFFER);
const RESOLVED_EMPTY_STRING: Promise<string> = Promise.resolve('');
const RESOLVED_UNDEFINED: Promise<undefined> = Promise.resolve(undefined);

function rejectMapped(err: unknown, onReadError?: (err: unknown) => never): Error {
  if (onReadError !== undefined) {
    try {
      onReadError(err);
    } catch (mapped: unknown) {
      err = mapped;
    }
  }
  return err instanceof Error ? err : new Error(String(err), { cause: err });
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
function chunkToBuffer(raw: unknown): Buffer {
  if (Buffer.isBuffer(raw)) return raw;
  if (typeof raw === 'string') return Buffer.from(raw, 'utf8');
  if (raw instanceof Uint8Array) return Buffer.from(raw.buffer, raw.byteOffset, raw.byteLength);
  if (raw instanceof ArrayBuffer) return Buffer.from(raw);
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
  private _cachedText: string | undefined;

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

  private oversizedError(limit: number, actual: number): BodyTooLargeError {
    // BP-K: close rather than drain remaining body for keep-alive reuse.
    const res = this.res;
    if (res !== undefined && !res.headersSent) {
      res.setHeader('Connection', 'close');
    }
    return new BodyTooLargeError(limit, actual);
  }

  buffer(limit?: number): Promise<Uint8Array> {
    if (this._consumed) {
      if (this._cachedBuffer !== undefined) {
        return Promise.resolve(this._cachedBuffer);
      }
      if (this._cachedText !== undefined) {
        return Promise.resolve((this._cachedBuffer = Buffer.from(this._cachedText, 'utf8')));
      }
      return Promise.reject(new BodyConsumedError());
    }

    const effectiveLimit = limit ?? this._limit;
    if (this.contentLength !== undefined && this.contentLength > effectiveLimit) {
      return Promise.reject(this.oversizedError(effectiveLimit, this.contentLength));
    }

    return this._readStream<Uint8Array>(effectiveLimit, false);
  }

  private _readStream<T = Uint8Array | string>(
    limit_: number,
    asText: boolean,
    transform?: (text: string) => T | PromiseLike<T>,
    onReadError?: (err: unknown) => never
  ): Promise<T> {
    this._consumed = true;

    const req = this.req;

    // Already-ended guard (D3): if the stream was fully consumed before buffer() was
    // called, an `end` listener would never fire and the read would hang. The
    // `for await…of` form handled this implicitly; the event form must not.
    if (req.readableEnded) {
      this._cachedBuffer = EMPTY_NODE_BUFFER;
      if (asText) {
        this._cachedText = '';
        if (transform !== undefined) {
          try {
            return Promise.resolve(transform(''));
          } catch (err: unknown) {
            return Promise.reject(rejectMapped(err));
          }
        }
        return RESOLVED_EMPTY_STRING as unknown as Promise<T>;
      }
      return RESOLVED_EMPTY_NODE_BUFFER as unknown as Promise<T>;
    }

    // RFC-047: a deferred read can start long after the request arrived, so the
    // client may already be gone. In that state no `data`/`end`/`close` event can
    // still arrive, and listeners attached below would never fire. Eager parsing
    // never sees this (it subscribes while the request is live); without the
    // check a lazy read would hang until the dispatch deadline.
    if (req.readableAborted || req.destroyed) {
      return Promise.reject(rejectMapped(new RequestAbortedError(), onReadError));
    }

    // Accumulate via event listeners rather than `for await…of`: this avoids the
    // async-iterator + per-chunk promise allocation of iterating an IncomingMessage,
    // while a single-settle guard (D2) and explicit cleanup preserve every observable
    // behavior — limits, error propagation, client-disconnect rejection, and no leaks.
    return new Promise<T>((resolve, reject) => {
      let firstChunk: Buffer | undefined;
      let extraChunks: Buffer[] | undefined;
      let totalLength = 0;
      let settled = false;

      const cleanup = (): void => {
        req.off('data', onData);
        req.off('end', onEnd);
        req.off('error', settleReject);
        req.off('close', onClose);
      };

      const finish = (): boolean => {
        if (settled) return false;
        settled = true;
        cleanup();
        return true;
      };

      const settleReject = (err: Error): void => {
        if (!finish()) return;
        reject(rejectMapped(err, onReadError));
      };

      const onData = (rawChunk: unknown): void => {
        let chunk: Buffer;
        try {
          chunk = chunkToBuffer(rawChunk);
        } catch (err) {
          // Preserve the pre-change behavior: an unexpected chunk type rejects the read.
          settleReject(rejectMapped(err));
          req.destroy();
          return;
        }
        totalLength += chunk.length;

        // Streaming limit check on the running total (D5) — enforces the effective
        // (caller-supplied or construction-time) limit.
        if (totalLength > limit_) {
          settleReject(this.oversizedError(limit_, totalLength));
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

      const settleText = (text: string): void => {
        if (transform === undefined) {
          resolve(text as unknown as T);
          return;
        }
        // Run caller transform outside settleReject so parser/downstream next()
        // errors propagate untouched rather than being remapped as read errors.
        try {
          resolve(transform(text));
        } catch (err: unknown) {
          reject(rejectMapped(err));
        }
      };

      const onEnd = (): void => {
        if (!finish()) return;
        if (asText && extraChunks === undefined) {
          const text = firstChunk === undefined ? '' : firstChunk.toString('utf8');
          if (firstChunk === undefined) this._cachedBuffer = EMPTY_NODE_BUFFER;
          this._cachedText = text;
          settleText(text);
          return;
        }
        const buf =
          extraChunks !== undefined
            ? Buffer.concat(extraChunks)
            : firstChunk === undefined
              ? EMPTY_NODE_BUFFER
              : firstChunk.byteOffset === 0 && firstChunk.buffer.byteLength === firstChunk.byteLength
                ? firstChunk
                : Buffer.concat([firstChunk]);
        this._cachedBuffer = buf;
        if (asText) {
          const text = buf.toString('utf8');
          this._cachedText = text;
          settleText(text);
          return;
        }
        resolve(buf as unknown as T);
      };

      const onClose = (): void => {
        settleReject(new RequestAbortedError());
      };

      // Use `req.on` instead of `req.once`: `cleanup()` removes every listener
      // immediately upon settlement, skipping EventEmitter's `_onceWrap` wrappers.
      req.on('data', onData);
      req.on('end', onEnd);
      req.on('error', settleReject);
      req.on('close', onClose);
    });
  }

  /**
   * Read the body as text when Content-Length proves it fits within `limit`.
   * Decodes directly inside the stream settlement promise with zero chained `.then()` hop.
   * @internal
   */
  readTextIfProvenWithin(limit: number): Promise<string | undefined> {
    return this.readTextMappedWithin(limit);
  }

  /**
   * Single-hop stream read + optional transform when Content-Length proves UTF-8 fits within `limit`.
   * Resolves `transform(text)` inside `onEnd` so hot JSON routes skip the intermediate Promise hop,
   * while keeping stream read failures isolated from downstream `transform` / `next()` errors.
   * @internal
   */
  readTextMappedWithin<T = string>(
    limit: number,
    transform?: (text: string) => T | PromiseLike<T>,
    onReadError?: (err: unknown) => never,
    onDeclined?: () => Promise<T>
  ): Promise<T | undefined> {
    if (this._consumed) {
      const rej = Promise.reject(new BodyConsumedError());
      return onReadError !== undefined ? rej.then(undefined, onReadError) : rej;
    }
    if (
      this._encoding !== 'utf-8' ||
      this.contentLength === undefined ||
      this.contentLength > limit
    ) {
      return onDeclined !== undefined ? onDeclined() : RESOLVED_UNDEFINED;
    }
    return this._readStream<T>(limit, true, transform, onReadError);
  }

  text(): Promise<string> {
    if (this._consumed && this._cachedText !== undefined) {
      return Promise.resolve(this._cachedText);
    }
    const encoding = this._encoding;
    return this.buffer().then((buf) =>
      encoding === 'utf-8' || encoding === 'utf8'
        ? (buf as Buffer).toString('utf8')
        : new TextDecoder(encoding).decode(buf)
    );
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
    return RESOLVED_EMPTY_STRING;
  }

  buffer(): Promise<Uint8Array> {
    return RESOLVED_EMPTY_NODE_BUFFER;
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

/** Singleton empty body source — stateless, safe to share across requests */
const EMPTY_BODY_SOURCE: BodySource = new EmptyBodySource();

/**
 * Create an empty body source (returns shared singleton)
 */
export function createEmptyBodySource(): BodySource {
  return EMPTY_BODY_SOURCE;
}
