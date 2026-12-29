import { createApp } from '@nextrush/core';
import { createRouter } from '@nextrush/router';
import { DeadlineScheduler } from '@nextrush/runtime/core';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createHandler, serve, type ServerInstance } from '../adapter';

let instance: ServerInstance | undefined;
let rawServer: ReturnType<typeof createServer> | undefined;

afterEach(async () => {
  vi.restoreAllMocks();
  await instance?.close();
  instance = undefined;
  if (rawServer !== undefined) {
    await new Promise<void>((resolve) => rawServer?.close(() => resolve()));
    rawServer = undefined;
  }
});

describe('Node adapter direct DeadlineScheduler registration without microtask deferral', () => {
  it('registers async handler deadlines directly on DeadlineScheduler without deferMicrotasks turn spinning', async () => {
    const app = createApp();
    let registeredBeforeFirstAwait = false;
    const registerSpy = vi.spyOn(DeadlineScheduler.prototype, 'tryRegisterArg');

    app.use(async (ctx) => {
      ctx.json({ ok: true });
      await Promise.resolve();
      registeredBeforeFirstAwait = registerSpy.mock.calls.length > 0;
    });

    const handler = createHandler(app, { timeout: 1_000 });
    rawServer = createServer(handler);
    await new Promise<void>((resolve) => rawServer!.listen(0, '127.0.0.1', () => resolve()));
    const { port } = rawServer.address() as AddressInfo;

    const res = await fetch(`http://127.0.0.1:${String(port)}/`);
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ ok: true });
    expect(registeredBeforeFirstAwait).toBe(true);
    handler.dispose();
  });

  it('settles concurrent fast async POST /items with 200 and stalled async POST /slow with 504 and cooperative abort', async () => {
    const router = createRouter();
    let slowAborted = false;

    router.post('/items', async (ctx) => {
      const text = await ctx.bodySource.text();
      ctx.json({ echoed: text });
    });
    router.post('/slow', async (ctx) => {
      ctx.signal.addEventListener('abort', () => {
        slowAborted = true;
      });
      await new Promise((resolve) => setTimeout(resolve, 250));
      ctx.json({ late: true });
    });

    const app = createApp({ router });
    instance = await serve(app, { port: 0, host: '127.0.0.1', timeout: 50 });
    const base = `http://127.0.0.1:${String(instance.port)}`;

    const [fastRes, slowRes] = await Promise.all([
      fetch(`${base}/items`, {
        method: 'POST',
        headers: { 'content-type': 'text/plain' },
        body: 'fast-payload',
      }),
      fetch(`${base}/slow`, {
        method: 'POST',
        headers: { 'content-type': 'text/plain' },
        body: 'slow-payload',
      }),
    ]);

    expect(fastRes.status).toBe(200);
    expect(await fastRes.json()).toEqual({ echoed: 'fast-payload' });

    expect(slowRes.status).toBe(504);
    expect(await slowRes.json()).toMatchObject({
      schema: 'nextrush.error.v1',
      status: 504,
      message: 'Gateway Timeout',
    });
    expect(slowAborted).toBe(true);
  });
});
