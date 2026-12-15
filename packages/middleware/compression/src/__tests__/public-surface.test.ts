import { describe, expect, expectTypeOf, it } from 'vitest';
import * as compressionApi from '../index';
import { CompressionErrorCode, COMPRESSION_ENCODINGS, DEFAULT_COMPRESSIBLE_TYPES, DEFAULT_COMPRESSION_LEVEL, DEFAULT_EXCLUDED_TYPES, DEFAULT_OPTIONS, DEFAULT_THRESHOLD, ENCODING_PRIORITY, MAX_BROTLI_LEVEL, MAX_COMPRESSION_RATIO, MAX_IN_MEMORY_SIZE, MAX_ZLIB_LEVEL, NO_BODY_METHODS, NO_COMPRESS_STATUS_CODES, VARY_HEADER } from '../index';
import type { AcceptEncodingEntry, CompressionAlgorithm, CompressionEncoding, CompressionErrorCodeType, CompressionInfo, CompressionMiddleware, CompressionOptions, CompressionResult, CompressionState, NegotiationResult, ResolvedCompressionOptions, RuntimeCapabilities, WebCompressionFormat } from '../index';

describe('Public API surface (runtime exports)', () => {
  it('exports exactly the intended runtime symbols (default export excluded — vitest module namespace)', () => {
    const actualExports = Object.keys(compressionApi).filter((k) => k !== 'default').sort();

    const expectedRuntime = [
      'brotli',
      'compression',
      'deflate',
      'getCompressionInfo',
      'gzip',
      'secureCompressionOptions',
      'wasCompressed',
      'compress',
      'compressData',
      'compressToBuffer',
      'detectCapabilities',
      'estimateCompressedSize',
      'getBestAvailableEncoding',
      'isCompressionBeneficial',
      'isEncodingSupported',
      'resetCapabilities',
      'acceptsCompression',
      'getAcceptedEncodings',
      'getEncodingQuality',
      'isEncodingAccepted',
      'negotiateEncoding',
      'parseAcceptEncoding',
      'selectEncoding',
      'extractMimeType',
      'getCompressionRecommendation',
      'isAlreadyCompressed',
      'isBinaryContent',
      'isCompressible',
      'isTextContent',
      'matchesAnyPattern',
      'matchesPattern',
      'COMPRESSION_ENCODINGS',
      'DEFAULT_COMPRESSIBLE_TYPES',
      'DEFAULT_COMPRESSION_LEVEL',
      'DEFAULT_EXCLUDED_TYPES',
      'DEFAULT_OPTIONS',
      'DEFAULT_THRESHOLD',
      'ENCODING_PRIORITY',
      'MAX_BROTLI_LEVEL',
      'MAX_COMPRESSION_RATIO',
      'MAX_IN_MEMORY_SIZE',
      'MAX_ZLIB_LEVEL',
      'NO_BODY_METHODS',
      'NO_COMPRESS_STATUS_CODES',
      'VARY_HEADER',
      'CompressionError',
      'CompressionErrorCode',
    ].sort();

    expect(actualExports).toEqual(expectedRuntime);
    expect(compressionApi.default).toBe(compressionApi.compression);
    expect(CompressionErrorCode).toEqual({
      ENCODING_NOT_SUPPORTED: 'ENCODING_NOT_SUPPORTED',
      COMPRESSION_FAILED: 'COMPRESSION_FAILED',
      DECOMPRESSION_FAILED: 'DECOMPRESSION_FAILED',
      RESPONSE_TOO_LARGE: 'RESPONSE_TOO_LARGE',
      SUSPICIOUS_RATIO: 'SUSPICIOUS_RATIO',
      INVALID_LEVEL: 'INVALID_LEVEL',
    });
    expect(COMPRESSION_ENCODINGS).toEqual({ BROTLI: 'br', GZIP: 'gzip', DEFLATE: 'deflate' });
    expect(DEFAULT_COMPRESSIBLE_TYPES).toEqual([
      'text/plain',
      'text/html',
      'text/css',
      'text/javascript',
      'text/xml',
      'text/csv',
      'text/markdown',
      'application/json',
      'application/javascript',
      'application/xml',
      'application/xhtml+xml',
      'application/rss+xml',
      'application/atom+xml',
      'application/x-javascript',
      'application/ld+json',
      'application/manifest+json',
      'application/graphql+json',
      'application/x-font-ttf',
      'application/vnd.ms-fontobject',
      'font/opentype',
      'font/ttf',
      'font/eot',
      'font/otf',
      'font/woff',
      'image/svg+xml',
      'image/x-icon',
      'image/bmp',
      'application/wasm',
    ]);
    expect(DEFAULT_COMPRESSION_LEVEL).toBe(6);
    expect(DEFAULT_EXCLUDED_TYPES).toEqual([
      'image/png',
      'image/jpeg',
      'image/jpg',
      'image/gif',
      'image/webp',
      'image/avif',
      'image/heic',
      'image/heif',
      'video/*',
      'audio/*',
      'application/zip',
      'application/gzip',
      'application/x-gzip',
      'application/x-rar-compressed',
      'application/x-7z-compressed',
      'application/x-tar',
      'application/x-bzip',
      'application/x-bzip2',
      'font/woff2',
      'application/font-woff2',
      'application/pdf',
      'application/octet-stream',
    ]);
    expect(DEFAULT_OPTIONS).toEqual({
      gzip: true,
      deflate: true,
      brotli: true,
      level: 6,
      threshold: 1024,
      contentTypes: DEFAULT_COMPRESSIBLE_TYPES,
      exclude: DEFAULT_EXCLUDED_TYPES,
    });
    expect(DEFAULT_THRESHOLD).toBe(1024);
    expect(ENCODING_PRIORITY).toEqual(['deflate', 'gzip', 'br']);
    expect(MAX_BROTLI_LEVEL).toBe(11);
    expect(MAX_COMPRESSION_RATIO).toBe(1000);
    expect(MAX_IN_MEMORY_SIZE).toBe(10485760);
    expect(MAX_ZLIB_LEVEL).toBe(9);
    expect(NO_BODY_METHODS).toEqual(['HEAD']);
    expect(NO_COMPRESS_STATUS_CODES).toEqual([204, 304]);
    expect(VARY_HEADER).toBe('Accept-Encoding');
  });
});

describe('Public API surface (type-only exports)', () => {
  it('the type-only surface stays importable from the barrel', () => {
    type Surface = [
      AcceptEncodingEntry,
      CompressionAlgorithm,
      CompressionEncoding,
      CompressionErrorCodeType,
      CompressionInfo,
      CompressionMiddleware,
      CompressionOptions,
      CompressionResult,
      CompressionState,
      NegotiationResult,
      ResolvedCompressionOptions,
      RuntimeCapabilities,
      WebCompressionFormat,
    ];
    expectTypeOf<Surface>().not.toBeNever();
  });
});
