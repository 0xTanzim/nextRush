import { afterEach, describe, expect, it, vi } from 'vitest';
import { ProtoSlabPool, ProtoWriter } from '../index';
import { gzipCompressor } from '../index';

afterEach(() => {
  vi.unstubAllGlobals();
  vi.resetModules();
});

const GZIP_MAGIC = [0x1f, 0x8b];

function startsWithGzip(bytes: Uint8Array): boolean {
  return bytes[0] === GZIP_MAGIC[0] && bytes[1] === GZIP_MAGIC[1];
}

describe('ProtoWriter integer encodings', () => {
  it('encodes multi-byte varints for 32-bit and 64-bit values', () => {
    const writer = new ProtoWriter();
    writer.writeRawVarint32(0xffff_ffff);
    expect(writer.length).toBe(5);

    writer.reset();
    writer.writeRawVarint64(2n ** 63n);
    expect(writer.length).toBe(10);

    writer.reset();
    writer.writeRawVarint64(1n);
    expect(writer.length).toBe(1);
  });

  it('encodes large 53-bit ints across the hi/lo split', () => {
    const writer = new ProtoWriter();
    writer.writeInt53(1, 0x1_0000_0001);
    expect(writer.length).toBeGreaterThan(5);

    writer.reset();
    writer.writeInt53(2, 5);
    expect(writer.length).toBe(2);
  });

  it('grows the slab up to the configured maximum', () => {
    const writer = new ProtoWriter({ initialBytes: 8, maxBytes: 12 });
    writer.writeVarint64(2n ** 63n);
    expect(writer.toBorrowedUint8Array().length).toBe(10);
  });

  it('throws when the slab limit would be exceeded', () => {
    const writer = new ProtoWriter({ initialBytes: 4, maxBytes: 4 });
    expect(() =>{  writer.writeVarint64(2n ** 63n); }).toThrow(/slab limit exceeded/);
  });

  it('writes strings and tags round-trippably', () => {
    const writer = new ProtoWriter();
    writer.writeString(1, 'hello');
    expect(writer.length).toBeGreaterThan(5);
    writer.reset();
    writer.writeBool(1, true);
    writer.writeUint32(2, 7);
    writer.writeFixed64(3, 9n);
    expect(writer.length).toBeGreaterThan(0);
  });
});

describe('ProtoSlabPool', () => {
  it('reuses a released writer and refuses to pool an oversized slab', () => {
    const pool = new ProtoSlabPool(1);
    const writer = pool.acquire();
    writer.writeUint32(1, 1);
    pool.release(writer);
    expect(pool.acquire()).toBe(writer);

    const big = new ProtoWriter({ initialBytes: 300_000 });
    pool.release(big);
    expect(pool.acquire()).not.toBe(big);
  });

  it('does not pool beyond maxPooled', () => {
    const pool = new ProtoSlabPool(0);
    const writer = pool.acquire();
    pool.release(writer);
    expect(pool.acquire()).not.toBe(writer);
  });
});

describe('gzip compressor', () => {
  it('compresses with the node zlib path and caches the resolver', async () => {
    const input = new TextEncoder().encode('hello world '.repeat(100));
    const first = await gzipCompressor.compress(input);
    expect(startsWithGzip(first)).toBe(true);
    const second = await gzipCompressor.compress(input);
    expect(startsWithGzip(second)).toBe(true);
    expect(gzipCompressor.encoding).toBe('gzip');
  });

  it('falls back to the Web CompressionStream in an edge runtime', async () => {
    vi.resetModules();
    vi.stubGlobal('EdgeRuntime', 'edge-runtime');
    const mod = await import('../compress/gzip');
    const input = new Uint8Array(120_000).fill(7);
    const out = await mod.gzipCompressor.compress(input);
    expect(startsWithGzip(out)).toBe(true);
    expect(out.byteLength).toBeGreaterThan(0);
  });

  it('detects a Cloudflare Worker user agent as an edge runtime', async () => {
    vi.resetModules();
    vi.stubGlobal('navigator', { userAgent: 'Mozilla/5.0 (Cloudflare-Workers)' });
    const mod = await import('../compress/gzip');
    const out = await mod.gzipCompressor.compress(new Uint8Array([1, 2, 3, 4]));
    expect(startsWithGzip(out)).toBe(true);
  });
});
