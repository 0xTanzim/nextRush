import { createApp } from '@nextrush/core';
import { DeadlineScheduler } from '@nextrush/runtime';
import { IncomingMessage, request as httpRequest, ServerResponse } from 'node:http';
import { Socket } from 'node:net';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createHandler, SOCKET_GUARD_HEADROOM_MS, serve, type ServerInstance } from '../adapter';
import { NodeContext } from '../context';

let instance: ServerInstance | undefined;

afterEach(async () => {
  vi.restoreAllMocks();
  await instance?.close();
  instance = undefined;
});

function get(port: number, path = '/'): Promise<{ status: number; contentType?: string; body: string }> {
  return new Promise((resolve, reject) => {
    const req = httpRequest({ host: '127.0.0.1', port, path, method: 'GET' }, (res) => {
      const chunks: Buffer[] = [];
      res.on('data', (c: Buffer) => chunks.push(c));
      res.on('end', () => {
        resolve({
          status: res.statusCode ?? 0,
          contentType: res.headers['content-type'],
          body: Buffer.concat(chunks).toString('utf8'),
        });
      });
    });
    req.on('error', reject);
    req.end();
  });
}

describe('F-04: Node handler-level timeout races the handler and returns 504', () => {
  it('a slow handler that never settles returns 504 with uniform Content-Type', async () => {
    const app = createApp();
    app.use(async (ctx) => {
      await new Promise<void>(() => undefined);
      ctx.json({ unreachable: true });
    });
    instance = await serve(app, { port: 0, timeout: 20 });

    const res = await get(instance.port);
    expect(res.status).toBe(504);
    expect(res.contentType).toBe('application/json');
    expect(JSON.parse(res.body)).toMatchObject({ schema: 'nextrush.error.v1', message: 'Gateway Timeout', status: 504 });
  });

  it('cancels the still-running handler via ctx.signal', async () => {
    const app = createApp();
    let signalFired = false;
    app.use(async (ctx) => {
      const signal = ctx.signal;
      await new Promise<void>((resolve) => {
        signal.addEventListener('abort', () => {
          signalFired = true;
          resolve();
        });
      });
    });
    instance = await serve(app, { port: 0, timeout: 20 });

    await get(instance.port);
    await new Promise((r) => setTimeout(r, 20));
    expect(signalFired).toBe(true);
  });

  it('a late handler rejection after the timeout already responded is swallowed, not an unhandled rejection', async () => {
    const app = createApp();
    app.use(async (ctx) => {
      const signal = ctx.signal;
      await new Promise<void>((resolve) => {
        signal.addEventListener('abort', () => resolve(), { once: true });
      });
      throw new Error('cleanup failed after abort');
    });
    instance = await serve(app, { port: 0, timeout: 20 });

    const res = await get(instance.port);
    expect(res.status).toBe(504);
    await new Promise((r) => setTimeout(r, 20));
  });

  it('does not clobber a response the handler already committed before the timeout fired', async () => {
    const app = createApp();
    app.use(async (ctx) => {
      ctx.json({ committed: true });
      await new Promise<void>(() => undefined);
    });
    instance = await serve(app, { port: 0, timeout: 20 });

    const res = await get(instance.port);
    expect(res.status).toBe(200);
    expect(JSON.parse(res.body)).toEqual({ committed: true });
  });

  it('timeout: 0 disables the handler-level race (pre-F-04 behavior)', async () => {
    const app = createApp();
    app.use((ctx) => {
      ctx.json({ ok: true });
    });
    instance = await serve(app, { port: 0, timeout: 0 });

    const res = await get(instance.port);
    expect(res.status).toBe(200);
    expect(JSON.parse(res.body)).toEqual({ ok: true });
  });

  it('a fast handler is unaffected by a configured timeout', async () => {
    const app = createApp();
    app.use((ctx) => {
      ctx.json({ fast: true });
    });
    instance = await serve(app, { port: 0, timeout: 5000 });

    const res = await get(instance.port);
    expect(res.status).toBe(200);
    expect(JSON.parse(res.body)).toEqual({ fast: true });
  });
});

describe('F-04: server.timeout remains an independent slow-client guard', () => {
  it('serve() configures server.timeout from the same timeout option, strictly later than the handler race', async () => {
    const app = createApp();
    app.use((ctx) => {
      ctx.json({ ok: true });
    });
    instance = await serve(app, { port: 0, timeout: 1234 });

    expect((instance.server as { timeout: number }).timeout).toBeGreaterThan(1234);
    expect((instance.server as { timeout: number }).timeout).toBe(1234 + SOCKET_GUARD_HEADROOM_MS);
  });
});

