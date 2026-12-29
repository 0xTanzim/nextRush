import net from 'node:net';
import { createApp } from '@nextrush/core';
import { createRouter } from '@nextrush/router';
import { BodyTooLargeError } from '@nextrush/runtime/core';
import { describe, expect, it } from 'vitest';
import { createHandler, serve } from '../adapter';
import { createBunContext } from '../context';

const HAS_BUN = typeof (globalThis as { Bun?: { serve?: unknown } }).Bun?.serve === 'function';

function readJsonFast(limit: number) {
  return async (ctx: {
    _readTextFastWithin?: <T>(
      limit: number,
      transform: (text: string) => T | PromiseLike<T>,
      onReadError: (err: unknown) => never
    ) => Promise<T> | undefined;
    bodySource: { json: <T>() => Promise<T> };
    body: unknown;
  }, next: () => Promise<void>) => {
    const fast = ctx._readTextFastWithin?.(
      limit,
      (text) => JSON.parse(text),
      (err) => {
        throw err;
      }
    );
    ctx.body = fast !== undefined ? await fast : await ctx.bodySource.json();
    return next();
  };
}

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

describe('Bun adapter transport-trusted Content-Length boundary', () => {
  it('keeps exported createHandler fail-closed on synthetic spoofed Content-Length streams', async () => {
    const router = createRouter();
    router.post('/users', readJsonFast(1024), (ctx) => ctx.json({ user: ctx.body }));
    const app = createApp({ router });
    app.setErrorHandler((err, ctx) => {
      ctx.status = (err as { status?: number }).status ?? 500;
      ctx.json({ code: (err as { code?: string }).code ?? 'ERR' });
    });
    await app.ready();
    const handler = createHandler(app);

    let pulls = 0;
    let cancelled = false;
    const chunk = new Uint8Array(16 * 1024).fill(0x61);
    let sent = 0;
    const req = new Request('http://localhost/users', {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        'content-length': '10',
      },
      body: new ReadableStream<Uint8Array>({
        pull(controller) {
          pulls += 1;
          if (sent >= 256 * 1024) {
            controller.close();
            return;
          }
          controller.enqueue(chunk);
          sent += chunk.byteLength;
        },
        cancel() {
          cancelled = true;
        },
      }),
      duplex: 'half',
    } as RequestInit);

    const res = await handler(req);
    expect(res.status).toBe(413);
    expect(cancelled).toBe(true);
    expect(pulls).toBeLessThanOrEqual(2);
  });

  it('defaults createBunContext to untrusted Content-Length when omitted', async () => {
    const chunk = new Uint8Array(16 * 1024).fill(0x61);
    let sent = 0;
    let cancelled = false;
    const req = new Request('http://localhost/users', {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'content-length': '10' },
      body: new ReadableStream<Uint8Array>({
        pull(controller) {
          if (sent >= 256 * 1024) {
            controller.close();
            return;
          }
          controller.enqueue(chunk);
          sent += chunk.byteLength;
        },
        cancel() {
          cancelled = true;
        },
      }),
      duplex: 'half',
    } as RequestInit);
    const ctx = createBunContext(req);
    await expect(
      ctx._readTextFastWithin(
        1024,
        (t) => t,
        (err) => {
          throw err;
        }
      )
    ).rejects.toBeInstanceOf(BodyTooLargeError);
    expect(cancelled).toBe(true);
  });

  if (!HAS_BUN) {
    it('skips request.body getter in serve() fetch and native routes while locking pre-middleware Content-Length', async () => {
    const originalBun = (globalThis as Record<string, unknown>).Bun;
    let capturedFetch: ((req: Request) => Response | Promise<Response>) | undefined;
    let capturedRoutes: Record<string, Record<string, (req: Request) => Response | Promise<Response>>> | undefined;
    (globalThis as Record<string, unknown>).Bun = {
      serve: (opts: {
        fetch: (req: Request) => Response | Promise<Response>;
        routes?: Record<string, Record<string, (req: Request) => Response | Promise<Response>>>;
      }) => {
        capturedFetch = opts.fetch;
        capturedRoutes = opts.routes;
        return { port: 8080, hostname: '127.0.0.1', stop: () => Promise.resolve(), reload: () => undefined };
      },
    };
    try {
      const router = createRouter();
      router.post('/users', readJsonFast(50), (ctx) => ctx.json({ body: ctx.body }));
      router.post('/mutate', (ctx, next) => {
        (ctx.raw as { req: Request }).req.headers.set('content-length', '5');
        return next();
      }, readJsonFast(50), (ctx) => ctx.json({ body: ctx.body }));

      const app = createApp({ router });
      app.setErrorHandler((err, ctx) => {
        ctx.status = (err as { status?: number }).status ?? 500;
        ctx.json({ code: (err as { code?: string }).code ?? 'ERR' });
      });
      const instance = await serve(app, { port: 0, host: '127.0.0.1' });

      const makeReq = (path: string, body: string) => {
        const req = new Request(`http://127.0.0.1:8080${path}`, {
          method: 'POST',
          headers: {
            'content-type': 'application/json',
            'content-length': String(Buffer.byteLength(body)),
          },
          body,
        });
        let bodyAccessed = false;
        Object.defineProperty(req, 'body', {
          configurable: true,
          get() {
            bodyAccessed = true;
            throw new Error('serve() must not materialize request.body for trusted Content-Length');
          },
        });
        return { req, wasBodyAccessed: () => bodyAccessed };
      };

      const okPayload = JSON.stringify({ name: 'Ada' });
      const fetchCase = makeReq('/users', okPayload);
      const fetchRes = await capturedFetch!(fetchCase.req);
      expect(fetchRes.status).toBe(200);
      expect(fetchCase.wasBodyAccessed()).toBe(false);

      const routeHandler = capturedRoutes?.['/users']?.POST;
      if (routeHandler !== undefined) {
        const routeCase = makeReq('/users', okPayload);
        const routeRes = await routeHandler(routeCase.req);
        expect(routeRes.status).toBe(200);
        expect(routeCase.wasBodyAccessed()).toBe(false);
      }

      const oversized = JSON.stringify({ name: 'x'.repeat(80) });
      const mutateRes = await capturedFetch!(
        new Request('http://127.0.0.1:8080/mutate', {
          method: 'POST',
          headers: {
            'content-type': 'application/json',
            'content-length': String(Buffer.byteLength(oversized)),
          },
          body: oversized,
        })
      );
      expect(mutateRes.status).toBe(413);

      await instance.close();
    } finally {
      if (originalBun === undefined) delete (globalThis as Record<string, unknown>).Bun;
      else (globalThis as Record<string, unknown>).Bun = originalBun;
    }
    });
  }

  if (HAS_BUN) {
    it('enforces framing on live Bun.serve loopback across normal, spoofed CL, oversized chunked, CL+TE, and dup CL', async () => {
      const router = createRouter();
      router.post('/users', readJsonFast(512), (ctx) => ctx.json({ user: ctx.body }));
      router.post('/mutate', (ctx, next) => {
        (ctx.raw as { req: Request }).req.headers.set('content-length', '5');
        return next();
      }, readJsonFast(50), (ctx) => ctx.json({ user: ctx.body }));
      const app = createApp({ router });
      app.setErrorHandler((err, ctx) => {
        ctx.status = (err as { status?: number }).status ?? 500;
        ctx.json({ code: (err as { code?: string }).code ?? 'ERR' });
      });

      const server = await serve(app, {
        port: 0,
        host: '127.0.0.1',
        maxRequestBodySize: 1024,
      });
      try {
        const ok = JSON.stringify({ name: 'Ada' });
        const okResp = await sendRawHttp(
          server.port,
          `POST /users HTTP/1.1\r\nHost: 127.0.0.1\r\nContent-Type: application/json\r\nContent-Length: ${Buffer.byteLength(ok)}\r\nConnection: close\r\n\r\n${ok}`
        );
        expect(okResp).toContain('HTTP/1.1 200 OK');
        expect(okResp).toContain('"name":"Ada"');

        const spoof = await sendRawHttp(
          server.port,
          `POST /users HTTP/1.1\r\nHost: 127.0.0.1\r\nContent-Type: application/json\r\nContent-Length: ${Buffer.byteLength(ok)}\r\nConnection: close\r\n\r\n${ok}${'x'.repeat(2048)}`
        );
        expect(spoof).toContain('HTTP/1.1 200 OK');
        expect(spoof).toContain('"name":"Ada"');

        const mutateBody = JSON.stringify({ name: 'x'.repeat(80) });
        const mutateResp = await sendRawHttp(
          server.port,
          `POST /mutate HTTP/1.1\r\nHost: 127.0.0.1\r\nContent-Type: application/json\r\nContent-Length: ${Buffer.byteLength(mutateBody)}\r\nConnection: close\r\n\r\n${mutateBody}`
        );
        expect(mutateResp).toContain('HTTP/1.1 413');

        const big = 'a'.repeat(2048);
        const chunked = await sendRawHttp(
          server.port,
          `POST /users HTTP/1.1\r\nHost: 127.0.0.1\r\nContent-Type: application/json\r\nTransfer-Encoding: chunked\r\nConnection: close\r\n\r\n${(2048).toString(16)}\r\n${big}\r\n0\r\n\r\n`
        );
        expect(chunked).toContain('HTTP/1.1 413');

        const clTe = await sendRawHttp(
          server.port,
          `POST /users HTTP/1.1\r\nHost: 127.0.0.1\r\nContent-Type: application/json\r\nContent-Length: 5\r\nTransfer-Encoding: chunked\r\nConnection: close\r\n\r\n5\r\nhello\r\n0\r\n\r\n`
        );
        expect(clTe).toContain('HTTP/1.1 400');

        const dupCl = await sendRawHttp(
          server.port,
          `POST /users HTTP/1.1\r\nHost: 127.0.0.1\r\nContent-Type: application/json\r\nContent-Length: 5\r\nContent-Length: 20\r\nConnection: close\r\n\r\n${'a'.repeat(20)}`
        );
        expect(dupCl).toContain('HTTP/1.1 400');
      } finally {
        await server.close();
      }
    });
  }

  it('rejects _readTextFastWithin with BodyConsumedError when ctx.raw.req was already consumed on a deferred wire context', async () => {
    const req = new Request('http://localhost/users', {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        'content-length': '14',
      },
      body: JSON.stringify({ name: 'Ada' }),
    });
    const ctx = createBunContext(req, '', false, undefined, undefined, 1024, 'POST', '/users', true, true);
    expect(await ctx.raw.req.text()).toBe('{"name":"Ada"}');

    const fast = ctx._readTextFastWithin(
      1024,
      (text) => JSON.parse(text),
      (err) => {
        throw err;
      }
    );
    await expect(fast).rejects.toMatchObject({ name: 'BodyConsumedError' });
  });
});
