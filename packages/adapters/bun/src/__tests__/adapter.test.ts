import { createApp } from '@nextrush/core';
import { ServerStartError } from '@nextrush/runtime/server';
import { describe, expect, it } from 'vitest';
import { createHandler, serve } from '../adapter';

function fakeBunServer(): ReturnType<typeof import('bun').serve> {
  return { requestIP: () => ({ address: '127.0.0.1' }) } as unknown as ReturnType<
    typeof import('bun').serve
  >;
}

type NativeRouteMap = ReturnType<typeof import('../adapter').buildBunNativeRoutes>;
type NativeRouteHandler = (req: Request, srv?: unknown) => Response | Promise<Response>;

function getNativeRoute(
  table: NativeRouteMap,
  path: string,
  method: string
): NativeRouteHandler | undefined {
  const entry = table?.[path];
  if (entry === undefined || typeof entry === 'function') return undefined;
  return entry[method] as NativeRouteHandler | undefined;
}

function getNativeMethods(table: NativeRouteMap, path: string): string[] {
  const entry = table?.[path];
  if (entry === undefined || typeof entry === 'function') return [];
  return Object.keys(entry);
}

async function loweredTable(app: ReturnType<typeof createApp>, timeout?: number): Promise<NativeRouteMap> {
  const { buildBunNativeRoutes } = await import('../adapter');
  await app.ready();
  return buildBunNativeRoutes(app, app.compile(), timeout === undefined ? {} : { timeout }, app.logger);
}

describe('bun adapter — F-02 header preservation', () => {
  it('keeps ctx.set() headers on an empty (no body method) response', async () => {
    const app = createApp();
    app.use(async (ctx) => {
      ctx.set('X-Custom', 'kept');
      ctx.status = 204;
    });
    const handler = createHandler(app, { timeout: 0 });

    const res = await handler(new Request('http://localhost/'), fakeBunServer());
    expect(res.status).toBe(204);
    expect(res.headers.get('X-Custom')).toBe('kept');
  });

  it('keeps ctx.set() headers on the default 404 response', async () => {
    const app = createApp();
    app.use(async (ctx) => {
      ctx.set('X-Trace', 'abc');
      ctx.status = 404;
    });
    const handler = createHandler(app, { timeout: 0 });

    const res = await handler(new Request('http://localhost/missing'), fakeBunServer());
    expect(res.status).toBe(404);
    expect(res.headers.get('X-Trace')).toBe('abc');
  });
});

describe('bun adapter — F-07/F-08 timeout', () => {
  it('createHandler honors timeout and returns 504', async () => {
    const app = createApp();
    app.use(
      async () =>
        new Promise<void>(() => {
        })
    );
    const handler = createHandler(app, { timeout: 20 });

    const res = await handler(new Request('http://localhost/'), fakeBunServer());
    expect(res.status).toBe(504);
    expect(await res.json()).toEqual({
      schema: 'nextrush.error.v1',
      error: 'HttpError',
      code: 'GATEWAY_TIMEOUT',
      message: 'Gateway Timeout',
      status: 504,
    });
  });

  it('aborts ctx.signal on timeout so the handler can stop', async () => {
    const app = createApp();
    let aborted = false;
    app.use(
      (ctx) =>
        new Promise<void>((resolve) => {
          ctx.signal.addEventListener('abort', () => {
            aborted = true;
            resolve();
          });
        })
    );
    const handler = createHandler(app, { timeout: 20 });

    const res = await handler(new Request('http://localhost/'), fakeBunServer());
    expect(res.status).toBe(504);
    await new Promise((r) => setTimeout(r, 5));
    expect(aborted).toBe(true);
  });
});

