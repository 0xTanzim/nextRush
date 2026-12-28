import {
  BadRequestError,
  NextRushError,
  PayloadTooLargeError,
  toError,
  UnsupportedMediaTypeError,
} from '@nextrush/errors';
import type { BodySource, BodySourceOptions, NodeStreamLike, WebStreamLike } from '@nextrush/types';
import { exceedsUtf8Limit, utf8ByteLength } from './body-size-guard';
import { parseContentLength } from '@nextrush/http-codec/http';
import { hasEscapedProtoRisk, hasForbiddenProtoKeyDeep } from '@nextrush/http-codec/metadata';
import { readStreamBounded as readSharedStreamBounded } from '@nextrush/http-codec/text';

export { parseContentLength };

export const DEFAULT_BODY_LIMIT = 1024 * 1024;

import { decodeTextBytes } from './text-decoder';

const UTF8_ENCODER = new TextEncoder();
const RESOLVED_UNDEFINED: Promise<undefined> = Promise.resolve(undefined);

export function assertValidMaxBodySize(
  value: number | undefined,
  caller: string,
  optionName = 'maxBodySize'
): number | undefined {
  if (value === undefined) return undefined;
  if (!Number.isSafeInteger(value) || value <= 0) {
    throw new NextRushError(
      `${caller}({ ${optionName}: ${String(value)} }) is invalid: use a positive integer number of bytes`,
      { code: 'INVALID_MAX_BODY_SIZE' }
    );
  }
  return value;
}

export function resolveBodyLimit(configured: number | undefined, requested: number): number {
  return configured === undefined ? requested : Math.min(configured, requested);
}

export class BodyConsumedError extends BadRequestError {
  constructor() {
    super('Body has already been consumed', { code: 'BODY_CONSUMED' });
    this.name = 'BodyConsumedError';
  }
}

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

export class RequestAbortedError extends BadRequestError {
  constructor() {
    super('Request stream closed before the body was fully read (client disconnected)', {
      code: 'REQUEST_ABORTED',
    });
    this.name = 'RequestAbortedError';
  }
}

export function createStreamAbortedError(): NextRushError {
  const err = new NextRushError('Cannot write to stream: client has disconnected.', {
    code: 'NR_STREAM_ABORTED',
    status: 499,
    severity: 'error',
    retryable: false,
    expose: true,
  });
  err.name = 'StreamAbortedError';
  return err;
}

export abstract class AbstractBodySource implements BodySource {
  protected _consumed = false;
  protected _cachedBuffer: Uint8Array | undefined;
  protected _cachedText: string | undefined;
  protected _cachedByteLength: number | undefined;
  protected _bufferPromise: Promise<Uint8Array> | undefined;
  protected _textPromise: Promise<string> | undefined;
  protected _inFlightLimit: number | undefined;

  readonly contentLength: number | undefined;
  private readonly _contentTypeValue: string | undefined;

  protected readonly _limit: number;
  protected readonly _ceiling: number | undefined;
  protected readonly _encoding: Required<BodySourceOptions>['encoding'];
  protected _enforceJsonContentType = true;

  constructor(
    contentLength: string | number | undefined,
    contentType: string | undefined,
    options: BodySourceOptions = {}
  ) {
    if (typeof contentLength === 'string') {
      this.contentLength = parseContentLength(contentLength);
    } else {
      this.contentLength =
        contentLength !== undefined && Number.isSafeInteger(contentLength) && contentLength >= 0
          ? contentLength
          : undefined;
    }

    this._contentTypeValue = contentType;
    this._limit = options.limit ?? DEFAULT_BODY_LIMIT;
    this._ceiling = options.hardLimit;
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
    return decodeTextBytes(buffer, encoding);
  }

  protected _getContentEncoding(): string | undefined {
    return undefined;
  }

