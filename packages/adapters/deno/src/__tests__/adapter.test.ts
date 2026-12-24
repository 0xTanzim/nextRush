import { createApp } from '@nextrush/core';
import { DeadlineScheduler, ServerStartError } from '@nextrush/runtime';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createHandler, serve } from '../adapter';

const info = { remoteAddr: { hostname: '127.0.0.1', port: 1234 } };

afterEach(() => {
  vi.useRealTimers();
});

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

  it('clears the load-shedder timer when Deno.serve fails during startup', async () => {
    vi.useFakeTimers();
    const originalDeno = (globalThis as unknown as { Deno?: unknown }).Deno;
    (globalThis as unknown as { Deno: { serve: () => never } }).Deno = {
      serve() {
        throw new Error('bind failed');
      },
    };

    try {
      const app = createApp();
      await expect(serve(app, { loadShedding: true })).rejects.toThrow('bind failed');
      expect(vi.getTimerCount()).toBe(0);
    } finally {
      if (originalDeno === undefined) {
        delete (globalThis as unknown as { Deno?: unknown }).Deno;
      } else {
        (globalThis as unknown as { Deno?: unknown }).Deno = originalDeno;
      }
    }
  });

  it('disposes the web runner deadline scheduler when the Deno server closes', async () => {
    const disposeSpy = vi.spyOn(DeadlineScheduler.prototype, 'dispose');
    const originalDeno = (globalThis as unknown as { Deno?: unknown }).Deno;
    (globalThis as unknown as { Deno: { serve: () => unknown } }).Deno = {
      serve() {
        return {
          addr: { hostname: '127.0.0.1', port: 8000 },
          finished: Promise.resolve(),
          shutdown: () => Promise.resolve(),
        };
      },
    };

    try {
      const app = createApp();
      const instance = await serve(app, { port: 8000, timeout: 1000, gracefulShutdown: false });
      await instance.close();
      expect(disposeSpy).toHaveBeenCalledTimes(1);
    } finally {
      disposeSpy.mockRestore();
      if (originalDeno === undefined) {
        delete (globalThis as unknown as { Deno?: unknown }).Deno;
      } else {
        (globalThis as unknown as { Deno?: unknown }).Deno = originalDeno;
      }
    }
  });
});
