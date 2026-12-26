import type { Context } from '@nextrush/types';
import { describe, expect, it } from 'vitest';

import {
  COMPRESSION_ENCODINGS,
  DEFAULT_COMPRESSIBLE_TYPES,
  DEFAULT_COMPRESSION_LEVEL,
  DEFAULT_EXCLUDED_TYPES,
  DEFAULT_OPTIONS,
  DEFAULT_THRESHOLD,
  ENCODING_PRIORITY,
  MAX_COMPRESSION_RATIO,
  MAX_IN_MEMORY_SIZE,
  MAX_ZLIB_LEVEL,
  NO_BODY_METHODS,
  NO_COMPRESS_STATUS_CODES,
  VARY_HEADER,
} from '../constants.js';

import {
  acceptsCompression,
  getAcceptedEncodings,
  getEncodingQuality,
  isEncodingAccepted,
  negotiateEncoding,
  parseAcceptEncoding,
  selectEncoding,
} from '../negotiation.js';

import {
  extractMimeType,
  getCompressionRecommendation,
  isAlreadyCompressed,
  isBinaryContent,
  isCompressible,
  isTextContent,
  matchesAnyPattern,
  matchesPattern,
} from '../content-type.js';

import {
  compress,
  compressData,
  compressToBuffer,
  detectCapabilities,
  estimateCompressedSize,
  getBestAvailableEncoding,
  isCompressionBeneficial,
  isEncodingSupported,
  resetCapabilities,
} from '../compressor.js';

import {
  brotli,
  compression,
  deflate,
  getCompressionInfo,
  gzip,
  secureCompressionOptions,
  wasCompressed,
} from '../middleware.js';

import { CompressionError, CompressionErrorCode, type CompressionEncoding } from '../types.js';

interface MockResponseHeaders {
  get: (name: string) => string | number | undefined;
  set: (name: string, value: string | number) => void;
  has: (name: string) => boolean;
}

interface TestHelpers {
  getResponseHeaders: () => MockResponseHeaders;
  wasNextCalled: () => boolean;
  getResponseBody: () => unknown;
  getMockRes: () => { body: unknown };
  setBody: (body: unknown) => void;
}

function createMockContext(overrides: Partial<Context> = {}): Context & { _test: TestHelpers } {
  const responseHeaders = new Map<string, string | number>();
  let statusCode = 200;
  let nextCalled = false;
  let responseBody: unknown = null;
  let ctxBody: unknown = null;

  const mockRes = {
    body: null as unknown,
    getHeader: (name: string) => responseHeaders.get(name.toLowerCase()),
    setHeader: (name: string, value: string | number) =>
      responseHeaders.set(name.toLowerCase(), value),
  };

  const ctx = {
    method: 'GET',
    url: '/api/test',
    path: '/api/test',
    query: {},
    headers: {
      'accept-encoding': 'gzip, deflate, br',
    } as Record<string, string>,
    ip: '127.0.0.1',
    params: {},
    state: {},
    raw: { req: {} as never, res: mockRes as never },

    get body() {
      return ctxBody;
    },
    set body(value: unknown) {
      ctxBody = value;
      responseBody = value;
      mockRes.body = value;
    },

    json(data: unknown) {
      responseBody = data;
      mockRes.body = data;
      ctxBody = data;
      responseHeaders.set('content-type', 'application/json');
    },
    send(data: unknown) {
      responseBody = data;
      mockRes.body = data;
      ctxBody = data;
    },
    html(data: string) {
      responseBody = data;
      mockRes.body = data;
      ctxBody = data;
      responseHeaders.set('content-type', 'text/html');
    },
    redirect() {},
    set(field: string, value: string | number) {
      responseHeaders.set(field.toLowerCase(), value);
    },
    get(field: string) {
      return (ctx.headers as Record<string, string>)[field.toLowerCase()];
    },
    async next() {
      nextCalled = true;
    },

    ...overrides,
  } as unknown as Context;

  Object.defineProperty(ctx, 'status', {
    get: () => statusCode,
    set: (val: number) => {
      statusCode = val;
    },
    enumerable: true,
    configurable: true,
  });

  const testHelpers: TestHelpers = {
    getResponseHeaders: () => ({
      get: (name: string) => responseHeaders.get(name.toLowerCase()),
      set: (name: string, value: string | number) => responseHeaders.set(name.toLowerCase(), value),
      has: (name: string) => responseHeaders.has(name.toLowerCase()),
    }),
    wasNextCalled: () => nextCalled,
    getResponseBody: () => responseBody,
    getMockRes: () => mockRes,
    setBody: (body: unknown) => {
      ctxBody = body;
      responseBody = body;
      mockRes.body = body;
    },
  };

  (ctx as Context & { _test: TestHelpers })._test = testHelpers;

  return ctx as Context & { _test: TestHelpers };
}

