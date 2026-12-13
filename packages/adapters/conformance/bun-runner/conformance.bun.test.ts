import { afterEach, describe, expect, test } from 'bun:test';
import { request as httpRequest, type IncomingMessage } from 'node:http';
import { createApp } from '@nextrush/core';
import { createRouter } from '@nextrush/router';
import { createHandler, serve } from '@nextrush/adapter-bun';
import { bodyParser } from '@nextrush/body-parser';
import type { ServerInstance } from '@nextrush/adapter-bun';
import { detectRuntime, getRuntimeCapabilities } from '@nextrush/runtime';
import {
  buildConformanceApp,
  defineConformanceSuite,
  scenarioRecords,
  scenarioReport,
} from '@nextrush/adapter-conformance';
import type { ConformanceDriver, Configure, DispatchInit, DispatchResult } from '@nextrush/adapter-conformance';

let instance: ServerInstance | undefined;

afterEach(async () => {
  await instance?.close();
  instance = undefined;
});

describe('sanity: runs under the real Bun runtime', () => {
  test('detectRuntime() reports bun', () => {
    expect(detectRuntime()).toBe('bun');
  });
});

async function rawFetch(port: number, init?: DispatchInit): Promise<Response> {
  return fetch(`http://127.0.0.1:${String(port)}${init?.path ?? '/'}`, {
    method: init?.method ?? 'GET',
    headers: init?.headers,
    redirect: 'manual',
    ...(init?.body !== undefined ? { body: init.body } : {}),
  });
}

function toResult(response: Response, bodyText: string): DispatchResult {
  return {
    status: response.status,
    header: (name) => response.headers.get(name) ?? undefined,
    setCookies: () => response.headers.getSetCookie(),
    text: () => bodyText,
  };
}

async function verbatimFetch(port: number, init: DispatchInit): Promise<DispatchResult> {
  const response = await new Promise<IncomingMessage>((resolve, reject) => {
    const req = httpRequest(
      {
        host: '127.0.0.1',
        port,
        path: init.path ?? '/',
        method: init.method ?? 'GET',
        headers: init.headers,
      },
      resolve
    );
    req.on('error', reject);
    if (init.body !== undefined) req.write(init.body);
    req.end();
  });

  const chunks: Buffer[] = [];
  for await (const chunk of response) chunks.push(chunk as Buffer);

  return {
    status: response.statusCode ?? 0,
    header: (name) => {
      const value = response.headers[name.toLowerCase()];
      return Array.isArray(value) ? value.join(', ') : value;
    },
    setCookies: () => response.headers['set-cookie'] ?? [],
    text: () => Buffer.concat(chunks).toString('utf8'),
  };
}

