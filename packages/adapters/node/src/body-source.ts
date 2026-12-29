import { toError } from '@nextrush/errors';
import {
  BodyTransport as AbstractBodySource,
  BodyTooLargeError,
  decodeTextBytes,
  EmptyBodySource as RuntimeEmptyBodySource,
  RequestAbortedError,
  resolveBodyLimit,
} from '@nextrush/runtime/core';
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
  return toError(err);
}

function chunkToBuffer(raw: unknown): Buffer {
  if (Buffer.isBuffer(raw)) return raw;
  if (typeof raw === 'string') return Buffer.from(raw, 'utf8');
  if (raw instanceof Uint8Array) return Buffer.from(raw);
  if (raw instanceof ArrayBuffer) return Buffer.from(new Uint8Array(raw));
  // ax-allow: web-spec
  throw new TypeError('Unexpected body chunk type');
}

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

  /** @internal */
  _markConsumed(): void {
    this._consumed = true;
  }

  override get contentType(): string | undefined {
    if (this._lazyContentType === undefined) {
      const rawContentType = this.req.headers['content-type'];
      this._lazyContentType = typeof rawContentType === 'string' ? rawContentType : null;
    }
    return this._lazyContentType ?? undefined;
  }

  protected override _getContentEncoding(): string | undefined {
    const raw = this.req.headers['content-encoding'];
    return Array.isArray(raw) ? raw.join(', ') : raw;
  }

  protected override _oversizedError(limit: number, actual: number): BodyTooLargeError {
    const res = this.res;
    if (res !== undefined && !res.headersSent && !(this.req.httpVersionMajor >= 2)) {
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
      : decodeTextBytes(buf, encoding);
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
          const res = this.res;
          if (res !== undefined) {
            if (!res.writableEnded) {
              res.once('finish', () => {
                if (!req.destroyed) req.destroy();
              });
            } else if (!req.destroyed) {
              req.destroy();
            }
          }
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
          this._cachedBuffer = buf;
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
      req.on('end', onEnd);
      req.on('error', onAbort);
      req.on('close', onAbort);
    });
  }

  /** @internal */
  readTextIfProvenWithin(limit: number): Promise<string | undefined> {
    return this.readTextMappedWithin(limit);
  }

  /** @internal */
  readTextMappedWithin<T = string>(
    limit: number,
    transform?: (text: string) => T | PromiseLike<T>,
    onReadError?: (err: unknown) => never,
    onDeclined?: () => Promise<T>
  ): Promise<T | undefined> {
    const effectiveLimit = resolveBodyLimit(this._ceiling, limit);
    const precheck = this._precheckTextWithin(effectiveLimit, onReadError, onDeclined);
    if (precheck !== undefined) return precheck;
    return this._readStream<T>(effectiveLimit, true, transform, onReadError);
  }

  protected override _stream(): NodeStreamLike {
    const limit = resolveBodyLimit(this._ceiling, this._limit);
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

export { NodeBodySource as NodeBodyTransport };

export function createNodeBodySource(
  req: IncomingMessage,
  options?: BodySourceOptions
): BodySource {
  return new NodeBodySource(req, options);
}

export class EmptyBodySource extends RuntimeEmptyBodySource {
  override buffer(): Promise<Uint8Array> {
    return RESOLVED_EMPTY_NODE_BUFFER;
  }

  override stream(): NodeStreamLike | WebStreamLike {
    return Readable.from([]);
  }
}

const EMPTY_BODY_SOURCE: BodySource = new EmptyBodySource();

export function createEmptyBodySource(): BodySource {
  return EMPTY_BODY_SOURCE;
}
