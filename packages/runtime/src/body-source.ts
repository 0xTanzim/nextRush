/**
 * @nextrush/runtime - BodySource Abstractions
 *
 * Cross-runtime body reading abstraction for body parsers.
 *
 * @packageDocumentation
 */

import { BadRequestError, PayloadTooLargeError } from '@nextrush/errors';
import type { BodySource, BodySourceOptions, NodeStreamLike, WebStreamLike } from '@nextrush/types';
import { exceedsUtf8Limit, utf8ByteLength } from './body-size-guard';

/**
 * Default body size limit (1MB)
 */
export const DEFAULT_BODY_LIMIT = 1024 * 1024;

/**
 * Shared utf-8 decoder: `decode()` without `{ stream: true }` is stateless, and
 * constructing a decoder per body read costs ~0.16 µs of pure overhead.
 */
const UTF8_DECODER = new TextDecoder('utf-8');
const UTF8_ENCODER = new TextEncoder();
const RESOLVED_UNDEFINED: Promise<undefined> = Promise.resolve(undefined);

/**
 * Error thrown when body has already been consumed
 */
export class BodyConsumedError extends BadRequestError {
  constructor() {
    super('Body has already been consumed', { code: 'BODY_CONSUMED' });
    this.name = 'BodyConsumedError';
  }
}

/**
 * Error thrown when body exceeds size limit
 */
export class BodyTooLargeError extends PayloadTooLargeError {
  readonly limit: number;
  readonly received: number;

  constructor(limit: number, received: number) {
    super(`Body too large: received ${String(received)} bytes, limit is ${String(limit)} bytes`, {
      code: 'BODY_TOO_LARGE',
      details: { limit, received },
    });
    this.name = 'BodyTooLargeError';
    this.limit = limit;
    this.received = received;
  }
}

/** Throw `BodyTooLargeError` when `text` exceeds `limit` UTF-8 bytes (`@internal`). */
export function assertTextWithinUtf8Limit(
  text: string,
  limit: number,
  onError?: (err: unknown) => unknown
): void {
  if (exceedsUtf8Limit(text, limit)) {
    const err = new BodyTooLargeError(limit, utf8ByteLength(text));
    if (onError !== undefined) onError(err);
    throw err;
  }
}

/**
 * Error thrown when the request stream closes before the body has been fully
 * read — a client disconnect/abort mid-body, not a server fault.
 *
 * @remarks
 * F-10 (reliability hardening): classified as a client-side (4xx) condition
 * distinct from a generic `Error`, so logs/metrics do not misattribute a
 * client disconnect as a server (5xx) error.
 */
export class RequestAbortedError extends BadRequestError {
  constructor() {
    super('Request stream closed before the body was fully read (client disconnected)', {
      code: 'REQUEST_ABORTED',
    });
    this.name = 'RequestAbortedError';
  }
}

/**
 * Abstract base class for BodySource implementations
 *
 * @remarks
 * Adapter packages extend this class to provide runtime-specific
 * body reading functionality:
 * - `NodeBodySource` in `@nextrush/adapter-node`
 * - `BunBodySource` in `@nextrush/adapter-bun`
 * - `WebBodySource` in `@nextrush/adapter-deno` and `@nextrush/adapter-edge`
 *
 * @example
 * ```typescript
 * // In @nextrush/adapter-node
 * export class NodeBodySource extends AbstractBodySource {
 *   constructor(private req: IncomingMessage) {
 *     super(req.headers['content-length'], req.headers['content-type']);
 *   }
 *
 *   protected async _buffer(): Promise<Uint8Array> {
 *     const chunks: Buffer[] = [];
 *     for await (const chunk of this.req) {
 *       chunks.push(chunk);
 *     }
 *     return Buffer.concat(chunks);
 *   }
 *
 *   protected _stream(): NodeStreamLike {
 *     return this.req;
 *   }
 * }
 * ```
 */
export abstract class AbstractBodySource implements BodySource {
  protected _consumed = false;
  protected _cachedBuffer: Uint8Array | undefined;
  /**
   * Body decoded as text by a text-first read. `buffer()` encodes it on demand
   * so a later byte read still observes the same body.
   */
  protected _cachedText: string | undefined;

