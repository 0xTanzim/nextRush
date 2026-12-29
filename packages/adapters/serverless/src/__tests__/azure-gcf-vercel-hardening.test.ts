import { createApp } from '@nextrush/core';
import { describe, expect, it, vi } from 'vitest';
import { createAzureHandler } from '../azure';
import { createGoogleHandler } from '../google';
import type { AzureHttpRequestLike, GcfHttpRequest, GcfHttpResponse } from '../platform-shapes';
import { createVercelHandler } from '../vercel';

function mockGcfRes(): GcfHttpResponse & {
  statusCode: number | undefined;
  headers: Record<string, string | readonly string[]>;
  body: string | Uint8Array | undefined;
} {
  const res = {
    statusCode: undefined as number | undefined,
    headers: {} as Record<string, string | readonly string[]>,
    body: undefined as string | Uint8Array | undefined,
    headersSent: false,
    status(code: number) {
      res.statusCode = code;
      return res;
    },
    setHeader(name: string, value: string | readonly string[]) {
      res.headers[name.toLowerCase()] = value;
      return res;
    },
    send(payload: string | Uint8Array) {
      res.body = payload;
      res.headersSent = true;
      return res;
    },
  };
  return res;
}

function mockVercelRes(): {
  statusCode: number;
  headers: Record<string, string | readonly string[]>;
  chunks: Uint8Array[];
  writableEnded: boolean;
  headersSent: boolean;
  setHeader(name: string, value: string | readonly string[]): unknown;
  write(chunk: unknown): boolean;
  end(chunk?: unknown): unknown;
  once(event: string, listener: (...args: unknown[]) => void): unknown;
  text(): string;
} {
  const res = {
    statusCode: 200,
    headers: {} as Record<string, string | readonly string[]>,
    chunks: [] as Uint8Array[],
    writableEnded: false,
    headersSent: false,
    setHeader(name: string, value: string | readonly string[]) {
      res.headers[name.toLowerCase()] = value;
      return res;
    },
    write(chunk: unknown) {
      res.headersSent = true;
      const bytes =
        typeof chunk === 'string'
          ? new TextEncoder().encode(chunk)
          : chunk instanceof Uint8Array
            ? chunk
            : new TextEncoder().encode(String(chunk));
      res.chunks.push(bytes);
      return true;
    },
    end(chunk?: unknown) {
      if (chunk !== undefined) res.write(chunk);
      res.headersSent = true;
      res.writableEnded = true;
      return res;
    },
    once() {
      return res;
    },
    text() {
      const total = res.chunks.reduce((acc, c) => acc + c.byteLength, 0);
      const out = new Uint8Array(total);
      let off = 0;
      for (const c of res.chunks) {
        out.set(c, off);
        off += c.byteLength;
      }
      return new TextDecoder().decode(out);
    },
  };
  return res;
}

describe('Azure Functions v4 bounded body reading', () => {
  it('aborts a 65,536-byte stream once maxBodySize 1024 is exceeded and returns 413 without calling arrayBuffer()', async () => {
    const app = createApp({ maxBodySize: 1024 });
    app.use(async (ctx) => {
      const bytes = await ctx.bodySource.buffer();
      ctx.json({ received: bytes.byteLength });
    });

    const chunkSize = 512;
    const totalChunks = 128; // 65,536 bytes
    let chunksPulled = 0;
    const stream = new ReadableStream<Uint8Array>({
      pull(controller) {
        if (chunksPulled >= totalChunks) {
          controller.close();
          return;
        }
        chunksPulled += 1;
        controller.enqueue(new Uint8Array(chunkSize).fill(0x61));
      },
    });
    const arrayBufferSpy = vi.fn(async () => new ArrayBuffer(65_536));

    const req = {
      method: 'POST',
      url: 'https://x.azurewebsites.net/api/upload',
      headers: [['content-type', 'application/octet-stream']],
      body: stream,
      arrayBuffer: arrayBufferSpy,
    } as AzureHttpRequestLike;

    const handler = createAzureHandler(app, { maxBodySize: 1024 });
    const res = await handler(req);

    expect(res.status).toBe(413);
    expect(arrayBufferSpy).not.toHaveBeenCalled();
    expect(chunksPulled * chunkSize).toBeLessThan(65_536);
    expect(chunksPulled).toBeLessThanOrEqual(4);
  });
});