describe('bun adapter — single-argument handler dispatch & runtime guarding', () => {
  it('allows handler(request) execution without requiring a second dummy server argument', async () => {
    const app = createApp();
    app.use(async (ctx) => {
      ctx.json({ ok: true });
    });
    const handler = createHandler(app);

    const res = await handler(new Request('http://localhost/ping'));
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ ok: true });
  });

  it('throws ServerStartError with code ERR_RUNTIME_NOT_DETECTED when serve() is called outside Bun', async () => {
    const app = createApp();

    await expect(serve(app, { port: 8080 })).rejects.toThrow(ServerStartError);

    try {
      await serve(app, { port: 8080 });
    } catch (err: unknown) {
      expect(err).toBeInstanceOf(ServerStartError);
      const serverErr = err as ServerStartError;
      expect(serverErr.code).toBe('ERR_RUNTIME_NOT_DETECTED');
      expect(serverErr.message).toContain('[@nextrush/adapter-bun] Bun runtime not detected');
      expect(serverErr.message).toContain('@nextrush/adapter-node');
    }
  });
});

describe('bun adapter — lowered native routes settlement (real-world cases)', () => {
  it('sync Uint8Array return is sent as bytes, async number return as text', async () => {
    const { createRouter } = await import('@nextrush/router');
    const app = createApp({ router: createRouter() });
    app.get('/bin', (() => new Uint8Array([65, 66])) as never);
    app.get('/num', (async () => 42) as never);

    const table = await loweredTable(app);
    const binGet = getNativeRoute(table, '/bin', 'GET');
    expect(binGet).toBeTypeOf('function');
    const binRes = await binGet!(new Request('http://localhost/bin'), fakeBunServer());
    expect(new Uint8Array(await binRes.arrayBuffer())).toEqual(new Uint8Array([65, 66]));

    const numGet = getNativeRoute(table, '/num', 'GET');
    const numRes = await numGet!(new Request('http://localhost/num'), fakeBunServer());
    expect(await numRes.text()).toBe('42');
  });

  it('Response return preserves headers set on ctx before returning', async () => {
    const { createRouter } = await import('@nextrush/router');
    const app = createApp({ router: createRouter() });
    app.get('/resp', ((ctx: import('@nextrush/types').Context) => {
      ctx.set('x-from-ctx', 'yes');
      return new Response('hi', { headers: { 'x-from-response': 'r' } });
    }) as never);

    const table = await loweredTable(app);
    const res = await getNativeRoute(table, '/resp', 'GET')!(new Request('http://localhost/resp'), fakeBunServer());
    expect(res.headers.get('x-from-ctx')).toBe('yes');
    expect(res.headers.get('x-from-response')).toBe('r');
    expect(await res.text()).toBe('hi');
  });

  it('preserves native lowering when explicit timeout is configured and enforces the deadline', async () => {
    const { createRouter } = await import('@nextrush/router');
    const app = createApp({ router: createRouter() });
    app.get('/slow', (async () => {
      await new Promise((r) => setTimeout(r, 80));
      return { ok: true };
    }) as never);

    const { buildBunNativeRoutes } = await import('../adapter');
    await app.ready();
    const table = buildBunNativeRoutes(app, app.compile(), { timeout: 15 }, app.logger);
    try {
      const slowGet = getNativeRoute(table, '/slow', 'GET');
      expect(slowGet).toBeTypeOf('function');
      const res = await slowGet!(new Request('http://localhost/slow'), fakeBunServer());
      expect(res.status).toBe(504);
      expect(await loweredTable(app)).not.toBeUndefined();
    } finally {
      table?.dispose?.();
    }
  });

  it('preserves native routes across server.reload() when timeout is updated', async () => {
    const { createRouter } = await import('@nextrush/router');
    const app = createApp({ router: createRouter() });
    app.get('/fast', (ctx) => ctx.json({ ok: true }));
    app.get('/slow', (async () => {
      await new Promise((r) => setTimeout(r, 80));
      return { ok: true };
    }) as never);

    let initialOpts: Record<string, unknown> | undefined;
    let reloadedOpts: Record<string, unknown> | undefined;
    const prevBun = (globalThis as Record<string, unknown>).Bun;
    (globalThis as Record<string, unknown>).Bun = {
      serve(opts: Record<string, unknown>) {
        initialOpts = opts;
        return {
          port: 4321,
          hostname: '127.0.0.1',
          stop: () => Promise.resolve(),
          reload(next: Record<string, unknown>) {
            reloadedOpts = next;
          },
        };
      },
    };
    try {
      const instance = await serve(app, { port: 0, timeout: 200 });
      expect((initialOpts?.routes as Record<string, unknown> | undefined)?.['/fast']).toBeDefined();

      instance.reload({ timeout: 15 });
      const reloadedRoutes = reloadedOpts?.routes as
        | Record<string, Record<string, (req: Request, srv?: unknown) => Promise<Response>>>
        | undefined;
      expect(reloadedRoutes?.['/fast']?.GET).toBeTypeOf('function');
      expect(reloadedRoutes?.['/slow']?.GET).toBeTypeOf('function');
      const res = await reloadedRoutes!['/slow']!.GET!(new Request('http://localhost/slow'), fakeBunServer());
      expect(res.status).toBe(504);

      await instance.close();
    } finally {
      if (prevBun === undefined) {
        delete (globalThis as Record<string, unknown>).Bun;
      } else {
        (globalThis as Record<string, unknown>).Bun = prevBun;
      }
    }
  });
});

