import { gzipSync } from 'node:zlib';
import { describe, expect, it, vi } from 'vitest';
import { createApp } from '@nextrush/core';
import type { AzureHttpRequestLike } from '../platform-shapes';
import {
  createAzureEventHandler,
  createAzureHandler,
  toAzureEvent,
  toAzureResponse,
} from '../azure';

function mockAzureReq(overrides: Partial<AzureHttpRequestLike> = {}): AzureHttpRequestLike {
  return {
    method: 'GET',
    url: 'https://x.azurewebsites.net/api/x',
    headers: [['content-type', 'text/plain']],
    async arrayBuffer() {
      return new ArrayBuffer(0);
    },
    ...overrides,
  };
}

describe('toAzureEvent', () => {
  it('maps method, url, headers, and a text body', async () => {
    const bytes = new TextEncoder().encode('hello');
    const req = mockAzureReq({
      method: 'post',
      async arrayBuffer() {
        return bytes.buffer;
      },
    });
    const event = await toAzureEvent(req);
    expect(event).toEqual({
      method: 'post',
      url: 'https://x.azurewebsites.net/api/x',
      headers: { 'content-type': 'text/plain' },
      body: 'hello',
      isBase64Encoded: false,
    });
  });

  it('base64-encodes a binary body and sets isBase64Encoded', async () => {
    const bytes = new Uint8Array([0, 1, 2, 255]);
    const req = mockAzureReq({
      method: 'POST',
      headers: [['content-type', 'application/octet-stream']],
      async arrayBuffer() {
        return bytes.buffer;
      },
    });
    const event = await toAzureEvent(req);
    expect(event.isBase64Encoded).toBe(true);
    expect(typeof event.body).toBe('string');
  });

  it('omits body for GET/HEAD even when arrayBuffer would return bytes', async () => {
    const req = mockAzureReq({
      method: 'GET',
      async arrayBuffer() {
        return new TextEncoder().encode('should not appear').buffer;
      },
    });
    const event = await toAzureEvent(req);
    expect(event.body).toBeUndefined();
  });

  it.each(['gzip', 'br', 'deflate', 'zstd', 'gzip, br'])(
    'base64-encodes compressed application/json and text/plain bodies when content-encoding is %j',
    async (encoding) => {
      const gz = new Uint8Array(gzipSync(Buffer.from('{"ok":true,"emoji":"🚀"}', 'utf8')));
      for (const contentType of ['application/json; charset=utf-8', 'text/plain; charset=utf-8']) {
        const req = mockAzureReq({
          method: 'POST',
          headers: [
            ['content-type', contentType],
            ['content-encoding', encoding],
          ],
          async arrayBuffer() {
            return gz.slice().buffer;
          },
        });
        const event = await toAzureEvent(req);
        expect(event.isBase64Encoded).toBe(true);
        expect(Buffer.from(event.body ?? '', 'base64').equals(gz)).toBe(true);
      }
    }
  );

  it('detects mixed-case Content-Encoding and duplicate encoding headers without corrupting bytes', async () => {
    const raw = new Uint8Array([0x1f, 0x8b, 0x08, 0x00, 0xfe, 0xff, 0x80, 0xc0]);
    const mixedCase = await toAzureEvent(
      mockAzureReq({
        method: 'POST',
        headers: [
          ['Content-Type', 'application/json'],
          ['Content-Encoding', 'gzip'],
        ],
        async arrayBuffer() {
          return raw.slice().buffer;
        },
      })
    );
    expect(mixedCase.isBase64Encoded).toBe(true);
    expect(Buffer.from(mixedCase.body ?? '', 'base64').equals(raw)).toBe(true);

    const dup = await toAzureEvent(
      mockAzureReq({
        method: 'POST',
        headers: [
          ['content-type', 'application/json'],
          ['content-encoding', 'gzip'],
          ['content-encoding', 'identity'],
        ],
        async arrayBuffer() {
          return raw.slice().buffer;
        },
      })
    );
    expect(dup.isBase64Encoded).toBe(true);
    expect(Buffer.from(dup.body ?? '', 'base64').equals(raw)).toBe(true);
    expect(dup.headers?.['content-encoding']).toBe('gzip,identity');
  });

  it('decodes plain UTF-8 JSON body as text when content-encoding is absent or identity', async () => {
    const jsonText = '{"ok":true,"emoji":"🚀"}';
    const raw = new TextEncoder().encode(jsonText);
    for (const headers of [
      [['content-type', 'application/json']],
      [
        ['content-type', 'application/json'],
        ['content-encoding', 'identity'],
      ],
    ] as [string, string][][]) {
      const event = await toAzureEvent(
        mockAzureReq({
          method: 'POST',
          headers,
          async arrayBuffer() {
            return raw.slice().buffer;
          },
        })
      );
      expect(event.isBase64Encoded).toBe(false);
      expect(event.body).toBe(jsonText);
    }
  });

  it('preserves exact gzip bytes end-to-end through toAzureEvent + createAzureEventHandler and createAzureHandler', async () => {
    const gz = new Uint8Array(gzipSync(Buffer.from('{"hello":"azure","bin":"🚀"}', 'utf8')));

    let eventBody: Uint8Array | undefined;
    const eventApp = createApp();
    eventApp.use(async (ctx) => {
      eventBody = new Uint8Array(await ctx.bodySource.buffer());
      ctx.json({ bytes: eventBody.length });
    });
    const eventRes = await createAzureEventHandler(eventApp)(
      await toAzureEvent(
        mockAzureReq({
          method: 'POST',
          headers: [
            ['content-type', 'application/json'],
            ['content-encoding', 'gzip'],
          ],
          async arrayBuffer() {
            return gz.slice().buffer;
          },
        })
      )
    );
    expect(eventRes.status).toBe(200);
    expect(eventBody).toBeDefined();
    expect(Buffer.from(eventBody!).equals(gz)).toBe(true);

    let directBody: Uint8Array | undefined;
    const directApp = createApp();
    directApp.use(async (ctx) => {
      directBody = new Uint8Array(await ctx.bodySource.buffer());
      ctx.json({ bytes: directBody.length });
    });
    const directRes = await createAzureHandler(directApp)(
      mockAzureReq({
        method: 'POST',
        headers: [
          ['content-type', 'application/json'],
          ['content-encoding', 'gzip'],
        ],
        async arrayBuffer() {
          return gz.slice().buffer;
        },
      })
    );
    expect(directRes.status).toBe(200);
    expect(directBody).toBeDefined();
    expect(Buffer.from(directBody!).equals(gz)).toBe(true);
  });
});

