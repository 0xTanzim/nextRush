import {
  DEFAULT_COMPRESSION_LEVEL,
  MAX_BROTLI_LEVEL,
  MAX_COMPRESSION_RATIO,
  MAX_ZLIB_LEVEL,
} from './constants.js';
import {
  CompressionError,
  CompressionErrorCode,
  type CompressionEncoding,
  type CompressionInfo,
  type CompressionResult,
  type RuntimeCapabilities,
} from './types.js';

declare const EdgeRuntime: string | undefined;

const TEXT_ENCODER = new TextEncoder();
const ASYNC_ZLIB_THRESHOLD = 65_536;
const DEFAULT_ZLIB_OPTS = { level: DEFAULT_COMPRESSION_LEVEL };

interface BunCompressionApi {
  gzipSync?: (data: Uint8Array, options?: { level?: number }) => Uint8Array;
}

interface CachedNodeZlib {
  gzipSync: (data: Uint8Array, options?: { level?: number }) => Uint8Array;
  deflateSync: (data: Uint8Array, options?: { level?: number }) => Uint8Array;
  brotliCompressSync?: (data: Uint8Array, options?: { params?: Record<number, number> }) => Uint8Array;
  gzipAsync: (data: Uint8Array, options?: { level?: number }) => Promise<Uint8Array>;
  deflateAsync: (data: Uint8Array, options?: { level?: number }) => Promise<Uint8Array>;
  brotliAsync?: (data: Uint8Array, options?: { params?: Record<number, number> }) => Promise<Uint8Array>;
  brotliQualityParam: number;
}

let cachedZlib: CachedNodeZlib | undefined;
let zlibPromise: Promise<CachedNodeZlib> | undefined;
let cachedDefaultBrotliOpts: { params: Record<number, number> } | undefined;
let resolvedHasBrotli: boolean | undefined;

function getBunCompression(): BunCompressionApi | undefined {
  const b = (globalThis as { Bun?: BunCompressionApi }).Bun;
  return b !== undefined && typeof b.gzipSync === 'function' ? b : undefined;
}

function loadNodeZlib(): Promise<CachedNodeZlib> {
  if (cachedZlib !== undefined) return Promise.resolve(cachedZlib);
  if (zlibPromise !== undefined) return zlibPromise;
  const current = (async () => {
    const zlib = await import('node:zlib');
    const { promisify } = await import('node:util');
    const qParam = zlib.constants.BROTLI_PARAM_QUALITY;
    const hasBrotli =
      typeof zlib.brotliCompressSync === 'function' && typeof zlib.brotliCompress === 'function';
    resolvedHasBrotli = hasBrotli;
    if (cachedCapabilities !== null) {
      cachedCapabilities = {
        ...cachedCapabilities,
        hasBrotli,
      };
    }
    cachedDefaultBrotliOpts = {
      params: { [qParam]: Math.min(DEFAULT_COMPRESSION_LEVEL, MAX_BROTLI_LEVEL) },
    };
    cachedZlib = {
      gzipSync: zlib.gzipSync,
      deflateSync: zlib.deflateSync,
      brotliCompressSync: hasBrotli ? zlib.brotliCompressSync : undefined,
      gzipAsync: promisify(zlib.gzip),
      deflateAsync: promisify(zlib.deflate),
      brotliAsync: hasBrotli ? promisify(zlib.brotliCompress) : undefined,
      brotliQualityParam: qParam,
    };
    return cachedZlib;
  })().catch((err: unknown) => {
    if (zlibPromise === current) zlibPromise = undefined;
    throw err;
  });
  zlibPromise = current;
  return current;
}

function hasGlobal(name: string): boolean {
  try {
    return typeof (globalThis as Record<string, unknown>)[name] !== 'undefined';
  } catch {
    return false;
  }
}

let cachedCapabilities: RuntimeCapabilities | null = null;

export function resetCapabilities(): void {
  cachedCapabilities = null;
}

