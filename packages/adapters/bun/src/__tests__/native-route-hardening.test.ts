import net from 'node:net';
import { createApp } from '@nextrush/core';
import { createRouter } from '@nextrush/router';
import { buildNativeRouteTable } from '@nextrush/runtime/web';
import { describe, expect, it } from 'vitest';
import { buildBunNativeRoutes, createHandler, serve } from '../adapter';
import { createBunContext } from '../context';

const HAS_BUN = typeof (globalThis as { Bun?: { serve?: unknown } }).Bun?.serve === 'function';

function sendRawHttp(port: number, raw: string): Promise<string> {
  return new Promise((resolve, reject) => {
    const sock = net.connect(port, '127.0.0.1', () => {
      sock.write(raw);
    });
    let out = '';
    sock.setTimeout(1500, () => {
      sock.destroy();
      resolve(out);
    });
    sock.on('data', (chunk) => {
      out += chunk.toString('utf8');
    });
    sock.on('end', () => resolve(out));
    sock.on('error', reject);
  });
}

type NativeRouteTable = ReturnType<typeof buildNativeRouteTable>;

function getNativeRoute(
  table: NativeRouteTable,
  pattern: string,
  method: string
): ((req: Request, srv?: unknown) => Response | Promise<Response>) | undefined {
  const entry = table?.[pattern];
  if (entry === undefined || typeof entry === 'function') return undefined;
  return entry[method];
}

