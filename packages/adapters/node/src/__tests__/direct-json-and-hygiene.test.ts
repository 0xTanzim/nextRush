import { createApp } from '@nextrush/core';
import { createRestartableApp } from '@nextrush/core/restartable';
import { createRouter } from '@nextrush/router';
import { DeadlineScheduler } from '@nextrush/runtime/core';
import { JSON_FAST_STAGE_KEY, StageEffects, tagStageEffects } from '@nextrush/stage-meta';
import type { Middleware } from '@nextrush/types';
import { readFileSync } from 'node:fs';
import { request as httpRequest, createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createHandler, serve, type ServerInstance } from '../adapter';
import type { NodeContext } from '../context';

let rawServer: Server | undefined;
let instance: ServerInstance | undefined;

afterEach(async () => {
  vi.restoreAllMocks();
  await instance?.close();
  instance = undefined;
  if (rawServer !== undefined) {
    rawServer.closeAllConnections();
    await new Promise<void>((resolve) => rawServer?.close(() => resolve()));
    rawServer = undefined;
  }
});

function createFastJsonMiddlewareStub(limitBytes = 4096): Middleware {
  const mw: Middleware = async (ctx, next) => {
    const text = await ctx.bodySource.text();
    ctx.body = text.length > 0 ? JSON.parse(text) : undefined;
    return next();
  };
  const tagged = tagStageEffects(mw, StageEffects.READS_BODY);
  Object.defineProperty(tagged, JSON_FAST_STAGE_KEY, {
    value: {
      limitBytes,
      isMatch: (ct: string | undefined) =>
        typeof ct === 'string' && ct.toLowerCase().startsWith('application/json'),
      parse: (text: string) => JSON.parse(text) as unknown,
      mapError: (err: unknown) => (err instanceof Error ? err : new Error(String(err))),
      unsupportedEncoding: (raw: string) => new Error(`Unsupported encoding: ${raw}`),
    },
    enumerable: false,
    configurable: true,
  });
  return tagged;
}

function sendSlowJsonPost(
  port: number,
  path: string,
  payload: string,
  bodyDelayMs: number
): Promise<{ status: number; body: string; elapsedMs: number }> {
  return new Promise((resolve, reject) => {
    const start = Date.now();
    const byteLen = Buffer.byteLength(payload);
    const req = httpRequest(
      {
        hostname: '127.0.0.1',
        port,
        path,
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          'content-length': String(byteLen),
        },
      },
      (res) => {
        let data = '';
        res.setEncoding('utf8');
        res.on('data', (chunk: string) => {
          data += chunk;
        });
        res.on('end', () => {
          resolve({ status: res.statusCode ?? 0, body: data, elapsedMs: Date.now() - start });
        });
      }
    );
    req.on('error', reject);
    const half = Math.floor(payload.length / 2);
    req.write(payload.slice(0, half));
    const timer = setTimeout(() => {
      if (!req.destroyed) req.end(payload.slice(half));
    }, bodyDelayMs);
    req.on('close', () => clearTimeout(timer));
  });
}