export function detectCapabilities(): RuntimeCapabilities {
  if (cachedCapabilities) {
    return cachedCapabilities;
  }

  const hasCompressionStreams = typeof CompressionStream !== 'undefined';

  let hasNodeZlib = false;
  let hasBrotli = false;

  let runtime: RuntimeCapabilities['runtime'] = 'unknown';

  const proc = typeof process !== 'undefined' ? process : undefined;
  if (proc?.versions.bun) {
    runtime = 'bun';
    hasNodeZlib = true;
    hasBrotli = resolvedHasBrotli ?? true;
  } else if (proc?.versions.node) {
    runtime = 'node';
    hasNodeZlib = true;
    hasBrotli = resolvedHasBrotli ?? true;
  } else if ((globalThis as { Deno?: { version?: { deno?: string } } }).Deno?.version?.deno) {
    runtime = 'deno';
    hasBrotli = false;
  } else if (typeof EdgeRuntime !== 'undefined' || hasGlobal('caches')) {
    runtime = 'edge';
    hasBrotli = false;
  } else if (hasGlobal('window')) {
    runtime = 'browser';
    hasBrotli = false;
  }

  if (hasNodeZlib) {
    void loadNodeZlib();
  }

  cachedCapabilities = {
    hasCompressionStreams,
    hasNodeZlib,
    hasBrotli,
    runtime,
  };

  return cachedCapabilities;
}

export async function ensureCapabilitiesLoaded(): Promise<RuntimeCapabilities> {
  const caps = detectCapabilities();
  if (caps.hasNodeZlib && cachedZlib === undefined) {
    await loadNodeZlib();
    return detectCapabilities();
  }
  return caps;
}

/**
 * Check if a specific encoding is supported in the current runtime.
 *
 * @param encoding - Compression encoding to check
 * @returns Whether the encoding is supported
 */
export function isEncodingSupported(encoding: CompressionEncoding): boolean {
  const caps = detectCapabilities();

  switch (encoding) {
    case 'br':
      return caps.hasBrotli;
    case 'gzip':
    case 'deflate':
      return caps.hasCompressionStreams || caps.hasNodeZlib;
    default:
      return false;
  }
}

async function compressWithWebStreams(
  data: Uint8Array,
  format: 'gzip' | 'deflate'
): Promise<Uint8Array> {
  const stream = new CompressionStream(format);
  const writer = stream.writable.getWriter();

  const buf =
    data.buffer instanceof ArrayBuffer
      ? new Uint8Array(data.buffer, data.byteOffset, data.byteLength)
      : new Uint8Array(data);
  const writePromise = (async () => {
    try {
      await writer.write(buf);
      await writer.close();
    } catch (err) {
      await writer.abort(err).catch(() => undefined);
      throw err;
    } finally {
      writer.releaseLock();
    }
  })();

  const [ab] = await Promise.all([new Response(stream.readable).arrayBuffer(), writePromise]);
  return new Uint8Array(ab);
}

export function compressBufferSyncIfFast(
  data: Uint8Array,
  encoding: CompressionEncoding,
  level: number = DEFAULT_COMPRESSION_LEVEL
): Uint8Array | undefined {
  if (data.length > ASYNC_ZLIB_THRESHOLD) return undefined;

  let compressed: Uint8Array | undefined;

  const bun = getBunCompression();
  if (bun !== undefined) {
    const zLevel = Math.min(level, MAX_ZLIB_LEVEL);
    if (encoding === 'gzip' && bun.gzipSync !== undefined) {
      compressed = bun.gzipSync(
        data,
        zLevel === DEFAULT_COMPRESSION_LEVEL ? DEFAULT_ZLIB_OPTS : { level: zLevel }
      );
    }
    // Bun.deflateSync emits raw DEFLATE (RFC 1951); HTTP deflate requires zlib-wrapped RFC 1950.
  }

  if (compressed === undefined && cachedZlib !== undefined) {
    if (encoding === 'gzip') {
      const zLevel = Math.min(level, MAX_ZLIB_LEVEL);
      compressed = cachedZlib.gzipSync(
        data,
        zLevel === DEFAULT_COMPRESSION_LEVEL ? DEFAULT_ZLIB_OPTS : { level: zLevel }
      );
    } else if (encoding === 'deflate') {
      const zLevel = Math.min(level, MAX_ZLIB_LEVEL);
      compressed = cachedZlib.deflateSync(
        data,
        zLevel === DEFAULT_COMPRESSION_LEVEL ? DEFAULT_ZLIB_OPTS : { level: zLevel }
      );
    } else if (typeof cachedZlib.brotliCompressSync === 'function') {
      const bLevel = Math.min(level, MAX_BROTLI_LEVEL);
      const opts =
        bLevel === DEFAULT_COMPRESSION_LEVEL && cachedDefaultBrotliOpts !== undefined
          ? cachedDefaultBrotliOpts
          : { params: { [cachedZlib.brotliQualityParam]: bLevel } };
      compressed = cachedZlib.brotliCompressSync(data, opts);
    } else {
      return undefined;
    }
  }

  if (compressed === undefined) return undefined;

  const ratio = compressed.length > 0 ? data.length / compressed.length : 0;
  if (ratio > MAX_COMPRESSION_RATIO) {
    throw new CompressionError(
      `Suspicious compression ratio: ${String(ratio)}. This might indicate a decompression bomb.`,
      CompressionErrorCode.SUSPICIOUS_RATIO,
      encoding
    );
  }

  return compressed;
}

