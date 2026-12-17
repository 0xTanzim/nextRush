import { afterEach, describe, expect, it, vi } from 'vitest';

describe('Compression Brotli capability & fallback guards', () => {
  afterEach(() => {
    vi.doUnmock('node:zlib');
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

    compressor.resetCapabilities();
    const afterReset = compressor.detectCapabilities();
    expect(afterReset.hasBrotli).toBe(false);

    const syncFallback = compressor.compressSyncIfAvailable(data, 'br');
    expect(syncFallback).toBeUndefined();
  });
});
