import type { BodySource, BodySourceOptions } from '@nextrush/types';
import {
  BodyConsumedError,
  BodyTooLargeError,
  BodyTransport,
  EMPTY_BUFFER,
  emptyReadableStream,
  readStreamBounded,
  resolveBodyLimit,
} from './body-transport';

export class WebBodyTransport extends BodyTransport {
  private readonly request: Request;
  private readonly _trustedContentLength: number | undefined;
  private _lossyText = false;
  readonly _parsedContentLength = true;
  private _lazyContentType: string | null | undefined = undefined;

  constructor(request: Request, options: BodySourceOptions = {}, trustedContentLength?: number) {
    const cl =
      trustedContentLength !== undefined &&
      Number.isSafeInteger(trustedContentLength) &&
      trustedContentLength >= 0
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
    onDeclined?: () => Promise<T>,
    skipEncodingCheck?: boolean
  ): Promise<T | undefined> {
    if (!skipEncodingCheck) {
      const encodingErr = this._checkContentEncoding();
      if (encodingErr !== undefined) {
        return onReadError !== undefined
          ? Promise.reject(encodingErr).then(undefined, onReadError)
          : Promise.reject(encodingErr);
      }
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
      this._trustedContentLength !== undefined && this._trustedContentLength <= effectiveLimit;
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
    if (transform === undefined && onReadError === undefined) {
      return textPromise as unknown as Promise<T>;
    }
    return textPromise.then(
      (text) => (transform !== undefined ? transform(text) : (text as unknown as T)),
      onReadError
    );
  }

  _markConsumed(): void {
    this._consumed = true;
  }

  protected _buffer(limit: number): Promise<Uint8Array> {
    if (this.request.bodyUsed) return Promise.reject(new BodyConsumedError());
    const trusted = this._trustedContentLength;
    const req = this.request as Request & { bytes?: () => Promise<Uint8Array> };
    if (trusted === undefined || trusted > limit) {
      const body = req.body;
      if (body === null) return Promise.resolve(EMPTY_BUFFER);
      if (typeof body.getReader === 'function') return readStreamBounded(body, limit);
    }
    const raw =
      trusted !== undefined && trusted <= limit && typeof req.bytes === 'function'
        ? req.bytes()
        : req.arrayBuffer().then((ab) => new Uint8Array(ab));
    return raw.then((data) => {
      if (data.byteLength > limit) throw new BodyTooLargeError(limit, data.byteLength);
      return data;
    });
  }

  protected _stream(): ReadableStream<Uint8Array> {
    if (this.request.bodyUsed) {
      throw new BodyConsumedError();
    }
    return this.request.body ?? emptyReadableStream();
  }
}

export { WebBodyTransport as WebBodySource };

export function createWebBodyTransport(request: Request, options?: BodySourceOptions): BodySource {
  return new WebBodyTransport(request, options);
}

export function createWebBodySource(request: Request, options?: BodySourceOptions): BodySource {
  return new WebBodyTransport(request, options);
}