  protected _checkContentEncoding(): Error | undefined {
    const raw = this._getContentEncoding();
    if (raw === undefined) return undefined;
    const trimmed = raw.trim().toLowerCase();
    if (trimmed === '' || trimmed === 'identity') return undefined;
    return new UnsupportedMediaTypeError(
      `Unsupported content encoding: "${raw.trim()}". Only "identity" is supported for request bodies.`,
      { code: 'UNSUPPORTED_CONTENT_ENCODING' }
    );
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
    const effectiveLimit = resolveBodyLimit(this._ceiling, limit);
    if (
      this._encoding !== 'utf-8' ||
      this.contentLength === undefined ||
      this.contentLength > effectiveLimit
    ) {
      return onDeclined !== undefined ? onDeclined() : RESOLVED_UNDEFINED;
    }
    return undefined;
  }

  buffer(limit?: number): Promise<Uint8Array> {
    const effectiveLimit = resolveBodyLimit(this._ceiling, limit ?? this._limit);

    if (this._consumed) {
      if (this._cachedBuffer !== undefined) {
        if (this._cachedBuffer.byteLength > effectiveLimit) {
          return Promise.reject(this._oversizedError(effectiveLimit, this._cachedBuffer.byteLength));
        }
        return Promise.resolve(this._cachedBuffer);
      }
      if (this._bufferPromise !== undefined) {
        if (this.contentLength !== undefined && this.contentLength > effectiveLimit) {
          return Promise.reject(this._oversizedError(effectiveLimit, this.contentLength));
        }
        const activeLimit = this._inFlightLimit;
        return this._bufferPromise.then(
          (buffer) => {
            if (buffer.byteLength > effectiveLimit) {
              throw this._oversizedError(effectiveLimit, buffer.byteLength);
            }
            return buffer;
          },
          (error: unknown) => {
            if (
              activeLimit !== undefined &&
              effectiveLimit > activeLimit &&
              error instanceof BodyTooLargeError
            ) {
              throw new BodyConsumedError();
            }
            throw error;
          }
        );
      }
      if (this._cachedText !== undefined) {
        const encoded = (this._cachedBuffer = this._encodeText(this._cachedText));
        this._cachedByteLength = encoded.byteLength;
        if (encoded.byteLength > effectiveLimit) {
          return Promise.reject(this._oversizedError(effectiveLimit, encoded.byteLength));
        }
        return Promise.resolve(encoded);
      }
      return Promise.reject(new BodyConsumedError());
    }

    if (this.contentLength !== undefined && this.contentLength > effectiveLimit) {
      return Promise.reject(this._oversizedError(effectiveLimit, this.contentLength));
    }

    this._consumed = true;
    let rawPromise: Promise<Uint8Array>;
    try {
      rawPromise = this._buffer(effectiveLimit);
    } catch (error) {
      this._consumed = false;
      return Promise.reject(toError(error));
    }

    this._inFlightLimit = effectiveLimit;
    const inFlight = rawPromise.then(
      (buffer) => {
        this._bufferPromise = undefined;
        this._inFlightLimit = undefined;
        if (buffer.byteLength > effectiveLimit) {
          throw this._oversizedError(effectiveLimit, buffer.byteLength);
        }
        this._cachedBuffer = buffer;
        this._cachedByteLength = buffer.byteLength;
        return buffer;
      },
      (error: unknown) => {
        this._bufferPromise = undefined;
        this._inFlightLimit = undefined;
        throw error;
      }
    );
    this._bufferPromise = inFlight;
    return inFlight;
  }

  protected _assertTextWithin(text: string, effectiveLimit: number): void {
    const size = this._cachedBuffer?.byteLength ?? this._cachedByteLength;
    if (size !== undefined) {
      if (size > effectiveLimit) throw this._oversizedError(effectiveLimit, size);
    } else if (exceedsUtf8Limit(text, effectiveLimit)) {
      throw this._oversizedError(effectiveLimit, utf8ByteLength(text));
    }
  }

  text(limit?: number): Promise<string> {
    const encodingErr = this._checkContentEncoding();
    if (encodingErr !== undefined) return Promise.reject(encodingErr);

    const effectiveLimit = resolveBodyLimit(this._ceiling, limit ?? this._limit);

    if (this._cachedText !== undefined) {
      try {
        this._assertTextWithin(this._cachedText, effectiveLimit);
      } catch (err) {
        return Promise.reject(toError(err));
      }
      return Promise.resolve(this._cachedText);
    }

    if (this._textPromise !== undefined) {
      if (this.contentLength !== undefined && this.contentLength > effectiveLimit) {
        return Promise.reject(this._oversizedError(effectiveLimit, this.contentLength));
      }
      return this._textPromise.then((text) => {
        this._assertTextWithin(text, effectiveLimit);
        return text;
      });
    }

    return this.buffer(limit).then((buffer) => {
      if (this._cachedText !== undefined) return this._cachedText;
      const decoded = this._decodeBytes(buffer, this._encoding);
      this._cachedText = decoded;
      return decoded;
    });
  }