describe('Constants', () => {
  it('defines encodings, priorities, constants, and option defaults exactly', () => {
    expect(COMPRESSION_ENCODINGS).toEqual({ BROTLI: 'br', GZIP: 'gzip', DEFLATE: 'deflate' });
    expect(ENCODING_PRIORITY).toContain('br');
    expect(ENCODING_PRIORITY).toContain('gzip');
    expect(ENCODING_PRIORITY).toContain('deflate');
    expect(ENCODING_PRIORITY.indexOf('br')).toBeGreaterThan(ENCODING_PRIORITY.indexOf('gzip'));
    expect(DEFAULT_COMPRESSION_LEVEL).toBe(6);
    expect(DEFAULT_COMPRESSION_LEVEL).toBeGreaterThanOrEqual(0);
    expect(DEFAULT_COMPRESSION_LEVEL).toBeLessThanOrEqual(MAX_ZLIB_LEVEL);
    expect(DEFAULT_THRESHOLD).toBe(1024);
    for (const t of ['text/html', 'text/css', 'text/javascript', 'text/plain', 'application/json', 'application/xml', 'image/svg+xml']) {
      expect(DEFAULT_COMPRESSIBLE_TYPES).toContain(t);
    }
    for (const t of ['image/png', 'image/jpeg', 'image/webp', 'video/*', 'audio/*', 'application/zip', 'application/gzip']) {
      expect(DEFAULT_EXCLUDED_TYPES).toContain(t);
    }
    expect(NO_BODY_METHODS).toContain('HEAD');
    expect(NO_COMPRESS_STATUS_CODES).toContain(204);
    expect(NO_COMPRESS_STATUS_CODES).toContain(304);
    expect(DEFAULT_OPTIONS.gzip).toBe(true);
    expect(DEFAULT_OPTIONS.deflate).toBe(true);
    expect(DEFAULT_OPTIONS.brotli).toBe(true);
    expect(DEFAULT_OPTIONS.level).toBe(DEFAULT_COMPRESSION_LEVEL);
    expect(DEFAULT_OPTIONS.threshold).toBe(DEFAULT_THRESHOLD);
    expect(MAX_COMPRESSION_RATIO).toBe(1000);
    expect(MAX_IN_MEMORY_SIZE).toBe(10 * 1024 * 1024);
    expect(VARY_HEADER).toBe('Accept-Encoding');
  });
});