  readonly contentLength: number | undefined;
  private readonly _contentTypeValue: string | undefined;

  protected readonly _limit: number;
  protected readonly _encoding: Required<BodySourceOptions>['encoding'];
  protected _enforceJsonContentType = true;

  constructor(
    contentLength: string | number | undefined,
    contentType: string | undefined,
    options: BodySourceOptions = {}
  ) {
    if (typeof contentLength === 'string') {
      const parsed = parseInt(contentLength, 10);
      this.contentLength = Number.isNaN(parsed) ? undefined : parsed;
    } else {
      this.contentLength = contentLength;
    }

    this._contentTypeValue = contentType;
    this._limit = options.limit ?? DEFAULT_BODY_LIMIT;
    this._encoding = options.encoding ?? 'utf-8';
  }

  get contentType(): string | undefined {
    return this._contentTypeValue;
  }

  get consumed(): boolean {
    return this._consumed;
  }

  protected abstract _buffer(limit: number): Promise<Uint8Array>;

  protected abstract _stream(): NodeStreamLike | WebStreamLike;

  protected _oversizedError(limit: number, actual: number): Error {
    return new BodyTooLargeError(limit, actual);
  }

  protected _encodeText(text: string): Uint8Array {
    return UTF8_ENCODER.encode(text);
  }

  protected _decodeBytes(buffer: Uint8Array, encoding: string): string {
    return (encoding === 'utf-8' ? UTF8_DECODER : new TextDecoder(encoding)).decode(buffer);
  }

  protected _precheckTextWithin<T>(
    limit: number,
    onReadError?: (err: unknown) => never,
    onDeclined?: () => Promise<T>
  ): Promise<T | undefined> | undefined {
    if (this._consumed) {
      const rej = Promise.reject(new BodyConsumedError());
      return onReadError !== undefined ? rej.then(undefined, onReadError) : rej;
    }
    if (this._encoding !== 'utf-8' || this.contentLength === undefined || this.contentLength > limit) {
      return onDeclined !== undefined ? onDeclined() : RESOLVED_UNDEFINED;
    }
    return undefined;
  }

  buffer(limit?: number): Promise<Uint8Array> {
    if (this._consumed) {
      if (this._cachedBuffer) return Promise.resolve(this._cachedBuffer);
      if (this._cachedText !== undefined) {
        return Promise.resolve((this._cachedBuffer = this._encodeText(this._cachedText)));
      }
      return Promise.reject(new BodyConsumedError());
    }

    const effectiveLimit = limit ?? this._limit;

    if (this.contentLength !== undefined && this.contentLength > effectiveLimit) {
      return Promise.reject(this._oversizedError(effectiveLimit, this.contentLength));
    }

    this._consumed = true;
    let bufferPromise: Promise<Uint8Array>;
    try {
      bufferPromise = this._buffer(effectiveLimit);
    } catch (error) {
      return Promise.reject(error instanceof Error ? error : new Error(String(error)));
    }

    return bufferPromise.then((buffer) => {
      if (buffer.length > effectiveLimit) {
        throw this._oversizedError(effectiveLimit, buffer.length);
      }
      this._cachedBuffer = buffer;
      return buffer;
    });
  }

  text(): Promise<string> {
    if (this._cachedText !== undefined) return Promise.resolve(this._cachedText);
    return this.buffer().then((buffer) => this._decodeBytes(buffer, this._encoding));
  }

  json<T = unknown>(): Promise<T> {
    // Reject clearly wrong Content-Types before parsing
    if (this._enforceJsonContentType && this.contentType && !this.isJsonContentType(this.contentType)) {
      return Promise.reject(
        new BadRequestError(`Expected JSON content type, received: ${this.contentType}`, {
          code: 'INVALID_CONTENT_TYPE',
        })
      );
    }

    const mapped = (
      this as unknown as {
        readTextMappedWithin?: <U>(
          limit: number,
          transform: (t: string) => U
        ) => Promise<U | undefined>;
      }
    ).readTextMappedWithin;
    if (typeof mapped === 'function' && this._encoding === 'utf-8' && this.contentLength !== undefined) {
      return mapped.call(this, this._limit, parseJsonBodyText) as Promise<T>;
    }

    return this.text().then(parseJsonBodyText) as Promise<T>;
  }

