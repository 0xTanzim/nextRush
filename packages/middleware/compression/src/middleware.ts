/**
 * @nextrush/compression - Middleware
 *
 * Compression middleware for NextRush applications.
 *
 * @remarks
 * Compression rewrites the outgoing body, so it needs the response the adapter
 * is about to send. Every shipped adapter records that response on the context
 * (RFC-041) and flushes it once the middleware chain unwinds, so this middleware
 * reads and replaces the recorded body through {@link outgoingResponseOf}. It
 * never reads the parsed request body as a substitute.
 *
 * @packageDocumentation
 */

import { OUTGOING_RESPONSE, RESOLVED_PROMISE, type Context, type Middleware } from '@nextrush/types';
import {
  compress,
  compressBufferSyncIfFast,
  detectCapabilities,
  isEncodingSupported,
} from './compressor.js';
import { warnNoOutgoingBodyOnce } from './warnings.js';
import {
  DEFAULT_OPTIONS,
  MAX_IN_MEMORY_SIZE,
  VARY_HEADER,
} from './constants.js';
import { compileContentTypeMatcher } from './content-type.js';
import { selectEncoding } from './negotiation.js';
import { outgoingResponseOf, type OutgoingBody, type OutgoingResponseView } from './outgoing.js';
import type {
  CompressionEncoding,
  CompressionInfo,
  CompressionMiddleware as CompressionMiddlewareFn,
  CompressionOptions,
  CompressionResult,
  ResolvedCompressionOptions,
} from './types.js';

interface CompiledCompressionOptions extends ResolvedCompressionOptions {
  readonly isAllowedContentType: (contentType: string | undefined) => boolean;
}

function resolveOptions(options: CompressionOptions = {}): CompiledCompressionOptions {
  const caps = detectCapabilities();
  const contentTypes = options.contentTypes ?? DEFAULT_OPTIONS.contentTypes;
  const exclude = options.exclude ?? DEFAULT_OPTIONS.exclude;

  return {
    gzip: options.gzip ?? DEFAULT_OPTIONS.gzip,
    deflate: options.deflate ?? DEFAULT_OPTIONS.deflate,
    // Only enable brotli if runtime supports it
    brotli: (options.brotli ?? DEFAULT_OPTIONS.brotli) && caps.hasBrotli,
    level: options.level ?? DEFAULT_OPTIONS.level,
    threshold: options.threshold ?? DEFAULT_OPTIONS.threshold,
    contentTypes,
    exclude,
    filter: options.filter,
    skip: options.skip,
    breachMitigation: options.breachMitigation ?? false,
    isAllowedContentType: compileContentTypeMatcher(contentTypes, exclude),
  };
}

/**
 * Whether the request is a compression candidate at all, judged from the
 * request alone so a response this middleware cannot see is not reported for a
 * request that never asked for compression.
 */
const TEXT_ENCODER = new TextEncoder();
const TRY_SKIP_UNCOMPRESSED = Symbol.for('nr.skipZ');

function isCompressionCandidate(ctx: Context, options: ResolvedCompressionOptions): boolean {
  const m = ctx.method;
  if (m === 'HEAD') return false;

  const s = ctx.status;
  if (s === 204 || s === 304 || (s >= 100 && s < 200)) return false;

  if (options.filter && !options.filter(ctx)) {
    return false;
  }

  // SEC-17: per-response skip predicate — checked independently of filter
  // so either one opting out is sufficient.
  if (options.skip?.(ctx)) {
    return false;
  }

  return true;
}

function hasNoTransformDirective(cacheControl: string): boolean {
  if (!cacheControl.toLowerCase().includes('no-transform')) return false;
  let start = 0;
  const len = cacheControl.length;
  while (start <= len) {
    const comma = cacheControl.indexOf(',', start);
    const end = comma === -1 ? len : comma;
    if (cacheControl.slice(start, end).trim().toLowerCase() === 'no-transform') return true;
    if (comma === -1) break;
    start = comma + 1;
  }
  return false;
}

/**
 * Convert body to Uint8Array for compression.
 */
function bodyToBytes(body: OutgoingBody): Uint8Array {
  if (typeof body === 'string') {
    return TEXT_ENCODER.encode(body);
  }

  if (body instanceof Uint8Array) {
    return body;
  }

  if (typeof body === 'object' && body !== null) {
    return TEXT_ENCODER.encode(JSON.stringify(body));
  }

  return new Uint8Array(0);
}

/**
 * Apply BREACH mitigation by adding a random-length padding header.
 *
 * BREACH attacks exploit compression ratio differences to extract secrets.
 * A random-length header adds entropy without corrupting the response body.
 */
function applyBreachMitigation(ctx: Context): void {
  const paddingLength = Math.floor(Math.random() * 256) + 1;
  ctx.set('X-Pad', 'x'.repeat(paddingLength));
}