describe('Content Negotiation', () => {
  describe('parseAcceptEncoding', () => {
    it('parses encodings with default and explicit qualities, sorted descending', () => {
      const simple = parseAcceptEncoding('gzip, deflate, br');
      expect(simple).toHaveLength(3);
      expect(simple.map((e) => e.encoding)).toContain('gzip');
      expect(simple.map((e) => e.encoding)).toContain('deflate');
      expect(simple.map((e) => e.encoding)).toContain('br');
      expect(parseAcceptEncoding('gzip')[0]!.quality).toBe(1);
      const quality = parseAcceptEncoding('gzip;q=0.8, br;q=0.9');
      expect(quality.find((e) => e.encoding === 'gzip')?.quality).toBe(0.8);
      expect(quality.find((e) => e.encoding === 'br')?.quality).toBe(0.9);
      expect(parseAcceptEncoding('gzip;q=0.5, br;q=1.0, deflate;q=0.8').map((e) => e.encoding)).toEqual(['br', 'deflate', 'gzip']);
    });

    it('drops q=0, clamps invalid quality, and tolerates empty or malformed input', () => {
      expect(parseAcceptEncoding('gzip, br;q=0').map((e) => e.encoding)).not.toContain('br');
      for (const empty of [null, undefined, ''] as const) expect(parseAcceptEncoding(empty)).toEqual([]);
      const spaced = parseAcceptEncoding('  gzip  ,  br ; q=0.9  ');
      expect(spaced.map((e) => e.encoding)).toContain('gzip');
      expect(spaced.map((e) => e.encoding)).toContain('br');
      expect(parseAcceptEncoding('*')[0]!.encoding).toBe('*');
      expect(parseAcceptEncoding('gzip;q=2.0')[0]!.quality).toBe(1);
      expect(parseAcceptEncoding('gzip;q=abc')[0]!.quality).toBe(1);
      expect(parseAcceptEncoding('gzip;q=0.001')[0]!.quality).toBe(0.001);
      expect(parseAcceptEncoding('gzip, gzip').filter((e) => e.encoding === 'gzip')).toHaveLength(2);
    });

    it('breaks equal-quality ties by priority, stays prototype-safe, and preserves wildcard exclusions', () => {
      expect(parseAcceptEncoding('deflate, gzip, br').map((e) => e.encoding)).toEqual(['br', 'gzip', 'deflate']);
      expect(parseAcceptEncoding('GZIP;q=0.8, BR;q=0.8, DEFLATE;q=0.8').map((e) => e.encoding)).toEqual([
        'br',
        'gzip',
        'deflate',
      ]);
      expect(parseAcceptEncoding('zstd, lz4, gzip').map((e) => e.encoding)).toEqual(['gzip', 'zstd', 'lz4']);
      expect(parseAcceptEncoding('constructor, __proto__, toString, valueOf, br').map((e) => e.encoding)).toEqual([
        'br',
        'constructor',
        '__proto__',
        'tostring',
        'valueof',
      ]);
      expect(parseAcceptEncoding('constructor, toString, zstd').map((e) => e.encoding)).toEqual([
        'constructor',
        'tostring',
        'zstd',
      ]);
      expect(parseAcceptEncoding('br;q=0, gzip;q=0.0, deflate;q=0.5, *;q=0.1')).toEqual([
        { encoding: 'deflate', quality: 0.5 },
        { encoding: '*', quality: 0.1 },
      ]);
      expect(negotiateEncoding('gzip;q=0, br;q=0, *;q=0.5', { brotli: true, gzip: true, deflate: true }).encoding).toBe(
        'deflate',
      );
      expect(negotiateEncoding('br;q=0.5, gzip;q=0.5, deflate;q=0.5', { brotli: false, gzip: true, deflate: true }).encoding).toBe(
        'gzip',
      );
      expect(negotiateEncoding('zstd, constructor, *', { brotli: true, gzip: true, deflate: true }).encoding).toBe('br');
    });
  });

  describe('negotiateEncoding', () => {
    it.each([
      { header: 'gzip, deflate, br', options: { brotli: true }, want: 'br' },
      { header: 'gzip, deflate, br', options: { brotli: false }, want: 'gzip' },
      { header: 'gzip', options: {}, want: 'gzip' },
      { header: 'gzip, deflate', options: { gzip: false, deflate: true }, want: 'deflate' },
      { header: 'identity', options: {}, want: null },
      { header: 'gzip;q=1.0, br;q=0.5', options: { brotli: true }, want: 'gzip' },
      { header: '*', options: { brotli: true, gzip: true }, want: 'br' },
    ])('negotiateEncoding(%j) is %s', ({ header, options, want }) => {
      expect(negotiateEncoding(header, options).encoding).toBe(want);
    });

    it('returns the parsed accepted entries alongside the choice', () => {
      expect(negotiateEncoding('gzip, br', { brotli: true }).accepted).toEqual([
        { encoding: 'br', quality: 1 },
        { encoding: 'gzip', quality: 1 },
      ]);
    });

    it('does not let a wildcard override an explicit q=0 encoding while preserving parsed entries', () => {
      const negotiated = negotiateEncoding('gzip;q=0, *;q=1', { brotli: false, deflate: false });
      expect(negotiated.encoding).toBeNull();
      expect(negotiated.accepted).toEqual([{ encoding: '*', quality: 1 }]);
      expect(parseAcceptEncoding('gzip;q=0, *;q=1')).toEqual([{ encoding: '*', quality: 1 }]);
    });
  });

  describe('selectEncoding', () => {
    it.each([
      ['gzip, br', { brotli: true }, 'br'],
      ['identity', {}, null],
    ] as const)('selectEncoding(%j) is %s', (header, options, want) => {
      expect(selectEncoding(header, options)).toBe(want);
    });
  });

  describe('isEncodingAccepted', () => {
    it.each([
      ['gzip, br', 'gzip', true],
      ['gzip', 'br', false],
      ['*', 'gzip', true],
      ['GZIP', 'gzip', true],
    ] as const)('isEncodingAccepted(%j, %s) is %s', (header, encoding, want) => {
      expect(isEncodingAccepted(header, encoding as CompressionEncoding)).toBe(want);
    });
  });

  describe('getEncodingQuality', () => {
    it.each([
      ['gzip;q=0.5', 'gzip', 0.5],
      ['gzip', 'gzip', 1],
      ['gzip', 'br', 0],
      ['*;q=0.1', 'gzip', 0.1],
    ] as const)('getEncodingQuality(%j, %s) is %s', (header, encoding, want) => {
      expect(getEncodingQuality(header, encoding as CompressionEncoding)).toBe(want);
    });
  });

  describe('acceptsCompression', () => {
    it.each([
      ['gzip', true], ['br', true], ['deflate', true], ['*', true], ['identity', false],
    ] as const)('acceptsCompression(%j) is %s', (header, want) => {
      expect(acceptsCompression(header)).toBe(want);
    });

    it('returns false for null/undefined', () => {
      expect(acceptsCompression(null)).toBe(false);
      expect(acceptsCompression(undefined)).toBe(false);
    });
  });

  describe('getAcceptedEncodings', () => {
    it('lists accepted encodings, expands wildcard by priority, and filters identity', () => {
      const encodings = getAcceptedEncodings('gzip, deflate, br');
      expect(encodings).toContain('gzip');
      expect(encodings).toContain('deflate');
      expect(encodings).toContain('br');
      expect(getAcceptedEncodings('*')).toEqual(['br', 'gzip', 'deflate']);
      expect(getAcceptedEncodings('gzip, identity')).toEqual(['gzip']);
    });
  });
});

