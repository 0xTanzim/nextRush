import { createApp } from '@nextrush/core';
import { createRouter } from '@nextrush/router';
import { request as httpRequest } from 'node:http';
import { afterEach, describe, expect, it } from 'vitest';
import { createHandler, serve, type ServerInstance } from '../adapter';

let activeServer: ServerInstance | undefined;
const openHandles: (() => void)[] = [];

afterEach(async () => {
  for (const close of openHandles.splice(0)) close();
  await activeServer?.close();
  activeServer = undefined;
});

interface WireResult {
  status: number;
  body: string;
  connection: string | undefined;
}

function post(
  port: number,
  body: string | string[],
  headers: Record<string, string>
): Promise<WireResult> {
  return new Promise((resolve, reject) => {
    const req = httpRequest(
      { host: '127.0.0.1', port, method: 'POST', path: '/', headers },
      (res) => {
        let text = '';
        res.setEncoding('utf8');
        res.on('data', (chunk: string) => {
          text += chunk;
        });
        res.on('end', () => {
          resolve({
            status: res.statusCode ?? 0,
            body: text,
            connection: res.headers.connection,
          });
        });
      }
    );
    req.on('error', reject);
    for (const chunk of Array.isArray(body) ? body : [body]) req.write(chunk);
    req.end();
  });
}

function declared(length: number): Record<string, string> {
  return { 'content-type': 'text/plain', 'content-length': String(length) };
}

const CHUNKED: Record<string, string> = { 'content-type': 'text/plain' };

describe('maxBodySize caps every body read, not only Expect: 100-continue', () => {
  it('rejects a declared Content-Length above a low maxBodySize with 413', async () => {
    const app = createApp({ router: createRouter() });
    app.post('/', async (ctx) => {
      await ctx.bodySource.text();
      ctx.json({ ok: true });
    });
    activeServer = await serve(app, { port: 0, maxBodySize: 16 });

    const result = await post(activeServer.port, 'x'.repeat(200_000), declared(200_000));

    expect(result.status).toBe(413);
    expect(result.body).toContain('too large');
  });

  it('permits a declared body just under a raised maxBodySize', async () => {
    const app = createApp({ router: createRouter() });
    app.post('/', (ctx) => {
      ctx.json({ bytes: (ctx as unknown as { bodyLength?: number }).bodyLength ?? -1 });
    });
    activeServer = await serve(app, { port: 0, maxBodySize: 4 * 1024 * 1024 });

    const body = 'y'.repeat(2 * 1024 * 1024);
    const result = await post(activeServer.port, body, declared(body.length));

    expect(result.status).toBe(200);
    expect(result.body).toContain(String(body.length));
  });

  it('permits a two-byte body under a small maxBodySize', async () => {
    const app = createApp({ router: createRouter() });
    app.post('/', (ctx) => {
      ctx.send('ok');
    });
    activeServer = await serve(app, { port: 0, maxBodySize: 1024 });

    const result = await post(activeServer.port, 'hi', declared(2));

    expect(result.status).toBe(200);
    expect(result.body).toBe('ok');
  });

  it('rejects a chunked body with no Content-Length above maxBodySize with 413', async () => {
    const app = createApp({ router: createRouter() });
    app.post('/', async (ctx) => {
      await ctx.bodySource.buffer();
      ctx.send('accepted');
    });
    activeServer = await serve(app, { port: 0, maxBodySize: 64 });

    const result = await post(activeServer.port, ['z'.repeat(32), 'z'.repeat(32), 'z'.repeat(32)], CHUNKED);

    expect(result.status).toBe(413);
    expect(result.body).toContain('too large');
  });

  it('rejects an undeclared body split across many small writes above maxBodySize', async () => {
    const app = createApp({ router: createRouter() });
    app.post('/', async (ctx) => {
      await ctx.bodySource.text();
      ctx.send('accepted');
    });
    activeServer = await serve(app, { port: 0, maxBodySize: 64 });

    const writes = Array.from({ length: 64 }, () => 'q'.repeat(16));
    const result = await post(activeServer.port, writes, CHUNKED);

    expect(result.status).toBe(413);
  });

  it('keeps the default 1 MiB cap when maxBodySize is omitted', async () => {
    const app = createApp({ router: createRouter() });
    app.post('/', async (ctx) => {
      await ctx.bodySource.text();
      ctx.send('accepted');
    });
    activeServer = await serve(app, { port: 0 });

    const over = 'w'.repeat((1024 * 1024) + 1);
    const result = await post(activeServer.port, over, declared(over.length));

    expect(result.status).toBe(413);
  });

  it('rejects an over-limit ctx.bodySource.stream() read instead of streaming the whole body', async () => {
    const app = createApp({ router: createRouter() });
    app.post('/', async (ctx) => {
      const stream = ctx.bodySource.stream() as unknown as AsyncIterable<Uint8Array>;
      let total = 0;
      try {
        for await (const chunk of stream) total += chunk.byteLength;
      } catch {
        ctx.status = 413;
        ctx.send('too large');
        return;
      }
      ctx.send(String(total));
    });
    activeServer = await serve(app, { port: 0, maxBodySize: 64 });

    const result = await post(activeServer.port, 'v'.repeat(4_096), declared(4_096));

    expect(result.status).toBe(413);
    expect(result.body).toBe('too large');
  });

  it('bounds the default handler path without serve() at 1 MiB', async () => {
    const app = createApp({ router: createRouter() });
    app.post('/', async (ctx) => {
      await ctx.bodySource.text();
      ctx.send('accepted');
    });
    await app.ready();
    const handler = createHandler(app);
    const server = (await import('node:http')).createServer(handler);
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    openHandles.push(() => server.close());
    const address = server.address();
    if (address === null || typeof address === 'string') throw new Error('no port');

    const result = await post(address.port, 'u'.repeat((1024 * 1024) + 8), declared((1024 * 1024) + 8));

    expect(result.status).toBe(413);
  });

  it('rejects invalid maxBodySize options in serve() and createHandler()', async () => {
    const app = createApp({ router: createRouter() });
    await expect(serve(app, { port: 0, maxBodySize: Number.NaN })).rejects.toMatchObject({
      code: 'INVALID_MAX_BODY_SIZE',
    });
    await expect(serve(app, { port: 0, maxBodySize: 0 })).rejects.toMatchObject({
      code: 'INVALID_MAX_BODY_SIZE',
    });
    await expect(serve(app, { port: 0, maxBodySize: -1 })).rejects.toMatchObject({
      code: 'INVALID_MAX_BODY_SIZE',
    });
    expect(() => createHandler(app, { maxBodySize: Number.NaN })).toThrow(
      expect.objectContaining({ code: 'INVALID_MAX_BODY_SIZE' })
    );
    expect(() => createHandler(app, { maxBodySize: Number.POSITIVE_INFINITY })).toThrow(
      expect.objectContaining({ code: 'INVALID_MAX_BODY_SIZE' })
    );
  });
});
