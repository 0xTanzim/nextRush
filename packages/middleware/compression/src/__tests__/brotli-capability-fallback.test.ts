import { gunzipSync } from 'node:zlib';
import { OUTGOING_RESPONSE } from '@nextrush/http-codec/symbols';
import type { Context } from '@nextrush/types';
import { afterEach, describe, expect, it, vi } from 'vitest';

function createMockContext(acceptEncoding: string, body: string) {
  const reqHeaders = new Map<string, string>([['accept-encoding', acceptEncoding]]);
  const resHeaders = new Map<string, string>([['content-type', 'text/plain; charset=utf-8']]);
  let currentBody: string | Uint8Array = body;

  const record = {
    get body() {
      return currentBody;
    },
    setBody(next: string | Uint8Array) {
      currentBody = next;
      return true;
    },
    getHeader(name: string) {
      return resHeaders.get(name.toLowerCase());
    },
  };

  const ctx = {
    method: 'GET',
    status: 200,
    state: {} as Record<string, unknown>,
    get(name: string) {
      return reqHeaders.get(name.toLowerCase());
    },
    set(name: string, value: string | number) {
      resHeaders.set(name.toLowerCase(), String(value));
      return ctx;
    },
    [OUTGOING_RESPONSE]: record,
  };

  return {
    ctx: ctx as unknown as Context,
    resHeaders,
    getBody: () => currentBody,
  };
}

