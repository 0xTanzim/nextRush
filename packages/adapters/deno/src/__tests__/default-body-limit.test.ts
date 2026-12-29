import { createApp } from '@nextrush/core';
import { DEFAULT_BODY_LIMIT } from '@nextrush/runtime/core';
import { afterEach, describe, expect, it } from 'vitest';
import { createHandler, serve } from '../adapter';

const ONE_MIB = 1_048_576;

function makeStreamingRequest(totalBytes: number, includeContentLength: boolean): Request {
  const chunkSize = 64 * 1024;
  let sent = 0;
  const body = new ReadableStream<Uint8Array>({
    pull(controller) {
      if (sent >= totalBytes) {
        controller.close();
        return;
      }
      const next = Math.min(chunkSize, totalBytes - sent);
      controller.enqueue(new Uint8Array(next).fill(0x61));
      sent += next;
    },
  });
  const headers: Record<string, string> = { 'content-type': 'application/octet-stream' };
  if (includeContentLength) {
    headers['content-length'] = String(totalBytes);
  }
  return new Request('http://localhost/upload', {
    method: 'POST',
    headers,
    body,
    duplex: 'half',
  } as RequestInit);
}

describe('Deno adapter default stream-bounded 1 MiB body limit', () => {
  const originalDeno = (globalThis as unknown as { Deno?: unknown }).Deno;

  afterEach(() => {
    if (originalDeno === undefined) {
      delete (globalThis as unknown as { Deno?: unknown }).Deno;
    } else {
      (globalThis as unknown as { Deno?: unknown }).Deno = originalDeno;
    }
  });

  it('serve(app) with omitted maxBodySize enforces default 1 MiB stream-bounded limit and never passes maxRequestBodySize to Deno.serve', async () => {
    let capturedInit: Record<string, unknown> | undefined;
    (globalThis as unknown as { Deno: { serve: (init: Record<string, unknown>) => unknown } }).Deno = {
      serve(init: Record<string, unknown>) {
        capturedInit = init;
        return {
          addr: { hostname: '127.0.0.1', port: 8080 },
          finished: Promise.resolve(),
          shutdown: () => Promise.resolve(),
        };
      },
    };

    const app = createApp();
    app.use(async (ctx) => {
      const buf = await ctx.bodySource.buffer(DEFAULT_BODY_LIMIT * 2);
      ctx.json({ received: buf.byteLength });
    });

    const instance = await serve(app, { port: 0, gracefulShutdown: false });
    try {
      expect(capturedInit).toBeDefined();
      expect(Object.hasOwn(capturedInit!, 'maxRequestBodySize')).toBe(false);

      const handler = capturedInit!.handler as (req: Request) => Promise<Response>;

      const okRes = await handler(makeStreamingRequest(ONE_MIB, false));
      expect(okRes.status).toBe(200);
      expect(await okRes.json()).toEqual({ received: ONE_MIB });

      const overChunked = await handler(makeStreamingRequest(ONE_MIB + 1, false));
      expect(overChunked.status).toBe(413);

      const overWithCl = await handler(makeStreamingRequest(ONE_MIB + 1, true));
      expect(overWithCl.status).toBe(413);
    } finally {
      await instance.close();
    }
  });

  it('createHandler(app) with omitted maxBodySize enforces default 1 MiB stream-bounded limit', async () => {
    const app = createApp();
    app.use(async (ctx) => {
      const buf = await ctx.bodySource.buffer(DEFAULT_BODY_LIMIT * 2);
      ctx.json({ received: buf.byteLength });
    });

    const handler = createHandler(app, { timeout: 0 });

    const okRes = await handler(makeStreamingRequest(ONE_MIB, false));
    expect(okRes.status).toBe(200);
    expect(await okRes.json()).toEqual({ received: ONE_MIB });

    const overRes = await handler(makeStreamingRequest(ONE_MIB + 1, false));
    expect(overRes.status).toBe(413);
  });

  it('serve(app, { maxBodySize }) enforces explicit limit and rejects invalid values', async () => {
    let capturedInit: Record<string, unknown> | undefined;
    (globalThis as unknown as { Deno: { serve: (init: Record<string, unknown>) => unknown } }).Deno = {
      serve(init: Record<string, unknown>) {
        capturedInit = init;
        return {
          addr: { hostname: '127.0.0.1', port: 8080 },
          finished: Promise.resolve(),
          shutdown: () => Promise.resolve(),
        };
      },
    };

    const app = createApp();
    app.use(async (ctx) => {
      const buf = await ctx.bodySource.buffer(10_000);
      ctx.json({ received: buf.byteLength });
    });

    for (const bad of [0, -1, Number.NaN, 1.5]) {
      await expect(serve(app, { port: 0, maxBodySize: bad })).rejects.toMatchObject({
        code: 'INVALID_MAX_BODY_SIZE',
      });
    }

    const instance = await serve(app, { port: 0, maxBodySize: 1024, gracefulShutdown: false });
    try {
      expect(Object.hasOwn(capturedInit!, 'maxRequestBodySize')).toBe(false);
      const handler = capturedInit!.handler as (req: Request) => Promise<Response>;

      const okRes = await handler(makeStreamingRequest(1024, false));
      expect(okRes.status).toBe(200);
      expect(await okRes.json()).toEqual({ received: 1024 });

      const overRes = await handler(makeStreamingRequest(1025, false));
      expect(overRes.status).toBe(413);
    } finally {
      await instance.close();
    }
  });
});