export function computeCompressionRatio(originalSize: number, compressedSize: number): number {
  return originalSize > 0 ? compressedSize / originalSize : 1;
}

export function compressSyncIfAvailable(
  data: Uint8Array,
  encoding: CompressionEncoding,
  level: number = DEFAULT_COMPRESSION_LEVEL
): CompressionResult | undefined {
  const startTime = performance.now();
  const compressed = compressBufferSyncIfFast(data, encoding, level);
  if (compressed === undefined) return undefined;
  const originalSize = data.length;
  const compressedSize = compressed.length;
  return {
    data: compressed,
    info: {
      encoding,
      originalSize,
      compressedSize,
      ratio: computeCompressionRatio(originalSize, compressedSize),
      duration: performance.now() - startTime,
    },
  };
}

async function compressWithNodeZlib(
  data: Uint8Array,
  encoding: CompressionEncoding,
  level: number
): Promise<{ data: Uint8Array; encoding: CompressionEncoding }> {
  const zlib = await loadNodeZlib();

  if (data.length <= ASYNC_ZLIB_THRESHOLD) {
    switch (encoding) {
      case 'br': {
        if (typeof zlib.brotliCompressSync === 'function') {
          const bLevel = Math.min(level, MAX_BROTLI_LEVEL);
          const opts =
            bLevel === DEFAULT_COMPRESSION_LEVEL && cachedDefaultBrotliOpts !== undefined
              ? cachedDefaultBrotliOpts
              : { params: { [zlib.brotliQualityParam]: bLevel } };
          return { data: zlib.brotliCompressSync(data, opts), encoding: 'br' };
        }
        const zLevel = Math.min(level, MAX_ZLIB_LEVEL);
        return {
          data: zlib.gzipSync(
            data,
            zLevel === DEFAULT_COMPRESSION_LEVEL ? DEFAULT_ZLIB_OPTS : { level: zLevel }
          ),
          encoding: 'gzip',
        };
      }
      case 'gzip': {
        const zLevel = Math.min(level, MAX_ZLIB_LEVEL);
        return {
          data: zlib.gzipSync(
            data,
            zLevel === DEFAULT_COMPRESSION_LEVEL ? DEFAULT_ZLIB_OPTS : { level: zLevel }
          ),
          encoding: 'gzip',
        };
      }
      case 'deflate': {
        const zLevel = Math.min(level, MAX_ZLIB_LEVEL);
        return {
          data: zlib.deflateSync(
            data,
            zLevel === DEFAULT_COMPRESSION_LEVEL ? DEFAULT_ZLIB_OPTS : { level: zLevel }
          ),
          encoding: 'deflate',
        };
      }
    }
  }

  switch (encoding) {
    case 'br': {
      if (typeof zlib.brotliAsync === 'function') {
        const bLevel = Math.min(level, MAX_BROTLI_LEVEL);
        const opts =
          bLevel === DEFAULT_COMPRESSION_LEVEL && cachedDefaultBrotliOpts !== undefined
            ? cachedDefaultBrotliOpts
            : { params: { [zlib.brotliQualityParam]: bLevel } };
        const out = await zlib.brotliAsync(data, opts);
        return { data: out instanceof Uint8Array ? out : new Uint8Array(out), encoding: 'br' };
      }
      const zLevel = Math.min(level, MAX_ZLIB_LEVEL);
      const out = await zlib.gzipAsync(
        data,
        zLevel === DEFAULT_COMPRESSION_LEVEL ? DEFAULT_ZLIB_OPTS : { level: zLevel }
      );
      return { data: out instanceof Uint8Array ? out : new Uint8Array(out), encoding: 'gzip' };
    }

    case 'gzip': {
      const zLevel = Math.min(level, MAX_ZLIB_LEVEL);
      const out = await zlib.gzipAsync(
        data,
        zLevel === DEFAULT_COMPRESSION_LEVEL ? DEFAULT_ZLIB_OPTS : { level: zLevel }
      );
      return { data: out instanceof Uint8Array ? out : new Uint8Array(out), encoding: 'gzip' };
    }

    case 'deflate': {
      const zLevel = Math.min(level, MAX_ZLIB_LEVEL);
      const out = await zlib.deflateAsync(
        data,
        zLevel === DEFAULT_COMPRESSION_LEVEL ? DEFAULT_ZLIB_OPTS : { level: zLevel }
      );
      return { data: out instanceof Uint8Array ? out : new Uint8Array(out), encoding: 'deflate' };
    }

    default:
      throw new CompressionError(
        `Unsupported encoding: ${String(encoding)}`,
        CompressionErrorCode.ENCODING_NOT_SUPPORTED,
        encoding
      );
  }
}

