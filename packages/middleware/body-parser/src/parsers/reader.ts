/**
 * @nextrush/body-parser - Body Reader
 *
 * Core functionality for reading request body streams.
 * Supports all runtimes: Node.js, Bun, Deno, Edge.
 *
 * @packageDocumentation
 */

import { Errors } from '../errors.js';
import type { BodyParserContext } from '../types.js';
import { parseContentLength } from '../utils/content-type.js';
import { readHeader } from '../utils/header-value.js';

/** Shared utf-8 decoder: `decode()` without `{ stream: true }` is stateless. */
const UTF8_DECODER = new TextDecoder('utf-8');

/**
 * Structural probe for a body source that can read text directly.
 *
 * @remarks
 * Probed rather than imported so this package keeps its only dependency on
 * `@nextrush/types` instead of gaining a runtime dependency for one optional
 * capability.
 */
interface TextCapableBodySource {
  readTextIfProvenWithin?: (limit: number) => Promise<string | undefined>;
  readTextMappedWithin?: <T = string>(
    limit: number,
    transform?: (text: string) => T | PromiseLike<T>,
    onReadError?: (err: unknown) => never,
    onDeclined?: () => Promise<T>
  ) => Promise<T | undefined>;
}

function mapBodyReadError(err: unknown, limit: number): Error {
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

/**
 * Read body from request using cross-runtime BodySource API.
 *
 * Features:
 * - Cross-runtime support (Node.js, Bun, Deno, Edge)
 * - Size limit enforcement (pre-check and post-read validation)
 * - Proper error handling with descriptive messages
 *
 * @param ctx - Request context
 * @param limit - Maximum body size in bytes
 * @returns Promise resolving to body buffer
 * @throws BodyParserError on size limit, abort, or stream error
 *
 * @example
 * ```typescript
 * // Works on any runtime
 * const buffer = await readBody(ctx, 1024 * 1024); // 1MB limit
 * const text = buffer.toString('utf-8');
 * ```
 */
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

export function readBody(ctx: BodyParserContext, limit: number): Promise<Uint8Array> {
  const bodySource = ctx.bodySource;

  // No body source available (modern adapters always provide one) — empty body.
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

/**
 * Read the body as a decoded string, preferring a bounded native text read.
 *
 * @param ctx - Request context.
 * @param limit - Maximum body size in bytes.
 * @returns Decoded body.
 * @throws BodyParserError on size limit, abort, or stream error.
 *
 * @remarks
 * The text path is taken only when the body source can prove the body fits —
 * a declared `Content-Length` within `limit`. Everything else falls back to
 * {@link readBody}, which enforces the limit incrementally while reading, so an
 * unprovable length is never materialised just to be checked afterwards.
 */
const IDENTITY_TEXT = (text: string): string => text;

/**
 * Read the body as a decoded string and pass it through `transform` in a single
 * microtask hop (`@internal` fast path avoiding chained `.then()` allocations).
 */
export function readBodyTextMapped<T>(
  ctx: BodyParserContext,
  limit: number,
  transform: (text: string) => T | PromiseLike<T>
): Promise<T> {
  const onReadError = getOnReadError(limit);
  const fastCtx = ctx as {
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

  const bodySource = ctx.bodySource;
  if (!bodySource) return RESOLVED_EMPTY_TEXT.then(transform);

  const contentLength = resolveContentLength(ctx, bodySource);
  if (contentLength !== undefined && contentLength > limit) {
    return Promise.reject(Errors.entityTooLarge(contentLength, limit));
  }

  try {
    const capable = bodySource as unknown as TextCapableBodySource;
    if (typeof capable.readTextMappedWithin === 'function') {
      const declineFallback =
        contentLength === undefined
          ? () =>
              bodySource.buffer(limit).then((buf) => {
                if (buf.length > limit) {
                  throw Errors.entityTooLargeStreaming(limit);
                }
                return transform(UTF8_DECODER.decode(buf));
              }, onReadError)
          : undefined;
      return capable.readTextMappedWithin(
        limit,
        transform,
        onReadError,
        declineFallback
      ) as Promise<T>;
    }
    if (typeof capable.readTextIfProvenWithin === 'function') {
      return capable.readTextIfProvenWithin(limit).then(
        (text) => {
          if (text !== undefined) return transform(text);
          return readBody(ctx, limit).then((buf) => transform(UTF8_DECODER.decode(buf)));
        },
        onReadError
      );
    }
    return readBody(ctx, limit).then((buf) => transform(UTF8_DECODER.decode(buf)));
  } catch (err) {
    return Promise.reject(mapBodyReadError(err, limit));
  }
}

export function readBodyText(ctx: BodyParserContext, limit: number): Promise<string> {
  return readBodyTextMapped(ctx, limit, IDENTITY_TEXT);
}