describe('Node adapter DeadlineScheduler disposal', () => {
  it('disposes the internal DeadlineScheduler created by createHandler when app.close() runs', async () => {
    const app = createApp();
    let releaseHandler: (() => void) | undefined;
    let markStarted: (() => void) | undefined;
    const startedPromise = new Promise<void>((resolve) => {
      markStarted = resolve;
    });
    app.use(async (ctx) => {
      markStarted?.();
      await new Promise<void>((resolve) => {
        releaseHandler = resolve;
      });
      ctx.json({ ok: true });
    });

    const created: DeadlineScheduler[] = [];
    const origRegister = DeadlineScheduler.prototype.tryRegisterArg;
    vi.spyOn(DeadlineScheduler.prototype, 'tryRegisterArg').mockImplementation(function (
      this: DeadlineScheduler,
      delayMs,
      onDeadline,
      arg
    ) {
      if (!created.includes(this)) created.push(this);
      return origRegister.call(this, delayMs, onDeadline, arg);
    });

    const handler = createHandler(app, { timeout: 5_000 });
    rawServer = createServer(handler);
    await new Promise<void>((resolve) => rawServer!.listen(0, '127.0.0.1', () => resolve()));
    const { port } = rawServer.address() as AddressInfo;

    const reqPromise = fetch(`http://127.0.0.1:${String(port)}/slow`).catch(() => undefined);
    await startedPromise;
    await new Promise((r) => setTimeout(r, 10));

    expect(created.length).toBe(1);
    expect(created[0]!.activeCount).toBe(1);

    await app.close();
    expect(created[0]!.activeCount).toBe(0);

    await app.close();
    expect(created[0]!.activeCount).toBe(0);

    releaseHandler?.();
    await reqPromise;
  });

  it('prevents stale in-flight request from cancelling post-reboot deadline on createHandler (async and directJsonPost)', async () => {
    const router = createRouter();
    let releaseReq1: (() => void) | undefined;
    let markReq1Started: (() => void) | undefined;
    const req1Started = new Promise<void>((resolve) => {
      markReq1Started = resolve;
    });
    let markReq2Started: (() => void) | undefined;
    const req2Started = new Promise<void>((resolve) => {
      markReq2Started = resolve;
    });
    let count = 0;

    router.get('/hang', async (ctx) => {
      const id = ++count;
      if (id === 1) {
        markReq1Started?.();
        await new Promise<void>((resolve) => {
          releaseReq1 = resolve;
        });
        ctx.json({ id: 1 });
        return;
      }
      markReq2Started?.();
      await new Promise<void>(() => undefined);
    });

    const app = createRestartableApp({ router });
    await app.ready();
    const handler = createHandler(app, { timeout: 120 });
    rawServer = createServer(handler);
    await new Promise<void>((resolve) => rawServer!.listen(0, '127.0.0.1', () => resolve()));
    const { port } = rawServer.address() as AddressInfo;

    const req1Promise = fetch(`http://127.0.0.1:${String(port)}/hang`).catch(() => undefined);
    await req1Started;

    await app.close();
    await app.ready();

    const req2Promise = fetch(`http://127.0.0.1:${String(port)}/hang`);
    await req2Started;

    releaseReq1?.();
    await req1Promise;

    const req2Outcome = await Promise.race([
      req2Promise.then((res) => res.status),
      new Promise<'HUNG'>((resolve) => setTimeout(() => resolve('HUNG'), 500)),
    ]);
    expect(req2Outcome).toBe(504);
    handler.dispose();
  });

  it('prevents stale in-flight directJsonPost from cancelling post-reboot directJsonPost deadline', async () => {
    const router = createRouter();
    let releaseReq1: (() => void) | undefined;
    let markReq1Started: (() => void) | undefined;
    const req1Started = new Promise<void>((resolve) => {
      markReq1Started = resolve;
    });
    let markReq2Started: (() => void) | undefined;
    const req2Started = new Promise<void>((resolve) => {
      markReq2Started = resolve;
    });
    let count = 0;

    router.post('/users', async (ctx) => {
      const id = ++count;
      if (id === 1) {
        markReq1Started?.();
        await new Promise<void>((resolve) => {
          releaseReq1 = resolve;
        });
        ctx.json({ id: 1 });
        return;
      }
      markReq2Started?.();
      await new Promise<void>(() => undefined);
    });

    const app = createRestartableApp({ router });
    app.use(createFastJsonMiddlewareStub());
    await app.ready();
    const handler = createHandler(app, { timeout: 120 });
    rawServer = createServer(handler);
    await new Promise<void>((resolve) => rawServer!.listen(0, '127.0.0.1', () => resolve()));
    const { port } = rawServer.address() as AddressInfo;

    const req1Promise = fetch(`http://127.0.0.1:${String(port)}/users`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ n: 1 }),
    }).catch(() => undefined);
    await req1Started;

    await app.close();
    await app.ready();

    const req2Promise = fetch(`http://127.0.0.1:${String(port)}/users`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ n: 2 }),
    });
    await req2Started;

    releaseReq1?.();
    await req1Promise;

    const req2Outcome = await Promise.race([
      req2Promise.then((res) => res.status),
      new Promise<'HUNG'>((resolve) => setTimeout(() => resolve('HUNG'), 500)),
    ]);
    expect(req2Outcome).toBe(504);
    handler.dispose();
  });
});