/**
 * Compress data using the best available method for the current runtime.
 *
 * @example
 * ```typescript
 * const data = new TextEncoder().encode('Hello, World!');
 * const result = await compress(data, 'gzip');
 * console.log(result.info.ratio); // e.g., 0.65
 * ```
 *
 * @param data - Data to compress (string or Uint8Array)
 * @param encoding - Compression encoding
 * @param options - Compression options
 * @returns Compression result with data and info
 *
 * @throws {CompressionError} If encoding is not supported or compression fails
 */
export async function compress(
  data: string | Uint8Array,
  encoding: CompressionEncoding,
  options: { level?: number } = {}
): Promise<CompressionResult> {
  const startTime = performance.now();
  const level = options.level ?? DEFAULT_COMPRESSION_LEVEL;

  const inputData = typeof data === 'string' ? TEXT_ENCODER.encode(data) : data;

  const originalSize = inputData.length;

  if (!isEncodingSupported(encoding)) {
    throw new CompressionError(
      `Encoding "${encoding}" is not supported in the current runtime`,
      CompressionErrorCode.ENCODING_NOT_SUPPORTED,
      encoding
    );
  }

  const syncFast = compressSyncIfAvailable(inputData, encoding, level);
  if (syncFast !== undefined) {
    return syncFast;
  }

  const caps = detectCapabilities();
  let compressed: Uint8Array;
  let actualEncoding: CompressionEncoding = encoding;

  try {
    if (caps.hasNodeZlib) {
      const result = await compressWithNodeZlib(inputData, encoding, level);
      compressed = result.data;
      actualEncoding = result.encoding;
    } else if ((encoding === 'gzip' || encoding === 'deflate') && caps.hasCompressionStreams) {
      compressed = await compressWithWebStreams(inputData, encoding);
    } else {
      throw new CompressionError(
        'No compression implementation available',
        CompressionErrorCode.COMPRESSION_FAILED,
        encoding
      );
    }
  } catch (error) {
    if (error instanceof CompressionError) {
      throw error;
    }
    throw new CompressionError(
      `Compression failed: ${error instanceof Error ? error.message : 'Unknown error'}`,
      CompressionErrorCode.COMPRESSION_FAILED,
      encoding
    );
  }

  const compressedSize = compressed.length;
  const bombRatio = compressedSize > 0 ? originalSize / compressedSize : 0;
  const ratio = computeCompressionRatio(originalSize, compressedSize);
  const duration = performance.now() - startTime;

  if (bombRatio > MAX_COMPRESSION_RATIO) {
    throw new CompressionError(
      `Suspicious compression ratio: ${String(bombRatio)}. This might indicate a decompression bomb.`,
      CompressionErrorCode.SUSPICIOUS_RATIO,
      actualEncoding
    );
  }

  const info: CompressionInfo = {
    encoding: actualEncoding,
    originalSize,
    compressedSize,
    ratio,
    duration,
  };

  return { data: compressed, info };
}

