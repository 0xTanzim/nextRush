/**
 * @nextrush/adapter-node - Node.js Body Source
 *
 * BodySource implementation for Node.js IncomingMessage streams.
 *
 * @packageDocumentation
 */

import {
  AbstractBodySource,
  BodyTooLargeError,
  EmptyBodySource as RuntimeEmptyBodySource,
  RequestAbortedError,
} from '@nextrush/runtime';
import type { BodySource, BodySourceOptions, NodeStreamLike, WebStreamLike } from '@nextrush/types';
import type { IncomingMessage, ServerResponse } from 'node:http';
import { Readable, Transform } from 'node:stream';

const EMPTY_NODE_BUFFER = Buffer.alloc(0);
const RESOLVED_EMPTY_NODE_BUFFER: Promise<Uint8Array> = Promise.resolve(EMPTY_NODE_BUFFER);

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

function chunkToBuffer(raw: unknown): Buffer {
  if (Buffer.isBuffer(raw)) return raw;
  if (typeof raw === 'string') return Buffer.from(raw, 'utf8');
  if (raw instanceof Uint8Array) return Buffer.from(raw.buffer, raw.byteOffset, raw.byteLength);
  if (raw instanceof ArrayBuffer) return Buffer.from(raw);
  throw new TypeError('Unexpected body chunk type');
}

/**
 * Node.js BodySource implementation backed by `IncomingMessage`.
 */
export class NodeBodySource extends AbstractBodySource {
  private readonly req: IncomingMessage;
  private readonly res?: ServerResponse;
  /** @internal */
  readonly _parsedContentLength = true;
  private _lazyContentType: string | null | undefined = undefined;

  constructor(req: IncomingMessage, options: BodySourceOptions = {}, res?: ServerResponse) {
    super(req.headers['content-length'], undefined, options);
    this._enforceJsonContentType = false;
    this.req = req;
    this.res = res;
  }

  override get contentType(): string | undefined {
    if (this._lazyContentType === undefined) {
      const rawContentType = this.req.headers['content-type'];
      this._lazyContentType = typeof rawContentType === 'string' ? rawContentType : null;
    }
    return this._lazyContentType ?? undefined;
  }

  protected override _oversizedError(limit: number, actual: number): BodyTooLargeError {
    const res = this.res;
    if (res !== undefined && !res.headersSent) {
      res.setHeader('Connection', 'close');
    }
    return new BodyTooLargeError(limit, actual);
  }

  protected override _encodeText(text: string): Uint8Array {
    return Buffer.from(text, 'utf8');
  }

  protected override _decodeBytes(buf: Uint8Array, encoding: string): string {
    return encoding === 'utf-8' || encoding === 'utf8'
      ? (buf as Buffer).toString('utf8')
      : new TextDecoder(encoding).decode(buf);
  }

  protected override _buffer(limit: number): Promise<Uint8Array> {
    return this._readStream<Uint8Array>(limit, false);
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
      if (!asText) return RESOLVED_EMPTY_NODE_BUFFER as unknown as Promise<T>;
      this._cachedText = '';
      if (transform === undefined) return Promise.resolve('' as unknown as T);
      try {
        return Promise.resolve(transform(''));
      } catch (err: unknown) {
        return Promise.reject(rejectMapped(err));
      }
    }

    // RFC-047: a deferred read can start long after the request arrived, so the
    // client may already be gone. In that state no `data`/`end`/`close` event can
    // still arrive, and listeners attached below would never fire. Eager parsing
    // never sees this (it subscribes while the request is live); without the
    // check a lazy read would hang until the dispatch deadline.
    if (req.readableAborted || req.destroyed) {
      return Promise.reject(rejectMapped(new RequestAbortedError(), onReadError));
    }

    return new Promise<T>((resolve, reject) => {
      let firstChunk: Buffer | undefined;
      let extraChunks: Buffer[] | undefined;
      let totalLength = 0;
      let settled = false;

      const cleanup = (): boolean => {
        if (settled) return false;
        settled = true;
        req.off('data', onData);
        req.off('end', onEnd);
        req.off('error', onAbort);
        req.off('close', onAbort);
        return true;
      };

      const onAbort = (err?: Error): void => {
        if (cleanup()) reject(rejectMapped(err ?? new RequestAbortedError(), onReadError));
      };

      const onData = (rawChunk: unknown): void => {
        let chunk: Buffer;
        if (Buffer.isBuffer(rawChunk)) {
          chunk = rawChunk;
        } else {
          try {
            chunk = chunkToBuffer(rawChunk);
          } catch (err) {
            onAbort(rejectMapped(err));
            req.destroy();
            return;
          }
        }
        totalLength += chunk.length;
        if (totalLength > limit_) {
          onAbort(this._oversizedError(limit_, totalLength));
          req.pause();
          return;
        }
        if (extraChunks !== undefined) extraChunks.push(chunk);
        else if (firstChunk === undefined) firstChunk = chunk;
        else extraChunks = [firstChunk, chunk];
      };

      const onEnd = (): void => {
        if (!cleanup()) return;
        const buf =
          extraChunks !== undefined
            ? Buffer.concat(extraChunks)
            : firstChunk === undefined
              ? EMPTY_NODE_BUFFER
              : asText ||
                  (firstChunk.byteOffset === 0 &&
                    firstChunk.buffer.byteLength === firstChunk.byteLength)
                ? firstChunk
                : Buffer.concat([firstChunk]);
        if (asText) {
          const text = (this._cachedText = buf.toString('utf8'));
          if (transform === undefined) {
            resolve(text as unknown as T);
            return;
          }
          try {
            resolve(transform(text));
          } catch (err: unknown) {
            reject(rejectMapped(err));
          }
          return;
        }
        this._cachedBuffer = buf;
        resolve(buf as unknown as T);
      };

      req.on('data', onData);
      req.once('end', onEnd);
      req.once('error', onAbort);
      req.once('close', onAbort);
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
    const precheck = this._precheckTextWithin(limit, onReadError, onDeclined);
    if (precheck !== undefined) return precheck;
    return this._readStream<T>(limit, true, transform, onReadError);
  }

  protected override _stream(): NodeStreamLike {
    const limit = this._limit;
    let totalBytes = 0;

    return this.req.pipe(
      new Transform({
        transform(chunk: Buffer, _encoding, callback) {
          totalBytes += chunk.length;
          if (totalBytes > limit) {
            callback(new BodyTooLargeError(limit, totalBytes));
            return;
          }
          callback(null, chunk);
        },
      })
    );
  }
}

export function createNodeBodySource(
  req: IncomingMessage,
  options?: BodySourceOptions
): BodySource {
  return new NodeBodySource(req, options);
}

/**
 * Empty body source for requests without a body
 */
export class EmptyBodySource extends RuntimeEmptyBodySource {
  override buffer(): Promise<Uint8Array> {
    return RESOLVED_EMPTY_NODE_BUFFER;
  }

  override stream(): NodeStreamLike | WebStreamLike {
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