  /** Check if Content-Type indicates JSON with zero-alloc common ASCII fast check. */
  private isJsonContentType(contentType: string): boolean {
    if (contentType.startsWith('application/json')) return true;
    const ct = contentType.toLowerCase();
    return ct.includes('application/json') || ct.includes('+json');
  }

  stream(): NodeStreamLike | WebStreamLike {
    if (this._consumed) {
      throw new BodyConsumedError();
    }
    this._consumed = true;

    const raw = this._stream();

    // Wrap web ReadableStream with size enforcement
    if (raw instanceof ReadableStream) {
      return this.wrapWithSizeLimit(raw as ReadableStream<Uint8Array>);
    }

    // Node-style streams returned as-is (Node adapter handles its own enforcement)
    return raw;
  }

  /**
   * Wrap a ReadableStream with a TransformStream that enforces the body size limit.
   * Aborts the stream with BodyTooLargeError if the limit is exceeded.
   */
  private wrapWithSizeLimit(stream: ReadableStream<Uint8Array>): ReadableStream<Uint8Array> {
    const limit = this._limit;
    let totalBytes = 0;

    return stream.pipeThrough(
      new TransformStream<Uint8Array, Uint8Array>({
        transform(chunk, controller) {
          totalBytes += chunk.byteLength;
          if (totalBytes > limit) {
            controller.error(new BodyTooLargeError(limit, totalBytes));
            return;
          }
          controller.enqueue(chunk);
        },
      })
    );
  }
}

/**
 * Web API BodySource implementation
 *
 * @remarks
 * Works with any runtime that supports the Web Fetch API Request object:
 * - Bun
 * - Deno
 * - Cloudflare Workers
 * - Vercel Edge
 *
 * @example
 * ```typescript
 * const request = new Request('http://example.com', {
 *   method: 'POST',
 *   body: JSON.stringify({ hello: 'world' })
 * });
 *
 * const bodySource = new WebBodySource(request);
 * const data = await bodySource.json();
 * ```
 */
function hasForbiddenKey(root: unknown): boolean {
  const stack: unknown[] = [root];
  while (stack.length > 0) {
    const cur = stack.pop();
    if (typeof cur !== 'object' || cur === null) continue;
    for (const k of Object.keys(cur)) {
      if (k === '__proto__' || k === 'constructor' || k === 'prototype') return true;
      stack.push((cur as Record<string, unknown>)[k]);
    }
  }
  return false;
}

function parseJsonBodyText(text: string): unknown {
  try {
    const parsed: unknown = JSON.parse(text);
    if (text.includes('\\u') && hasForbiddenKey(parsed)) {
      throw new Error('Forbidden prototype key');
    }
    return parsed;
  } catch {
    throw new BadRequestError('Invalid JSON in request body', { code: 'INVALID_JSON' });
  }
}

async function readStreamBounded(
  body: ReadableStream<Uint8Array>,
  limit: number
): Promise<Uint8Array> {
  const reader = body.getReader();
  const chunks: Uint8Array[] = [];
  let totalBytes = 0;

  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;

      totalBytes += value.byteLength;
      if (totalBytes > limit) {
        await reader.cancel();
        throw new BodyTooLargeError(limit, totalBytes);
      }
      chunks.push(value);
    }
  } finally {
    reader.releaseLock();
  }

  if (chunks.length === 1 && chunks[0] !== undefined) return chunks[0];
  const result = new Uint8Array(totalBytes);
  let offset = 0;
  for (const chunk of chunks) {
    result.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return result;
}

export function emptyReadableStream(): ReadableStream<Uint8Array> {
  return new ReadableStream({
    start(controller) {
      controller.close();
    },
  });
}