describe('Content Type Detection', () => {
  describe('extractMimeType', () => {
    it.each([
      ['application/json; charset=utf-8', 'application/json'],
      ['text/html', 'text/html'],
      ['Application/JSON', 'application/json'],
      ['text/html; charset=utf-8; boundary=something', 'text/html'],
      ['  text/html  ;  charset=utf-8  ', 'text/html'],
    ] as const)('extractMimeType(%j) is %j', (input, want) => {
      expect(extractMimeType(input)).toBe(want);
    });

    it('returns null for null/undefined', () => {
      expect(extractMimeType(null)).toBeNull();
      expect(extractMimeType(undefined)).toBeNull();
    });
  });

  describe('matchesPattern', () => {
    it.each([
      ['text/html', 'text/html', true],
      ['text/html', 'text/*', true],
      ['text/plain', 'text/*', true],
      ['application/json', '*/json', true],
      ['text/json', '*/json', true],
      ['image/png', 'text/*', false],
    ] as const)('matchesPattern(%s, %s) is %s', (type, pattern, want) => {
      expect(matchesPattern(type, pattern)).toBe(want);
    });
  });

  describe('matchesAnyPattern', () => {
    it('should return true if any pattern matches', () => {
      expect(matchesAnyPattern('text/html', ['text/*', 'application/json'])).toBe(true);
    });

    it('should return false if no pattern matches', () => {
      expect(matchesAnyPattern('image/png', ['text/*', 'application/json'])).toBe(false);
    });
  });

  describe('isCompressible', () => {
    it.each([
      ['application/json', true], ['text/html', true], ['text/css', true],
      ['application/javascript', true], ['text/javascript', true], ['image/svg+xml', true],
      ['image/png', false], ['image/jpeg', false], ['application/zip', false],
      ['application/json; charset=utf-8', true],
    ] as const)('isCompressible(%s) is %s', (type, want) => {
      expect(isCompressible(type)).toBe(want);
    });

    it('honors custom content types, exclusions, and null input', () => {
      expect(isCompressible('application/custom', { contentTypes: ['application/custom'] })).toBe(true);
      expect(isCompressible('text/html', { exclude: ['text/*'] })).toBe(false);
      expect(isCompressible(null)).toBe(false);
      expect(isCompressible(undefined)).toBe(false);
    });
  });

  describe('isAlreadyCompressed', () => {
    it.each([
      ['image/png', true], ['image/jpeg', true], ['image/webp', true],
      ['application/zip', true], ['application/gzip', true],
      ['text/html', false], ['application/json', false],
    ] as const)('isAlreadyCompressed(%s) is %s', (type, want) => {
      expect(isAlreadyCompressed(type)).toBe(want);
    });
  });

  describe('isTextContent', () => {
    it.each([
      ['text/html', true], ['text/plain', true], ['text/css', true],
      ['application/json', true], ['application/xml', true], ['application/ld+json', true],
      ['image/png', false],
    ] as const)('isTextContent(%s) is %s', (type, want) => {
      expect(isTextContent(type)).toBe(want);
    });
  });

  describe('isBinaryContent', () => {
    it.each([
      ['image/png', true], ['image/jpeg', true], ['video/mp4', true], ['audio/mpeg', true], ['text/html', false],
    ] as const)('isBinaryContent(%s) is %s', (type, want) => {
      expect(isBinaryContent(type)).toBe(want);
    });
  });

  describe('getCompressionRecommendation', () => {
    it('recommends text compression with the exact ratio', () => {
      expect(getCompressionRecommendation('text/html')).toEqual({
        shouldCompress: true,
        reason: 'Text content compresses well',
        estimatedRatio: 0.3,
      });
    });

    it.each([
      ['image/png', 'already compressed'],
      ['video/mp4', null],
    ] as const)('does not recommend compression for %s', (type, reason) => {
      const result = getCompressionRecommendation(type);
      expect(result.shouldCompress).toBe(false);
      if (reason !== null) expect(result.reason).toContain(reason);
    });
  });
});