const realBunDriver: ConformanceDriver = {
  name: 'bun',
  transport: 'socket',
  runtimeFidelity: 'real-runtime',
  handlerTimeout504: true,
  teardownOnShutdown: true,
  transportAbortFiresSignal: true,
  honorsCloudflareIp: false,
  honorsPostHandlerHeaderWrite: true,
  rawRequestTarget: getRuntimeCapabilities().rawRequestTarget,

  async dispatch(configure: Configure, init?: DispatchInit): Promise<DispatchResult> {
    const app = buildConformanceApp(init);
    configure(app);
    if (init?.beforeBoot === true) {
      const bare = Bun.serve({ port: 0, fetch: createHandler(app) });
      try {
        const res = await rawFetch(bare.port, init);
        return toResult(res, await res.text());
      } finally {
        await bare.stop(true);
      }
    }
    const server = await serve(app, { port: 0 });
    try {
      if (init?.verbatimTarget === true) return await verbatimFetch(server.port, init);
      const res = await rawFetch(server.port, init);
      const bodyText = await res.text();
      return toResult(res, bodyText);
    } finally {
      await server.close();
    }
  },

  async abortFiresSignal(): Promise<boolean> {
    let fired = false;
    const app = createApp();
    app.use(async (ctx) => {
      const signal = ctx.signal;
      await new Promise<void>((resolve) => {
        if (signal.aborted) {
          fired = true;
          resolve();
          return;
        }
        signal.addEventListener('abort', () => {
          fired = true;
          resolve();
        }, { once: true });
      });
    });
    const server = await serve(app, { port: 0 });
    try {
      const controller = new AbortController();
      const pending = fetch(`http://127.0.0.1:${String(server.port)}/`, { signal: controller.signal });
      setTimeout(() => controller.abort(), 10);
      await pending.catch(() => undefined);
      await new Promise((r) => setTimeout(r, 50));
    } finally {
      await server.close();
    }
    return fired;
  },

  async timeoutResult(): Promise<{ status: number; signalFired: boolean }> {
    let signalFired = false;
    const app = createApp();
    app.use(async (ctx) => {
      const signal = ctx.signal;
      await new Promise<void>((resolve) => {
        signal.addEventListener('abort', () => {
          signalFired = true;
          resolve();
        }, { once: true });
      });
    });
    const server = await serve(app, { port: 0, timeout: 10 });
    try {
      const res = await rawFetch(server.port);
      return { status: res.status, signalFired };
    } finally {
      await server.close();
    }
  },

  async committedResponseOutlivesTimeout(): Promise<{ status: number; body: unknown }> {
    const app = createApp();
    app.use(async (ctx) => {
      await Promise.resolve();
      ctx.json({ ok: true });
      await new Promise<void>((resolve) => setTimeout(resolve, 40));
    });
    const server = await serve(app, { port: 0, timeout: 10 });
    try {
      const res = await rawFetch(server.port);
      return { status: res.status, body: await res.json() };
    } finally {
      await server.close();
    }
  },
};

describe('bun adapter — full cross-adapter conformance suite on real Bun', () => {
  defineConformanceSuite(realBunDriver);

  test('proof levels', () => {
    // eslint-disable-next-line no-console -- this runner's report IS the output
    console.log(scenarioReport());
    expect(scenarioRecords().length).toBeGreaterThan(0);
  });
});

describe('bun adapter — lazy body parsing on real Bun (RFC-047)', () => {
  test('an unread body is never parsed, so malformed JSON answers 200', async () => {
    const app = createApp({ router: createRouter() });
    app.use(bodyParser({ lazy: true }));
    app.post('/unread', (ctx) => {
      ctx.json({ read: false });
    });

    const server = await serve(app, { port: 0, timeout: 10 });
    try {
      const res = await rawFetch(server.port, {
        method: 'POST',
        path: '/unread',
        headers: { 'content-type': 'application/json' },
        body: '{"broken": ',
      });
      expect(res.status).toBe(200);
      expect(await res.json()).toEqual({ read: false });
    } finally {
      await server.close();
    }
  });

  test('readBody() parses a valid body and keeps the eager error envelope', async () => {
    const app = createApp({ router: createRouter() });
    app.use(bodyParser({ lazy: true }));
    app.post('/read', async (ctx) => {
      ctx.json({ body: await ctx.readBody() });
    });

    const server = await serve(app, { port: 0, timeout: 10 });
    try {
      const ok = await rawFetch(server.port, {
        method: 'POST',
        path: '/read',
        headers: { 'content-type': 'application/json' },
        body: '{"a":1}',
      });
      expect(ok.status).toBe(200);
      expect(await ok.json()).toEqual({ body: { a: 1 } });

      const bad = await rawFetch(server.port, {
        method: 'POST',
        path: '/read',
        headers: { 'content-type': 'application/json' },
        body: '{"broken": ',
      });
      expect(bad.status).toBe(400);
      expect(await bad.json()).toMatchObject({ code: 'INVALID_JSON', status: 400 });
    } finally {
      await server.close();
    }
  });
});

