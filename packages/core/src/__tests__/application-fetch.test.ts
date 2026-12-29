import { appFetch, fetchFor } from './_shared/test-fetch';
import { sse } from '@nextrush/stream';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Context, Extension } from '@nextrush/types';
import { Application, createApp } from '../application';
import { createRestartableApp } from '../restartable';
import { createCompilableTestRouter } from './_shared/compilable-test-router';

function createTestRouter() {
  return createCompilableTestRouter();
}

function req(urlOrPath: string, init?: RequestInit): Request {
  const url = urlOrPath.startsWith('http')
    ? urlOrPath
    : `http://localhost${urlOrPath.startsWith('/') ? '' : '/'}${urlOrPath}`;
  return new Request(url, init);
}

describe('Application.prototype.fetch', () => {
  let app: Application;

  beforeEach(() => {
    app = createApp({ router: createTestRouter() as never });
  });

  afterEach(async () => {
    vi.clearAllMocks();
    await app.close();
  });

  describe('Instance-Bound Property & Destructuring Safety', () => {
    it('UNIT-FETCH-01: toFetchHandler(app) returns a standalone callable fetch handler', async () => {
      app.get('/ping', (ctx) => {
        ctx.send('pong');
      });

      const fetch = fetchFor(app);
      const res = await fetch(req('/ping'));

      expect(res.status).toBe(200);
      expect(await res.text()).toBe('pong');
    });

    it('UNIT-FETCH-02: separate Application instances maintain strictly isolated fetch runners', async () => {
      const appA = createApp({ router: createTestRouter() as never });
      const appB = createApp({ router: createTestRouter() as never });

      appA.get('/id', (ctx) => ctx.send('app-A'));
      appB.get('/id', (ctx) => ctx.send('app-B'));

      const fetchA = fetchFor(appA);
      const fetchB = fetchFor(appB);

      const [resA, resB] = await Promise.all([
        fetchA(req('/id')),
        fetchB(req('/id')),
      ]);

      expect(await resA.text()).toBe('app-A');
      expect(await resB.text()).toBe('app-B');

      await Promise.all([appA.close(), appB.close()]);
    });
  });

  describe('Direct Export Signatures Across Runtimes', () => {
    it('UNIT-FETCH-03: standard 1-argument invocation fetch(req) executes without adapter imports', async () => {
      app.get('/health', (ctx) => {
        ctx.json({ status: 'healthy', runtime: ctx.runtime });
      });

      const res = await appFetch(app, req('/health'));
      expect(res.status).toBe(200);
      expect(await res.json()).toEqual({ status: 'healthy', runtime: 'node' });
    });

    it('UNIT-FETCH-04: Cloudflare Workers 3-arg invocation (req, env, ctx) binds ctx.env and delegates ctx.waitUntil', async () => {
      let backgroundDone = false;
      app.get('/cf-endpoint', (ctx) => {
        const env = (ctx as unknown as { env: { KV: { get: (k: string) => string }; API_KEY: string } }).env;
        (ctx as unknown as { waitUntil: (p: Promise<unknown>) => void }).waitUntil(
          (async () => {
            backgroundDone = true;
          })()
        );
        ctx.json({ key: env.API_KEY, kv: env.KV.get('test_key') });
      });

      const mockEnv = {
        API_KEY: 'secret_cf_token',
        KV: { get: (k: string) => `value_of_${k}` },
      };

      const scheduledPromises: Promise<unknown>[] = [];
      const mockCtx = {
        waitUntil(p: Promise<unknown>) {
          scheduledPromises.push(p);
        },
      };

      const res = await appFetch(app, req('/cf-endpoint'), mockEnv, mockCtx);
      expect(res.status).toBe(200);
      expect(await res.json()).toEqual({ key: 'secret_cf_token', kv: 'value_of_test_key' });
      expect(scheduledPromises.length).toBe(1);

      await Promise.all(scheduledPromises);
      expect(backgroundDone).toBe(true);
    });

    it('UNIT-FETCH-05: Vercel Edge 2-arg invocation (req, ctx) delegates ctx.waitUntil', async () => {
      let vercelDone = false;
      app.get('/vercel-edge', (ctx) => {
        (ctx as unknown as { waitUntil: (p: Promise<unknown>) => void }).waitUntil(
          (async () => {
            vercelDone = true;
          })()
        );
        ctx.send('vercel-ok');
      });

      const scheduledPromises: Promise<unknown>[] = [];
      const mockCtx = {
        waitUntil(p: Promise<unknown>) {
          scheduledPromises.push(p);
        },
      };

      const res = await appFetch(app, req('/vercel-edge'), mockCtx);
      expect(res.status).toBe(200);
      expect(await res.text()).toBe('vercel-ok');
      expect(scheduledPromises.length).toBe(1);

      await Promise.all(scheduledPromises);
      expect(vercelDone).toBe(true);
    });

    it('UNIT-FETCH-06: Bun 2-arg invocation (req, server) resolves client IP via server.requestIP', async () => {
      app.get('/bun-ip', (ctx) => {
        ctx.json({ clientIp: ctx.ip });
      });

      const mockBunServer = {
        requestIP(_r: Request) {
          return { address: '198.51.100.77', port: 51234, family: 'IPv4' };
        },
      };

      const res = await appFetch(app, req('/bun-ip'), mockBunServer);
      expect(res.status).toBe(200);
      expect(await res.json()).toEqual({ clientIp: '198.51.100.77' });
    });

    it('UNIT-FETCH-07: Deno 2-arg invocation (req, info) resolves client IP via info.remoteAddr.hostname', async () => {
      app.get('/deno-ip', (ctx) => {
        ctx.json({ clientIp: ctx.ip });
      });

      const mockDenoInfo = {
        remoteAddr: {
          transport: 'tcp',
          hostname: '203.0.113.45',
          port: 48999,
        },
      };

      const res = await appFetch(app, req('/deno-ip'), mockDenoInfo);
      expect(res.status).toBe(200);
      expect(await res.json()).toEqual({ clientIp: '203.0.113.45' });
    });
  });

  describe('Deferred Boot Barrier Integration', () => {
    it('UNIT-FETCH-08: cold request automatically boots application without calling app.ready() or listen()', async () => {
      let extensionBooted = false;
      const testExtension: Extension = {
        name: 'test-auto-boot-ext',
        setup: () => {
          extensionBooted = true;
        },
      };

      app.extend(testExtension);
      app.get('/auto-boot', (ctx) => ctx.send('boot-success'));

      expect(app.isReady).toBe(false);
      expect(extensionBooted).toBe(false);

      const res = await appFetch(app, req('/auto-boot'));

      expect(res.status).toBe(200);
      expect(await res.text()).toBe('boot-success');
      expect(app.isReady).toBe(true);
      expect(extensionBooted).toBe(true);
    });

    it('UNIT-FETCH-09: memoizes boot promise across 20 concurrent cold-start requests', async () => {
      let bootCalls = 0;
      app.extend({
        name: 'test-counter-ext',
        setup: async () => {
          bootCalls += 1;
          await new Promise((r) => setTimeout(r, 15));
        },
      });

      app.get('/concurrent', (ctx) => ctx.json({ bootCalls }));

      const concurrentRequests = Array.from({ length: 20 }, () =>
        Promise.resolve(appFetch(app, req('/concurrent')))
      );

      const responses = await Promise.all(concurrentRequests);
      for (const res of responses) {
        expect(res.status).toBe(200);
        expect(await res.json()).toEqual({ bootCalls: 1 });
      }

      expect(bootCalls).toBe(1);
    });

    it('UNIT-FETCH-10: boot failure returns 500 error envelope and clears boot promise for retry', async () => {
      let bootAttempt = 0;
      app.extend({
        name: 'test-retry-ext',
        setup: () => {
          bootAttempt += 1;
          if (bootAttempt === 1) {
            throw new Error('Database connection unavailable');
          }
        },
      });

      app.get('/retryable', (ctx) => ctx.send('finally-booted'));

      const res1 = await appFetch(app, req('/retryable'));
      expect(res1.status).toBe(500);
      expect(await res1.json()).toEqual({
        schema: 'nextrush.error.v1',
        error: 'HttpError',
        code: 'INTERNAL_SERVER_ERROR',
        message: 'Internal Server Error',
        status: 500,
      });
      expect(app.isReady).toBe(false);

      const res2 = await appFetch(app, req('/retryable'));
      expect(res2.status).toBe(200);
      expect(await res2.text()).toBe('finally-booted');
      expect(app.isReady).toBe(true);
      expect(bootAttempt).toBe(2);
    });
  });

  describe('Zero-Overhead Invariant for Traditional Servers', () => {
    it('UNIT-FETCH-14: calling appFetch(app, ) after app.close() cleanly re-boots application', async () => {
      const restartable = createRestartableApp({ router: createTestRouter() as never });
      let setupCount = 0;
      let destroyCount = 0;

      const ext: Extension = {
        name: 'test-reboot-ext',
        setup: () => {
          setupCount += 1;
        },
        destroy: () => {
          destroyCount += 1;
        },
      };

      restartable.extend(ext);
      restartable.get('/reboot-test', (ctx) => ctx.json({ setupCount, destroyCount }));

      const res1 = await appFetch(restartable, req('/reboot-test'));
      expect(res1.status).toBe(200);
      expect(await res1.json()).toEqual({ setupCount: 1, destroyCount: 0 });

      await restartable.close();
      expect(destroyCount).toBe(1);

      restartable.extend(ext);

      const res2 = await appFetch(restartable, req('/reboot-test'));
      expect(res2.status).toBe(200);
      expect(await res2.json()).toEqual({ setupCount: 2, destroyCount: 1 });
      await restartable.close();
    });
  });

  describe('Error Boundaries & Timeout Handling', () => {
    it('UNIT-FETCH-15: options.fetch.timeout triggers 504 Gateway Timeout and aborts ctx.signal', async () => {
      let signalAborted = false;
      const timeoutApp = createApp({
        router: createTestRouter() as never,
      });

      timeoutApp.get('/slow', async (ctx) => {
        ctx.signal.addEventListener('abort', () => {
          signalAborted = true;
        });
        await new Promise((r) => setTimeout(r, 80));
        ctx.json({ finished: true });
      });

      const res = await fetchFor(timeoutApp, { timeout: 35 })(req('/slow'));
      expect(res.status).toBe(504);
      expect(await res.json()).toEqual({
        schema: 'nextrush.error.v1',
        error: 'HttpError',
        code: 'GATEWAY_TIMEOUT',
        message: 'Gateway Timeout',
        status: 504,
      });
      expect(signalAborted).toBe(true);

      await timeoutApp.close();
    });

    it('UNIT-FETCH-16: response commitment protection preserves 200 response when slow work exceeds timeout', async () => {
      const timeoutApp = createApp({
        router: createTestRouter() as never,
      });

      timeoutApp.get('/slow-committed', async (ctx) => {
        ctx.json({ committed: true });
        await new Promise((r) => setTimeout(r, 70));
      });

      const res = await fetchFor(timeoutApp, { timeout: 35 })(req('/slow-committed'));
      expect(res.status).toBe(200);
      expect(await res.json()).toEqual({ committed: true });

      await timeoutApp.close();
    });

    it('UNIT-FETCH-17: fetch.timeout: 0 disables the framework timeout barrier', async () => {
      const noTimeoutApp = createApp({
        router: createTestRouter() as never,
      });

      noTimeoutApp.get('/long-op', async (ctx) => {
        await new Promise((r) => setTimeout(r, 50));
        ctx.send('done');
      });

      const res = await fetchFor(noTimeoutApp, { timeout: 0 })(req('/long-op'));
      expect(res.status).toBe(200);
      expect(await res.text()).toBe('done');

      await noTimeoutApp.close();
    });

    it('UNIT-FETCH-18: uncaught sync and async exceptions return 500 JSON error envelope', async () => {
      app.get('/crash-sync', () => {
        throw new Error('Sync explosion');
      });
      app.get('/crash-async', async () => {
        await Promise.resolve();
        throw new Error('Async explosion');
      });

      const resSync = await appFetch(app, req('/crash-sync'));
      expect(resSync.status).toBe(500);
      expect(await resSync.json()).toMatchObject({
        schema: 'nextrush.error.v1',
        status: 500,
        error: 'Internal Server Error',
        code: 'INTERNAL_ERROR',
        message: 'Internal Server Error',
      });

      const resAsync = await appFetch(app, req('/crash-async'));
      expect(resAsync.status).toBe(500);
      expect(await resAsync.json()).toMatchObject({
        schema: 'nextrush.error.v1',
        status: 500,
        error: 'Internal Server Error',
        code: 'INTERNAL_ERROR',
        message: 'Internal Server Error',
      });
    });

    it('boot gate respects subclass callback overrides over runner compilation', async () => {
      class CustomApp extends Application {
        override callback() {
          const inner = super.callback();
          return async (ctx: Context) => {
            ctx.set('x-custom-callback', '1');
            return inner(ctx);
          };
        }
      }
      const custom = new CustomApp({ router: createTestRouter() as never });
      custom.get('/', (ctx) => ctx.json({ ok: true }));
      const res = await appFetch(custom, req('/'));
      expect(res.headers.get('x-custom-callback')).toBe('1');
      await custom.close();
    });

    it('UNIT-FETCH-19: options.fetch.onError transforms uncaught exceptions to custom response', async () => {
      const customErrorApp = createApp({
        router: createTestRouter() as never,
      });

      customErrorApp.get('/unprocessable', () => {
        throw new Error('Invalid payload parameters');
      });

      const res = await fetchFor(customErrorApp, {
        onError: (err: Error, ctx: Context) => {
          return new Response(JSON.stringify({ customMessage: err.message, path: ctx.path }), {
            status: 422,
            headers: { 'content-type': 'application/json', 'x-custom-error': '1' },
          });
        },
      })(req('/unprocessable'));
      expect(res.status).toBe(422);
      expect(res.headers.get('x-custom-error')).toBe('1');
      expect(await res.json()).toEqual({
        customMessage: 'Invalid payload parameters',
        path: '/unprocessable',
      });

      await customErrorApp.close();
    });

    it('UNIT-FETCH-20: custom onError that throws synchronously or asynchronously falls back safely to 500', async () => {
      const brokenHookApp = createApp({
        router: createTestRouter() as never,
      });

      brokenHookApp.get('/hook-fail', () => {
        throw new Error('Original error');
      });

      const res = await fetchFor(brokenHookApp, {
        onError: () => {
          throw new Error('Crash in error hook');
        },
      })(req('/hook-fail'));
      expect(res.status).toBe(500);
      expect(await res.json()).toEqual({
        schema: 'nextrush.error.v1',
        error: 'HttpError',
        code: 'INTERNAL_SERVER_ERROR',
        message: 'Internal Server Error',
        status: 500,
      });

      await brokenHookApp.close();
    });
  });

  describe('Synchronous Dispatch Fast Path & Default Envelopes', () => {
    it('UNIT-FETCH-21: synchronous handler with compiled syncDispatchSafe returns bare Response synchronously', async () => {
      const syncApp = createApp({ router: createTestRouter() as never });
      syncApp.get('/pure-sync', (ctx) => {
        ctx.json({ fast: true });
      });

      await syncApp.ready();
      const compiled = syncApp.compile();
      expect(compiled.syncDispatchSafe).toBe(true);
      const res = appFetch(syncApp, req('/pure-sync'));
      expect(res).toBeInstanceOf(Response);
      expect(typeof (res as Promise<Response>).then).toBe('undefined');
      await syncApp.close();
    });

    it('UNIT-FETCH-22: unhandled routes return default 404 JSON envelope', async () => {
      const res = await appFetch(app, req('/non-existent-route'));
      expect(res.status).toBe(404);
      expect(await res.json()).toEqual({
        schema: 'nextrush.error.v1',
        error: 'HttpError',
        code: 'NOT_FOUND',
        message: 'Not Found',
        status: 404,
      });
    });

    it('UNIT-FETCH-23: toFetchHandler supports standalone sse(ctx, fn) with Last-Event-ID and Cache-Control: no-cache, no-transform', async () => {
      app.get('/events', async (ctx) => {
        await sse(ctx, async (w) => {
          await w.write({ id: w.lastEventId ?? '0', event: 'token', data: 'hi' });
          await w.comment('keep');
        });
      });

      const res = await appFetch(app, 
        new Request('http://localhost/events', {
          headers: { 'Last-Event-ID': 'evt-9' },
        })
      );
      expect(res.status).toBe(200);
      expect(res.headers.get('content-type')).toBe('text/event-stream; charset=utf-8');
      expect(res.headers.get('cache-control')).toBe('no-cache, no-transform');
      expect(await res.text()).toBe('event: token\nid: evt-9\ndata: hi\n\n: keep\n\n');
    });

    it('UNIT-FETCH-24: toFetchHandler returns 500 error envelope when sse(ctx, fn) throws before first byte', async () => {
      app.get('/sse-fail', async (ctx) => {
        await sse(ctx, async () => {
          throw new Error('upstream boom');
        });
      });

      const res = await appFetch(app, req('/sse-fail'));
      expect(res.status).toBe(500);
      expect(await res.json()).toMatchObject({
        schema: 'nextrush.error.v1',
        error: 'Internal Server Error',
        code: 'INTERNAL_ERROR',
        message: 'Internal Server Error',
        status: 500,
      });
    });
  });
});