describe('toAzureResponse', () => {
  it('maps status, headers, and a text body', () => {
    const res = toAzureResponse({
      status: 201,
      headers: { 'content-type': 'application/json' },
      body: '{"ok":true}',
      isBase64Encoded: false,
    });
    expect(res).toEqual({
      status: 201,
      headers: { 'content-type': 'application/json' },
      body: '{"ok":true}',
    });
  });

  it('decodes a base64 body to bytes (binary response fidelity)', () => {
    const original = new Uint8Array([10, 20, 30]);
    const b64 = Buffer.from(original).toString('base64');
    const res = toAzureResponse({
      status: 200,
      headers: {},
      body: b64,
      isBase64Encoded: true,
    });
    expect(res.body).toBeInstanceOf(Uint8Array);
    expect(Array.from(res.body as Uint8Array)).toEqual([10, 20, 30]);
  });

  it('maps raw Set-Cookie lines to structured cookie entries', () => {
    const res = toAzureResponse({
      status: 200,
      headers: {},
      cookies: ['a=1; Path=/', 'b=2; Path=/'],
      body: '',
      isBase64Encoded: false,
    });
    expect(res.cookies).toEqual([
      { name: 'a', value: '1', path: '/' },
      { name: 'b', value: '2', path: '/' },
    ]);
  });
});

describe('createAzureHandler InvocationContext forwarding', () => {
  it('forwards the Azure InvocationContext argument to the serverless adapter', async () => {
    const app = createApp();
    app.use((ctx) => {
      (ctx as unknown as { waitUntil: (p: Promise<unknown>) => void }).waitUntil(Promise.resolve());
      ctx.json({ ok: true });
    });
    const handler = createAzureHandler(app);
    const getRemainingTimeInMillis = vi.fn(() => 2000);
    const invocationContext = {
      invocationId: 'inv-1',
      getRemainingTimeInMillis,
    };

    const res = await handler(mockAzureReq(), invocationContext);

    expect(res.status).toBe(200);
    expect(getRemainingTimeInMillis).toHaveBeenCalledTimes(1);
  });
});
