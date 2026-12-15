import { createApp } from '@nextrush/core';
import { describe, expect, it } from 'vitest';
import { createCloudflareHandler, createFetchHandler } from '../adapter';

describe('edge adapter — F-03 Cloudflare env', () => {
  it('threads env onto ctx.env for the Cloudflare handler', async () => {
    interface Env {
      MY_SECRET: string;
    }
    const app = createApp();
    app.use(async (ctx) => {
      const env = ctx.env as Env | undefined;
      ctx.json({ secret: env?.MY_SECRET ?? null });
    });

    const mod = createCloudflareHandler<Env>(app);
    const res = await mod.fetch(
      new Request('http://localhost/'),
      { MY_SECRET: 'shhh' },
      { waitUntil: () => undefined }
    );
    expect(await res.json()).toEqual({ secret: 'shhh' });
  });
});

describe('edge adapter — F-14 lifecycle', () => {
  it('marks the app running after the first request boots it', async () => {
    const app = createApp();
    app.use(async (ctx) => ctx.json({ ok: true }));
    expect(app.isRunning).toBe(false);

    const handler = createFetchHandler(app);
    await handler(new Request('http://localhost/'));
    expect(app.isRunning).toBe(true);
  });
});
