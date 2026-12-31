import { createApp, NextRushError, type Application, type Extension } from '@nextrush/core';
import { DeadlineScheduler, registerAxCaptureProvider } from '@nextrush/runtime/core';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createHandler, listen, serve } from '../adapter';

const host = globalThis as unknown as { Deno?: unknown };
let previous: unknown;
let trace: string[];
let bindError: Error | undefined;
let stopError: Error | undefined;

beforeEach(() => {
  previous = host.Deno;
  trace = [];
  bindError = undefined;
  stopError = undefined;
  host.Deno = {
    serve: (init: DenoServeInit) => {
      if (bindError) throw bindError;
      trace.push('bind');
      const addr = { port: 4321, hostname: '127.0.0.1' };
      init.onListen?.(addr);
      return {
        addr,
        finished: Promise.resolve(),
        shutdown: () => {
          trace.push('stop');
          return stopError ? Promise.reject(stopError) : Promise.resolve();
        },
      };
    },
  };
});

afterEach(() => {
  registerAxCaptureProvider(undefined);
  vi.restoreAllMocks();
  if (previous === undefined) delete host.Deno;
  else host.Deno = previous;
});

function appWith(overrides: Partial<Extension> = {}): Application {
  const app = createApp();
  app.use((ctx) => {
    ctx.json({ ok: true });
  });
  app.extend({
    name: 'jobs',
    setup: () => {
      trace.push('setup');
    },
    onServe: async () => {
      await new Promise((resolve) => setTimeout(resolve, 0));
      trace.push('serve');
    },
    destroy: () => {
      trace.push('destroy');
    },
    ...overrides,
  });
  return app;
}

describe('deno serve() extension onServe hook', () => {
  it('awaits onServe after binding and before onListen', async () => {
    const seen: unknown[] = [];
    const instance = await serve(appWith(), {
      port: 0,
      timeout: 1000,
      onListen: (info) => {
        seen.push(info);
        trace.push('onListen');
      },
    });
    expect(trace).toEqual(['setup', 'bind', 'serve', 'onListen']);
    expect(seen).toEqual([{ port: 4321, host: '127.0.0.1', hostname: '127.0.0.1' }]);

    await instance.close();
    expect(trace).toEqual(['setup', 'bind', 'serve', 'onListen', 'stop', 'destroy']);
  });

  it('runs onServe through listen()', async () => {
    const instance = await listen(appWith(), 0);
    expect(trace).toEqual(['setup', 'bind', 'serve']);
    await instance.close();
  });

  it('does not run onServe for ready(), createHandler(), or an AX capture stub', async () => {
    const app = appWith();
    await app.ready();
    const res = await createHandler(app)(new Request('http://localhost/'));
    const stub = { close: () => Promise.resolve() };
    registerAxCaptureProvider(() => () => stub);

    expect(res.status).toBe(200);
    expect(await serve(app, { port: 0 })).toBe(stub);
    expect(trace).toEqual(['setup']);
    await app.close();
  });

  it('does not run onServe when binding fails', async () => {
    bindError = new NextRushError('EADDRINUSE', { code: 'EADDRINUSE' });
    await expect(serve(appWith(), { port: 4321 })).rejects.toMatchObject({ code: 'EADDRINUSE' });
    expect(trace).toEqual(['setup']);
  });

  it.each(['throw', 'reject'] as const)(
    'stops the server, destroys extensions, and rethrows when onServe fails by %s',
    async (mode) => {
      const dispose = vi.spyOn(DeadlineScheduler.prototype, 'dispose');
      const failure = new NextRushError('scheduler failed', { code: 'TEST_FAILURE' });
      const app = appWith({
        onServe: () => {
          if (mode === 'throw') throw failure;
          return Promise.reject(failure);
        },
      });
      const signalsBefore = process.listenerCount('SIGTERM');

      await expect(
        serve(app, {
          port: 0,
          timeout: 1000,
          gracefulShutdown: true,
          onListen: () => trace.push('onListen'),
        })
      ).rejects.toBe(failure);

      expect(trace).toEqual(['setup', 'bind', 'stop', 'destroy']);
      expect(app.isClosed).toBe(true);
      expect(dispose).toHaveBeenCalledTimes(1);
      expect(process.listenerCount('SIGTERM')).toBe(signalsBefore);
    }
  );

  it('destroys served extensions when onListen throws after onServe', async () => {
    const failure = new NextRushError('onListen failed', { code: 'TEST_FAILURE' });
    await expect(
      serve(appWith(), {
        port: 0,
        onListen: () => {
          throw failure;
        },
      })
    ).rejects.toBe(failure);
    expect(trace).toEqual(['setup', 'bind', 'serve', 'stop', 'destroy']);
  });

  it('keeps the onServe failure when stopping the server also fails', async () => {
    stopError = new NextRushError('stop failed', { code: 'TEST_CLEANUP' });
    const failure = new NextRushError('scheduler failed', { code: 'TEST_FAILURE' });
    const app = appWith({
      onServe: () => {
        throw failure;
      },
    });

    await expect(serve(app, { port: 0 })).rejects.toBe(failure);
    expect(app.isClosed).toBe(true);
  });
});