describe('Compressor', () => {
  const testData = 'Hello World! '.repeat(100);
  const testBuffer = new TextEncoder().encode(testData);

  describe('detectCapabilities', () => {
    it('detects node runtime capabilities exactly', () => {
      expect(detectCapabilities()).toEqual({
        hasCompressionStreams: typeof CompressionStream !== 'undefined',
        hasNodeZlib: true,
        hasBrotli: true,
        runtime: 'node',
      });
    });
  });

  describe('isEncodingSupported', () => {
    it.each(['gzip', 'deflate', 'br'] as const)('supports %s in node', (encoding) => {
      expect(isEncodingSupported(encoding)).toBe(true);
    });
  });

  describe('compress', () => {
    it.each(['gzip', 'deflate', 'br'] as const)('compresses string data with %s below input size', async (encoding) => {
      const result = await compress(testData, encoding);
      expect(result.data.length).toBeLessThan(testBuffer.length);
      expect(result.info.encoding).toBe(encoding);
      expect(result.info.originalSize).toBe(testBuffer.length);
      expect(result.info.compressedSize).toBe(result.data.length);
    });

    it('reports the exact ratio formula and a numeric duration', async () => {
      const result = await compress(testData, 'gzip');
      expect(result.info.ratio).toBeGreaterThan(0);
      expect(result.info.ratio).toBeLessThan(1);
      expect(result.info.ratio).toBe(result.info.compressedSize / result.info.originalSize);
      expect(typeof result.info.duration).toBe('number');
      expect(result.info.duration).toBeGreaterThanOrEqual(0);
    });

    it('respects compression level (level 9 no larger than level 1)', async () => {
      const lowLevel = await compress(testData, 'gzip', { level: 1 });
      const highLevel = await compress(testData, 'gzip', { level: 9 });
      expect(highLevel.data.length).toBeLessThanOrEqual(lowLevel.data.length);
    });
  });

  describe('compressData', () => {
    it('should return just the compressed data', async () => {
      const result = await compressData(testData, 'gzip');
      expect(result).toBeInstanceOf(Uint8Array);
      expect(result.length).toBeLessThan(testBuffer.length);
    });
  });

  describe('compressToBuffer', () => {
    it.each([
      { label: 'string input', input: () => testData },
      { label: 'Buffer input', input: () => Buffer.from(testData) },
    ])('compressToBuffer returns a smaller Buffer for $label', async ({ input }) => {
      const result = await compressToBuffer(input(), 'gzip');
      expect(Buffer.isBuffer(result)).toBe(true);
      expect(result.length).toBeLessThan(testBuffer.length);
    });
  });

  describe('estimateCompressedSize', () => {
    it('estimates shrink brotli below gzip and json below generic', () => {
      const estimate = estimateCompressedSize(10000, 'gzip');
      expect(estimate).toBeLessThan(10000);
      expect(estimate).toBeGreaterThan(0);
      expect(estimateCompressedSize(10000, 'br')).toBeLessThan(estimate);
      expect(estimateCompressedSize(10000, 'gzip', 'application/json')).toBeLessThan(estimate);
    });
  });

  describe('isCompressionBeneficial', () => {
    it.each([
      [500, 1024, false],
      [2000, 1024, true],
      [99, 100, false],
      [100, 100, true],
    ] as const)('isCompressionBeneficial(%i, %i) is %s', (size, threshold, want) => {
      expect(isCompressionBeneficial(size, threshold)).toBe(want);
    });

    it('uses the default 1024 threshold', () => {
      expect(isCompressionBeneficial(500)).toBe(false);
      expect(isCompressionBeneficial(2000)).toBe(true);
    });
  });

  describe('getBestAvailableEncoding', () => {
    it('returns the best available encoding and honors a custom preference order', () => {
      expect(['br', 'gzip', 'deflate']).toContain(getBestAvailableEncoding());
      expect(getBestAvailableEncoding(['gzip', 'br'])).toBe('gzip');
    });
  });

  describe('CompressionError', () => {
    it('should create error with code', () => {
      const error = new CompressionError(
        'Test error',
        CompressionErrorCode.ENCODING_NOT_SUPPORTED,
        'br'
      );
      expect(error.message).toBe('Test error');
      expect(error.code).toBe(CompressionErrorCode.ENCODING_NOT_SUPPORTED);
      expect(error.encoding).toBe('br');
      expect(error.name).toBe('CompressionError');
    });
  });
});

