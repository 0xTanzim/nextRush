import { createApp, NextRushError } from '@nextrush/core';
import { createRouter } from '@nextrush/router';
import { DeadlineScheduler } from '@nextrush/runtime';
import { request as httpRequest } from 'node:http';
import { connect as netConnect } from 'node:net';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { serve, type ServerInstance } from '../adapter';
import { NodeContext } from '../context';

let instance: ServerInstance | undefined;

afterEach(async () => {
  vi.restoreAllMocks();
  await instance?.close();
  instance = undefined;
});

function httpGet(
  port: number,
  path: string
): Promise<{ status: number; headers: Record<string, string | string[] | undefined>; body: string }> {
  return new Promise((resolve, reject) => {
    const req = httpRequest({ host: '127.0.0.1', port, path, method: 'GET' }, (res) => {
      const chunks: Buffer[] = [];
      res.on('data', (chunk: Buffer) => chunks.push(chunk));
      res.on('end', () => {
        resolve({
          status: res.statusCode ?? 0,
          headers: res.headers,
          body: Buffer.concat(chunks).toString('utf8'),
        });
      });
    });
    req.on('error', reject);
    req.end();
  });
}

describe('Node runner-managed error settlement and armed-deadline contract', () => {
  it('formats ctx.throw(404) and NextRushError(422) without collapsing to 500 or materializing ctx.raw', async () => {
    const rawGetterSpy = vi.spyOn(NodeContext.prototype, 'raw', 'get');
    const router = createRouter();
    router.get('/missing', (ctx) => {
      ctx.throw(404, 'not here');
    });
    router.get('/validation', () => {
      throw new NextRushError('validation failed', { status: 422, code: 'E_VAL', expose: true });
    });
    router.get('/healthy', (ctx) => {
      ctx.json({ ok: true });
    });

    const app = createApp({ router });
    instance = await serve(app, { port: 0, timeout: 500 });

    const r404 = await httpGet(instance.port, '/missing');
    expect(r404.status).toBe(404);
    expect(JSON.parse(r404.body)).toMatchObject({ status: 404, message: 'not here' });

    const r422 = await httpGet(instance.port, '/validation');
    expect(r422.status).toBe(422);
    expect(JSON.parse(r422.body)).toMatchObject({
      status: 422,
      code: 'E_VAL',
      message: 'validation failed',
    });

    const r200 = await httpGet(instance.port, '/healthy');
    expect(r200.status).toBe(200);
    expect(JSON.parse(r200.body)).toEqual({ ok: true });

    expect(rawGetterSpy).not.toHaveBeenCalled();
  });

  it('invokes synchronous and asynchronous setErrorHandler custom formatters cleanly', async () => {
    const syncApp = createApp({ router: createRouter() });
    syncApp.setErrorHandler((err, ctx) => {
      ctx.set('x-custom-error', 'sync');
      ctx.json({ formatted: err.message, mode: 'sync' }, 418);
    });
    syncApp.get('/fail', () => {
      throw new Error('sync formatter error');
    });
    instance = await serve(syncApp, { port: 0, timeout: 500 });

    const syncRes = await httpGet(instance.port, '/fail');
    expect(syncRes.status).toBe(418);
    expect(syncRes.headers['x-custom-error']).toBe('sync');
    expect(JSON.parse(syncRes.body)).toEqual({ formatted: 'sync formatter error', mode: 'sync' });
    await instance.close();
    instance = undefined;

    const asyncApp = createApp({ router: createRouter() });
    asyncApp.setErrorHandler(async (err, ctx) => {
      await new Promise((resolve) => setTimeout(resolve, 10));
      ctx.set('x-custom-error', 'async');
      ctx.json({ formatted: err.message, mode: 'async' }, 418);
    });
    asyncApp.get('/fail-async', async () => {
      await Promise.resolve();
      throw new Error('async formatter error');
    });
    instance = await serve(asyncApp, { port: 0, timeout: 500 });

    const asyncRes = await httpGet(instance.port, '/fail-async');
    expect(asyncRes.status).toBe(418);
    expect(asyncRes.headers['x-custom-error']).toBe('async');
    expect(JSON.parse(asyncRes.body)).toEqual({
      formatted: 'async formatter error',
      mode: 'async',
    });
  });

  it('keeps the handler deadline armed during a hung async setErrorHandler, answers 504 once, and drops late completion', async () => {
    const cancelSpy = vi.spyOn(DeadlineScheduler.prototype, 'cancelId');
    let lateHandlerFinished = false;
    let lateWriteAttempted = false;
    const unhandled: unknown[] = [];
    const onUnhandled = (reason: unknown) => unhandled.push(reason);
    process.on('unhandledRejection', onUnhandled);

    try {
      const router = createRouter();
      router.get('/fail-and-hang', async () => {
        await Promise.resolve();
        throw new Error('trigger hung error handler');
      });
      router.get('/after', (ctx) => ctx.json({ alive: true }));

      const app = createApp({ router });
      app.setErrorHandler(async (_err, ctx) => {
        await new Promise((resolve) => setTimeout(resolve, 180));
        lateWriteAttempted = true;
        ctx.status = 418;
        ctx.json({ late: true });
        lateHandlerFinished = true;
      });
      instance = await serve(app, { port: 0, timeout: 60 });

      const res504 = await httpGet(instance.port, '/fail-and-hang');
      expect(res504.status).toBe(504);
      expect(JSON.parse(res504.body)).toMatchObject({ schema: 'nextrush.error.v1', message: 'Gateway Timeout', status: 504 });
      expect(lateWriteAttempted).toBe(false);

      await new Promise((resolve) => setTimeout(resolve, 210));
      expect(lateHandlerFinished).toBe(true);
      expect(cancelSpy).toHaveBeenCalled();
      expect(unhandled).toEqual([]);

      const healthy = await httpGet(instance.port, '/after');
      expect(healthy.status).toBe(200);
      expect(JSON.parse(healthy.body)).toEqual({ alive: true });
    } finally {
      process.off('unhandledRejection', onUnhandled);
    }
  });

  it('logs both original and error-handler failures when setErrorHandler or formatDispatchError throws and answers once with 500', async () => {
    const errorCalls: unknown[][] = [];
    const logger = {
      info: vi.fn(),
      warn: vi.fn(),
      error: vi.fn((...args: unknown[]) => {
        errorCalls.push(args);
      }),
      debug: vi.fn(),
    };
    const router = createRouter();
    router.get('/throw-twice', () => {
      throw new Error('root failure');
    });

    const app = createApp({ router, logger });
    app.setErrorHandler(async () => {
      await Promise.resolve();
      throw new Error('error handler failure');
    });
    instance = await serve(app, { port: 0, timeout: 500 });

    const res = await httpGet(instance.port, '/throw-twice');
    expect(res.status).toBe(500);
    expect(JSON.parse(res.body)).toMatchObject({ status: 500 });
    expect(errorCalls.length).toBeGreaterThanOrEqual(1);
    await instance.close();
    instance = undefined;

    errorCalls.length = 0;
    const rejectApp = createApp({ router: createRouter(), logger });
    rejectApp.get('/reject-formatter', () => {
      throw new Error('original dispatch root');
    });
    rejectApp.formatDispatchError = async () => {
      await Promise.resolve();
      throw new Error('formatter crash');
    };
    instance = await serve(rejectApp, { port: 0, timeout: 500 });

    const rejectRes = await httpGet(instance.port, '/reject-formatter');
    expect(rejectRes.status).toBe(500);
    expect(JSON.parse(rejectRes.body)).toMatchObject({ schema: 'nextrush.error.v1', message: 'Internal Server Error', status: 500 });
    const loggedMessages = errorCalls.map((call) => String(call[1] ?? call[0]));
    expect(loggedMessages.some((m) => m.includes('original dispatch root'))).toBe(true);
    expect(loggedMessages.some((m) => m.includes('formatter crash'))).toBe(true);
  });

  it('settles mid-stream rejection cleanly after headersSent without double-write or ERR_HTTP_HEADERS_SENT', async () => {
    const router = createRouter();
    router.get('/mid-stream-fail', async (ctx) => {
      await ctx.stream(async (writer) => {
        await writer.write(new TextEncoder().encode('chunk-one\n'));
      });
      throw new Error('post-stream failure after headers');
    });
    const app = createApp({ router });
    instance = await serve(app, { port: 0, timeout: 500 });

    const res = await httpGet(instance.port, '/mid-stream-fail');
    expect(res.status).toBe(200);
    expect(res.body).toBe('chunk-one\n');
  });

  it('skips response writes and cancels deadlines cleanly when client TCP socket destroys mid-async-error-handler', async () => {
    const cancelSpy = vi.spyOn(DeadlineScheduler.prototype, 'cancelId');
    let resolveGate!: () => void;
    const gate = new Promise<void>((resolve) => {
      resolveGate = resolve;
    });
    let errorHandlerStarted!: () => void;
    const startedPromise = new Promise<void>((resolve) => {
      errorHandlerStarted = resolve;
    });

    const router = createRouter();
    router.get('/abort-mid-error', async () => {
      await Promise.resolve();
      throw new Error('fail before disconnect');
    });
    router.get('/ok', (ctx) => ctx.json({ ok: true }));

    const app = createApp({ router });
    app.setErrorHandler(async (_err, ctx) => {
      errorHandlerStarted();
      await gate;
      ctx.json({ belated: true }, 418);
    });
    instance = await serve(app, { port: 0, timeout: 500 });

    const socket = netConnect({ host: '127.0.0.1', port: instance.port });
    await new Promise<void>((resolve) => socket.on('connect', resolve));
    socket.write('GET /abort-mid-error HTTP/1.1\r\nHost: 127.0.0.1\r\n\r\n');

    await startedPromise;
    socket.destroy();
    await new Promise((resolve) => setTimeout(resolve, 20));
    resolveGate();
    await new Promise((resolve) => setTimeout(resolve, 30));

    expect(cancelSpy).toHaveBeenCalled();
    const after = await httpGet(instance.port, '/ok');
    expect(after.status).toBe(200);
    expect(JSON.parse(after.body)).toEqual({ ok: true });
  });

  it('skips flushResponse when client TCP socket destroys before headersSent and formatDispatchError rejects', async () => {
    const flushSpy = vi.spyOn(NodeContext.prototype, 'flushResponse');
    let rejectGate!: (err: Error) => void;
    const gate = new Promise<void>((_resolve, reject) => {
      rejectGate = reject;
    });
    let formatterStarted!: () => void;
    const startedPromise = new Promise<void>((resolve) => {
      formatterStarted = resolve;
    });

    const router = createRouter();
    router.get('/abort-reject-formatter', async () => {
      await Promise.resolve();
      throw new Error('root failure before socket destroy');
    });
    router.get('/ok', (ctx) => ctx.json({ ok: true }));

    const app = createApp({
      router,
      logger: { info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() },
    });
    app.formatDispatchError = () => {
      formatterStarted();
      return gate;
    };
    instance = await serve(app, { port: 0, timeout: 500 });

    const socket = netConnect({ host: '127.0.0.1', port: instance.port });
    await new Promise<void>((resolve) => socket.on('connect', resolve));
    socket.write('GET /abort-reject-formatter HTTP/1.1\r\nHost: 127.0.0.1\r\n\r\n');

    await startedPromise;
    socket.destroy();
    await new Promise((resolve) => setTimeout(resolve, 20));
    rejectGate(new Error('formatter failed after destroy'));
    await new Promise((resolve) => setTimeout(resolve, 30));

    expect(flushSpy).not.toHaveBeenCalled();
    const after = await httpGet(instance.port, '/ok');
    expect(after.status).toBe(200);
    expect(JSON.parse(after.body)).toEqual({ ok: true });
  });

  it('ends response when headersSent is true, writableEnded is false, and formatDispatchError rejects', async () => {
    const router = createRouter();
    router.get('/partial-reject-formatter', async (ctx) => {
      const rawRes = (ctx as unknown as { raw: { res: import('node:http').ServerResponse } }).raw.res;
      rawRes.statusCode = 200;
      rawRes.write('partial-chunk');
      await Promise.resolve();
      throw new Error('post-partial-write failure');
    });

    const app = createApp({
      router,
      logger: { info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() },
    });
    app.formatDispatchError = async () => {
      await Promise.resolve();
      throw new Error('formatter failed after partial write');
    };
    instance = await serve(app, { port: 0, timeout: 250 });

    const res = await httpGet(instance.port, '/partial-reject-formatter');
    expect(res.status).toBe(200);
    expect(res.body).toBe('partial-chunk');
  });

  it('logs once and returns 500 on Node when options.fetch.onError is configured without _errorHandler', async () => {
    const errorLogs: unknown[][] = [];
    const logger = {
      info: vi.fn(),
      warn: vi.fn(),
      error: vi.fn((...args: unknown[]) => {
        errorLogs.push(args);
      }),
      debug: vi.fn(),
    };
    const router = createRouter();
    router.get('/err-obj', () => {
      throw new Error('node fetch.onError boom');
    });
    router.get('/err-primitive', () => {
      throw 'node raw primitive boom';
    });

    const app = createApp({
      router,
      logger,
      fetch: {
        onError: () => new Response('fetch-only', { status: 422 }),
      },
    });
    instance = await serve(app, { port: 0, timeout: 500 });

    const r1 = await httpGet(instance.port, '/err-obj');
    expect(r1.status).toBe(500);
    expect(errorLogs).toHaveLength(1);

    errorLogs.length = 0;
    const r2 = await httpGet(instance.port, '/err-primitive');
    expect(r2.status).toBe(500);
    expect(errorLogs).toHaveLength(1);
  });

  it('handles hostile non-Error throws over live HTTP without leaking rejections or leaving ctx.raw allocated', async () => {
    const rawGetterSpy = vi.spyOn(NodeContext.prototype, 'raw', 'get');
    const unhandled: unknown[] = [];
    const onUnhandled = (reason: unknown) => unhandled.push(reason);
    process.on('unhandledRejection', onUnhandled);

    try {
      const router = createRouter();
      router.get('/string', () => {
        throw 'raw-string';
      });
      router.get('/symbol', () => {
        throw Symbol('boom');
      });
      router.get('/null', () => {
        throw null;
      });
      router.get('/undefined', () => {
        throw undefined;
      });
      router.get('/throwing-getter', () => {
        throw {
          get message() {
            throw new Error('getter-boom');
          },
        };
      });
      router.get('/healthy', (ctx) => ctx.json({ healthy: true }));

      const app = createApp({ router });
      instance = await serve(app, { port: 0, timeout: 500 });

      for (const path of ['/string', '/symbol', '/null', '/undefined', '/throwing-getter']) {
        const res = await httpGet(instance.port, path);
        expect(res.status).toBe(500);
        expect(res.body).not.toBe('');
      }

      const healthy = await httpGet(instance.port, '/healthy');
      expect(healthy.status).toBe(200);
      expect(JSON.parse(healthy.body)).toEqual({ healthy: true });
      expect(unhandled).toEqual([]);
      expect(rawGetterSpy).not.toHaveBeenCalled();
    } finally {
      process.off('unhandledRejection', onUnhandled);
    }
  });

  it('catches synchronous throws from circular return values and throwing .then getters on directStaticGet routes', async () => {
    const router = createRouter();
    router.get('/circular', (() => {
      const obj: Record<string, unknown> = {};
      obj.self = obj;
      return obj;
    }) as never);
    router.get('/throwing-then', (() => ({
      get then(): never {
        throw new Error('evil then getter');
      },
    })) as never);
    router.get('/ok', (ctx) => ctx.json({ ok: true }));

    const app = createApp({ router });
    instance = await serve(app, { port: 0, timeout: 500 });
    expect(app.compile().directStaticGet).toBeDefined();

    const rCirc = await httpGet(instance.port, '/circular');
    expect(rCirc.status).toBe(500);
    expect(JSON.parse(rCirc.body)).toMatchObject({ status: 500, code: 'INTERNAL_ERROR' });

    const rThen = await httpGet(instance.port, '/throwing-then');
    expect(rThen.status).toBe(500);
    expect(JSON.parse(rThen.body)).toMatchObject({ status: 500, code: 'INTERNAL_ERROR' });

    const rOk = await httpGet(instance.port, '/ok');
    expect(rOk.status).toBe(200);
    expect(JSON.parse(rOk.body)).toEqual({ ok: true });
  });
});
