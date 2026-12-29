import { createApp } from '@nextrush/core';
import { createRestartableApp } from '@nextrush/core/restartable';
import { createRouter } from '@nextrush/router';
import { createServer, type IncomingMessage, type ServerResponse } from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterEach, describe, expect, it } from 'vitest';
import { createHandler } from '../adapter';
import { createNodeContext } from '../context';

let server: ReturnType<typeof createServer> | undefined;

afterEach(async () => {
  if (server) {
    await new Promise<void>((resolve) => server?.close(() => resolve()));
    server = undefined;
  }
});

async function startServer(listener: (req: IncomingMessage, res: ServerResponse) => void): Promise<string> {
  server = createServer(listener);
  await new Promise<void>((resolve) => server?.listen(0, '127.0.0.1', () => resolve()));
  const { port } = server.address() as AddressInfo;
  return `http://127.0.0.1:${String(port)}`;
}

describe('node createHandler reboot epoch tracking', () => {
  it('rebinds to the fresh boot handler after app.close() and app.ready()', async () => {
    const app = createRestartableApp({ router: createRouter() });
    let generation = 0;
    const registerGen = () => {
      generation += 1;
      const currentGen = generation;
      app.extend({
        name: 'gen-mw',
        setup: ({ app: host }) => {
          host.use(async (ctx, next) => {
            ctx.set('x-boot-gen', String(currentGen));
            await next();
          });
        },
      });
    };

    app.get('/ping', (ctx) => ctx.json({ ok: true }));
    registerGen();

    const handler = createHandler(app, { timeout: 0 });
    const base = await startServer(handler);

    try {
      const res1 = await fetch(`${base}/ping`);
      expect(res1.status).toBe(200);
      expect(res1.headers.get('x-boot-gen')).toBe('1');

      await app.close();
      registerGen();
      await app.ready();

      const res2 = await fetch(`${base}/ping`);
      expect(res2.status).toBe(200);
      expect(res2.headers.get('x-boot-gen')).toBe('2');

      await app.close();
      registerGen();
      await app.ready();

      const res3 = await fetch(`${base}/ping`);
      expect(res3.status).toBe(200);
      expect(res3.headers.get('x-boot-gen')).toBe('3');
    } finally {
      handler.dispose();
      await app.close();
    }
  });

  it('re-boots cleanly when close() races an in-flight boot.ensure() during first dispatch', async () => {
    const app = createRestartableApp({ router: createRouter() });
    let releaseBoot1!: () => void;
    let boot1Started!: () => void;
    const boot1StartedPromise = new Promise<void>((resolve) => {
      boot1Started = resolve;
    });
    const boot1Gate = new Promise<void>((resolve) => {
      releaseBoot1 = resolve;
    });
    let generation = 0;

    const registerBoot = (waitGate: boolean) => {
      generation += 1;
      const gen = generation;
      app.extend({
        name: 'race-gen',
        setup: async ({ app: host }) => {
          if (waitGate) {
            boot1Started();
            await boot1Gate;
          }
          host.use(async (ctx, next) => {
            ctx.set('x-boot-gen', String(gen));
            await next();
          });
        },
      });
    };

    app.get('/ping', (ctx) => ctx.json({ ok: true }));
    registerBoot(true);

    const handler = createHandler(app, { timeout: 0 });
    const base = await startServer(handler);

    try {
      const firstReq = fetch(`${base}/ping`);
      await boot1StartedPromise;
      const closing = app.close();
      releaseBoot1();
      await closing;

      const firstRes = await firstReq;
      expect(firstRes.status).toBe(500);

      registerBoot(false);
      await app.ready();

      const nextRes = await fetch(`${base}/ping`);
      expect(nextRes.status).toBe(200);
      expect(nextRes.headers.get('x-boot-gen')).toBe('2');
    } finally {
      handler.dispose();
      await app.close();
    }
  });

  it('retries bootAndDispatch when app becomes unready between boot.ensure() resolving and committing', async () => {
    const app = createApp({ router: createRouter() });
    app.get('/ping', (ctx) => ctx.json({ ok: true }));

    const readyDescriptor = Object.getOwnPropertyDescriptor(Object.getPrototypeOf(app), 'isReady')!;
    let flipOnce = false;
    let sawResolvedUnready = false;
    const origReady = app.ready.bind(app);
    app.ready = async () => {
      const result = await origReady();
      if (!sawResolvedUnready) {
        flipOnce = true;
      }
      return result;
    };
    Object.defineProperty(app, 'isReady', {
      configurable: true,
      get() {
        const real = Boolean(readyDescriptor.get!.call(app));
        if (real && flipOnce && !sawResolvedUnready) {
          // First call inside boot.ensure().then sees true; second call inside bootAndDispatch sees false once.
          flipOnce = false;
          return real;
        }
        if (real && !flipOnce && !sawResolvedUnready) {
          sawResolvedUnready = true;
          return false;
        }
        return real;
      },
    });

    const handler = createHandler(app, { timeout: 0 });
    const base = await startServer(handler);

    try {
      const res = await fetch(`${base}/ping`);
      expect(res.status).toBe(200);
      expect(await res.json()).toEqual({ ok: true });
      expect(sawResolvedUnready).toBe(true);
    } finally {
      Reflect.deleteProperty(app, 'isReady');
      handler.dispose();
      await app.close();
    }
  });

  it('does not commit stale closure state when app.compile() throws during bootAndDispatch', async () => {
    const app = createApp({ router: createRouter() });
    app.get('/ping', (ctx) => ctx.json({ ok: true }));

    const origCompile = app.compile.bind(app);
    let failOnce = true;
    app.compile = (() => {
      if (failOnce) {
        failOnce = false;
        throw new Error('transient-compile-error');
      }
      return origCompile();
    }) as typeof app.compile;

    const handler = createHandler(app, { timeout: 0 });
    const base = await startServer(handler);

    try {
      const failed = await fetch(`${base}/ping`);
      expect(failed.status).toBe(500);

      const recovered = await fetch(`${base}/ping`);
      expect(recovered.status).toBe(200);
      expect(await recovered.json()).toEqual({ ok: true });
    } finally {
      handler.dispose();
      await app.close();
    }
  });

  it('bounds bootAndDispatch retries and responds with 503 instead of spinning when app stays unready after ready()', async () => {
    const app = createRestartableApp();
    app.use((ctx) => ctx.json({ ok: true }));
    const origReady = app.ready.bind(app);
    app.ready = async () => {
      await origReady();
      await app.close();
      return app;
    };

    const handler = createHandler(app, { timeout: 0 });
    const base = await startServer(handler);
    try {
      const res = await fetch(`${base}/`, {
        signal: AbortSignal.timeout(2_000),
      });
      expect(res.status).toBe(503);
      const body = (await res.json()) as { schema?: string; code?: string };
      expect(body.schema).toBe('nextrush.error.v1');
    } finally {
      handler.dispose();
    }
  });
});