  json<T = unknown>(): Promise<T> {
    const encodingErr = this._checkContentEncoding();
    if (encodingErr !== undefined) return Promise.reject(encodingErr);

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
    const effectiveLimit = resolveBodyLimit(this._ceiling, this._limit);
    if (
      typeof mapped === 'function' &&
      this._encoding === 'utf-8' &&
      this.contentLength !== undefined &&
      this.contentLength <= effectiveLimit
    ) {
      return mapped.call(this, effectiveLimit, parseJsonBodyText) as Promise<T>;
    }

    return this.text().then(parseJsonBodyText) as Promise<T>;
  }

  private isJsonContentType(contentType: string): boolean {
    const semi = contentType.indexOf(';');
    const mediaType = (semi === -1 ? contentType : contentType.slice(0, semi)).trim().toLowerCase();
    if (mediaType === 'application/json') return true;
    const slash = mediaType.indexOf('/');
    return (
      slash > 0 &&
      !mediaType.includes('/', slash + 1) &&
      !mediaType.includes(' ') &&
      mediaType.endsWith('+json')
    );
  }

  stream(): NodeStreamLike | WebStreamLike {
    if (this._consumed) {
      throw new BodyConsumedError();
    }
    this._consumed = true;

    const raw = this._stream();

    if (raw instanceof ReadableStream) {
      return this.wrapWithSizeLimit(raw as ReadableStream<Uint8Array>);
    }

    return raw;
  }