/**
 * Simple compress function that returns just the compressed data.
 *
 * @param data - Data to compress
 * @param encoding - Compression encoding
 * @param options - Compression options
 * @returns Compressed data as Uint8Array
 */
export async function compressData(
  data: string | Uint8Array,
  encoding: CompressionEncoding,
  options: { level?: number } = {}
): Promise<Uint8Array> {
  if (encoding === 'br') {
    await ensureCapabilitiesLoaded();
    if (!isEncodingSupported('br')) {
      throw new CompressionError(
        `Encoding "${encoding}" is not supported in the current runtime`,
        CompressionErrorCode.ENCODING_NOT_SUPPORTED,
        encoding
      );
    }
  }
  const result = await compress(data, encoding, options);
  if (result.info.encoding !== encoding) {
    throw new CompressionError(
      `Encoding "${encoding}" is not supported in the current runtime (fell back to "${result.info.encoding}"). Use compress() to inspect the negotiated encoding.`,
      CompressionErrorCode.ENCODING_NOT_SUPPORTED,
      encoding
    );
  }
  return result.data;
}

/**
 * Compress data and return as Buffer (for Node.js compatibility).
 *
 * @param data - Data to compress
 * @param encoding - Compression encoding
 * @param options - Compression options
 * @returns Compressed data as Buffer
 */
export async function compressToBuffer(
  data: string | Uint8Array | Buffer,
  encoding: CompressionEncoding,
  options: { level?: number } = {}
): Promise<Buffer> {
  if (encoding === 'br') {
    await ensureCapabilitiesLoaded();
    if (!isEncodingSupported('br')) {
      throw new CompressionError(
        `Encoding "${encoding}" is not supported in the current runtime`,
        CompressionErrorCode.ENCODING_NOT_SUPPORTED,
        encoding
      );
    }
  }
  const inputData =
    typeof Buffer !== 'undefined' && Buffer.isBuffer(data)
      ? new Uint8Array(data)
      : typeof data === 'string'
        ? TEXT_ENCODER.encode(data)
        : data;

  const result = await compress(inputData, encoding, options);
  if (result.info.encoding !== encoding) {
    throw new CompressionError(
      `Encoding "${encoding}" is not supported in the current runtime (fell back to "${result.info.encoding}"). Use compress() to inspect the negotiated encoding.`,
      CompressionErrorCode.ENCODING_NOT_SUPPORTED,
      encoding
    );
  }
  return (typeof Buffer !== 'undefined' ? Buffer.from(result.data) : result.data) as Buffer;
}

/**
 * Estimate compressed size without actually compressing.
 *
 * This is a rough estimate based on typical compression ratios.
 * Actual compressed size may vary significantly.
 *
 * @param originalSize - Original size in bytes
 * @param encoding - Compression encoding
 * @param contentType - Content type (affects estimation)
 * @returns Estimated compressed size in bytes
 */
export function estimateCompressedSize(
  originalSize: number,
  encoding: CompressionEncoding,
  contentType?: string
): number {
  const baseRatios: Record<CompressionEncoding, number> = {
    br: 0.2,
    gzip: 0.3,
    deflate: 0.32,
  };

  let ratio = baseRatios[encoding];

  if (contentType) {
    const lower = contentType.toLowerCase();

    if (lower.includes('json') || lower.includes('javascript') || lower.includes('css')) {
      ratio *= 0.8;
    } else if (lower.includes('html') || lower.includes('xml')) {
      ratio *= 0.7;
    }
  }

  return Math.ceil(originalSize * ratio);
}

/**
 * Check if compression would be beneficial for given data.
 *
 * @param originalSize - Original size in bytes
 * @param threshold - Minimum size threshold
 * @returns Whether compression is recommended
 */
export function isCompressionBeneficial(originalSize: number, threshold = 1024): boolean {
  if (originalSize < threshold) {
    return false;
  }

  return true;
}

/**
 * Get the best encoding for the current runtime.
 *
 * @param preferred - Preferred encodings in order
 * @returns Best available encoding or null
 */
export function getBestAvailableEncoding(
  preferred: CompressionEncoding[] = ['br', 'gzip', 'deflate']
): CompressionEncoding | null {
  for (const encoding of preferred) {
    if (isEncodingSupported(encoding)) {
      return encoding;
    }
  }
  return null;
}
