import { createApp } from '@nextrush/core';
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
      sawColdBodySource = (ctx as unknown as { _bodySource?: unknown })._bodySource !== undefined;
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

});