/**
 * Create compression middleware.
 *
 * Compresses responses based on:
 * - Accept-Encoding header from client
 * - Content-Type of response
 * - Response size (threshold)
 * - Custom filter function
 *
 * @remarks
 * Compression reads the response the adapter recorded and rewrites its body
 * after the handler ran, so it behaves the same on every shipped adapter: Node,
 * Bun, Deno, the edge runtimes and serverless all flush the recorded response
 * once the middleware chain unwinds. The parsed request body is never used as a
 * substitute. A streamed response has no recorded body to rewrite and is left
 * untouched.
 *
 * @example
 * ```typescript
 * import { createApp } from '@nextrush/core';
 * import { compression } from '@nextrush/compression';
 *
 * const app = createApp();
 *
 * // Basic usage - auto-selects best encoding
 * app.use(compression());
 *
 * // Custom options
 * app.use(compression({
 *   level: 9,              // Maximum compression
 *   threshold: 512,        // Compress responses > 512 bytes
 *   brotli: true,          // Enable Brotli (where supported)
 * }));
 *
 * // Filter specific routes
 * app.use(compression({
 *   filter: (ctx) => !ctx.path.startsWith('/api/stream'),
 * }));
 * ```
 *
 * @param options - Compression options
 * @returns Compression middleware function
 */
export function compression(options: CompressionOptions = {}): CompressionMiddlewareFn {
  const opts = resolveOptions(options);

  function applyCompressedBytes(
    ctx: Context,
    compressed: Uint8Array,
    originalSize: number,
    duration: number | undefined,
    encoding: CompressionEncoding,
    vary: string | undefined,
    record: typeof ctx[typeof OUTGOING_RESPONSE] | undefined,
    outgoing: OutgoingResponseView | null
  ): void {
    ctx.set('Content-Encoding', encoding);

    if (vary === undefined) {
      ctx.set('Vary', VARY_HEADER);
    } else if (vary === 'Origin') {
      ctx.set('Vary', `Origin, ${VARY_HEADER}`);
    } else if (vary !== VARY_HEADER && !vary.toLowerCase().includes('accept-encoding')) {
      ctx.set('Vary', `${vary}, ${VARY_HEADER}`);
    }

    if (opts.breachMitigation) {
      applyBreachMitigation(ctx);
    }

    if (record !== undefined) record.setBody(compressed);
    else outgoing!.replaceBody(compressed);
    ctx.set('Content-Length', String(compressed.length));

    const state = ctx.state;
    if (state) {
      const compressedSize = compressed.length;
      state.compression = {
        encoding,
        originalSize,
        compressedSize,
        ratio: originalSize > 0 ? compressedSize / originalSize : 1,
        duration,
      };
    }
  }

  async function compressBodyAsync(
    ctx: Context,
    data: Uint8Array,
    encoding: CompressionEncoding,
    vary: string | undefined,
    record: typeof ctx[typeof OUTGOING_RESPONSE] | undefined,
    outgoing: OutgoingResponseView | null
  ): Promise<void> {
    try {
      const result = await compress(data, encoding, { level: opts.level });
      applyCompressedBytes(
        ctx,
        result.data,
        result.info.originalSize,
        result.info.duration,
        encoding,
        vary,
        record,
        outgoing
      );
    } catch (error: unknown) {
      ctx.state.compressionError =
        error instanceof Error ? error.message : 'Unknown compression error';
    }
  }

  function afterNext(ctx: Context): Promise<void> {
    if (!isCompressionCandidate(ctx, opts)) {
      return RESOLVED_PROMISE;
    }

    const threshold = opts.threshold;
    const fastSkip = (ctx as { [TRY_SKIP_UNCOMPRESSED]?: (t: number) => boolean })[
      TRY_SKIP_UNCOMPRESSED
    ];
    if (fastSkip !== undefined && fastSkip.call(ctx, threshold)) {
      return RESOLVED_PROMISE;
    }

    const record = ctx[OUTGOING_RESPONSE];
    let outgoing: OutgoingResponseView | null = null;
    let outgoingBody: OutgoingBody | null;

    if (record !== undefined) {
      outgoingBody = record.body;
    } else {
      outgoing = outgoingResponseOf(ctx);
      if (outgoing === null) {
        warnNoOutgoingBodyOnce();
        return RESOLVED_PROMISE;
      }
      outgoingBody = outgoing.body();
    }

    if (outgoingBody === null) return RESOLVED_PROMISE;

    if (threshold > 0) {
      if (typeof outgoingBody === 'string') {
        if (outgoingBody.length * 3 < threshold) return RESOLVED_PROMISE;
      } else if (outgoingBody instanceof Uint8Array && outgoingBody.byteLength < threshold) {
        return RESOLVED_PROMISE;
      }
    }

    const contentType =
      record !== undefined ? record.getHeader('content-type') : outgoing!.header('content-type');
    if (!opts.isAllowedContentType(contentType)) {
      return RESOLVED_PROMISE;
    }

    const acceptEncoding = ctx.get('accept-encoding');
    const encoding = selectEncoding(acceptEncoding, opts);
    if (!encoding || !isEncodingSupported(encoding)) {
      return RESOLVED_PROMISE;
    }

    const contentEncoding =
      record !== undefined
        ? record.getHeader('content-encoding')
        : outgoing!.header('content-encoding');
    const cacheControl =
      record !== undefined ? record.getHeader('cache-control') : outgoing!.header('cache-control');
    if (
      (contentEncoding !== undefined && contentEncoding !== 'identity') ||
      (cacheControl !== undefined && hasNoTransformDirective(cacheControl))
    ) {
      return RESOLVED_PROMISE;
    }

    const data = bodyToBytes(outgoingBody);
    const bodySize = data.length;

    if (bodySize < threshold || bodySize > MAX_IN_MEMORY_SIZE) {
      return RESOLVED_PROMISE;
    }

    const vary = record !== undefined ? record.getHeader('vary') : outgoing!.header('vary');

    try {
      const t0 = performance.now();
      const compressed = compressBufferSyncIfFast(data, encoding, opts.level);
      if (compressed !== undefined) {
        applyCompressedBytes(
          ctx,
          compressed,
          bodySize,
          performance.now() - t0,
          encoding,
          vary,
          record,
          outgoing
        );
        return RESOLVED_PROMISE;
      }
    } catch (error: unknown) {
      ctx.state.compressionError =
        error instanceof Error ? error.message : 'Unknown compression error';
      return RESOLVED_PROMISE;
    }

    return compressBodyAsync(ctx, data, encoding, vary, record, outgoing);
  }

  return function compressionMiddleware(
    ctx: Context,
    next?: () => Promise<void>
  ): Promise<void> {
    const res = next
      ? next()
      : (ctx as { next?: () => Promise<void> }).next
        ? (ctx as { next: () => Promise<void> }).next()
        : RESOLVED_PROMISE;
    if (res === RESOLVED_PROMISE || !(res instanceof Promise)) {
      return afterNext(ctx);
    }
    return res.then(() => afterNext(ctx));
  };
}

