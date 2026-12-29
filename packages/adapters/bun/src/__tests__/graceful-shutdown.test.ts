import { createApp } from '@nextrush/core';
import { createRestartableApp } from '@nextrush/core/restartable';
import { createServer, type Server as NodeHttpServer } from 'node:http';
import { afterEach, describe, expect, it } from 'vitest';
import { serve, type ServerInstance } from '../adapter';

interface StubBunServer {
  port: number;
  hostname: string;
  pendingRequests: number;
  requestIP(request: Request): { address: string; family: string; port: number } | null;
  stop(force?: boolean): Promise<void>;
  reload(options: unknown): void;
}

interface StubBunServeInit {
  port?: number;
  hostname?: string;
  fetch: (request: Request, server: StubBunServer) => Promise<Response>;
  error?: (error: Error) => Response;
}

let stubPortCounter = 36000 + (Date.now() % 4000);
function nextStubPort(): number {
  return stubPortCounter++;
}

async function fetchWithRetry(url: string, attempts = 20): Promise<Response> {
  let lastError: unknown;
  for (let i = 0; i < attempts; i++) {
    try {
      return await fetch(url);
    } catch (err) {
      lastError = err;
      await new Promise((r) => setTimeout(r, 5));
    }
  }
  throw lastError;
}

function installBunServeStub(): { restore: () => void; servers: StubBunServer[] } {
  const g = globalThis as { Bun?: { serve: (init: StubBunServeInit) => StubBunServer } };
  const previous = g.Bun;
  const servers: StubBunServer[] = [];

  g.Bun = {
    serve(init: StubBunServeInit): StubBunServer {
      const httpServer: NodeHttpServer = createServer();
      const boundPort = init.port && init.port > 0 ? init.port : nextStubPort();

      const bunServer: StubBunServer = {
        port: boundPort,
        hostname: init.hostname ?? '127.0.0.1',
        pendingRequests: 0,
        requestIP: () => ({ address: '127.0.0.1', family: 'IPv4', port: 0 }),
        stop: (force?: boolean) =>
          new Promise<void>((resolve) => {
            if (force) httpServer.closeAllConnections();
            httpServer.close(() => resolve());
          }),
        reload: () => undefined,
      };

      httpServer.on('request', (req, res) => {
        const url = `http://127.0.0.1${req.url ?? '/'}`;
        const request = new Request(url, { method: req.method });
        void init.fetch(request, bunServer).then(async (response) => {
          res.statusCode = response.status;
          response.headers.forEach((v, k) => res.setHeader(k, v));
          res.setHeader('Connection', 'close');
          const text = await response.text();
          res.end(text);
        });
      });

      httpServer.listen(boundPort, init.hostname ?? '127.0.0.1');

      servers.push(bunServer);
      return bunServer;
    },
  };

  return {
    servers,
    restore: () => {
      g.Bun = previous;
    },
  };
}

let instance: ServerInstance | undefined;
let stub: ReturnType<typeof installBunServeStub> | undefined;

afterEach(async () => {
  await instance?.close();
  instance = undefined;
  stub?.restore();
  stub = undefined;
});

function listenerCount(signal: NodeJS.Signals): number {
  return process.listenerCount(signal);
}

