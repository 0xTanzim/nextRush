import { STREAM_SINK_KEY } from '@nextrush/stream';
import { describe, expect, it, vi } from 'vitest';
import { createApp } from '@nextrush/core';
import { createRouter } from '@nextrush/router';
import { DeadlineScheduler } from '@nextrush/runtime/core';
import { buildBunNativeRoutes, serve } from '../adapter';

describe('Bun server and direct stream lifecycle', () => {
  it('disposes native and web deadline schedulers on reload and close', async () => {
    const originalBun = (globalThis as Record<string, unknown>).Bun;
    const dispose = vi.spyOn(DeadlineScheduler.prototype, 'dispose');
    const server = {
      port: 8080,
      hostname: 'localhost',
      stop: vi.fn(),
      reload: vi.fn(),
    };
    (globalThis as Record<string, unknown>).Bun = {
      serve: () => server,
    };
    try {
      const app = createApp({ router: createRouter() });
      app.get('/x', (ctx) => ctx.send('x'));
      const instance = await serve(app, { port: 8080 });

      instance.reload({ timeout: 10 });
      expect(server.reload).toHaveBeenCalledWith(
        expect.objectContaining({
          routes: expect.objectContaining({
            '/x': expect.objectContaining({ GET: expect.any(Function) }),
          }),
        })
      );
      expect(dispose).toHaveBeenCalledTimes(1);

      await instance.close();
      expect(dispose).toHaveBeenCalledTimes(2);
    } finally {
      dispose.mockRestore();
      if (originalBun === undefined) delete (globalThis as Record<string, unknown>).Bun;
      else (globalThis as Record<string, unknown>).Bun = originalBun;
    }
  });

  it('drops retired deadline scheduler disposer after reload once in-flight requests drain', async () => {
    const originalBun = (globalThis as Record<string, unknown>).Bun;
    const dispose = vi.spyOn(DeadlineScheduler.prototype, 'dispose');
    let capturedRoutes: Record<string, Record<string, (req: Request, srv: unknown) => Response | Promise<Response>>> | undefined;
    const server = {
      port: 8080,
      hostname: 'localhost',
      stop: vi.fn(),
      reload: vi.fn(),
    };
    (globalThis as Record<string, unknown>).Bun = {
      serve: (opts: { routes?: typeof capturedRoutes }) => {
        capturedRoutes = opts.routes;
        return server;
      },
    };
    let releaseSlow!: () => void;
    let enteredSlow!: () => void;
    const slowEntered = new Promise<void>((resolve) => {
      enteredSlow = resolve;
    });
    const slowGate = new Promise<void>((resolve) => {
      releaseSlow = resolve;
    });
    try {
      const app = createApp({ router: createRouter() });
      app.get('/slow', async (ctx) => {
        enteredSlow();
        await slowGate;
        ctx.send('done');
      });
      const instance = await serve(app, { port: 8080, timeout: 5000 });
      const slowHandler = capturedRoutes?.['/slow']?.['GET'];
      expect(slowHandler).toBeDefined();

      const pending = slowHandler!(new Request('http://localhost/slow'), server);
      await slowEntered;

      instance.reload({ timeout: 2000 });
      expect(dispose).toHaveBeenCalledTimes(0);

      releaseSlow();
      const res = await pending;
      expect(await res.text()).toBe('done');
      expect(dispose).toHaveBeenCalledTimes(1);

      await instance.close();
      expect(dispose).toHaveBeenCalledTimes(2);
    } finally {
      releaseSlow();
      dispose.mockRestore();
      if (originalBun === undefined) delete (globalThis as Record<string, unknown>).Bun;
      else (globalThis as Record<string, unknown>).Bun = originalBun;
    }
  });

  it('preserves the full mounted original path for lowered routes', async () => {
    const child = createRouter();
    child.get('/x', (ctx) => ctx.json({ path: ctx.path, originalPath: ctx.originalPath }));
    const app = createApp({ router: createRouter() });
    app.route('/api', child);
    await app.ready();

    const routes = buildBunNativeRoutes(app, app.compile(), {}, app.logger);
    const entry = routes?.['/api/x'];
    const handler = entry !== undefined && typeof entry !== 'function' ? entry['GET'] : undefined;
    expect(handler).toBeDefined();
    const response = await handler!(new Request('http://localhost/api/x'), {});
    expect(await response.json()).toEqual({ path: '/x', originalPath: '/api/x' });
  });

  it('rejects pending writes when the stream closes before pulling queued chunks', async () => {
    const originalReadableStream = globalThis.ReadableStream;
    const originalBun = (globalThis as Record<string, unknown>).Bun;
    let capturedSource: { pull?: (ctrl: unknown) => Promise<void>; cancel?: () => void } | undefined;

    class MockDirectReadableStream {
      constructor(source: { pull?: (ctrl: unknown) => Promise<void>; cancel?: () => void }) {
        capturedSource = source;
      }
    }

    (globalThis as Record<string, unknown>).Bun = {};
    globalThis.ReadableStream = MockDirectReadableStream as unknown as typeof ReadableStream;
    try {
      vi.resetModules();
      const { BunContext: FreshBunContext } = await import('../context');
      const ctx = new FreshBunContext(new Request('http://localhost/stream'));
      const sink = (ctx as unknown as Record<symbol, () => {
        writeBytes(bytes: Uint8Array): Promise<void>;
        close(): void;
      }>)[STREAM_SINK_KEY]!();
      const first = sink.writeBytes(new Uint8Array(1024 * 1024));
      const pending = sink.writeBytes(new Uint8Array(1024));
      sink.close();

      await expect(pending).rejects.toMatchObject({ name: 'StreamClosedError' });
      expect(capturedSource).toBeDefined();
      await first;
    } finally {
      globalThis.ReadableStream = originalReadableStream;
      if (originalBun === undefined) delete (globalThis as Record<string, unknown>).Bun;
      else (globalThis as Record<string, unknown>).Bun = originalBun;
      vi.resetModules();
    }
  });

  it('rejects queued backpressure waiters when the pending buffer exceeds 64 MiB', async () => {
    const originalReadableStream = globalThis.ReadableStream;
    const originalBun = (globalThis as Record<string, unknown>).Bun;

    class MockDirectReadableStream {
      source: { pull?: (ctrl: unknown) => Promise<void> };
      constructor(source: { pull?: (ctrl: unknown) => Promise<void> }) {
        this.source = source;
      }
    }

    (globalThis as Record<string, unknown>).Bun = {};
    globalThis.ReadableStream = MockDirectReadableStream as unknown as typeof ReadableStream;
    try {
      vi.resetModules();
      const { BunContext: FreshBunContext } = await import('../context');
      const ctx = new FreshBunContext(new Request('http://localhost/stream'));
      const sink = (ctx as unknown as Record<symbol, () => {
        writeBytes(bytes: Uint8Array): Promise<void>;
      }>)[STREAM_SINK_KEY]!();
      const pending = sink.writeBytes(new Uint8Array(64 * 1024 * 1024));

      await expect(sink.writeBytes(new Uint8Array(1))).rejects.toMatchObject({
        name: 'StreamBufferOverflowError',
      });
      await expect(pending).rejects.toMatchObject({ name: 'StreamBufferOverflowError' });
    } finally {
      globalThis.ReadableStream = originalReadableStream;
      if (originalBun === undefined) delete (globalThis as Record<string, unknown>).Bun;
      else (globalThis as Record<string, unknown>).Bun = originalBun;
      vi.resetModules();
    }
  });

  it('rejects queued backpressure waiters when error() is called before pull()', async () => {
    const originalReadableStream = globalThis.ReadableStream;
    const originalBun = (globalThis as Record<string, unknown>).Bun;

    class MockDirectReadableStream {
      source: { pull?: (ctrl: unknown) => Promise<void> };
      constructor(source: { pull?: (ctrl: unknown) => Promise<void> }) {
        this.source = source;
      }
    }

    (globalThis as Record<string, unknown>).Bun = {};
    globalThis.ReadableStream = MockDirectReadableStream as unknown as typeof ReadableStream;
    try {
      vi.resetModules();
      const { BunContext: FreshBunContext } = await import('../context');
      const ctx = new FreshBunContext(new Request('http://localhost/stream'));
      const sink = (ctx as unknown as Record<symbol, () => {
        writeBytes(bytes: Uint8Array): Promise<void>;
        error(err: unknown): void;
      }>)[STREAM_SINK_KEY]!();
      const first = sink.writeBytes(new Uint8Array(1024 * 1024));
      const waiter = sink.writeBytes(new Uint8Array(1024));
      const boom = new Error('source failed');
      sink.error(boom);

      await first;
      await expect(waiter).rejects.toBe(boom);
    } finally {
      globalThis.ReadableStream = originalReadableStream;
      if (originalBun === undefined) delete (globalThis as Record<string, unknown>).Bun;
      else (globalThis as Record<string, unknown>).Bun = originalBun;
      vi.resetModules();
    }
  });

  it('fails the stream when direct controller write throws synchronously or rejects', async () => {
    const originalReadableStream = globalThis.ReadableStream;
    const originalBun = (globalThis as Record<string, unknown>).Bun;
    let capturedSource:
      | { pull?: (ctrl: { write: (chunk: Uint8Array) => unknown; close: (err?: unknown) => void }) => Promise<void> }
      | undefined;

    class MockDirectReadableStream {
      constructor(source: typeof capturedSource) {
        capturedSource = source;
      }
    }

    (globalThis as Record<string, unknown>).Bun = {};
    globalThis.ReadableStream = MockDirectReadableStream as unknown as typeof ReadableStream;
    try {
      vi.resetModules();
      const { BunContext: FreshBunContext } = await import('../context');

      const syncErr = new Error('sync write boom');
      const ctx1 = new FreshBunContext(new Request('http://localhost/stream-sync'));
      const sink1 = (ctx1 as unknown as Record<symbol, () => {
        writeBytes(bytes: Uint8Array): Promise<void>;
        drive(run: () => Promise<void>, onCancel: () => void): Promise<void>;
      }>)[STREAM_SINK_KEY]!();
      const onCancel1 = vi.fn();
      const close1 = vi.fn();
      let syncCalls = 0;
      void sink1.drive(async () => undefined, onCancel1);
      await sink1.writeBytes(new Uint8Array(1));
      void capturedSource?.pull?.({
        write: () => {
          syncCalls += 1;
          if (syncCalls === 1) return undefined;
          throw syncErr;
        },
        close: close1,
      });
      await Promise.resolve();
      await expect(sink1.writeBytes(new Uint8Array(1))).rejects.toBe(syncErr);
      expect(onCancel1).toHaveBeenCalledTimes(1);
      expect(close1).toHaveBeenCalledWith(syncErr);

      const asyncErr = new Error('async write boom');
      const ctx2 = new FreshBunContext(new Request('http://localhost/stream-async'));
      const sink2 = (ctx2 as unknown as Record<symbol, () => {
        writeBytes(bytes: Uint8Array): Promise<void>;
        drive(run: () => Promise<void>, onCancel: () => void): Promise<void>;
      }>)[STREAM_SINK_KEY]!();
      const onCancel2 = vi.fn();
      const close2 = vi.fn();
      let asyncCalls = 0;
      void sink2.drive(async () => undefined, onCancel2);
      await sink2.writeBytes(new Uint8Array(1));
      void capturedSource?.pull?.({
        write: () => {
          asyncCalls += 1;
          return asyncCalls === 1 ? undefined : Promise.reject(asyncErr);
        },
        close: close2,
      });
      await Promise.resolve();
      await expect(sink2.writeBytes(new Uint8Array(1))).rejects.toBe(asyncErr);
      expect(onCancel2).toHaveBeenCalledTimes(1);
      expect(close2).toHaveBeenCalledWith(asyncErr);
    } finally {
      globalThis.ReadableStream = originalReadableStream;
      if (originalBun === undefined) delete (globalThis as Record<string, unknown>).Bun;
      else (globalThis as Record<string, unknown>).Bun = originalBun;
      vi.resetModules();
    }
  });
});
