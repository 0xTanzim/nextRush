import { createApp, type Application } from '@nextrush/core';
import { Server } from 'node:net';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { serve, type ServerInstance } from '../adapter';

let instance: ServerInstance | undefined;

afterEach(async () => {
  if (instance) {
    await instance.close();
    instance = undefined;
  }
  vi.restoreAllMocks();
});

describe('serve() — TCP accept-queue backlog', () => {
  it('passes an explicit backlog greater than Node’s 511 default to server.listen()', async () => {
    const listenSpy = vi.spyOn(Server.prototype, 'listen');

    const app = createApp();
    instance = await serve(app, { port: 0 });

    expect(listenSpy).toHaveBeenCalledTimes(1);
    const args = listenSpy.mock.calls[0];
    expect(args).toBeDefined();
    const backlogArg = args?.[2];
    expect(typeof backlogArg).toBe('number');
    expect(backlogArg as number).toBeGreaterThan(511);
  });

  it('serves requests identically regardless of the configured backlog', async () => {
    const app = createApp();
    app.use((ctx) => {
      ctx.json({ ok: true });
    });

    instance = await serve(app, { port: 0 });
    const { port } = instance;

    const res = await fetch(`http://localhost:${port}/`);
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ ok: true });
  });
});