describe('NodeContext client IP parsing for array headers', () => {
  it('joins array-valued x-forwarded-for headers with ", " per RFC 9110', () => {
    const req = {
      method: 'GET',
      url: '/ip',
      httpVersionMajor: 1,
      socket: { remoteAddress: '10.0.0.1' },
      headers: {
        'x-forwarded-for': ['203.0.113.99', '198.51.100.10'],
      },
      on: () => req,
    } as unknown as IncomingMessage;
    const res = {
      headersSent: false,
      writableEnded: false,
      destroyed: false,
    } as unknown as ServerResponse;

    const ctx = createNodeContext(req, res, { proxy: 1 });
    expect(ctx.ip).toBe('198.51.100.10');
  });

  it('handles multi-entry array headers with CIDR trusted proxy lists', () => {
    const req = {
      method: 'GET',
      url: '/ip',
      httpVersionMajor: 1,
      socket: { remoteAddress: '10.0.0.1' },
      headers: {
        'x-forwarded-for': ['203.0.113.7', '10.0.0.2'],
      },
      on: () => req,
    } as unknown as IncomingMessage;
    const res = {
      headersSent: false,
      writableEnded: false,
      destroyed: false,
    } as unknown as ServerResponse;

    const ctx = createNodeContext(req, res, { proxy: ['10.0.0.0/8'] });
    expect(ctx.ip).toBe('203.0.113.7');
  });
});