describe('bun direct-stream pull-through', () => {
  const CHUNK = new Uint8Array(1024 * 1024).fill(120);

  test('streams more than the 64 MiB pre-pull pending bound to completion', async () => {
    const app = createApp({ router: createRouter() });
    const chunks = 72;
    app.get('/big', (ctx) =>
      ctx.stream(async (writer) => {
        for (let i = 0; i < chunks; i++) {
          await writer.write(CHUNK);
        }
      })
    );

    const server = await serve(app, { port: 0 });
    try {
      const res = await fetch(`http://127.0.0.1:${String(server.port)}/big`);
      expect(res.status).toBe(200);
      const body = await res.arrayBuffer();
      expect(body.byteLength).toBe(chunks * CHUNK.byteLength);
    } finally {
      await server.close();
    }
  });

  test('a producer error before the first write still answers 500', async () => {
    const app = createApp({ router: createRouter() });
    app.get('/early-error', (ctx) =>
      ctx.stream(async () => {
        throw new Error('boom-before-write');
      })
    );

    const server = await serve(app, { port: 0 });
    try {
      const res = await fetch(`http://127.0.0.1:${String(server.port)}/early-error`);
      expect(res.status).toBe(500);
      const body = (await res.json()) as { code?: string };
      expect(body.code).toBe('INTERNAL_ERROR');
    } finally {
      await server.close();
    }
  });

  test('a HEAD producer writing a large first chunk resumes after bodyless cancellation', async () => {
    const app = createApp({ router: createRouter() });
    let cleaned = false;
    app.head('/big-head', (ctx) =>
      ctx.stream(async (writer) => {
        try {
          await writer.write(new Uint8Array(1024 * 1024 + 1).fill(120));
        } catch (err) {
          if (err instanceof Error && err.name === 'StreamAbortedError') cleaned = true;
          throw err;
        }
      })
    );

    const server = await serve(app, { port: 0 });
    try {
      const res = await fetch(`http://127.0.0.1:${String(server.port)}/big-head`, { method: 'HEAD' });
      expect(res.status).toBe(200);
      const deadline = Date.now() + 3000;
      while (!cleaned && Date.now() < deadline) {
        await new Promise((resolve) => setTimeout(resolve, 20));
      }
      expect(cleaned).toBe(true);
    } finally {
      await server.close();
    }
  });

  test('a producer error after the first write errors the stream instead of ending it cleanly', async () => {
    const app = createApp({ router: createRouter() });
    app.get('/fail-after-write', (ctx) =>
      ctx.stream(async (writer) => {
        await writer.write(new TextEncoder().encode('CHUNK1'));
        throw new Error('producer-boom');
      })
    );

    const server = await serve(app, { port: 0 });
    try {
      let rejected = false;
      try {
        const res = await fetch(`http://127.0.0.1:${String(server.port)}/fail-after-write`);
        await res.text();
      } catch {
        rejected = true;
      }
      expect(rejected).toBe(true);
    } finally {
      await server.close();
    }
  });

  test('client disconnect aborts the background producer', async () => {
    const app = createApp({ router: createRouter() });
    let producerAborted = false;
    app.get('/slow', (ctx) =>
      ctx.stream(async (writer) => {
        try {
          for (let i = 0; i < 10000; i++) {
            await writer.write(CHUNK);
            await new Promise((resolve) => setTimeout(resolve, 5));
          }
        } catch (err) {
          if (err instanceof Error && err.name === 'StreamAbortedError') producerAborted = true;
          throw err;
        }
      })
    );

    const server = await serve(app, { port: 0 });
    try {
      const controller = new AbortController();
      const res = await fetch(`http://127.0.0.1:${String(server.port)}/slow`, {
        signal: controller.signal,
      });
      expect(res.status).toBe(200);
      const reader = res.body!.getReader();
      await reader.read();
      controller.abort();
      try {
        await reader.read();
      } catch {
        // expected after abort
      }
      const deadline = Date.now() + 3000;
      while (!producerAborted && Date.now() < deadline) {
        await new Promise((resolve) => setTimeout(resolve, 20));
      }
      expect(producerAborted).toBe(true);
    } finally {
      await server.close();
    }
  });
});
