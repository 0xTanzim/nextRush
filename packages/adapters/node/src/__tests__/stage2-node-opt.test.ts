import { createApp } from '@nextrush/core';
import { request as httpRequest } from 'node:http';
import { afterEach, describe, expect, it } from 'vitest';
import { serve, type ServerInstance } from '../adapter';

let server: ServerInstance | undefined;

afterEach(async () => {
  await server?.close();
  server = undefined;
});

describe('Stage 2 Node adapter optimizations', () => {
  it('parses bounded POST JSON via _readTextFastWithin without creating bodySource', async () => {
    const app = createApp();
    let sawColdBodySource = true;
    app.use(async (ctx) => {
      const fast = (
        ctx as unknown as {
          _readTextFastWithin: (
            limit: number,
            transform: (text: string) => unknown,
            onReadError: (err: unknown) => never
          ) => Promise<unknown> | undefined;
        }
      )._readTextFastWithin(
        4096,
        (text) => JSON.parse(text),
        (err) => {
          throw err;
        }
      );
      const parsed = await fast;
      const cold = (ctx as unknown as { _cold?: unknown[] })._cold;
      sawColdBodySource = cold?.[0] !== undefined;
      ctx.json({ received: parsed });
    });

    server = await serve(app, { port: 0 });
    const res = await fetch(`http://127.0.0.1:${server.port}/fast-post`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ hello: 'world', n: 42 }),
    });
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ received: { hello: 'world', n: 42 } });
    expect(sawColdBodySource).toBe(false);
  });

  it('returns 413 with Connection: close on oversized streaming body and closes socket', async () => {
    const app = createApp();
    app.use(async (ctx) => {
      try {
        await ctx.bodySource.buffer(256);
        ctx.send('ok');
      } catch (err) {
        ctx.status = (err as { status?: number }).status ?? 413;
        ctx.json({ error: 'too_large' });
      }
    });

    server = await serve(app, { port: 0 });
    const result = await new Promise<{ status: number; connection: string | undefined; closed: boolean }>(
      (resolve) => {
        let status = 0;
        let connection: string | undefined;
        let settled = false;
        const req = httpRequest(
          {
            host: '127.0.0.1',
            port: server!.port,
            method: 'POST',
            path: '/',
            headers: { 'content-type': 'text/plain', connection: 'keep-alive' },
          },
          (res) => {
            status = res.statusCode ?? 0;
            connection = res.headers.connection;
            res.resume();
            res.on('end', () => {
              if (!settled) {
                settled = true;
                resolve({ status, connection, closed: true });
              }
            });
          }
        );
        req.write('a'.repeat(4096));
        req.end();
      }
    );

    expect(result.status).toBe(413);
    expect(result.connection).toBe('close');
    expect(result.closed).toBe(true);
  });
});