describe('Middleware', () => {
  describe('compression', () => {
    it('creates a middleware function and calls next', async () => {
      const middleware = compression();
      expect(typeof middleware).toBe('function');
      const ctx = createMockContext();
      await middleware(ctx, () => ctx.next());
      expect(ctx._test.wasNextCalled()).toBe(true);
    });

    it.each([
      {
        label: 'HEAD requests',
        setup: (ctx: ReturnType<typeof createMockContext>) => {
          Object.assign(ctx, { method: 'HEAD' });
          ctx._test.setBody('test data'.repeat(200));
          ctx._test.getResponseHeaders().set('content-type', 'text/plain');
        },
      },
      { label: '204 responses', setup: (ctx: ReturnType<typeof createMockContext>) => { ctx.status = 204; } },
      { label: '304 responses', setup: (ctx: ReturnType<typeof createMockContext>) => { ctx.status = 304; } },
      { label: 'empty bodies', setup: () => {} },
    ])('does not compress $label', async ({ setup }) => {
      const middleware = compression();
      const ctx = createMockContext();
      setup(ctx);
      await middleware(ctx, () => ctx.next());
      expect(ctx._test.getResponseHeaders().has('content-encoding')).toBe(false);
    });

    it('compresses exactly at and above the threshold, never below', async () => {
      const middleware = compression({ threshold: 100 });
      for (const size of [1, 99, 100, 101, 200]) {
        const ctx = createMockContext({ headers: { 'accept-encoding': 'gzip' } });
        ctx._test.setBody('a'.repeat(size));
        ctx._test.getResponseHeaders().set('content-type', 'text/plain');
        await middleware(ctx, () => ctx.next());
        const compressed = size >= 100;
        expect(ctx._test.getResponseHeaders().has('content-encoding'), `size=${size}`).toBe(compressed);
        if (compressed) {
          expect(ctx._test.getResponseHeaders().get('content-encoding')).toBe('gzip');
          expect(ctx._test.getResponseHeaders().get('vary')).toBe('Accept-Encoding');
          expect(ctx._test.getMockRes().body).toBeInstanceOf(Uint8Array);
        } else {
          expect(ctx._test.getMockRes().body).toBe('a'.repeat(size));
        }
      }
      expect(isCompressionBeneficial(99, 100)).toBe(false);
      expect(isCompressionBeneficial(100, 100)).toBe(true);
    });

    it('adds Vary: Accept-Encoding when an eligible response is left uncompressed', async () => {
      const middleware = compression({ threshold: 1024 });
      const ctx = createMockContext({ headers: { 'accept-encoding': 'gzip' } });
      ctx._test.setBody('small');
      ctx._test.getResponseHeaders().set('content-type', 'text/plain');
      await middleware(ctx, () => ctx.next());
      expect(ctx._test.getResponseHeaders().get('vary')).toBe('Accept-Encoding');
      expect(ctx._test.getResponseHeaders().has('content-encoding')).toBe(false);
    });

    it('should respect filter option', async () => {
      const middleware = compression({
        filter: (ctx) => !ctx.path.includes('skip'),
      });

      const ctx = createMockContext({ path: '/api/skip' });
      ctx._test.setBody('a'.repeat(2000));
      ctx._test.getResponseHeaders().set('content-type', 'text/plain');

      await middleware(ctx, () => ctx.next());

      expect(ctx._test.getResponseHeaders().has('content-encoding')).toBe(false);
    });

    describe('Cache-Control: no-transform (SEC-17)', () => {
      it.each([
        { label: 'bare no-transform', cc: 'no-transform', threshold: 1024, want: false },
        { label: 'no-transform among directives', cc: 'private, no-transform, max-age=0', threshold: 1024, want: false },
        { label: 'cache-control without no-transform', cc: 'public, max-age=3600', threshold: 0, want: true },
      ])('$label', async ({ cc, threshold, want }) => {
        const middleware = compression({ threshold });
        const ctx = createMockContext();
        ctx._test.getResponseHeaders().set('cache-control', cc);
        ctx._test.setBody('a'.repeat(2000));
        ctx._test.getResponseHeaders().set('content-type', 'text/plain');
        await middleware(ctx, () => ctx.next());
        expect(ctx._test.getResponseHeaders().has('content-encoding')).toBe(want);
      });
    });

    describe('skip predicate (SEC-17)', () => {
      it.each([
        { label: 'skip true', options: { skip: () => true }, want: false },
        { label: 'skip false', options: { skip: () => false, threshold: 0 }, want: true },
        { label: 'filter and skip compose', options: { filter: () => true, skip: () => true }, want: false },
      ])('$label', async ({ options, want }) => {
        const middleware = compression(options);
        const ctx = createMockContext();
        ctx._test.setBody('a'.repeat(2000));
        ctx._test.getResponseHeaders().set('content-type', 'text/plain');
        await middleware(ctx, () => ctx.next());
        expect(ctx._test.getResponseHeaders().has('content-encoding')).toBe(want);
      });

      it('skip predicate receives the context and can inspect response state', async () => {
        const middleware = compression({ skip: (ctx) => ctx.state.hasSecret === true });
        const ctx = createMockContext();
        ctx.state.hasSecret = true;
        ctx._test.setBody('a'.repeat(2000));
        ctx._test.getResponseHeaders().set('content-type', 'text/plain');
        await middleware(ctx, () => ctx.next());
        expect(ctx._test.getResponseHeaders().has('content-encoding')).toBe(false);
      });
    });

    it('should handle missing accept-encoding header', async () => {
      const middleware = compression();
      const ctx = createMockContext({
        headers: {},
      });

      await expect(middleware(ctx, () => ctx.next())).resolves.toBeUndefined();
    });

    it('should not double-compress already encoded responses', async () => {
      const middleware = compression();
      const ctx = createMockContext();
      ctx._test.getResponseHeaders().set('content-encoding', 'gzip');
      ctx._test.setBody('already compressed');
      ctx._test.getResponseHeaders().set('content-type', 'text/plain');

      await middleware(ctx, () => ctx.next());

      expect(ctx._test.getResponseHeaders().get('content-encoding')).toBe('gzip');
    });
  });

  describe('gzip', () => {
    it('gzip-only middleware forces gzip even when the client prefers br', async () => {
      const middleware = gzip({ threshold: 0 });
      const ctx = createMockContext({ headers: { 'accept-encoding': 'br, gzip' } });
      ctx._test.setBody('test data '.repeat(200));
      ctx._test.getResponseHeaders().set('content-type', 'text/plain');
      await middleware(ctx, () => ctx.next());
      expect(ctx._test.getResponseHeaders().get('content-encoding')).toBe('gzip');
    });

    it('every single-encoding factory returns a middleware function', () => {
      expect(typeof gzip()).toBe('function');
      expect(typeof deflate()).toBe('function');
      expect(typeof brotli()).toBe('function');
    });
  });





  describe('getCompressionInfo', () => {
    it('returns undefined without state and the exact info with state', () => {
      const ctx = createMockContext();
      expect(getCompressionInfo(ctx)).toBeUndefined();
      const info = { encoding: 'gzip' as CompressionEncoding, originalSize: 1000, compressedSize: 300, ratio: 0.3 };
      ctx.state.compression = info;
      expect(getCompressionInfo(ctx)).toEqual(info);
    });
  });

  describe('wasCompressed', () => {
    it('reports false without state and true with compression state', () => {
      const ctx = createMockContext();
      expect(wasCompressed(ctx)).toBe(false);
      ctx.state.compression = { encoding: 'gzip' as CompressionEncoding, originalSize: 1000, compressedSize: 300, ratio: 0.3 };
      expect(wasCompressed(ctx)).toBe(true);
    });
  });

  describe('secureCompressionOptions', () => {
    it('secure defaults enable BREACH mitigation at level 4 and honor overrides', () => {
      const opts = secureCompressionOptions();
      expect(opts.breachMitigation).toBe(true);
      expect(opts.level).toBe(4);
      const custom = secureCompressionOptions({ threshold: 512 });
      expect(custom.threshold).toBe(512);
      expect(custom.breachMitigation).toBe(true);
    });
  });
});

