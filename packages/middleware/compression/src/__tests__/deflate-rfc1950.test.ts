import { inflateSync } from 'node:zlib';
import { OUTGOING_RESPONSE } from '@nextrush/http-codec/symbols';
import type { Context } from '@nextrush/types';
import { describe, expect, it } from 'vitest';
import { compress, compressData, compressSyncIfAvailable, ensureCapabilitiesLoaded } from '../compressor.js';
import { compression } from '../middleware.js';

function assertRfc1950ZlibHeader(bytes: Uint8Array): void {
  expect(bytes.byteLength).toBeGreaterThanOrEqual(6);
  const cmf = bytes[0]!;
  const flg = bytes[1]!;
  expect(cmf & 0x0f).toBe(8);
  expect((cmf >> 4) & 0x0f).toBeLessThanOrEqual(7);
  expect(((cmf << 8) | flg) % 31).toBe(0);
}

async function inflateWithWebStream(bytes: Uint8Array): Promise<string> {
  const ds = new DecompressionStream('deflate');
  const writer = ds.writable.getWriter();
  const payload =
    bytes.buffer instanceof ArrayBuffer
      ? new Uint8Array(bytes.buffer, bytes.byteOffset, bytes.byteLength)
      : new Uint8Array(bytes);
  const writePromise = writer.write(payload).then(() => writer.close());
  const decoded = await new Response(ds.readable).text();
  await writePromise;
  return decoded;
}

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

describe('HTTP deflate emits RFC 1950 zlib framing', () => {
  const payload = 'nextrush deflate rfc1950 verification payload '.repeat(64);
  const payloadBytes = new TextEncoder().encode(payload);

  it('compress(data, "deflate") produces zlib-wrapped bytes decodable by inflateSync and DecompressionStream', async () => {
    const result = await compress(payloadBytes, 'deflate');
    expect(result.info.encoding).toBe('deflate');
    assertRfc1950ZlibHeader(result.data);
    expect(new TextDecoder().decode(inflateSync(result.data))).toBe(payload);
    expect(await inflateWithWebStream(result.data)).toBe(payload);
  });

  it('compressData(data, "deflate") produces zlib-wrapped bytes decodable by inflateSync', async () => {
    const bytes = await compressData(payloadBytes, 'deflate');
    assertRfc1950ZlibHeader(bytes);
    expect(new TextDecoder().decode(inflateSync(bytes))).toBe(payload);
  });

  it('compressSyncIfAvailable(data, "deflate") never emits raw RFC 1951 deflate bytes', async () => {
    await ensureCapabilitiesLoaded();
    const syncResult = compressSyncIfAvailable(payloadBytes, 'deflate');
    if (syncResult !== undefined) {
      assertRfc1950ZlibHeader(syncResult.data);
      expect(new TextDecoder().decode(inflateSync(syncResult.data))).toBe(payload);
    }
  });

  it('compression() middleware serves RFC 1950 zlib bytes for Accept-Encoding: deflate', async () => {
    await ensureCapabilitiesLoaded();
    const mw = compression({ threshold: 10 });
    const { ctx, resHeaders, getBody } = createMockContext('deflate', payload);
    await mw(ctx, async () => undefined);

    expect(resHeaders.get('content-encoding')).toBe('deflate');
    const body = getBody();
    expect(body).toBeInstanceOf(Uint8Array);
    const bytes = body as Uint8Array;
    assertRfc1950ZlibHeader(bytes);
    expect(new TextDecoder().decode(inflateSync(bytes))).toBe(payload);
    expect(await inflateWithWebStream(bytes)).toBe(payload);
  });
});