/**
 * Gzip-only compression middleware.
 *
 * @example
 * ```typescript
 * app.use(gzip({ level: 9 }));
 * ```
 *
 * @param options - Compression options (gzip, deflate, brotli ignored)
 * @returns Gzip compression middleware
 */
export function gzip(
  options: Omit<CompressionOptions, 'gzip' | 'deflate' | 'brotli'> = {}
): Middleware {
  return compression({
    ...options,
    gzip: true,
    deflate: false,
    brotli: false,
  });
}

/**
 * Deflate-only compression middleware.
 *
 * @example
 * ```typescript
 * app.use(deflate({ level: 6 }));
 * ```
 *
 * @param options - Compression options (gzip, deflate, brotli ignored)
 * @returns Deflate compression middleware
 */
export function deflate(
  options: Omit<CompressionOptions, 'gzip' | 'deflate' | 'brotli'> = {}
): Middleware {
  return compression({
    ...options,
    gzip: false,
    deflate: true,
    brotli: false,
  });
}

/**
 * Brotli-only compression middleware.
 *
 * Note: Brotli is only available in Node.js and Bun.
 * In other runtimes, this middleware will not compress responses.
 *
 * @example
 * ```typescript
 * app.use(brotli({ level: 4 })); // Level 4 is good balance for dynamic content
 * ```
 *
 * @param options - Compression options (gzip, deflate, brotli ignored)
 * @returns Brotli compression middleware
 */
export function brotli(
  options: Omit<CompressionOptions, 'gzip' | 'deflate' | 'brotli'> = {}
): Middleware {
  return compression({
    ...options,
    gzip: false,
    deflate: false,
    brotli: true,
  });
}

/**
 * Get compression info from context state.
 *
 * @param ctx - Request context
 * @returns Compression info or undefined
 */
export function getCompressionInfo(ctx: Context): CompressionInfo | undefined {
  return ctx.state?.compression as CompressionInfo | undefined;
}

/**
 * Check if response was compressed.
 *
 * @param ctx - Request context
 * @returns Whether response was compressed
 */
export function wasCompressed(ctx: Context): boolean {
  return getCompressionInfo(ctx) !== undefined;
}

/**
 * Create secure compression options for sensitive responses.
 *
 * Enables BREACH mitigation and uses moderate compression level
 * to balance security and performance.
 *
 * @param options - Additional options
 * @returns Secure compression options
 */
export function secureCompressionOptions(
  options: Omit<CompressionOptions, 'breachMitigation'> = {}
): CompressionOptions {
  return {
    ...options,
    breachMitigation: true,
    level: options.level ?? 4, // Lower level for faster compression
  };
}

export default compression;