describe('Node adapter directJsonPost deadline, settle claim, and query-string invariants', () => {
  it('enforces a single shared deadline budget across body reading and async handler execution', async () => {
    const router = createRouter();
    let handlerAborted = false;
    router.post('/users', async (ctx) => {
      ctx.signal.addEventListener('abort', () => {
        handlerAborted = true;
      });
      await new Promise((resolve) => setTimeout(resolve, 90));
      ctx.json({ ok: true, body: ctx.body });
    });

    const app = createApp({ router });
    app.use(createFastJsonMiddlewareStub());
    await app.ready();

    const registeredDelays: number[] = [];
    const origRegister = DeadlineScheduler.prototype.tryRegisterArg;
    vi.spyOn(DeadlineScheduler.prototype, 'tryRegisterArg').mockImplementation(function (
      this: DeadlineScheduler,
      delayMs,
      onDeadline,
      arg
    ) {
      registeredDelays.push(delayMs);
      return origRegister.call(this, delayMs, onDeadline, arg);
    });

    instance = await serve(app, { port: 0, host: '127.0.0.1', timeout: 120 });
    const result = await sendSlowJsonPost(
      instance.port,
      '/users',
      JSON.stringify({ name: 'alice' }),
      80
    );

    expect(result.status).toBe(504);
    expect(handlerAborted).toBe(true);
    expect(registeredDelays.length).toBe(2);
    expect(registeredDelays[0]).toBe(120);
    expect(registeredDelays[1]!).toBeLessThan(65);
    expect(registeredDelays[1]!).toBeGreaterThan(0);
  });

  it('claims atomic settlement when fast JSON body read times out so late callbacks cannot double-settle', async () => {
    const router = createRouter();
    let capturedCtx: NodeContext | undefined;
    let handlerRan = false;
    router.post('/users', (ctx) => {
      handlerRan = true;
      ctx.json({ ok: true });
    });

    const app = createApp({ router });
    app.use(createFastJsonMiddlewareStub());
    await app.ready();

    const handler = createHandler(app, { timeout: 40 });
    rawServer = createServer((req, res) => {
      const origWriteHead = res.writeHead.bind(res);
      res.writeHead = ((...args: Parameters<typeof res.writeHead>) => origWriteHead(...args)) as typeof res.writeHead;
      handler(req, res);
    });
    const origRegister = DeadlineScheduler.prototype.tryRegisterArg;
    vi.spyOn(DeadlineScheduler.prototype, 'tryRegisterArg').mockImplementation(function (
      this: DeadlineScheduler,
      delayMs,
      onDeadline,
      arg
    ) {
      if (arg && typeof arg === 'object' && 'ctx' in arg) {
        capturedCtx = (arg as { ctx: NodeContext }).ctx;
      }
      return origRegister.call(this, delayMs, onDeadline, arg);
    });

    await new Promise<void>((resolve) => rawServer!.listen(0, '127.0.0.1', () => resolve()));
    const { port } = rawServer.address() as AddressInfo;

    const result = await sendSlowJsonPost(port, '/users', JSON.stringify({ name: 'bob' }), 150);

    expect(result.status).toBe(408);
    expect(handlerRan).toBe(false);
    expect(capturedCtx).toBeDefined();
    expect(capturedCtx!._resSettleDone).toBe(true);
    expect(capturedCtx!._claimNodeSettle()).toBe(-1);
    handler.dispose();
  });

  it('matches directJsonPost routes when the request includes a query string and preserves ctx.path, ctx.url, and ctx.query', async () => {
    const router = createRouter();
    let seenPath: string | undefined;
    let seenUrl: string | undefined;
    let seenQuery: Record<string, string | string[] | undefined> | undefined;
    router.post('/users', (ctx) => {
      seenPath = ctx.path;
      seenUrl = ctx.url;
      seenQuery = ctx.query;
      ctx.json({ received: ctx.body, path: ctx.path, query: ctx.query });
    });

    const app = createApp({ router });
    app.use(createFastJsonMiddlewareStub());
    await app.ready();

    instance = await serve(app, { port: 0, host: '127.0.0.1', timeout: 1_000 });
    const res = await fetch(`http://127.0.0.1:${String(instance.port)}/users?a=1&b=2`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ name: 'carol' }),
    });

    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({
      received: { name: 'carol' },
      path: '/users',
      query: { a: '1', b: '2' },
    });
    expect(seenPath).toBe('/users');
    expect(seenUrl).toBe('/users?a=1&b=2');
    expect(seenQuery).toEqual({ a: '1', b: '2' });

    const adapterSrc = readFileSync(
      join(dirname(fileURLToPath(import.meta.url)), '..', 'adapter.ts'),
      'utf8'
    );
    expect(adapterSrc).not.toContain('directJsonPost.get(rawUrl)');
  });
});

describe('Node adapter module hygiene', () => {
  const srcDir = join(dirname(fileURLToPath(import.meta.url)), '..');
  const adapterSrc = readFileSync(join(srcDir, 'adapter.ts'), 'utf8');
  const contextSrc = readFileSync(join(srcDir, 'context.ts'), 'utf8');

  it('lazy-loads node:os instead of importing it at module scope', () => {
    const staticOsImport = /^\s*import\s+(?!type\b)[^;]*from\s*['"]node:os['"]/m;
    expect(adapterSrc).not.toMatch(staticOsImport);
    expect(adapterSrc).toMatch(/import\(['"]node:os['"]\)/);
  });

  it('uses local symbols instead of Symbol.for for internal drain markers', () => {
    expect(contextSrc).not.toContain("Symbol.for('nextrush.drainWriteHead')");
    expect(contextSrc).not.toContain("Symbol.for('nextrush.drainState')");
  });

  it('reuses utf8ByteLength from @nextrush/http-codec/text without a local duplicate', () => {
    expect(contextSrc).toContain("from '@nextrush/http-codec/text'");
    expect(contextSrc).not.toMatch(/function\s+utf8ByteLength\s*\(/);
  });
});