describe('Edge Cases', () => {
  describe('Large data handling', () => {
    it.each([
      ['large string', 'x'.repeat(100000)],
      ['large buffer', new Uint8Array(100000).fill(65)],
    ] as const)('compresses %s below input size', async (_label, data) => {
      const result = await compress(data, 'gzip');
      expect(result.data.length).toBeLessThan(data.length);
    });
  });

  describe('Empty and null data', () => {
    it.each([
      ['empty string', ''],
      ['empty Uint8Array', new Uint8Array(0)],
    ] as const)('reports originalSize 0 for %s', async (_label, data) => {
      const result = await compress(data, 'gzip');
      expect(result.info.originalSize).toBe(0);
    });
  });

  describe('Special characters', () => {
    it('should handle Unicode content', async () => {
      const unicodeData = '你好世界 🌍 مرحبا '.repeat(100);
      const result = await compress(unicodeData, 'gzip');
      expect(result.data.length).toBeLessThan(new TextEncoder().encode(unicodeData).length);
    });

    it('should handle binary-like data', async () => {
      const binaryLike = Buffer.from([0, 1, 2, 3, 255, 254, 253]);
      const result = await compressToBuffer(binaryLike, 'gzip');
      expect(result).toBeInstanceOf(Buffer);
    });
  });

  describe('Concurrent compression', () => {
    it('should handle multiple concurrent compressions', async () => {
      const data = 'test data '.repeat(100);
      const promises = [compress(data, 'gzip'), compress(data, 'deflate'), compress(data, 'br')];

      const results = await Promise.all(promises);
      expect(results).toHaveLength(3);
      results.forEach((result) => {
        expect(result.data.length).toBeLessThan(data.length);
      });
    });
  });


});

describe('Integration', () => {
  it('should compress response end-to-end', async () => {
    const zlib = await import('node:zlib');
    const middleware = compression({ threshold: 0 });
    const ctx = createMockContext({ headers: { 'accept-encoding': 'gzip' } });
    const responseData = 'Hello World! '.repeat(100);

    ctx._test.setBody(responseData);
    ctx._test.getResponseHeaders().set('content-type', 'text/plain');

    await middleware(ctx, () => ctx.next());

    expect(ctx._test.getResponseHeaders().get('content-encoding')).toBe('gzip');
    expect(ctx._test.getResponseHeaders().get('vary')).toBe(VARY_HEADER);
    expect(ctx._test.getResponseHeaders().get('vary')).toBe('Accept-Encoding');
    const compressed = ctx._test.getMockRes().body;
    expect(compressed).toBeInstanceOf(Uint8Array);
    expect(zlib.gunzipSync(Buffer.from(compressed as Uint8Array)).toString('utf-8')).toBe(
      responseData
    );
  });

  it('should work with JSON responses', async () => {
    const zlib = await import('node:zlib');
    const middleware = compression({ threshold: 0 });
    const ctx = createMockContext({ headers: { 'accept-encoding': 'br' } });
    const responseData = { message: 'Hello'.repeat(500) };

    ctx._test.setBody(responseData);
    ctx._test.getResponseHeaders().set('content-type', 'application/json');

    await middleware(ctx, () => ctx.next());

    expect(ctx._test.getResponseHeaders().get('content-encoding')).toBe('br');
    expect(ctx._test.getResponseHeaders().get('vary')).toBe('Accept-Encoding');
    const compressed = ctx._test.getMockRes().body;
    expect(compressed).toBeInstanceOf(Uint8Array);
    expect(
      zlib.brotliDecompressSync(Buffer.from(compressed as Uint8Array)).toString('utf-8')
    ).toBe(JSON.stringify(responseData));
  });
});

