import { appFetch, fetchFor } from './_shared/test-fetch';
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

describe('Empirical Adversarial Challenge Suite: Milestone 3 (Universal Fetch)', () => {
  let app: Application;

  beforeEach(() => {
    app = createApp({ router: createTestRouter() as never });
  });

  afterEach(async () => {
    vi.clearAllMocks();
    await app.close();
  });

  describe('1. Zero-Cost Invariant on Traditional Node.js Server Lifecycle', () => {
    it('EMP-ZERO-01: traditional Node server lifecycle leaves _fetchRunner strictly undefined', async () => {
      const serverApp = createApp();
      const internal = serverApp as unknown as { _fetchRunner?: unknown };

      expect(internal._fetchRunner).toBeUndefined();

      serverApp.use((ctx) => {
        ctx.send('node-pipeline');
      });

      await serverApp.ready();
      expect(internal._fetchRunner).toBeUndefined();

      const handler = serverApp.callback();
      expect(typeof handler).toBe('function');
      expect(internal._fetchRunner).toBeUndefined();

      for (let i = 0; i < 50; i++) {
        let responded = false;
        let body: unknown;
        const fakeCtx = {
          method: 'GET',
          path: '/test',
          status: 200,
          responded: false,
          send(data: unknown) {
            body = data;
            responded = true;
            (this as unknown as { responded: boolean }).responded = true;
          },
        } as unknown as Context;

        await handler(fakeCtx);
        expect(responded).toBe(true);
        expect(body).toBe('node-pipeline');
        expect(internal._fetchRunner).toBeUndefined();
      }

      await serverApp.close();
      expect(internal._fetchRunner).toBeUndefined();
    });

    it('EMP-ZERO-02: traditional server execution creates zero timers and zero deadline schedulers', async () => {
      const setTimeoutSpy = vi.spyOn(globalThis, 'setTimeout');
      const serverApp = createApp();

      serverApp.use((ctx) => {
        ctx.send('timer-check');
      });

      await serverApp.ready();
      const handler = serverApp.callback();

      const initialTimerCount = setTimeoutSpy.mock.calls.length;

      for (let i = 0; i < 30; i++) {
        const fakeCtx = {
          method: 'GET',
          path: '/no-timer',
          status: 200,
          responded: false,
          send() {
            (this as unknown as { responded: boolean }).responded = true;
          },
        } as unknown as Context;

        await handler(fakeCtx);
      }

      expect(setTimeoutSpy.mock.calls.length).toBe(initialTimerCount);

      setTimeoutSpy.mockRestore();
      await serverApp.close();
    });
  });

  describe('2. Synchronous Fast-Path & Zero Microtask Queue Hop Verification', () => {
    it('EMP-SYNC-01: synchronous route returns bare Response synchronously with 0 microtask hops', () => {
      app.get('/instant-sync', (ctx) => {
        ctx.json({ fast: true, status: 'instant' });
      });

      let microtaskRan = false;
      queueMicrotask(() => {
        microtaskRan = true;
      });

      const res = appFetch(app, req('/instant-sync'));

      expect(res).toBeInstanceOf(Response);

      expect(typeof (res as { then?: unknown }).then).toBe('undefined');

      expect(microtaskRan).toBe(false);

      expect((res as Response).status).toBe(200);
    });

    it('EMP-SYNC-02: steady-state sync dispatches remain synchronous across 100 consecutive calls', () => {
      app.get('/bench-sync', (ctx) => {
        ctx.send('ping');
      });

      for (let i = 0; i < 100; i++) {
        const res = appFetch(app, req('/bench-sync'));
        expect(res).toBeInstanceOf(Response);
        expect(typeof (res as { then?: unknown }).then).toBe('undefined');
        expect((res as Response).status).toBe(200);
      }
    });

    it('EMP-SYNC-03: async route handler correctly falls back to Promise<Response>', async () => {
      app.get('/async-route', async (ctx) => {
        await Promise.resolve();
        ctx.json({ async: true });
      });

      const res = appFetch(app, req('/async-route'));

      expect(res).toBeInstanceOf(Promise);
      expect(typeof (res as { then?: unknown }).then).toBe('function');

      const resolved = await res;
      expect(resolved).toBeInstanceOf(Response);
      expect(resolved.status).toBe(200);
      expect(await resolved.json()).toEqual({ async: true });
    });
  });

  describe('3. Timeout & AbortSignal Adversarial Stress', () => {
    it('EMP-TIMEOUT-01: hanging route triggers 504 Gateway Timeout and aborts ctx.signal', async () => {
      let aborted = false;
      let abortReason: unknown;

      const timeoutApp = createApp({
        router: createTestRouter() as never,
      });

      timeoutApp.get('/hanging', async (ctx) => {
        ctx.signal.addEventListener('abort', () => {
          aborted = true;
          abortReason = ctx.signal.reason;
        });
        await new Promise(() => {});
      });

      const res = await fetchFor(timeoutApp, { timeout: 40 })(req('/hanging'));
      expect(res.status).toBe(504);
      expect(await res.json()).toEqual({
        schema: 'nextrush.error.v1',
        error: 'HttpError',
        code: 'GATEWAY_TIMEOUT',
        message: 'Gateway Timeout',
        status: 504,
      });
      expect(aborted).toBe(true);
      expect(abortReason).toBeDefined();

      await timeoutApp.close();
    });

    it('EMP-TIMEOUT-02: response commitment protection preserves 200 when background work exceeds timeout', async () => {
      const timeoutApp = createApp({
        router: createTestRouter() as never,
      });

      timeoutApp.get('/committed-slow', async (ctx) => {
        ctx.json({ acknowledged: true, task: 'background' });
        await new Promise((resolve) => setTimeout(resolve, 150));
      });

      const res = await fetchFor(timeoutApp, { timeout: 60 })(req('/committed-slow'));
      expect(res.status).toBe(200);
      expect(await res.json()).toEqual({ acknowledged: true, task: 'background' });

      await timeoutApp.close();
    });

    it('EMP-TIMEOUT-03: client-side request abort propagates to ctx.signal', async () => {
      let serverSignalAborted = false;

      app.get('/client-abort', async (ctx) => {
        ctx.signal.addEventListener('abort', () => {
          serverSignalAborted = true;
        });
        await new Promise((resolve) => setTimeout(resolve, 100));
        ctx.send('should-not-reach');
      });

      const controller = new AbortController();
      const request = req('/client-abort', { signal: controller.signal });

      const promise = appFetch(app, request);
      controller.abort();

      await promise;
      expect(serverSignalAborted).toBe(true);
    });

    it('EMP-TIMEOUT-04: options.fetch.timeout = 0 completely disables framework timeout', async () => {
      const unboundedApp = createApp({
        router: createTestRouter() as never,
      });

      unboundedApp.get('/slow-worker', async (ctx) => {
        await new Promise((resolve) => setTimeout(resolve, 60));
        ctx.send('worker-finished');
      });

      const res = await fetchFor(unboundedApp, { timeout: 0 })(req('/slow-worker'));
      expect(res.status).toBe(200);
      expect(await res.text()).toBe('worker-finished');

      await unboundedApp.close();
    });
  });

  describe('4. Teardown & Re-boot Stress Cycles', () => {
    it('EMP-REBOOT-01: 25 fresh applications fetch then close without runner or state leakage', async () => {
      for (let cycle = 0; cycle < 25; cycle++) {
        const testApp = createApp({ router: createTestRouter() as never });
        testApp.get('/cycle', (ctx) => ctx.json({ cycle }));

        const res1 = await appFetch(testApp, req('/cycle'));
        expect(res1.status).toBe(200);
        expect(await res1.json()).toEqual({ cycle });

        await testApp.close();

        const internal = testApp as unknown as { _fetchRunner?: unknown };
        expect(internal._fetchRunner).toBeUndefined();
        expect(testApp.isReady).toBe(false);
      }
    });

    it('EMP-REBOOT-02: extension teardown and clean re-registration across multiple app.close() calls', async () => {
      const restartable = createRestartableApp({ router: createTestRouter() as never });
      let setupCalls = 0;
      let destroyCalls = 0;

      const dynamicExt: Extension<{ decoratedValue: string }> = {
        name: 'dynamic-test-ext',
        setup(ctx) {
          setupCalls += 1;
          ctx.decorate('decoratedValue', `decor-${String(setupCalls)}`);
        },
        destroy() {
          destroyCalls += 1;
        },
      };

      restartable.extend(dynamicExt);
      restartable.get('/decor', (ctx) => {
        ctx.send((restartable as unknown as { decoratedValue: string }).decoratedValue);
      });

      const res1 = await appFetch(restartable, req('/decor'));
      expect(await res1.text()).toBe('decor-1');
      expect(setupCalls).toBe(1);
      expect(destroyCalls).toBe(0);

      await restartable.close();
      expect(destroyCalls).toBe(1);
      expect((restartable as unknown as Record<string, unknown>).decoratedValue).toBeUndefined();

      restartable.extend(dynamicExt);
      const res2 = await appFetch(restartable, req('/decor'));
      expect(await res2.text()).toBe('decor-2');
      expect(setupCalls).toBe(2);
      expect(destroyCalls).toBe(1);

      await restartable.close();
      expect(destroyCalls).toBe(2);
    });
  });

  describe('5. Error Boundaries & Custom onError Hook Routing', () => {
    it('EMP-ERR-01: custom options.fetch.onError transforms uncaught sync exception into custom status', async () => {
      const errorApp = createApp({
        router: createTestRouter() as never,
      });

      errorApp.get('/fail-sync', () => {
        throw new Error('Sync operation failed validation');
      });

      const res = await fetchFor(errorApp, {
        onError: (err: Error, ctx: Context) => {
          return new Response(JSON.stringify({ custom: true, error: err.message, path: ctx.path }), {
            status: 422,
            headers: { 'content-type': 'application/json', 'x-custom-boundary': 'active' },
          });
        },
      })(req('/fail-sync'));
      expect(res.status).toBe(422);
      expect(res.headers.get('x-custom-boundary')).toBe('active');
      expect(await res.json()).toEqual({
        custom: true,
        error: 'Sync operation failed validation',
        path: '/fail-sync',
      });

      await errorApp.close();
    });

    it('EMP-ERR-02: custom options.fetch.onError transforms uncaught async rejection', async () => {
      const errorApp = createApp({
        router: createTestRouter() as never,
      });

      errorApp.get('/fail-async', async () => {
        await Promise.resolve();
        throw new Error('Async network failure');
      });

      const res = await fetchFor(errorApp, {
        onError: (err: Error) => {
          return new Response(JSON.stringify({ asyncCustom: true, reason: err.message }), {
            status: 418,
            headers: { 'content-type': 'application/json' },
          });
        },
      })(req('/fail-async'));
      expect(res.status).toBe(418);
      expect(await res.json()).toEqual({
        asyncCustom: true,
        reason: 'Async network failure',
      });

      await errorApp.close();
    });

    it('EMP-ERR-03: crashing custom onError hook falls back safely to 500 without crashing process', async () => {
      const brokenHookApp = createApp({
        router: createTestRouter() as never,
      });

      brokenHookApp.get('/crash-both', () => {
        throw new Error('Initial route failure');
      });

      const res = await fetchFor(brokenHookApp, {
        onError: () => {
          throw new Error('Crash inside the custom error boundary itself');
        },
      })(req('/crash-both'));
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
});
