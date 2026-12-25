import { GET_RESPONSE_HEADER_KEY, OUTGOING_RESPONSE } from '@nextrush/http-codec/symbols';
import { RESOLVED_PROMISE } from '@nextrush/http-codec/thenable';
import { TRY_SKIP_UNCOMPRESSED, stampMiddlewareMeta } from '@nextrush/stage-meta';
import type { Context, Middleware } from '@nextrush/types';
import {
  compress,
  compressBufferSyncIfFast,
  computeCompressionRatio,
  detectCapabilities,
  ensureCapabilitiesLoaded,
  isEncodingSupported,
} from './compressor.js';
import { warnNoOutgoingBodyOnce } from './warnings.js';
import {
  DEFAULT_OPTIONS,
  MAX_IN_MEMORY_SIZE,
  VARY_HEADER,
} from './constants.js';
import { compileContentTypeMatcher } from './content-type.js';
import { isEncodingAccepted, selectEncoding } from './negotiation.js';
import { outgoingResponseOf, type OutgoingBody, type OutgoingResponseView } from './outgoing.js';
import type {
  CompressionEncoding,
  CompressionInfo,
  CompressionMiddleware as CompressionMiddlewareFn,
  CompressionOptions,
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

const TEXT_ENCODER = new TextEncoder();

function isCompressionCandidate(ctx: Context, options: ResolvedCompressionOptions): boolean {
  const m = ctx.method;
  if (m === 'HEAD') return false;

  const s = ctx.status;
  if (s === 204 || s === 304 || (s >= 100 && s < 200)) return false;

  if (options.filter && !options.filter(ctx)) {
    return false;
  }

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

function bodyToBytes(body: OutgoingBody): Uint8Array {
  if (typeof body === 'string') {
    return TEXT_ENCODER.encode(body);
  }

  if (body instanceof Uint8Array) {
    return body;
  }

  if (typeof body === 'object' && (body as unknown) !== null) {
    return TEXT_ENCODER.encode(JSON.stringify(body));
  }

  return new Uint8Array(0);
}

function randomPadLength(max: number): number {
  if (typeof crypto !== 'undefined' && typeof crypto.getRandomValues === 'function') {
    const buf = new Uint8Array(1);
    crypto.getRandomValues(buf);
    return (buf[0]! % max) + 1;
  }
  return Math.floor(Math.random() * max) + 1;
}

function padGzipBody(compressed: Uint8Array): Uint8Array {
  const padLen = randomPadLength(64);
  const memberLen = 21 + padLen;
  const out = new Uint8Array(compressed.length + memberLen);
  out.set(compressed, 0);
  let p = compressed.length;
  out[p++] = 0x1f;
  out[p++] = 0x8b;
  out[p++] = 0x08;
  out[p++] = 0x10; // FLG.FCOMMENT
  out[p++] = 0;
  out[p++] = 0;
  out[p++] = 0;
  out[p++] = 0;
  out[p++] = 0;
  out[p++] = 0xff;
  for (let i = 0; i < padLen; i++) {
    out[p++] = 0x78;
  }
  out[p++] = 0x00; // FCOMMENT terminator
  out[p++] = 0x03; // Empty fixed-Huffman deflate block (BFINAL=1, BTYPE=01, EOB)
  out[p++] = 0x00;
  // CRC32 (4 bytes) + ISIZE (4 bytes) are already 0 in Uint8Array
  return out;
}

function applyBreachMitigation(ctx: Context): void {
  const paddingLength = randomPadLength(256);
  ctx.set('X-Pad', 'x'.repeat(paddingLength));
}

export function compression(options: CompressionOptions = {}): CompressionMiddlewareFn {
  const opts = resolveOptions(options);
  const negotiationOpts = opts.breachMitigation
    ? { gzip: opts.gzip, deflate: false, brotli: false }
    : { gzip: opts.gzip, deflate: opts.deflate, brotli: opts.brotli };
  const noBrotliOpts = { gzip: negotiationOpts.gzip, deflate: negotiationOpts.deflate, brotli: false };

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
    let finalBytes = compressed;
    if (opts.breachMitigation) {
      applyBreachMitigation(ctx);
      if (encoding === 'gzip') {
        finalBytes = padGzipBody(compressed);
      }
    }

    if (record !== undefined && !record.setBody(finalBytes)) return;
    if (record === undefined) outgoing!.replaceBody(finalBytes);
    ctx.set('Content-Encoding', encoding);

    if (vary === undefined) {
      ctx.set('Vary', VARY_HEADER);
    } else if (vary === 'Origin') {
      ctx.set('Vary', `Origin, ${VARY_HEADER}`);
    } else if (vary !== VARY_HEADER && !vary.toLowerCase().includes('accept-encoding')) {
      ctx.set('Vary', `${vary}, ${VARY_HEADER}`);
    }
    ctx.set('Content-Length', String(finalBytes.length));

    const state = ctx.state;
    const compressedSize = finalBytes.length;
    state.compression = {
      encoding,
      originalSize,
      compressedSize,
      ratio: computeCompressionRatio(originalSize, compressedSize),
      duration,
    };
  }

  async function compressBodyAsync(
    ctx: Context,
    data: Uint8Array,
    encoding: CompressionEncoding,
    acceptEncoding: string | undefined,
    vary: string | undefined,
    record: typeof ctx[typeof OUTGOING_RESPONSE] | undefined,
    outgoing: OutgoingResponseView | null
  ): Promise<void> {
    try {
      let targetEncoding = encoding;
      if (targetEncoding === 'br') {
        await ensureCapabilitiesLoaded();
        if (!isEncodingSupported('br')) {
          const fallback = selectEncoding(acceptEncoding, noBrotliOpts);
          if (!fallback || !isEncodingSupported(fallback)) {
            return;
          }
          targetEncoding = fallback;
        }
      }
      const result = await compress(data, targetEncoding, { level: opts.level });
      const actualEncoding = result.info.encoding;
      if (actualEncoding !== targetEncoding) {
        const enabled =
          actualEncoding === 'gzip'
            ? negotiationOpts.gzip
            : actualEncoding === 'deflate'
              ? negotiationOpts.deflate
              : negotiationOpts.brotli;
        if (!enabled || !isEncodingAccepted(acceptEncoding, actualEncoding)) {
          return;
        }
      }
      applyCompressedBytes(
        ctx,
        result.data,
        result.info.originalSize,
        result.info.duration,
        actualEncoding,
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

    const getResHeader = (ctx as { [GET_RESPONSE_HEADER_KEY]?: (name: string) => unknown })[
      GET_RESPONSE_HEADER_KEY
    ];
    const rawVary =
      typeof getResHeader === 'function'
        ? getResHeader.call(ctx, 'vary')
        : ctx[OUTGOING_RESPONSE]?.getHeader('vary');
    const existingVary =
      typeof rawVary === 'string'
        ? rawVary
        : Array.isArray(rawVary)
          ? rawVary.join(', ')
          : undefined;
    if (!existingVary) ctx.set('Vary', VARY_HEADER);
    else if (!existingVary.toLowerCase().includes('accept-encoding'))
      ctx.set('Vary', `${existingVary}, ${VARY_HEADER}`);

    const threshold = opts.threshold;
    const fastSkip = (ctx as { [TRY_SKIP_UNCOMPRESSED]?: (t: number) => boolean })[
      TRY_SKIP_UNCOMPRESSED
    ];
    if (fastSkip?.call(ctx, threshold)) {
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
    let encoding = selectEncoding(acceptEncoding, negotiationOpts);
    if (encoding === 'br' && !isEncodingSupported('br')) {
      encoding = selectEncoding(acceptEncoding, noBrotliOpts);
    }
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

    return compressBodyAsync(ctx, data, encoding, acceptEncoding, vary, record, outgoing);
  }

  const mw: Middleware = function compressionMiddleware(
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
  return stampMiddlewareMeta(mw, { name: 'compression', category: 'compression' }, { configurable: true });
}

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

export function getCompressionInfo(ctx: Context): CompressionInfo | undefined {
  return ctx.state.compression as CompressionInfo | undefined;
}

export function wasCompressed(ctx: Context): boolean {
  return getCompressionInfo(ctx) !== undefined;
}

export function secureCompressionOptions(
  options: Omit<CompressionOptions, 'breachMitigation'> = {}
): CompressionOptions {
  return {
    ...options,
    breachMitigation: true,
    level: options.level ?? 4,
  };
}

export default compression;
