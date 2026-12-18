import { createApp } from '@nextrush/core';
import { ServerStartError } from '@nextrush/runtime';
import { describe, expect, it } from 'vitest';
import { createHandler, serve } from '../adapter';

const info = { remoteAddr: { hostname: '127.0.0.1', port: 1234 } };

describe('deno adapter — runtime guarding and ergonomics', () => {
  it('throws ServerStartError with ERR_RUNTIME_NOT_DETECTED when serve() is called in non-Deno runtime', async () => {
    const originalDeno = (globalThis as unknown as { Deno?: unknown }).Deno;
    try {
      delete (globalThis as unknown as { Deno?: unknown }).Deno;

      const app = createApp();
      await expect(serve(app, { port: 0 })).rejects.toThrow(ServerStartError);

      try {
        await serve(app, { port: 0 });
      } catch (err: unknown) {
        expect(err).toBeInstanceOf(ServerStartError);
        const serverError = err as ServerStartError;
        expect(serverError.code).toBe('ERR_RUNTIME_NOT_DETECTED');
        expect(serverError.message).toContain('Deno runtime not detected');
      }
    } finally {
      if (originalDeno !== undefined) {
        (globalThis as unknown as { Deno?: unknown }).Deno = originalDeno;
      }
    }
  });

  it('functions without a second info argument', async () => {
    const app = createApp();
    app.use(async (ctx) => {
      ctx.json({ ok: true });
    });
    const handler = createHandler(app, { timeout: 0 });

    const res = await handler(new Request('http://localhost/'));
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body).toEqual({ ok: true });
  });

  it('rejects invalid maxBodySize values in createHandler()', () => {
    const app = createApp();
    for (const bad of [Number.NaN, 0, -1, Number.POSITIVE_INFINITY, 1.5]) {
      expect(() => createHandler(app, { maxBodySize: bad })).toThrowError(
        expect.objectContaining({ code: 'INVALID_MAX_BODY_SIZE' })
      );
    }
  });
});