describe('Google Cloud Functions translation error boundary', () => {
  it('returns a structured 400 JSON response for malformed URL instead of rejecting the handler promise', async () => {
    const app = createApp();
    app.use((ctx) => ctx.json({ ok: true }));
    const handler = createGoogleHandler(app);
    const res = mockGcfRes();

    await expect(
      handler({ method: 'GET', path: 'not-a-valid-path', headers: {} } as GcfHttpRequest, res),
    ).resolves.toBeUndefined();

    expect(res.statusCode).toBe(400);
    expect(String(res.headers['content-type'])).toContain('application/json');
    const body = typeof res.body === 'string' ? res.body : new TextDecoder().decode(res.body);
    expect(JSON.parse(body)).toMatchObject({
      status: 400,
      code: 'SERVERLESS_INVALID_EVENT',
    });
  });

  it('returns a structured 400 JSON response for disallowed control characters in headers', async () => {
    const app = createApp();
    app.use((ctx) => ctx.json({ ok: true }));
    const handler = createGoogleHandler(app);
    const res = mockGcfRes();

    await expect(
      handler(
        { method: 'GET', path: '/ok', headers: { 'x-bad': 'val\r\ninjected' } } as GcfHttpRequest,
        res,
      ),
    ).resolves.toBeUndefined();

    expect(res.statusCode).toBe(400);
    expect(String(res.headers['content-type'])).toContain('application/json');
    const body = typeof res.body === 'string' ? res.body : new TextDecoder().decode(res.body);
    expect(JSON.parse(body)).toMatchObject({
      status: 400,
      code: 'SERVERLESS_INVALID_EVENT',
    });
  });
});

describe('Vercel Node-mode and Azure Functions v4 platform peer IP isolation', () => {
  it('resolves distinct ctx.ip values for two clients on Vercel Node-mode from socket.remoteAddress', async () => {
    const app = createApp({ proxy: 1 });
    app.use((ctx) => {
      ctx.json({ ip: ctx.ip });
    });
    const handler = createVercelHandler(app);

    const reqA = {
      method: 'GET',
      url: '/whoami',
      headers: { host: 'app.vercel.app', 'x-forwarded-for': '198.51.100.99' },
      socket: { remoteAddress: '203.0.113.10' },
    };
    const reqB = {
      method: 'GET',
      url: '/whoami',
      headers: { host: 'app.vercel.app', 'x-forwarded-for': '198.51.100.99' },
      socket: { remoteAddress: '203.0.113.11' },
    };

    const resA = mockVercelRes();
    const resB = mockVercelRes();
    await handler(reqA, resA);
    await handler(reqB, resB);

    expect(JSON.parse(resA.text())).toEqual({ ip: '203.0.113.10' });
    expect(JSON.parse(resB.text())).toEqual({ ip: '203.0.113.11' });
  });

  it('resolves distinct ctx.ip values for two clients on Azure Functions v4 from platform peer metadata', async () => {
    const app = createApp({ proxy: 1 });
    app.use((ctx) => {
      ctx.json({ ip: ctx.ip });
    });
    const handler = createAzureHandler(app);

    const resSocketA = await handler({
      method: 'GET',
      url: 'https://x.azurewebsites.net/api/whoami',
      headers: [['x-forwarded-for', '198.51.100.99']],
      socket: { remoteAddress: '203.0.113.10' },
      async arrayBuffer() {
        return new ArrayBuffer(0);
      },
    } as AzureHttpRequestLike);

    const resSocketB = await handler({
      method: 'GET',
      url: 'https://x.azurewebsites.net/api/whoami',
      headers: [['x-forwarded-for', '198.51.100.99']],
      socket: { remoteAddress: '203.0.113.11' },
      async arrayBuffer() {
        return new ArrayBuffer(0);
      },
    } as AzureHttpRequestLike);

    expect(JSON.parse(String(resSocketA.body))).toEqual({ ip: '203.0.113.10' });
    expect(JSON.parse(String(resSocketB.body))).toEqual({ ip: '203.0.113.11' });

    const resHeaderA = await handler({
      method: 'GET',
      url: 'https://x.azurewebsites.net/api/whoami',
      headers: [
        ['x-azure-clientip', '203.0.113.10'],
        ['x-forwarded-for', '198.51.100.99'],
      ],
      async arrayBuffer() {
        return new ArrayBuffer(0);
      },
    });
    const resHeaderB = await handler({
      method: 'GET',
      url: 'https://x.azurewebsites.net/api/whoami',
      headers: [
        ['x-azure-clientip', '203.0.113.11'],
        ['x-forwarded-for', '198.51.100.99'],
      ],
      async arrayBuffer() {
        return new ArrayBuffer(0);
      },
    });

    expect(JSON.parse(String(resHeaderA.body))).toEqual({ ip: '203.0.113.10' });
    expect(JSON.parse(String(resHeaderB.body))).toEqual({ ip: '203.0.113.11' });
  });
});