describe('F-04: createHandler finalize paths (implicit 404 / handler error) stay correct after the timeout refactor', () => {
  it('an implicit 404 (no route matched, no explicit response) finalizes correctly', async () => {
    const app = createApp();
    app.use((ctx) => {
      ctx.status = 404;
    });
    instance = await serve(app, { port: 0, timeout: 5000 });

    const res = await get(instance.port);
    expect(res.status).toBe(404);
    expect(res.contentType).toBe('application/json');
    expect(JSON.parse(res.body)).toMatchObject({ schema: 'nextrush.error.v1', message: 'Not Found', status: 404 });
  });

  it('an implicit non-404 empty response finalizes with the set status and no body', async () => {
    const app = createApp();
    app.use((ctx) => {
      ctx.status = 204;
    });
    instance = await serve(app, { port: 0, timeout: 5000 });

    const res = await get(instance.port);
    expect(res.status).toBe(204);
    expect(res.body).toBe('');
  });

  it('F-09: an unhandled-completion non-404 response always carries a Content-Type', async () => {
    const app = createApp();
    app.use((ctx) => {
      ctx.status = 200;
    });
    instance = await serve(app, { port: 0, timeout: 5000 });

    const res = await get(instance.port);
    expect(res.status).toBe(200);
    expect(res.contentType).toBeDefined();
  });

  it('a synchronously-thrown handler error finalizes as a 500 with no leak', async () => {
    const app = createApp();
    app.use(() => {
      throw new Error('secret-leak-xyz');
    });
    instance = await serve(app, { port: 0, timeout: 5000 });

    const res = await get(instance.port);
    expect(res.status).toBe(500);
    expect(res.contentType).toBe('application/json');
    expect(res.body).not.toContain('secret-leak-xyz');
  });

  it('a rejected handler promise finalizes as a 500 with no leak (async error path)', async () => {
    const app = createApp();
    app.use(async () => {
      await Promise.resolve();
      throw new Error('secret-leak-async');
    });
    instance = await serve(app, { port: 0, timeout: 5000 });

    const res = await get(instance.port);
    expect(res.status).toBe(500);
    expect(res.body).not.toContain('secret-leak-async');
  });
});