describe('bun adapter — lowered native routes eligibility & mounted paths', () => {
  it('explicit HEAD route keeps GET off the native table', async () => {
    const { createRouter } = await import('@nextrush/router');
    const app = createApp({ router: createRouter() });
    app.get('/x', () => undefined);
    app.head('/x', (_ctx, next) => next(), () => undefined);

    const table = await loweredTable(app);
    const methods = getNativeMethods(table, '/x');
    expect(methods).not.toContain('GET');
  });

  it('QUERY method and uppercase patterns are not lowered', async () => {
    const { createRouter } = await import('@nextrush/router');
    const app = createApp({ router: createRouter() });
    app.query('/search', () => undefined);
    app.get('/Mixed', () => undefined);

    const table = await loweredTable(app);
    expect(table?.['/search']).toBeUndefined();
    expect(table?.['/Mixed']).toBeUndefined();
  });
});

describe('bun adapter — lowered mounted path fidelity', () => {
  it('mounted lowered handler sees stripped path and full originalPath', async () => {
    const { createRouter } = await import('@nextrush/router');
    const child = createRouter();
    child.get('/x', (ctx) => ctx.json({ path: ctx.path, originalPath: ctx.originalPath }));
    const app = createApp({ router: createRouter() });
    app.route('/api', child);
    const { buildBunNativeRoutes } = await import('../adapter');
    await app.ready();
    const table = buildBunNativeRoutes(app, app.compile(), {}, app.logger);
    const res = await getNativeRoute(table, '/api/x', 'GET')!(new Request('http://localhost/api/x'), fakeBunServer());
    expect(await res.json()).toEqual({ path: '/x', originalPath: '/api/x' });
  });

  it('multi-stage mounted async throw restores full path before the application error handler', async () => {
    const { createRouter } = await import('@nextrush/router');
    const child = createRouter();
    child.get(
      '/items',
      async (_ctx, next) => {
        await next();
      },
      async () => {
        throw new Error('async boom');
      }
    );
    const app = createApp({ router: createRouter() });
    app.route('/api', child);
    app.setErrorHandler((_err, ctx) => {
      ctx.json({ path: ctx.path });
    });
    const { buildBunNativeRoutes } = await import('../adapter');
    await app.ready();
    const table = buildBunNativeRoutes(app, app.compile(), {}, app.logger);
    const res = await getNativeRoute(table, '/api/items', 'GET')!(new Request('http://localhost/api/items'), fakeBunServer());
    expect(await res.json()).toEqual({ path: '/api/items' });
  });

  it('reload forwards tls and reusePort options to Bun server.reload', async () => {
    const { serve } = await import('../adapter');
    const { createRouter } = await import('@nextrush/router');
    const app = createApp({ router: createRouter() });
    let reloadedWith: Record<string, unknown> | undefined;
    const prevBun = (globalThis as Record<string, unknown>).Bun;
    (globalThis as Record<string, unknown>).Bun = {
      serve: () => ({
        port: 3000,
        hostname: '127.0.0.1',
        stop: () => {},
        reload: (opts: Record<string, unknown>) => {
          reloadedWith = opts;
        },
      }),
    };
    try {
      const instance = await serve(app, { port: 0, gracefulShutdown: false });
      const tls = { cert: 'cert-pem', key: 'key-pem' };
      instance.reload({ tls, reusePort: true });
      expect(reloadedWith?.tls).toEqual(tls);
      expect(reloadedWith?.reusePort).toBe(true);
    } finally {
      if (prevBun === undefined) {
        delete (globalThis as Record<string, unknown>).Bun;
      } else {
        (globalThis as Record<string, unknown>).Bun = prevBun;
      }
    }
  });

  it('rejects invalid maxBodySize in createHandler(), buildBunNativeRoutes(), and serve()', async () => {
    const { buildBunNativeRoutes, serve } = await import('../adapter');
    const { createRouter } = await import('@nextrush/router');
    const app = createApp({ router: createRouter() });
    app.get('/ping', (ctx) => ctx.json({ ok: true }));
    await app.ready();
    const compiled = app.compile();

    for (const bad of [Number.NaN, 0, -1, Number.POSITIVE_INFINITY, 1.5]) {
      expect(() => createHandler(app, { maxBodySize: bad })).toThrow(
        expect.objectContaining({ code: 'INVALID_MAX_BODY_SIZE' })
      );
      expect(() =>
        buildBunNativeRoutes(app, compiled, { maxRequestBodySize: bad }, app.logger)
      ).toThrow(expect.objectContaining({ code: 'INVALID_MAX_BODY_SIZE' }));
      await expect(serve(app, { port: 0, maxRequestBodySize: bad })).rejects.toMatchObject({
        code: 'INVALID_MAX_BODY_SIZE',
      });
    }
  });

  it('clamps createHandler() maxBodySize to the application ceiling', async () => {
    const { createRouter } = await import('@nextrush/router');
    const app = createApp({ router: createRouter(), maxBodySize: 64 });
    app.post('/echo', async (ctx) => {
      const text = await ctx.bodySource.text();
      ctx.json({ len: text.length });
    });
    const handler = createHandler(app, { maxBodySize: 1024 });

    const oversized = await handler(
      new Request('http://localhost/echo', {
        method: 'POST',
        headers: { 'content-type': 'text/plain', 'content-length': '120' },
        body: 'a'.repeat(120),
      }),
      fakeBunServer()
    );
    expect(oversized.status).toBe(413);

    const within = await handler(
      new Request('http://localhost/echo', {
        method: 'POST',
        headers: { 'content-type': 'text/plain', 'content-length': '32' },
        body: 'b'.repeat(32),
      }),
      fakeBunServer()
    );
    expect(within.status).toBe(200);
    expect(await within.json()).toEqual({ len: 32 });
  });

  it('keeps the application ceiling in createHandler() when no adapter limit is provided', async () => {
    const { createRouter } = await import('@nextrush/router');
    const app = createApp({ router: createRouter(), maxBodySize: 64 });
    app.post('/echo', async (ctx) => {
      const text = await ctx.bodySource.text();
      ctx.json({ len: text.length });
    });
    const handler = createHandler(app);

    const res = await handler(
      new Request('http://localhost/echo', {
        method: 'POST',
        headers: { 'content-type': 'text/plain', 'content-length': '120' },
        body: 'a'.repeat(120),
      }),
      fakeBunServer()
    );
    expect(res.status).toBe(413);
  });

  it('applies reload() maxRequestBodySize to fetch and native route request contexts', async () => {
    const { createRouter } = await import('@nextrush/router');
    const app = createApp({ router: createRouter(), maxBodySize: 256 });
    app.post('/echo', async (ctx) => {
      const text = await ctx.bodySource.text();
      ctx.json({ len: text.length });
    });

    let capturedBunOptions: Record<string, unknown> | undefined;
    let reloadedWith: Record<string, unknown> | undefined;
    const prevBun = (globalThis as Record<string, unknown>).Bun;
    (globalThis as Record<string, unknown>).Bun = {
      serve(opts: Record<string, unknown>) {
        capturedBunOptions = opts;
        return {
          port: 4321,
          hostname: '127.0.0.1',
          stop() {
            return Promise.resolve();
          },
          reload(opts2: Record<string, unknown>) {
            reloadedWith = opts2;
          },
        };
      },
    };
    const post = (bytes: number) => () =>
      new Request('http://localhost/echo', {
        method: 'POST',
        headers: { 'content-type': 'text/plain', 'content-length': String(bytes) },
        body: 'c'.repeat(bytes),
      });
    try {
      const instance = await serve(app, { port: 0, maxRequestBodySize: 64 });
      const fetchFn = () => capturedBunOptions?.fetch as (req: Request) => Promise<Response>;
      const nativePost = () =>
        (capturedBunOptions?.routes as Record<string, Record<string, (req: Request) => Promise<Response>> | undefined> | undefined)?.[
          '/echo'
        ]?.POST;

      expect((await fetchFn()(post(120)())).status).toBe(413);
      expect((await nativePost()!(post(120)())).status).toBe(413);

      instance.reload({ maxRequestBodySize: 128 });
      expect(reloadedWith?.maxRequestBodySize).toBe(128);

      expect((await fetchFn()(post(120)())).status).toBe(200);
      expect((await nativePost()!(post(120)())).status).toBe(200);

      instance.reload({ port: 0 });
      expect(reloadedWith?.maxRequestBodySize).toBe(128);

      instance.reload({ maxRequestBodySize: 4096 });
      expect(reloadedWith?.maxRequestBodySize).toBe(256);
      expect((await fetchFn()(post(300)())).status).toBe(413);
      expect((await nativePost()!(post(300)())).status).toBe(413);

      await instance.close();
    } finally {
      if (prevBun === undefined) {
        delete (globalThis as Record<string, unknown>).Bun;
      } else {
        (globalThis as Record<string, unknown>).Bun = prevBun;
      }
    }
  });

  it('honors an explicitly smaller maxRequestBodySize than app.options.maxBodySize in serve() and buildBunNativeRoutes()', async () => {
    const { buildBunNativeRoutes, serve } = await import('../adapter');
    const { createRouter } = await import('@nextrush/router');
    const app = createApp({ router: createRouter(), maxBodySize: 256 });
    app.post('/echo', async (ctx) => {
      const text = await ctx.bodySource.text();
      ctx.json({ len: text.length });
    });
    await app.ready();
    const compiled = app.compile();

    const routes = buildBunNativeRoutes(app, compiled, { maxRequestBodySize: 64 }, app.logger);
    const nativePost = getNativeRoute(routes, '/echo', 'POST');
    expect(nativePost).toBeTypeOf('function');
    const nativeRes = await nativePost!(
      new Request('http://localhost/echo', {
        method: 'POST',
        headers: { 'content-type': 'text/plain', 'content-length': '120' },
        body: 'a'.repeat(120),
      })
    );
    expect(nativeRes.status).toBe(413);

    let capturedBunOptions: Record<string, unknown> | undefined;
    const prevBun = (globalThis as Record<string, unknown>).Bun;
    (globalThis as Record<string, unknown>).Bun = {
      serve(opts: Record<string, unknown>) {
        capturedBunOptions = opts;
        return {
          port: 4321,
          hostname: '127.0.0.1',
          stop() {
            return Promise.resolve();
          },
          reload() {},
        };
      },
    };
    try {
      const instance = await serve(app, { port: 0, maxRequestBodySize: 64 });
      expect(capturedBunOptions?.maxRequestBodySize).toBe(64);
      const fetchFn = capturedBunOptions?.fetch as (req: Request) => Promise<Response>;
      const res = await fetchFn(
        new Request('http://localhost/echo', {
          method: 'POST',
          headers: { 'content-type': 'text/plain', 'content-length': '120' },
          body: 'b'.repeat(120),
        })
      );
      expect(res.status).toBe(413);
      await instance.close();
    } finally {
      if (prevBun === undefined) {
        delete (globalThis as Record<string, unknown>).Bun;
      } else {
        (globalThis as Record<string, unknown>).Bun = prevBun;
      }
    }
  });

  it('keeps the explicit serve() maxRequestBodySize when reload() omits it', async () => {
    const { serve } = await import('../adapter');
    const { createRouter } = await import('@nextrush/router');
    const app = createApp({ router: createRouter(), maxBodySize: 256 });
    app.post('/echo', async (ctx) => {
      const text = await ctx.bodySource.text();
      ctx.json({ len: text.length });
    });

    let capturedBunOptions: Record<string, unknown> | undefined;
    const prevBun = (globalThis as Record<string, unknown>).Bun;
    (globalThis as Record<string, unknown>).Bun = {
      serve(opts: Record<string, unknown>) {
        capturedBunOptions = opts;
        return { port: 4321, hostname: '127.0.0.1', stop: () => Promise.resolve(), reload() {} };
      },
    };
    const post = (bytes: number) =>
      new Request('http://localhost/echo', {
        method: 'POST',
        headers: { 'content-type': 'text/plain', 'content-length': String(bytes) },
        body: 'c'.repeat(bytes),
      });
    try {
      const instance = await serve(app, { port: 0, maxRequestBodySize: 64 });
      const fetchFn = capturedBunOptions?.fetch as (req: Request) => Promise<Response>;
      expect((await fetchFn(post(120))).status).toBe(413);

      instance.reload({ port: 0 });
      expect((await fetchFn(post(120))).status).toBe(413);

      await instance.close();
    } finally {
      if (prevBun === undefined) {
        delete (globalThis as Record<string, unknown>).Bun;
      } else {
        (globalThis as Record<string, unknown>).Bun = prevBun;
      }
    }
  });

  it('keeps the app maxBodySize as the serve() default when it exceeds 1 MiB', async () => {
    const { serve } = await import('../adapter');
    const { createRouter } = await import('@nextrush/router');
    const twoMiB = 2 * 1_048_576;
    const app = createApp({ router: createRouter(), maxBodySize: 4 * 1_048_576 });
    app.post('/echo', async (ctx) => {
      const text = await ctx.bodySource.text();
      ctx.json({ len: text.length });
    });

    let capturedBunOptions: Record<string, unknown> | undefined;
    const prevBun = (globalThis as Record<string, unknown>).Bun;
    (globalThis as Record<string, unknown>).Bun = {
      serve(opts: Record<string, unknown>) {
        capturedBunOptions = opts;
        return { port: 4321, hostname: '127.0.0.1', stop: () => Promise.resolve(), reload() {} };
      },
    };
    try {
      const instance = await serve(app, { port: 0 });
      expect(capturedBunOptions?.maxRequestBodySize).toBe(4 * 1_048_576);
      const fetchFn = capturedBunOptions?.fetch as (req: Request) => Promise<Response>;
      const res = await fetchFn(
        new Request('http://localhost/echo', {
          method: 'POST',
          headers: { 'content-type': 'text/plain', 'content-length': String(twoMiB) },
          body: 'd'.repeat(twoMiB),
        })
      );
      expect(res.status).toBe(200);
      await instance.close();
    } finally {
      if (prevBun === undefined) {
        delete (globalThis as Record<string, unknown>).Bun;
      } else {
        (globalThis as Record<string, unknown>).Bun = prevBun;
      }
    }
  });
});