describe('F-06: Bun serve() — gracefulShutdown option', () => {
  it('installs no signal handler when the option is omitted', async () => {
    stub = installBunServeStub();
    const before = listenerCount('SIGTERM');
    const app = createApp();
    app.use((ctx) => ctx.json({ ok: true }));
    instance = await serve(app, { port: 0 });

    expect(listenerCount('SIGTERM')).toBe(before);
  });

  it('installs handlers for the default signal set when gracefulShutdown: true', async () => {
    stub = installBunServeStub();
    const beforeTerm = listenerCount('SIGTERM');
    const beforeInt = listenerCount('SIGINT');
    const app = createApp();
    app.use((ctx) => ctx.json({ ok: true }));
    instance = await serve(app, { port: 0, gracefulShutdown: true });

    expect(listenerCount('SIGTERM')).toBe(beforeTerm + 1);
    expect(listenerCount('SIGINT')).toBe(beforeInt + 1);
  });

  it('installs a handler only for the configured signal set', async () => {
    stub = installBunServeStub();
    const beforeTerm = listenerCount('SIGTERM');
    const beforeInt = listenerCount('SIGINT');
    const app = createApp();
    app.use((ctx) => ctx.json({ ok: true }));
    instance = await serve(app, {
      port: 0,
      gracefulShutdown: { signals: ['SIGTERM'] },
    });

    expect(listenerCount('SIGTERM')).toBe(beforeTerm + 1);
    expect(listenerCount('SIGINT')).toBe(beforeInt);
  });

  it('removes the handler once close() completes, so repeated cycles do not accumulate listeners', async () => {
    stub = installBunServeStub();
    const before = listenerCount('SIGTERM');
    const app = createRestartableApp();
    app.use((ctx) => ctx.json({ ok: true }));

    const first = await serve(app, { port: 0, gracefulShutdown: true });
    await first.close();
    expect(listenerCount('SIGTERM')).toBe(before);

    const second = await serve(app, { port: 0, gracefulShutdown: true });
    await second.close();
    expect(listenerCount('SIGTERM')).toBe(before);
  });

  it('a real SIGTERM triggers the same drain close() performs, with zero dropped in-flight requests', async () => {
    stub = installBunServeStub();
    const beforeTerm = listenerCount('SIGTERM');
    const app = createApp();
    let released: (() => void) | undefined;
    let handlerStarted: (() => void) | undefined;
    const handlerStartedPromise = new Promise<void>((resolve) => {
      handlerStarted = resolve;
    });
    app.use(async (ctx) => {
      handlerStarted?.();
      await new Promise<void>((resolve) => {
        released = resolve;
      });
      ctx.json({ ok: true });
    });
    const server = await serve(app, {
      port: 0,
      gracefulShutdown: true,
      shutdownTimeout: 2000,
    });
    expect(listenerCount('SIGTERM')).toBe(beforeTerm + 1);

    const inFlight = fetchWithRetry(`http://127.0.0.1:${String(server.port)}/`);
    await handlerStartedPromise;

    process.emit('SIGTERM');
    released?.();

    const res = await inFlight;
    const body = (await res.json()) as { ok: boolean };
    expect(res.status).toBe(200);
    expect(body).toEqual({ ok: true });

    await server.close();
    expect(listenerCount('SIGTERM')).toBe(beforeTerm);
  });
});

describe('RFC-044: Bun drain accounting', () => {
  it('waits on the platform stop promise when in-flight work is visible only through the platform count', async () => {
    stub = installBunServeStub();
    const app = createApp();
    app.use((ctx) => ctx.json({ ok: true }));
    const server = await serve(app, { port: 0, shutdownTimeout: 500 });
    const bunServer = stub.servers[stub.servers.length - 1]!;
    const originalStop = bunServer.stop.bind(bunServer);

    let resolvePlatformStop: (() => void) | undefined;
    bunServer.pendingRequests = 1;
    bunServer.stop = () =>
      new Promise<void>((resolve) => {
        resolvePlatformStop = resolve;
      });

    let closed = false;
    const closePromise = server.close().then(() => {
      closed = true;
    });
    await new Promise((resolve) => setTimeout(resolve, 30));

    expect(closed).toBe(false);

    bunServer.pendingRequests = 0;
    resolvePlatformStop?.();
    await closePromise;
    expect(closed).toBe(true);

    await originalStop(true);
  });

  it('force-closes only after the shutdown timeout while the platform stop promise is still pending', async () => {
    stub = installBunServeStub();
    const app = createApp();
    app.use((ctx) => ctx.json({ ok: true }));
    const server = await serve(app, { port: 0, shutdownTimeout: 60 });
    const bunServer = stub.servers[stub.servers.length - 1]!;
    const originalStop = bunServer.stop.bind(bunServer);

    let forceCalls = 0;
    bunServer.pendingRequests = 1;
    bunServer.stop = (force?: boolean) => {
      if (force) {
        forceCalls++;
        bunServer.pendingRequests = 0;
        return Promise.resolve();
      }
      return new Promise<void>(() => {
      });
    };

    const started = Date.now();
    await server.close();
    const elapsed = Date.now() - started;

    expect(forceCalls).toBe(1);
    expect(elapsed).toBeGreaterThanOrEqual(50);

    await originalStop(true);
  });
});
