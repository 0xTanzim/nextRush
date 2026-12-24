import { afterEach, describe, expect, it, vi } from 'vitest';

describe('Node zlib loader retry behavior', () => {
  afterEach(() => {
    vi.doUnmock('node:zlib');
    vi.doUnmock('node:util');
    vi.restoreAllMocks();
    vi.resetModules();
  });

  it('retries a transient zlib import failure on the next compression request', async () => {
    const failure = new Error('temporary zlib import failure');
    let imports = 0;
    vi.doMock('node:zlib', async (importOriginal) => {
      imports += 1;
      if (imports === 1) throw failure;
      return importOriginal<typeof import('node:zlib')>();
    });

    const { compress } = await import('../compressor.js');
    await expect(compress('retry this payload', 'gzip')).rejects.toMatchObject({
      code: 'COMPRESSION_FAILED',
      message: 'Compression failed: temporary zlib import failure',
    });

    const recovered = await compress('retry this payload', 'gzip');
    expect(recovered.info.encoding).toBe('gzip');
    expect(recovered.data.byteLength).toBeGreaterThan(0);
    expect(imports).toBe(2);
  });

  it('keeps persistent import failures handled and retries without stale pending state', async () => {
    let imports = 0;
    vi.doMock('node:zlib', async () => {
      imports += 1;
      throw new Error('persistent zlib import failure');
    });

    const { compress } = await import('../compressor.js');
    const results = await Promise.allSettled([
      compress('payload one', 'gzip'),
      compress('payload two', 'gzip'),
    ]);
    expect(results).toHaveLength(2);
    expect(results.map((result) => result.status)).toEqual(['rejected', 'rejected']);
    for (const result of results) {
      if (result.status === 'rejected') {
        expect(result.reason).toMatchObject({
          code: 'COMPRESSION_FAILED',
          message: 'Compression failed: persistent zlib import failure',
        });
      }
    }
    expect(imports).toBe(1);

    await expect(compress('payload three', 'gzip')).rejects.toMatchObject({
      code: 'COMPRESSION_FAILED',
      message: 'Compression failed: persistent zlib import failure',
    });
    expect(imports).toBe(2);
  });
});
