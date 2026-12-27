import { createApp } from '@nextrush/core';
import { request as httpRequest } from 'node:http';
import { afterEach, describe, expect, it } from 'vitest';
import { createHandler, serve, type ServerInstance } from '../adapter';

let instance: ServerInstance | undefined;

afterEach(async () => {
  await instance?.close();
  instance = undefined;
});

function get(port: number, path = '/'): Promise<{ status: number; body: string }> {
  return new Promise((resolve, reject) => {
    const req = httpRequest({ host: '127.0.0.1', port, path, method: 'GET' }, (res) => {
      const chunks: Buffer[] = [];
      res.on('data', (c: Buffer) => chunks.push(c));
      res.on('end', () => resolve({ status: res.statusCode ?? 0, body: Buffer.concat(chunks).toString('utf8') }));
    });
    req.on('error', reject);
    req.end();
  });
}

describe('diagnostic timeout-arm control', () => {
  it('with the race disabled, a handler slower than `timeout` still succeeds instead of getting a 504', async () => {
    const app = createApp();
    app.use(async (ctx) => {
      await new Promise((resolve) => setTimeout(resolve, 40));
      ctx.json({ slowButSuccessful: true });
    });
    const handler = createHandler(app, { timeout: 20 }, { disableHandlerTimeoutRace: true });

    const { createServer } = await import('node:http');
    const server = createServer(handler);
    server.timeout = 0;
    await new Promise<void>((resolve) => server.listen(0, resolve));
    const port = (server.address() as { port: number }).port;

    try {
      const res = await get(port);
      expect(res.status).toBe(200);
      expect(JSON.parse(res.body)).toEqual({ slowButSuccessful: true });
    } finally {
      await new Promise<void>((resolve) => server.close(() => resolve()));
    }
  });

  it('serve() with timeout: 0 disables both the handler race and the socket timeout together (existing fast path, unaffected)', async () => {
    const app = createApp();
    app.use((ctx) => ctx.json({ ok: true }));
    instance = await serve(app, { port: 0, timeout: 0 });

    const res = await get(instance.port);
    expect(res.status).toBe(200);
    expect((instance.server as { timeout: number }).timeout).toBe(0);
  });
});