describe('Compression Brotli capability & fallback guards', () => {
  afterEach(() => {
    vi.doUnmock('node:zlib');
    vi.restoreAllMocks();
    vi.resetModules();
  });

  it('detects missing brotliCompressSync even across resetCapabilities() and falls back cleanly', async () => {
    vi.resetModules();
    vi.doMock('node:zlib', async (importOriginal) => {
      const actual = await importOriginal<typeof import('node:zlib')>();
      return {
        ...actual,
        brotliCompressSync: undefined,
        brotliCompress: undefined,
      };
    });

    const compressor = await import('../compressor.js');
    compressor.resetCapabilities();
    const initial = compressor.detectCapabilities();
    expect(initial.hasNodeZlib).toBe(true);

    const data = new TextEncoder().encode('hello world '.repeat(200));
    const result = await compressor.compress(data, 'br');
    expect(result.data.byteLength).toBeGreaterThan(0);
    expect(result.info.encoding).toBe('gzip');
    expect(result.data[0]).toBe(0x1f);
    expect(result.data[1]).toBe(0x8b);
    expect(new TextDecoder().decode(gunzipSync(result.data))).toBe('hello world '.repeat(200));

    compressor.resetCapabilities();
    const afterReset = compressor.detectCapabilities();
    expect(afterReset.hasBrotli).toBe(false);

    const syncFallback = compressor.compressSyncIfAvailable(data, 'br');
    expect(syncFallback).toBeUndefined();
  });

  it('reports truthful gzip encoding for large (>64KB) payloads when brotli is unavailable', async () => {
    vi.resetModules();
    vi.doMock('node:zlib', async (importOriginal) => {
      const actual = await importOriginal<typeof import('node:zlib')>();
      return {
        ...actual,
        brotliCompressSync: undefined,
        brotliCompress: undefined,
      };
    });

    const compressor = await import('../compressor.js');
    compressor.resetCapabilities();
    const text = 'large payload line '.repeat(5000);
    const data = new TextEncoder().encode(text);
    expect(data.byteLength).toBeGreaterThan(65_536);

    const result = await compressor.compress(data, 'br');
    expect(result.info.encoding).toBe('gzip');
    expect(new TextDecoder().decode(gunzipSync(result.data))).toBe(text);
  });

  it('negotiates Content-Encoding: gzip matching wire bytes for Accept-Encoding: br, gzip when brotli is absent', async () => {
    vi.resetModules();
    vi.doMock('node:zlib', async (importOriginal) => {
      const actual = await importOriginal<typeof import('node:zlib')>();
      return {
        ...actual,
        brotliCompressSync: undefined,
        brotliCompress: undefined,
      };
    });

    const { resetCapabilities } = await import('../compressor.js');
    const { compression } = await import('../middleware.js');
    resetCapabilities();
    const mw = compression({ threshold: 10 });
    const text = 'hello world '.repeat(200);

    for (let i = 0; i < 2; i += 1) {
      const { ctx, resHeaders, getBody } = createMockContext('br, gzip', text);
      await mw(ctx, async () => undefined);
      const body = getBody();
      expect(resHeaders.get('content-encoding')).toBe('gzip');
      expect(body).toBeInstanceOf(Uint8Array);
      const bytes = body as Uint8Array;
      expect(bytes[0]).toBe(0x1f);
      expect(bytes[1]).toBe(0x8b);
      expect(new TextDecoder().decode(gunzipSync(bytes))).toBe(text);
    }
  });

  it('serves uncompressed with no Content-Encoding when client sends only Accept-Encoding: br and brotli is absent', async () => {
    vi.resetModules();
    vi.doMock('node:zlib', async (importOriginal) => {
      const actual = await importOriginal<typeof import('node:zlib')>();
      return {
        ...actual,
        brotliCompressSync: undefined,
        brotliCompress: undefined,
      };
    });

    const { resetCapabilities } = await import('../compressor.js');
    const { compression } = await import('../middleware.js');
    resetCapabilities();
    const mw = compression({ threshold: 10 });
    const text = 'hello world '.repeat(200);

    for (let i = 0; i < 2; i += 1) {
      const { ctx, resHeaders, getBody } = createMockContext('br', text);
      await mw(ctx, async () => undefined);
      expect(resHeaders.get('content-encoding')).toBeUndefined();
      expect(getBody()).toBe(text);
    }
  });

  it('rejects compressData and compressToBuffer when brotli is unavailable on a cold call instead of returning gzip bytes', async () => {
    vi.resetModules();
    vi.doMock('node:zlib', async (importOriginal) => {
      const actual = await importOriginal<typeof import('node:zlib')>();
      return {
        ...actual,
        brotliCompressSync: undefined,
        brotliCompress: undefined,
      };
    });

    const compressor = await import('../compressor.js');
    compressor.resetCapabilities();
    const data = new TextEncoder().encode('hello world '.repeat(200));

    await expect(compressor.compressData(data, 'br')).rejects.toMatchObject({
      code: 'ENCODING_NOT_SUPPORTED',
      encoding: 'br',
    });

    await expect(compressor.compressToBuffer(data, 'br')).rejects.toMatchObject({
      code: 'ENCODING_NOT_SUPPORTED',
      encoding: 'br',
    });
  });

  it('propagates Web Streams writer rejection without unhandled rejections', async () => {
    vi.resetModules();
    const originalProcess = globalThis.process;
    const originalCompressionStream = globalThis.CompressionStream;
    const unhandled: unknown[] = [];
    const onUnhandled = (reason: unknown) => {
      unhandled.push(reason);
    };
    originalProcess.on('unhandledRejection', onUnhandled);

    const writeError = new Error('web stream write failed');
    class FailingCompressionStream {
      readable = new ReadableStream<Uint8Array>({
        start() {},
      });
      writable = new WritableStream<Uint8Array>({
        write() {
          return Promise.reject(writeError);
        },
      });
    }

    try {
      vi.stubGlobal('process', undefined);
      vi.stubGlobal('CompressionStream', FailingCompressionStream);
      const compressor = await import('../compressor.js');
      compressor.resetCapabilities();
      await expect(compressor.compress('hello web streams '.repeat(100), 'gzip')).rejects.toMatchObject({
        code: 'COMPRESSION_FAILED',
        encoding: 'gzip',
      });
      await new Promise((resolve) => setTimeout(resolve, 20));
      expect(unhandled).toHaveLength(0);
    } finally {
      vi.stubGlobal('process', originalProcess);
      vi.stubGlobal('CompressionStream', originalCompressionStream);
      originalProcess.off('unhandledRejection', onUnhandled);
    }
  });

  it('reports consistent compressedSize / originalSize ratio on async (>64 KiB) compress() path', async () => {
    vi.resetModules();
    const compressor = await import('../compressor.js');
    compressor.resetCapabilities();
    const payload = 'nextrush-ratio-parity-payload-'.repeat(3000);
    const result = await compressor.compress(payload, 'gzip');
    expect(result.info.originalSize).toBeGreaterThan(65_536);
    expect(result.info.ratio).toBe(result.info.compressedSize / result.info.originalSize);
    expect(result.info.ratio).toBeLessThan(1);
    expect(result.info.ratio).toBeGreaterThan(0);
  });

  it('rejects cold compressData and compressToBuffer with ENCODING_NOT_SUPPORTED before gzip bomb check when brotli is unavailable', async () => {
    vi.resetModules();
    vi.doMock('node:zlib', async () => {
      const actual = await vi.importActual<typeof import('node:zlib')>('node:zlib');
      return {
        ...actual,
        brotliCompress: undefined,
        brotliCompressSync: undefined,
        default: {
          ...actual,
          brotliCompress: undefined,
          brotliCompressSync: undefined,
        },
      };
    });

    const compressor = await import('../compressor.js');
    compressor.resetCapabilities();
    const hugeRepeats = 'A'.repeat(1_500_000);

    await expect(compressor.compressData(hugeRepeats, 'br')).rejects.toMatchObject({
      code: 'ENCODING_NOT_SUPPORTED',
      encoding: 'br',
    });

    vi.resetModules();
    const compressor2 = await import('../compressor.js');
    compressor2.resetCapabilities();

    await expect(compressor2.compressToBuffer(hugeRepeats, 'br')).rejects.toMatchObject({
      code: 'ENCODING_NOT_SUPPORTED',
      encoding: 'br',
    });
  });
});