describe('Bun native lowered route hardening', () => {
  it('delegates unsafe native params through fallbackFetch so security headers, CORS, and rate limiting run', async () => {
    let rateHits = 0;
    const router = createRouter();
    router.get('/users/:id', (ctx) => ctx.json({ id: ctx.params['id'] }));

    const app = createApp({ router });
    await app.ready();

    const baseFallback = createHandler(app);
    const fallbackWithSecurity = async (
      req: Request,
      srv?: ReturnType<typeof Bun.serve>
    ): Promise<Response> => {
      rateHits += 1;
      const res = await baseFallback(req, srv);
      const headers = new Headers(res.headers);
      headers.set('x-content-type-options', 'nosniff');
      headers.set('access-control-allow-origin', '*');
      headers.set('x-ratelimit-hits', String(rateHits));
      return new Response(res.body, { status: res.status, headers });
    };

    const table = buildBunNativeRoutes(app, app.compile(), {}, app.logger, fallbackWithSecurity);
    const nativeGet = getNativeRoute(table, '/users/:id', 'GET');
    expect(nativeGet).toBeTypeOf('function');

    const unsafeReq = Object.assign(new Request('http://localhost/users/safe-url'), {
      params: { id: '..' },
    });
    const res = await nativeGet!(unsafeReq);
    expect(res.status).toBe(400);
    expect(res.headers.get('x-content-type-options')).toBe('nosniff');
    expect(res.headers.get('access-control-allow-origin')).toBe('*');
    expect(rateHits).toBe(1);
    expect(res.headers.get('x-ratelimit-hits')).toBe('1');
  });

  it('reports ctx.method === HEAD with empty body on auto-HEAD against a lowered GET route', async () => {
    const router = createRouter();
    router.get('/items', (ctx) => {
      ctx.set('x-seen-method', ctx.method);
      ctx.json({ items: [1, 2, 3] });
    });

    const app = createApp({ router });
    await app.ready();

    const table = buildBunNativeRoutes(app, app.compile(), {}, app.logger);
    const nativeGet = getNativeRoute(table, '/items', 'GET');
    expect(nativeGet).toBeTypeOf('function');

    const headRes = await nativeGet!(new Request('http://localhost/items', { method: 'HEAD' }));
    expect(headRes.status).toBe(200);
    expect(headRes.headers.get('x-seen-method')).toBe('HEAD');
    expect(await headRes.text()).toBe('');

    const getRes = await nativeGet!(new Request('http://localhost/items', { method: 'GET' }));
    expect(getRes.status).toBe(200);
    expect(getRes.headers.get('x-seen-method')).toBe('GET');
    expect(await getRes.json()).toEqual({ items: [1, 2, 3] });
  });

  it('opts WebSocket-shared paths out of the native route table via excludePaths while keeping other HTTP routes lowered', async () => {
    const router = createRouter();
    router.get('/ws', (ctx) => ctx.send('http-ws-info'));
    router.get('/items', (ctx) => ctx.json({ ok: true }));

    const app = createApp({ router });
    await app.ready();

    const fallbackFetch = createHandler(app);
    const table = buildBunNativeRoutes(
      app,
      app.compile(),
      { excludePaths: ['/ws'] },
      app.logger,
      fallbackFetch
    );

    expect(table?.['/ws']).toBeUndefined();
    expect(getNativeRoute(table, '/items', 'GET')).toBeTypeOf('function');
  });

  it('aborts a 512 KB chunked POST against a 1024 B route limit on the first oversized chunk instead of buffering 512 KB via req.text()', async () => {
    let bytesRead = 0;
    let pulls = 0;
    let cancelled = false;
    let textCalled = false;

    const router = createRouter();
    router.post('/webhook', async (ctx) => {
      const buf = await ctx.bodySource.buffer(1024);
      ctx.json({ size: buf.byteLength });
    });

    const app = createApp({ router });
    await app.ready();

    const table = buildBunNativeRoutes(
      app,
      app.compile(),
      { maxRequestBodySize: 1_048_576 },
      app.logger,
      createHandler(app, { maxBodySize: 1_048_576 }),
      undefined,
      undefined,
      true
    );
    const nativePost = getNativeRoute(table, '/webhook', 'POST');
    expect(nativePost).toBeTypeOf('function');

    const chunkSize = 16 * 1024;
    const totalBytes = 512 * 1024;
    const req = new Request('http://localhost/webhook', {
      method: 'POST',
      headers: { 'content-type': 'application/octet-stream' },
      body: new ReadableStream<Uint8Array>({
        pull(controller) {
          pulls += 1;
          if (bytesRead >= totalBytes) {
            controller.close();
            return;
          }
          const chunk = new Uint8Array(chunkSize).fill(0x61);
          bytesRead += chunk.byteLength;
          controller.enqueue(chunk);
        },
        cancel() {
          cancelled = true;
        },
      }),
      duplex: 'half',
    } as RequestInit);

    const origText = req.text.bind(req);
    req.text = () => {
      textCalled = true;
      return origText();
    };

    const res = await nativePost!(req);
    expect(res.status).toBe(413);
    expect(textCalled).toBe(false);
    expect(cancelled).toBe(true);
    expect(bytesRead).toBeLessThanOrEqual(65_536);
    expect(pulls).toBeLessThanOrEqual(2);
  });

  it('freezes compiled slots in O(R) inside buildNativeRouteTable() for N=1000 routes', async () => {
    const router = createRouter();
    for (let i = 0; i < 1000; i++) {
      const idx = i;
      router.get(`/r/${String(idx)}`, (ctx) => ctx.json({ i: idx }));
    }
    const app = createApp({ router });
    await app.ready();
    const compiled = app.compile();

    const makeOpts = () => ({
      makeContext: (req: Request, _srv: unknown, method?: import('@nextrush/types').HttpMethod, path?: string) =>
        createBunContext(req, '', false, undefined, undefined, undefined, method, path, false),
      onError: async () => new Response('err', { status: 500 }),
      timeout: 0,
    });

    buildNativeRouteTable(compiled, makeOpts());

    const samples: number[] = [];
    let table: NativeRouteTable;
    for (let run = 0; run < 5; run++) {
      const t0 = performance.now();
      table = buildNativeRouteTable(compiled, makeOpts());
      samples.push(performance.now() - t0);
    }
    samples.sort((a, b) => a - b);
    const medianMs = samples[Math.floor(samples.length / 2)]!;

    expect(table).toBeDefined();
    expect(Object.isFrozen(table)).toBe(true);
    expect(Object.isFrozen(compiled.slotsById)).toBe(true);
    expect(medianMs).toBeLessThan(15);
  });

  if (HAS_BUN) {
    it('live Bun.serve: preserves security headers on unsafe params, truthful auto-HEAD, WS upgrade opt-out, and chunked 512 KB -> 413', async () => {
      let rateHits = 0;
      const router = createRouter();
      router.use((ctx, next) => {
        ctx.set('x-content-type-options', 'nosniff');
        ctx.set('access-control-allow-origin', '*');
        rateHits += 1;
        ctx.set('x-ratelimit-hits', String(rateHits));
        return next();
      });
      router.get('/users/:id', (ctx) => ctx.json({ id: ctx.params['id'] }));
      router.get('/items', (ctx) => {
        ctx.set('x-seen-method', ctx.method);
        ctx.json({ items: ['a', 'b'] });
      });
      router.get('/ws', (ctx) => ctx.send('http-only'));
      router.post('/webhook', async (ctx) => {
        const buf = await ctx.bodySource.buffer(1024);
        ctx.json({ received: buf.byteLength });
      });

      const app = createApp({ router });
      await app.ready();
      const compiled = app.compile();
      expect(compiled.hasGlobalFallback).toBe(false);
      const lowered = buildBunNativeRoutes(
        app,
        compiled,
        { maxRequestBodySize: 1_048_576, excludePaths: ['/ws'] },
        app.logger,
        createHandler(app)
      );
      expect(getNativeRoute(lowered, '/users/:id', 'GET')).toBeTypeOf('function');
      expect(getNativeRoute(lowered, '/items', 'GET')).toBeTypeOf('function');
      expect(lowered?.['/ws']).toBeUndefined();

      const server = await serve(app, {
        port: 0,
        host: '127.0.0.1',
        maxRequestBodySize: 1_048_576,
        excludePaths: ['/ws'],
      });

      try {
        const unsafeDotDotRaw = await sendRawHttp(
          server.port,
          `GET /users/%2e%2e HTTP/1.1\r\nHost: 127.0.0.1\r\nConnection: close\r\n\r\n`
        );
        expect(unsafeDotDotRaw).toContain('HTTP/1.1 400');
        expect(unsafeDotDotRaw).not.toContain('HTTP/1.1 404');
        expect(unsafeDotDotRaw).not.toContain('HTTP/1.1 200');

        const safeUserRes = await fetch(`http://127.0.0.1:${String(server.port)}/users/alice`);
        expect(safeUserRes.status).toBe(200);
        expect(safeUserRes.headers.get('x-content-type-options')).toBe('nosniff');
        expect(safeUserRes.headers.get('access-control-allow-origin')).toBe('*');
        expect(rateHits).toBe(1);

        const headRes = await fetch(`http://127.0.0.1:${String(server.port)}/items`, {
          method: 'HEAD',
        });
        expect(headRes.status).toBe(200);
        expect(headRes.headers.get('x-seen-method')).toBe('HEAD');
        expect(await headRes.text()).toBe('');

        const chunkPayload = 'a'.repeat(16 * 1024);
        const chunkHex = (16 * 1024).toString(16);
        let chunkedBody = '';
        for (let i = 0; i < 32; i++) {
          chunkedBody += `${chunkHex}\r\n${chunkPayload}\r\n`;
        }
        chunkedBody += '0\r\n\r\n';
        const webhookRaw = await sendRawHttp(
          server.port,
          `POST /webhook HTTP/1.1\r\nHost: 127.0.0.1\r\nContent-Type: application/octet-stream\r\nTransfer-Encoding: chunked\r\nConnection: close\r\n\r\n${chunkedBody}`
        );
        expect(webhookRaw).toContain('HTTP/1.1 413');
      } finally {
        await server.close();
      }
    });

    it('live Bun.serve: WebSocket upgrade on excluded HTTP path upgrades cleanly to 101', async () => {
      const router = createRouter();
      router.get('/ws', (ctx) => ctx.send('http-ws'));
      router.get('/items', (ctx) => ctx.json({ ok: true }));
      const app = createApp({ router });
      await app.ready();

      const fallback = createHandler(app);
      const routes = buildBunNativeRoutes(
        app,
        app.compile(),
        { excludePaths: ['/ws'] },
        app.logger,
        fallback
      );
      expect(routes?.['/ws']).toBeUndefined();

      const bunServer = Bun.serve({
        port: 0,
        hostname: '127.0.0.1',
        routes: routes as Record<string, Record<string, (req: Request, srv: unknown) => Response | Promise<Response>>>,
        fetch(req, srv) {
          if (new URL(req.url).pathname === '/ws' && req.headers.get('upgrade')?.toLowerCase() === 'websocket') {
            if (srv.upgrade(req)) return undefined as unknown as Response;
          }
          return fallback(req, srv);
        },
        websocket: {
          message(ws, msg) {
            ws.send(`echo:${String(msg)}`);
          },
        },
      });

      try {
        const itemsRes = await fetch(`http://127.0.0.1:${String(bunServer.port)}/items`);
        expect(itemsRes.status).toBe(200);

        const httpWsRes = await fetch(`http://127.0.0.1:${String(bunServer.port)}/ws`);
        expect(httpWsRes.status).toBe(200);
        expect(await httpWsRes.text()).toBe('http-ws');

        const echoed = await new Promise<string>((resolve, reject) => {
          const ws = new WebSocket(`ws://127.0.0.1:${String(bunServer.port)}/ws`);
          const timer = setTimeout(() => {
            ws.close();
            reject(new Error('WebSocket upgrade timed out'));
          }, 2000);
          ws.onopen = () => ws.send('ping');
          ws.onmessage = (ev) => {
            clearTimeout(timer);
            ws.close();
            resolve(String(ev.data));
          };
          ws.onerror = () => {
            clearTimeout(timer);
            reject(new Error('WebSocket connection error'));
          };
        });
        expect(echoed).toBe('echo:ping');
      } finally {
        await bunServer.stop(true);
      }
    });
  }
});
