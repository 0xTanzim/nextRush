import { describe, expect, it } from 'vitest';
import { bodyParser, urlencoded } from '../index.js';
import { BodyParserError } from '../errors.js';
import { parseUrlEncoded } from '../utils/url-decode.js';

function makeMockCtx(
  method: string,
  contentType: string,
  chunks: Uint8Array[] | string
) {
  const bufs =
    typeof chunks === 'string'
      ? [new TextEncoder().encode(chunks)]
      : chunks;
  const totalLen = bufs.reduce((s, b) => s + b.byteLength, 0);
  let consumed = false;
  return {
    method,
    headers: { 'content-type': contentType, 'content-length': String(totalLen) },
    body: undefined as unknown,
    bodySource: {
      get consumed() {
        return consumed;
      },
      contentLength: totalLen,
      contentType,
      async buffer() {
        consumed = true;
        const out = new Uint8Array(totalLen);
        let off = 0;
        for (const b of bufs) {
          out.set(b, off);
          off += b.byteLength;
        }
        return out;
      },
      async text() {
        return new TextDecoder().decode(await this.buffer());
      },
    },
  };
}

describe('Adversarial DoS: urlencoded small-payload amplification & depth bypass', () => {
  it('blocks intermediate sparse array index >= 1000 (a[4294967294][b]=1)', () => {
    const t0 = performance.now();
    const parsed = parseUrlEncoded('a[4294967294][b]=1', true, 1000, 20);
    const serialized = JSON.stringify(parsed);
    const ms = performance.now() - t0;

    expect(ms).toBeLessThan(20);
    expect(serialized.length).toBeLessThan(64);
    expect((parsed.a as unknown[]).length).toBe(0);
  });

  it('rejects empty-bracket depth-bypass chain (a[][][]...=1) with depthExceeded', () => {
    const payload = 'a' + '[]'.repeat(5000) + '=1';
    const t0 = performance.now();
    expect(() => parseUrlEncoded(payload, true, 1000, 20)).toThrow(BodyParserError);
    expect(performance.now() - t0).toBeLessThan(20);
    expect(() => parseUrlEncoded('a' + '[x]'.repeat(2000) + '=v', true, 1000, 20)).toThrow(
      BodyParserError,
    );
  });

  it('enforces urlencoded sparse/depth bounds across middleware execution', async () => {
    const mw = urlencoded({ depth: 10, parameterLimit: 100 });
    const ctx = makeMockCtx('POST', 'application/x-www-form-urlencoded', 'x' + '[]'.repeat(25) + '=1');
    await expect(mw(ctx as never, async () => undefined)).rejects.toMatchObject({
      status: 400,
      code: 'DEPTH_EXCEEDED',
    });
  });
});

describe('Adversarial DoS: JSON verbs, quote traps, wide payloads, and split UTF-8', () => {
  it('rejects JSON depth bombs across POST, PUT, PATCH, and DELETE', async () => {
    const bp = bodyParser({ limit: '512kb', json: { maxDepth: 64 } });
    const trap = '"\\\\"' + '['.repeat(500) + '1' + ']'.repeat(500);

    for (const method of ['POST', 'PUT', 'PATCH', 'DELETE']) {
      const ctx = makeMockCtx(method, 'application/json', trap);
      await expect(bp(ctx as never, async () => undefined)).rejects.toMatchObject({
        status: 400,
        code: 'JSON_DEPTH_EXCEEDED',
      });
    }
  });

  it('decodes multi-byte emoji and Unicode strings split across arbitrary byte chunks', async () => {
    const bp = bodyParser({ limit: '512kb' });
    const raw = new TextEncoder().encode(JSON.stringify({ msg: '🚀বাংলা'.repeat(200) }));
    const c1 = raw.subarray(0, 14);
    const c2 = raw.subarray(14, 17);
    const c3 = raw.subarray(17);

    const ctx = makeMockCtx('POST', 'application/json', [c1, c2, c3]);
    await bp(ctx as never, async () => undefined);
    expect((ctx.body as { msg: string }).msg).toBe('🚀বাংলা'.repeat(200));
  });

  it('handles 25k-key shallow JSON cleanly within budget', async () => {
    const bp = bodyParser({ limit: '1mb', json: { maxDepth: 64 } });
    const obj: Record<string, number> = {};
    for (let i = 0; i < 25_000; i++) obj[`k${i}`] = i;
    const ctx = makeMockCtx('POST', 'application/json', JSON.stringify(obj));

    const t0 = performance.now();
    await bp(ctx as never, async () => undefined);
    expect(performance.now() - t0).toBeLessThan(250);
    expect(Object.keys(ctx.body as Record<string, number>)).toHaveLength(25_000);
  });
});
