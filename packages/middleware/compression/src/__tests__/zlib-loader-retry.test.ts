import { afterEach, describe, expect, it, vi } from 'vitest';

const mockState = vi.hoisted(() => ({
  failure: undefined as Error | undefined,
  imports: 0,
}));

describe('Node zlib loader retry behavior', () => {
  afterEach(() => {
    vi.doUnmock('node:zlib');
    vi.doUnmock('node:util');
    vi.restoreAllMocks();
    vi.resetModules();
    mockState.failure = undefined;
    mockState.imports = 0;
  });

  it('retries a transient zlib import failure on the next compression request', async () => {
    mockState.failure = new Error('temporary zlib import failure');
    vi.doMock('node:zlib', async (importOriginal) => {
      mockState.imports += 1;
      if (mockState.imports === 1) throw mockState.failure;
      return importOriginal<typeof import('node:zlib')>();
    });

    const { compress } = await import('../compressor.js');
    await expect(compress('retry this payload', 'gzip')).rejects.toMatchObject({
      code: 'COMPRESSION_FAILED',
      encoding: 'gzip',
      message: expect.stringContaining(
        'Compression failed: [vitest] There was an error when mocking a module.',
      ),
    });

    const recovered = await compress('retry this payload', 'gzip');
    expect(recovered.info.encoding).toBe('gzip');
    expect(recovered.data.byteLength).toBeGreaterThan(0);
    expect(mockState.imports).toBe(2);
  });

  it('keeps persistent import failures handled and retries without stale pending state', async () => {
    mockState.failure = new Error('persistent zlib import failure');
    vi.doMock('node:zlib', async () => {
      mockState.imports += 1;
      throw mockState.failure;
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
          encoding: 'gzip',
          message: expect.stringContaining(
            'Compression failed: [vitest] There was an error when mocking a module.',
          ),
        });
      }
    }
    expect(mockState.imports).toBe(1);

    await expect(compress('payload three', 'gzip')).rejects.toMatchObject({
      code: 'COMPRESSION_FAILED',
      encoding: 'gzip',
      message: expect.stringContaining(
        'Compression failed: [vitest] There was an error when mocking a module.',
      ),
    });
    expect(mockState.imports).toBe(2);
  });
});