  private wrapWithSizeLimit(stream: ReadableStream<Uint8Array>): ReadableStream<Uint8Array> {
    const limit = resolveBodyLimit(this._ceiling, this._limit);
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

function parseJsonBodyText(text: string): unknown {
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch {
    throw new BadRequestError('Invalid JSON in request body', { code: 'INVALID_JSON' });
  }
  if (hasEscapedProtoRisk(text) && hasForbiddenProtoKeyDeep(parsed)) {
    throw new BadRequestError('Invalid JSON in request body', { code: 'INVALID_JSON' });
  }
  return parsed;
}

const createBodyTooLargeError = (max: number, actual: number): BodyTooLargeError =>
  new BodyTooLargeError(max, actual);

export function readStreamBounded(
  body: ReadableStream<Uint8Array>,
  limit: number
): Promise<Uint8Array> {
  return readSharedStreamBounded(body, limit, createBodyTooLargeError);
}

function emptyReadableStream(): ReadableStream<Uint8Array> {
  return new ReadableStream({
    start(controller) {
      controller.close();
    },
  });
}

export class WebBodySource extends AbstractBodySource {
  private readonly request: Request;
  private readonly _trustedContentLength: number | undefined;
  private _lossyText = false;
  readonly _parsedContentLength = true;
  private _lazyContentType: string | null | undefined = undefined;

  constructor(request: Request, options: BodySourceOptions = {}, trustedContentLength?: number) {
    const cl =
      trustedContentLength !== undefined && Number.isSafeInteger(trustedContentLength) && trustedContentLength >= 0
        ? trustedContentLength
        : undefined;
    super(cl ?? (request.headers.get('content-length') ?? undefined), undefined, options);
    this.request = request;
    this._trustedContentLength = cl;
    if (request.bodyUsed) this._consumed = true;
  }

  override get contentType(): string | undefined {
    if (this._lazyContentType === undefined) {
      this._lazyContentType = this.request.headers.get('content-type');
    }
    return this._lazyContentType ?? undefined;
  }

  protected override _getContentEncoding(): string | undefined {
    return this.request.headers.get('content-encoding') ?? undefined;
  }

  override buffer(limit?: number): Promise<Uint8Array> {
    if (
      this._consumed &&
      !this._cachedBuffer &&
      this._bufferPromise === undefined &&
      this._lossyText
    ) {
      return Promise.reject(new BodyConsumedError());
    }
    return super.buffer(limit);
  }

  override text(limit?: number): Promise<string> {
    const effectiveLimit = resolveBodyLimit(this._ceiling, limit ?? this._limit);
    if (
      this._consumed ||
      this._encoding !== 'utf-8' ||
      this._trustedContentLength === undefined ||
      this._trustedContentLength > effectiveLimit
    ) {
      return super.text(limit);
    }
    return this.readTextMappedWithin(effectiveLimit, undefined, undefined, () =>
      super.text(limit)
    ) as Promise<string>;
  }

  readTextIfProvenWithin(limit: number): Promise<string | undefined> {
    return this.readTextMappedWithin(limit);
  }

  readTextMappedWithin<T = string>(
    limit: number,
    transform?: (text: string) => T | PromiseLike<T>,
    onReadError?: (err: unknown) => never,
    onDeclined?: () => Promise<T>
  ): Promise<T | undefined> {
    const encodingErr = this._checkContentEncoding();
    if (encodingErr !== undefined) {
      return onReadError !== undefined
        ? Promise.reject(encodingErr).then(undefined, onReadError)
        : Promise.reject(encodingErr);
    }
    if (this.request.bodyUsed) this._consumed = true;
    const effectiveLimit = resolveBodyLimit(this._ceiling, limit);

    if (
      this._cachedText !== undefined ||
      this._textPromise !== undefined ||
      this._bufferPromise !== undefined
    ) {
      return super.text(effectiveLimit).then(
        (text) => (transform !== undefined ? transform(text) : (text as unknown as T)),
        onReadError
      );
    }

    const precheck = this._precheckTextWithin(effectiveLimit, onReadError, onDeclined);
    if (precheck !== undefined) return precheck;

    const trusted =
      this._trustedContentLength !== undefined &&
      this._trustedContentLength <= effectiveLimit;
    if (!trusted) {
      return super.text(effectiveLimit).then(
        (text) => (transform !== undefined ? transform(text) : (text as unknown as T)),
        onReadError
      );
    }
    this._consumed = true;
    this._lossyText = true;
    const textPromise = this.request.text().then(
      (text) => {
        this._textPromise = undefined;
        this._cachedByteLength = this._trustedContentLength;
        this._cachedText = text;
        return text;
      },
      (err: unknown) => {
        this._textPromise = undefined;
        throw err;
      }
    );
    this._textPromise = textPromise;
    return textPromise.then(
      (text) => (transform !== undefined ? transform(text) : (text as unknown as T)),
      onReadError
    );
  }

  _markConsumed(): void {
    this._consumed = true;
  }

  protected async _buffer(limit: number): Promise<Uint8Array> {
    if (this.request.bodyUsed) throw new BodyConsumedError();
    const trusted = this._trustedContentLength;
    let data: Uint8Array;
    if (trusted !== undefined && trusted <= limit) {
      const r = this.request as Request & { bytes?: () => Promise<Uint8Array> };
      data = typeof r.bytes === 'function' ? await r.bytes() : new Uint8Array(await r.arrayBuffer());
    } else {
      const body = this.request.body;
      if (body === null) return EMPTY_BUFFER;
      if (typeof body.getReader === 'function') return readStreamBounded(body, limit);
      data = new Uint8Array(await this.request.arrayBuffer());
    }
    if (data.byteLength > limit) throw new BodyTooLargeError(limit, data.byteLength);
    return data;
  }

  protected _stream(): ReadableStream<Uint8Array> {
    if (this.request.bodyUsed) {
      throw new BodyConsumedError();
    }
    return this.request.body ?? emptyReadableStream();
  }
}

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

const EMPTY_BUFFER = new Uint8Array(0);

const EMPTY_BODY_SOURCE: BodySource = new EmptyBodySource();

export function createEmptyBodySource(): BodySource {
  return EMPTY_BODY_SOURCE;
}

export function createWebBodySource(request: Request, options?: BodySourceOptions): BodySource {
  return new WebBodySource(request, options);
}