export class WebBodySource extends AbstractBodySource {
  private readonly request: Request;
  /** @internal */
  readonly _parsedContentLength = true;
  private _lazyContentType: string | null | undefined = undefined;

  constructor(request: Request, options: BodySourceOptions = {}) {
    super(request.headers.get('content-length') ?? undefined, undefined, options);
    this.request = request;
  }

  override get contentType(): string | undefined {
    if (this._lazyContentType === undefined) {
      this._lazyContentType = this.request.headers.get('content-type');
    }
    return this._lazyContentType ?? undefined;
  }

  /**
   * Read the body as text when the transport proves it fits the limit.
   *
   * @param limit - Byte limit to enforce.
   * @returns The decoded body, or `undefined` when the read is not provably
   * bounded and the caller must fall back to the incremental byte reader.
   *
   * @remarks
   * A declared `Content-Length` at or below the limit bounds the body: HTTP
   * framing truncates the body to that length, so the read cannot exceed the
   * limit on any runtime (verified on Bun 1.4.3 — an understated length yields
   * exactly the declared bytes). A chunked or absent length carries no such
   * proof, and Deno and edge runtimes do not cap the body server-side, so those
   * bodies must not take this path.
   *
   * @internal
   */
  readTextIfProvenWithin(limit: number): Promise<string | undefined> {
    return this.readTextMappedWithin(limit);
  }

  /**
   * Bounded single-promise native `request.text()` read (+ optional transform &
   * read-only error mapper), skipping extra `.then()` hops while keeping
   * downstream transform/handler errors unwrapped (`@internal`).
   */
  readTextMappedWithin<T = string>(
    limit: number,
    transform?: (text: string) => T | PromiseLike<T>,
    onReadError?: (err: unknown) => never,
    onDeclined?: () => Promise<T>
  ): Promise<T | undefined> {
    const precheck = this._precheckTextWithin(limit, onReadError, onDeclined);
    if (precheck !== undefined) return precheck;

    this._consumed = true;
    return this.request.text().then(
      (text) => {
        assertTextWithinUtf8Limit(text, limit, onReadError);
        this._cachedText = text;
        return transform !== undefined ? transform(text) : (text as unknown as T);
      },
      onReadError
    );
  }

  /** @internal Mark an already-consumed request body without re-reading. */
  _markConsumed(): void {
    this._consumed = true;
  }

  protected async _buffer(limit: number): Promise<Uint8Array> {
    // RFC-043: an honest Content-Length at or below the effective limit proves
    // the whole body fits, so one native read cannot violate the configured
    // memory bound. Every unprovable body (chunked, absent, understated, or
    // over-limit — the last already rejected by `buffer()`) keeps the
    // incremental reader below, which cancels as soon as the total exceeds it.
    if (!this.request.body || (this.contentLength !== undefined && this.contentLength <= limit)) {
      const arrayBuffer = await this.request.arrayBuffer();
      return new Uint8Array(arrayBuffer);
    }

    return readStreamBounded(this.request.body, limit);
  }

  protected _stream(): ReadableStream<Uint8Array> {
    return this.request.body ?? emptyReadableStream();
  }
}

/**
 * Empty BodySource for requests without a body
 *
 * @remarks
 * Used for GET, HEAD, OPTIONS requests that typically don't have a body.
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
    return emptyReadableStream();
  }
}

/** Pre-allocated empty buffer */
const EMPTY_BUFFER = new Uint8Array(0);

/** Singleton empty body source — stateless, safe to share */
const EMPTY_BODY_SOURCE: BodySource = new EmptyBodySource();

/**
 * Create an empty body source (returns shared singleton)
 *
 * @returns A shared EmptyBodySource instance
 */
export function createEmptyBodySource(): BodySource {
  return EMPTY_BODY_SOURCE;
}

/**
 * Create a Web API body source from a Request
 *
 * @param request - Web API Request object
 * @param options - Body source options
 * @returns A WebBodySource instance
 */
export function createWebBodySource(request: Request, options?: BodySourceOptions): BodySource {
  return new WebBodySource(request, options);
}
