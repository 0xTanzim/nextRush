import { createServer } from 'node:http';
import { connect, type AddressInfo } from 'node:net';
import { createApp, NextRushError, type Application, type Extension } from '@nextrush/core';
import { createRestartableApp } from '@nextrush/core/restartable';
import { registerAxCaptureProvider } from '@nextrush/runtime/core';
import { toFetchHandler } from '@nextrush/runtime/web';
import { afterEach, describe, expect, it } from 'vitest';
import { createHandler, listen, serve, type ServerInstance } from '../adapter';

const HOST = '127.0.0.1';
const open: ServerInstance[] = [];

afterEach(async () => {
  registerAxCaptureProvider(undefined);
  await Promise.all(open.splice(0).map((instance) => instance.close()));
});

async function freePort(): Promise<number> {
  const probe = createServer();
  await new Promise<void>((resolve) => probe.listen(0, HOST, resolve));
  const { port } = probe.address() as AddressInfo;
  await new Promise((resolve) => probe.close(resolve));
  return port;
}

function accepts(port: number): Promise<boolean> {
  return new Promise((resolve) => {
    const socket = connect(port, HOST);
    socket.once('connect', () => {
      socket.destroy();
      resolve(true);
    });
    socket.once('error', () => {
      resolve(false);
    });
  });
}

function appWith(trace: string[], overrides: Partial<Extension> = {}, app: Application = createApp()): Application {
  app.use((ctx) => {
    ctx.json({ ok: true });
  });
  app.extend({
    name: 'jobs',
    setup: () => {
      trace.push('setup');
    },
    onServe: () => {
      trace.push('serve');
    },
    destroy: () => {
      trace.push('destroy');
    },
    ...overrides,
  });
  return app;
}

describe('node serve() extension onServe hook', () => {
  it('awaits onServe after the socket is bound and before serve() resolves', async () => {
    const trace: string[] = [];
    const port = await freePort();
    const app = appWith(trace, {
      onServe: async () => {
        trace.push(`bound:${String(await accepts(port))}`, `running:${String(app.isRunning)}`);
      },
    });

    open.push(await serve(app, { port, host: HOST, onListen: () => trace.push('onListen') }));

    expect(trace).toEqual(['setup', 'bound:true', 'running:true', 'onListen']);
  });

  it('runs onServe through listen() and reusePort', async () => {
    const first: string[] = [];
    open.push(await listen(appWith(first), 0));
    const second: string[] = [];
    open.push(await serve(appWith(second), { port: 0, host: HOST, reusePort: true }));

    expect(first).toEqual(['setup', 'serve']);
    expect(second).toEqual(['setup', 'serve']);
  });

  it('does not run onServe for ready(), createHandler(), or fetch dispatch', async () => {
    const trace: string[] = [];
    const app = appWith(trace);
    await app.ready();

    const handler = createHandler(app);
    const external = createServer(handler);
    await new Promise<void>((resolve) => external.listen(0, HOST, resolve));
    const { port } = external.address() as AddressInfo;
    const res = await fetch(`http://${HOST}:${String(port)}/`);
    await res.text();
    external.closeAllConnections();
    await new Promise((resolve) => external.close(resolve));
    handler.dispose();
    const fetched = await toFetchHandler(app)(new Request('http://localhost/'));

    expect([res.status, fetched.status]).toEqual([200, 200]);
    expect(trace).toEqual(['setup']);
    await app.close();
  });

  it('does not run onServe when an AX capture stub intercepts serve()', async () => {
    const trace: string[] = [];
    const app = appWith(trace);
    await app.ready();
    const stub = { close: () => Promise.resolve() };
    registerAxCaptureProvider(() => () => stub);

    expect(await serve(app, { port: 0, host: HOST })).toBe(stub);
    expect(trace).toEqual(['setup']);
  });

  it('does not run onServe when binding fails', async () => {
    const holder = await serve(createApp(), { port: 0, host: HOST });
    open.push(holder);
    const trace: string[] = [];

    await expect(serve(appWith(trace), { port: holder.port, host: HOST })).rejects.toMatchObject({
      code: 'EADDRINUSE',
    });
    expect(trace).toEqual(['setup']);
  });

  it.each(['throw', 'reject'] as const)(
    'releases the socket, destroys extensions, and rethrows when onServe fails by %s',
    async (mode) => {
      const trace: string[] = [];
      const port = await freePort();
      const failure = new NextRushError('scheduler failed', { code: 'TEST_FAILURE' });
      const app = appWith(trace, {
        onServe: () => {
          if (mode === 'throw') throw failure;
          return Promise.reject(failure);
        },
      });
      const signalsBefore = process.listenerCount('SIGTERM');

      await expect(
        serve(app, {
          port,
          host: HOST,
          gracefulShutdown: true,
          loadShedding: true,
          onListen: () => trace.push('onListen'),
        })
      ).rejects.toBe(failure);

      expect(await accepts(port)).toBe(false);
      expect(trace).toEqual(['setup', 'destroy']);
      expect(app.isClosed).toBe(true);
      expect(process.listenerCount('SIGTERM')).toBe(signalsBefore);
    }
  );

  it('destroys served extensions when onListen throws after onServe', async () => {
    const trace: string[] = [];
    const failure = new NextRushError('onListen failed', { code: 'TEST_FAILURE' });
    const app = appWith(trace);

    await expect(
      serve(app, {
        port: 0,
        host: HOST,
        onListen: () => {
          throw failure;
        },
      })
    ).rejects.toBe(failure);
    expect(trace).toEqual(['setup', 'serve', 'destroy']);
  });

  it('keeps the onServe failure when cleanup also fails', async () => {
    const failure = new NextRushError('scheduler failed', { code: 'TEST_FAILURE' });
    const app = appWith([], {
      onServe: () => {
        throw failure;
      },
    });
    const close = app.close.bind(app);
    app.close = async (options) => {
      await close(options);
      throw new NextRushError('cleanup failed', { code: 'TEST_CLEANUP' });
    };

    await expect(serve(app, { port: 0, host: HOST })).rejects.toBe(failure);
    expect(app.isClosed).toBe(true);
  });

  it('runs onServe again after a restartable app is served in a new epoch', async () => {
    const trace: string[] = [];
    const app = appWith(trace, {}, createRestartableApp());
    for (let cycle = 0; cycle < 2; cycle++) {
      if (cycle > 0) appWith(trace, {}, app);
      const instance = await serve(app, { port: 0, host: HOST });
      await instance.close();
    }
    expect(trace).toEqual(['setup', 'serve', 'destroy', 'setup', 'serve', 'destroy']);
  });
});