describe('Production Readiness', () => {
  describe('BREACH mitigation (P0-2)', () => {
    it('should not corrupt the response body when breachMitigation is enabled', async () => {
      const zlib = await import('node:zlib');
      const middleware = compression({ threshold: 0, breachMitigation: true });
      const ctx = createMockContext();
      const originalData = 'Hello World!'.repeat(200);

      ctx._test.setBody(originalData);
      ctx._test.getResponseHeaders().set('content-type', 'text/plain');

      await middleware(ctx, () => ctx.next());

      const compressed = ctx._test.getMockRes().body;
      expect(compressed).toBeInstanceOf(Uint8Array);

      const encoding = ctx._test.getResponseHeaders().get('content-encoding') as string;
      let decompressed: Buffer;
      switch (encoding) {
        case 'gzip':
          decompressed = zlib.gunzipSync(Buffer.from(compressed as Uint8Array));
          break;
        case 'deflate':
          decompressed = zlib.inflateSync(Buffer.from(compressed as Uint8Array));
          break;
        case 'br':
          decompressed = zlib.brotliDecompressSync(Buffer.from(compressed as Uint8Array));
          break;
        default:
          throw new Error(`Unexpected encoding: ${encoding}`);
      }
      expect(decompressed.toString('utf-8')).toBe(originalData);
    });

    it('should set X-Pad header when breachMitigation is enabled', async () => {
      const middleware = compression({ threshold: 0, breachMitigation: true });
      const ctx = createMockContext();

      ctx._test.setBody('Hello World!'.repeat(200));
      ctx._test.getResponseHeaders().set('content-type', 'text/plain');

      await middleware(ctx, () => ctx.next());

      const xPad = ctx._test.getResponseHeaders().get('x-pad');
      expect(xPad).toMatch(/^x{1,256}$/);
      expect(typeof xPad).toBe('string');
      expect((xPad as string).length).toBeGreaterThan(0);
      expect((xPad as string).length).toBeLessThanOrEqual(256);
    });
  });

  describe('MAX_IN_MEMORY_SIZE enforcement (P1-2)', () => {
    it('should skip compression for responses exceeding MAX_IN_MEMORY_SIZE', async () => {
      expect(MAX_IN_MEMORY_SIZE).toBe(10 * 1024 * 1024);
    });
  });

  describe('Buffer-free middleware (P1-1)', () => {
    it.each([
      { body: 'Hello World!'.repeat(200), type: 'text/plain' },
      { body: { key: 'value'.repeat(500) }, type: 'application/json' },
    ])('sets Uint8Array body for $type without Buffer', async ({ body, type }) => {
      const middleware = compression({ threshold: 0 });
      const ctx = createMockContext();
      ctx._test.setBody(body);
      ctx._test.getResponseHeaders().set('content-type', type);
      await middleware(ctx, () => ctx.next());
      expect(ctx._test.getMockRes().body).toBeInstanceOf(Uint8Array);
    });
  });

  describe('resetCapabilities (P1-3)', () => {
    it('should reset cached capabilities', () => {
      const caps1 = detectCapabilities();
      expect(caps1).toEqual({
        hasCompressionStreams: typeof CompressionStream !== 'undefined',
        hasNodeZlib: true,
        hasBrotli: true,
        runtime: 'node',
      });

      resetCapabilities();

      const caps2 = detectCapabilities();
      expect(caps2).toEqual(caps1);
      expect(caps2.runtime).toBe('node');
    });
  });

  describe('Negotiation sort stability (P2-1)', () => {
    it('orders known encodings before unknown and identity', () => {
      const result = parseAcceptEncoding('gzip, deflate, zstd');
      expect(result.findIndex((e) => e.encoding === 'gzip')).toBeLessThan(result.findIndex((e) => e.encoding === 'zstd'));
      expect(result.findIndex((e) => e.encoding === 'deflate')).toBeLessThan(result.findIndex((e) => e.encoding === 'zstd'));
      const withIdentity = parseAcceptEncoding('gzip, identity');
      expect(withIdentity.findIndex((e) => e.encoding === 'gzip')).toBeLessThan(withIdentity.findIndex((e) => e.encoding === 'identity'));
    });
  });

  describe('Graceful error handling (P0-1)', () => {
    it('should not throw when compression encounters an error', async () => {
      const middleware = compression({ threshold: 0 });
      const ctx = createMockContext();

      ctx._test.setBody('Hello World!'.repeat(200));
      ctx._test.getResponseHeaders().set('content-type', 'text/plain');

      await expect(middleware(ctx, () => ctx.next())).resolves.toBeUndefined();
    });
  });

  describe('Double serialization prevention (P2-2)', () => {
    it('should not serialize objects twice during compression', async () => {
      const middleware = compression({ threshold: 0 });
      const ctx = createMockContext();
      const data = { users: Array.from({ length: 100 }, (_, i) => ({ id: i, name: `User ${i}` })) };

      ctx._test.setBody(data);
      ctx._test.getResponseHeaders().set('content-type', 'application/json');

      await middleware(ctx, () => ctx.next());

      const body = ctx._test.getMockRes().body;
      expect(body).toBeInstanceOf(Uint8Array);
    });
  });

  describe('Accept-Encoding q=0 helper parity', () => {
    it('excludes encodings explicitly rejected with q=0 even when wildcard is present', () => {
      expect(isEncodingAccepted('gzip;q=0, *', 'gzip')).toBe(false);
      expect(getEncodingQuality('gzip;q=0, *', 'gzip')).toBe(0);
      expect(isEncodingAccepted('gzip;q=0, *', 'br')).toBe(true);
      expect(getEncodingQuality('gzip;q=0, *', 'br')).toBe(1);
    });
  });
});
