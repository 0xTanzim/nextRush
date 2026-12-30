import { Errors } from '../errors.js';
import type { BodyParserContext } from '../types.js';
import { parseContentLength } from '../utils/content-type.js';
import { getUnsupportedContentEncodingError, readHeader } from '../utils/header-value.js';

const UTF8_DECODER = new TextDecoder('utf-8');

interface TextCapableBodySource {
  readTextIfProvenWithin?: (limit: number) => Promise<string | undefined>;
  readTextMappedWithin?: <T = string>(
    limit: number,
    transform?: (text: string) => T | PromiseLike<T>,
    onReadError?: (err: unknown) => never,
    onDeclined?: () => Promise<T>,
    skipEncodingCheck?: boolean
  ) => Promise<T | undefined>;
}

export function mapBodyReadError(err: unknown, limit: number): Error {
  if (err instanceof Error && err.name === 'BodyParserError') {
    return err;
  }
  if (err instanceof Error) {
    if (err.name === 'BodyConsumedError') {
      return Errors.bodyReadError('Body has already been consumed');
    }
    if (err.name === 'BodyTooLargeError') {
      return Errors.entityTooLargeStreaming(limit);
    }
    return Errors.bodyReadError(err.message);
  }
  return Errors.bodyReadError('Unknown error reading body');
}

const EMPTY_UINT8_ARRAY = new Uint8Array(0);
const RESOLVED_EMPTY_BYTES = Promise.resolve(EMPTY_UINT8_ARRAY);
const RESOLVED_EMPTY_TEXT = Promise.resolve('');

function resolveContentLength(
  ctx: BodyParserContext,
  bodySource: NonNullable<BodyParserContext['bodySource']>
): number | undefined {
  if (bodySource.contentLength !== undefined) {
    return bodySource.contentLength;
  }
  if ((bodySource as { _parsedContentLength?: boolean })._parsedContentLength === true) {
    return undefined;
  }
  return parseContentLength(readHeader(ctx, 'content-length'));
}

const MAX_CACHED_ERROR_MAPPERS = 64;
const ERROR_MAPPERS = new Map<number, (err: unknown) => never>();
const LIMIT_CHECKERS = new Map<number, (uint8Array: Uint8Array) => Uint8Array>();

function getLimitChecker(limit: number): (uint8Array: Uint8Array) => Uint8Array {
  let fn = LIMIT_CHECKERS.get(limit);
  if (fn === undefined) {
    fn = (uint8Array: Uint8Array): Uint8Array => {
      if (uint8Array.length > limit) {
        throw Errors.entityTooLargeStreaming(limit);
      }
      return uint8Array;
    };
    if (LIMIT_CHECKERS.size < MAX_CACHED_ERROR_MAPPERS) {
      LIMIT_CHECKERS.set(limit, fn);
    }
  }
  return fn;
}

function getOnReadError(limit: number): (err: unknown) => never {
  let fn = ERROR_MAPPERS.get(limit);
  if (fn === undefined) {
    fn = (err: unknown): never => {
      throw mapBodyReadError(err, limit);
    };
    if (ERROR_MAPPERS.size < MAX_CACHED_ERROR_MAPPERS) {
      ERROR_MAPPERS.set(limit, fn);
    }
  }
  return fn;
}

function readBodyChecked(ctx: BodyParserContext, limit: number): Promise<Uint8Array> {
  const bodySource = ctx.bodySource;

  if (!bodySource) {
    return RESOLVED_EMPTY_BYTES;
  }

  const contentLength = resolveContentLength(ctx, bodySource);
  if (contentLength !== undefined && contentLength > limit) {
    return Promise.reject(Errors.entityTooLarge(contentLength, limit));
  }

  try {
    return bodySource.buffer(limit).then(getLimitChecker(limit), getOnReadError(limit));
  } catch (err) {
    return Promise.reject(mapBodyReadError(err, limit));
  }
}

export function readBody(ctx: BodyParserContext, limit: number): Promise<Uint8Array> {
  const encodingError = getUnsupportedContentEncodingError(ctx);
  if (encodingError !== undefined) {
    return Promise.reject(encodingError);
  }

  return readBodyChecked(ctx, limit);
}

const IDENTITY_TEXT = (text: string): string => text;

export function readBodyTextMapped<T>(
  ctx: BodyParserContext,
  limit: number,
  transform: (text: string) => T | PromiseLike<T>
): Promise<T> {
  const encodingError = getUnsupportedContentEncodingError(ctx);
  if (encodingError !== undefined) {
    return Promise.reject(encodingError);
  }

  const onReadError = getOnReadError(limit);
  const fastCtx = ctx as {
    bodyLength?: number;
    _readTextFastWithin?: (
      limit: number,
      transform: (text: string) => T | PromiseLike<T>,
      onReadError: (err: unknown) => never
    ) => Promise<T> | undefined;
  };
  if (typeof fastCtx._readTextFastWithin === 'function') {
    const fast = fastCtx._readTextFastWithin(limit, transform, onReadError);
    if (fast !== undefined) return fast;
  }
  const hasLockedLength = 'bodyLength' in fastCtx;
  const headerLength = hasLockedLength
    ? fastCtx.bodyLength
    : parseContentLength(readHeader(ctx, 'content-length'));
  if (headerLength !== undefined && headerLength > limit) {
    return Promise.reject(Errors.entityTooLarge(headerLength, limit));
  }

  const bodySource = ctx.bodySource;
  if (!bodySource) return RESOLVED_EMPTY_TEXT.then(transform);

  const contentLength = bodySource.contentLength ?? headerLength;
  if (contentLength !== undefined && contentLength > limit) {
    return Promise.reject(Errors.entityTooLarge(contentLength, limit));
  }

  try {
    const capable = bodySource as unknown as TextCapableBodySource;
    if (typeof capable.readTextMappedWithin === 'function') {
      const declineFallback = () =>
        bodySource.buffer(limit).then((buf) => {
          if (buf.length > limit) {
            throw Errors.entityTooLargeStreaming(limit);
          }
          return transform(UTF8_DECODER.decode(buf));
        }, onReadError);
      return capable.readTextMappedWithin(
        limit,
        transform,
        onReadError,
        declineFallback,
        true
      ) as Promise<T>;
    }
    if (typeof capable.readTextIfProvenWithin === 'function') {
      return capable.readTextIfProvenWithin(limit).then(
        (text) => {
          if (text !== undefined) return transform(text);
          return readBodyChecked(ctx, limit).then((buf) => transform(UTF8_DECODER.decode(buf)));
        },
        onReadError
      );
    }
    return readBodyChecked(ctx, limit).then((buf) => transform(UTF8_DECODER.decode(buf)));
  } catch (err) {
    return Promise.reject(mapBodyReadError(err, limit));
  }
}

export function readBodyText(ctx: BodyParserContext, limit: number): Promise<string> {
  return readBodyTextMapped(ctx, limit, IDENTITY_TEXT);
}