describe('Phase 0c-3 — Flag-packed Node async settlement adversarial matrix', () => {
  it('never writes 504 or throws ERR_HTTP_HEADERS_SENT when timeout fires mid-stream after headersSent === true', async () => {
    const app = createApp();
    let streamError: unknown;
    let releaseSecondChunk!: () => void;
    const secondChunkGate = new Promise<void>((resolve) => {
      releaseSecondChunk = resolve;
    });
    let capturedArg: unknown;
    let capturedCallback: ((arg: unknown) => void) | undefined;
    const regSpy = vi
      .spyOn(DeadlineScheduler.prototype, 'registerArg')
      .mockImplementation((_delayMs, callback, arg) => {
        capturedCallback = callback as (arg: unknown) => void;
        capturedArg = arg;
        return 1;
      });

    app.use(async (ctx) => {
      try {
        await ctx.stream(async (writer) => {
          await writer.write(new TextEncoder().encode('chunk-1\n'));
          await secondChunkGate;
          await writer.write(new TextEncoder().encode('chunk-2\n'));
        });
      } catch (err) {
        streamError = err;
      }
    });

    try {
      instance = await serve(app, { port: 0, timeout: 5000 });
      const res = await new Promise<{ status: number; body: string }>((resolve, reject) => {
        const req = httpRequest(
          { host: '127.0.0.1', port: instance!.port, path: '/', method: 'GET' },
          (incoming) => {
            const chunks: Buffer[] = [];
            let triggered = false;
            incoming.on('data', (c: Buffer) => {
              chunks.push(c);
              if (!triggered && Buffer.concat(chunks).toString('utf8').includes('chunk-1\n')) {
                triggered = true;
                capturedCallback?.(capturedArg);
                releaseSecondChunk();
              }
            });
            incoming.on('end', () => {
              resolve({
                status: incoming.statusCode ?? 0,
                body: Buffer.concat(chunks).toString('utf8'),
              });
            });
          }
        );
        req.on('error', reject);
        req.end();
      });

      expect(res.status).toBe(200);
      expect(res.body).toBe('chunk-1\nchunk-2\n');
      expect(res.body).not.toContain('Gateway Timeout');
      expect(capturedCallback).toBeDefined();
      if (streamError !== undefined) {
        expect((streamError as { code?: string }).code).not.toBe('ERR_HTTP_HEADERS_SENT');
      }
    } finally {
      regSpy.mockRestore();
      releaseSecondChunk();
    }
  });

  it('answers 500 once for unhandled async POST rejection, cancels deadline, and leaves ctx.raw unmaterialized', async () => {
    const app = createApp({
      fetch: {
        onError: () => new Response('unused', { status: 500 }),
      },
    });
    let rawReads = 0;
    const capturedContexts: NodeContext[] = [];
    const unhandled: unknown[] = [];
    const onUnhandled = (e: unknown): void => {
      unhandled.push(e);
    };
    process.on('unhandledRejection', onUnhandled);

    app.use(async (ctx) => {
      const nctx = ctx as NodeContext;
      capturedContexts.push(nctx);
      Object.defineProperty(nctx, 'raw', {
        configurable: true,
        get() {
          rawReads++;
          return {};
        },
      });
      await new Promise((r) => setTimeout(r, 5));
      throw new Error('async-post-failure');
    });
    await app.ready();

    const cancelSpy = vi.spyOn(DeadlineScheduler.prototype, 'cancelId');
    try {
      const listener = createHandler(app, { timeout: 60 });
      const socket = new Socket();
      const req = new IncomingMessage(socket);
      req.method = 'POST';
      req.url = '/submit';
      const res = new ServerResponse(req);
      let status = 0;
      let ended = 0;
      let payload = '';
      res.writeHead = ((s: number) => {
        status = s;
        return res;
      }) as typeof res.writeHead;
      res.end = ((chunk?: unknown) => {
        ended++;
        if (chunk !== undefined) payload += typeof chunk === 'string' ? chunk : Buffer.from(chunk as Uint8Array).toString('utf8');
        return res;
      }) as typeof res.end;

      listener(req, res);
      await new Promise((r) => setTimeout(r, 90));

      expect(status).toBe(500);
      expect(ended).toBe(1);
      expect(JSON.parse(payload)).toMatchObject({ schema: 'nextrush.error.v1', message: 'Internal Server Error', status: 500 });
      expect(rawReads).toBe(0);
      expect(unhandled).toHaveLength(0);
      expect(cancelSpy).toHaveBeenCalledTimes(1);
      expect(capturedContexts).toHaveLength(1);
    } finally {
      cancelSpy.mockRestore();
      process.off('unhandledRejection', onUnhandled);
    }
  });

  it('deferred post-commit step latch does not trigger duplicate write or unanswered fallback and keeps timeout: 0 timerless', async () => {
    const app = createApp();
    app.use(async (ctx) => {
      ctx.json({ preCommitted: true });
      await new Promise((r) => setTimeout(r, 2));
    });
    await app.ready();

    const spy = vi.spyOn(globalThis, 'setTimeout');
    try {
      const listenerTimed = createHandler(app, { timeout: 25 });
      const socket1 = new Socket();
      const req1 = new IncomingMessage(socket1);
      req1.method = 'GET';
      req1.url = '/deferred';
      const res1 = new ServerResponse(req1);
      let writes1 = 0;
      res1.end = (() => {
        writes1++;
        return res1;
      }) as typeof res1.end;

      listenerTimed(req1, res1);
      await new Promise((r) => setTimeout(r, 60));
      expect(writes1).toBe(1);

      const appZero = createApp();
      appZero.use(async (ctx) => {
        await new Promise((r) => setTimeout(r, 5));
        ctx.json({ zeroTimeout: true });
      });
      await appZero.ready();
      const listenerZero = createHandler(appZero, { timeout: 0 });
      const socket2 = new Socket();
      const req2 = new IncomingMessage(socket2);
      req2.method = 'GET';
      req2.url = '/zero';
      const res2 = new ServerResponse(req2);
      let status2 = 0;
      res2.writeHead = ((s: number) => {
        status2 = s;
        return res2;
      }) as typeof res2.writeHead;
      res2.end = (() => res2) as typeof res2.end;

      const regSpy = vi.spyOn(DeadlineScheduler.prototype, 'registerArg');
      try {
        listenerZero(req2, res2);
        await new Promise((r) => setTimeout(r, 20));
        expect(status2).toBe(200);
        expect(regSpy).not.toHaveBeenCalled();
      } finally {
        regSpy.mockRestore();
        listenerZero.dispose();
        listenerTimed.dispose();
      }
    } finally {
      spy.mockRestore();
    }
  });

  it('enforces single-settle-per-ctx isolation preventing late resolve/reject or double flush', async () => {
    const app = createApp();
    let rejectOuter!: (err: unknown) => void;
    app.use(async (ctx) => {
      await new Promise<void>((_res, rej) => {
        rejectOuter = rej;
      });
      ctx.json({ never: true });
    });
    await app.ready();

    const listener = createHandler(app, { timeout: 15 });
    const socket = new Socket();
    const req = new IncomingMessage(socket);
    req.method = 'GET';
    req.url = '/race';
    const res = new ServerResponse(req);
    let endCount = 0;
    let statusCode = 0;
    res.writeHead = ((s: number) => {
      statusCode = s;
      return res;
    }) as typeof res.writeHead;
    res.end = (() => {
      endCount++;
      return res;
    }) as typeof res.end;

    listener(req, res);
    await new Promise((r) => setTimeout(r, 40));
    expect(statusCode).toBe(504);
    expect(endCount).toBe(1);

    rejectOuter(new Error('late-rejection-after-504'));
    await new Promise((r) => setTimeout(r, 20));
    expect(endCount).toBe(1);
    expect(statusCode).toBe(504);
  });
});
