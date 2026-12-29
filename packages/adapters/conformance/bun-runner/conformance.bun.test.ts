import { afterEach, describe, expect, test } from 'bun:test';
import { request as httpRequest, type IncomingMessage } from 'node:http';
import { connect as netConnect } from 'node:net';
import { createApp } from '@nextrush/core';
import { createRouter } from '@nextrush/router';
import { createHandler, serve } from '@nextrush/adapter-bun';
import { bodyParser } from '@nextrush/body-parser';
import { stream } from '@nextrush/stream';
import type { ServerInstance } from '@nextrush/adapter-bun';
import { detectRuntime, getRuntimeCapabilities } from '@nextrush/runtime/core';
import {
  EXPECTED_CONFORMANCE_SCENARIO_COUNT,
  buildConformanceApp,
  defineConformanceSuite,
  scenarioRecords,
  scenarioReport,
} from '@nextrush/adapter-conformance';
import { computeConformanceManifestHash } from '../src/scenario';
import { CONFORMANCE_MANIFEST_HASH, EXPECTED_CONFORMANCE_SCENARIO_IDS } from '../src/suite';
import type { ConformanceDriver, Configure, DispatchInit, DispatchResult } from '@nextrush/adapter-conformance';
import { toHeaders, toResult } from '../src/drivers/_shared';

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
    headers: toHeaders(init?.headers),
    redirect: 'manual',
    ...(init?.body !== undefined ? { body: init.body } : {}),
  });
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
  platformEnforcedBodyLimit: true,
  rawRequestTarget: getRuntimeCapabilities().rawRequestTarget,

  async dispatch(configure: Configure, init?: DispatchInit): Promise<DispatchResult> {
    const app = buildConformanceApp(init);
    configure(app);
    if (init?.beforeBoot === true) {
      const bare = Bun.serve({ port: 0, fetch: createHandler(app) });
      try {
        if (bare.port === undefined) {
          throw new Error('Bun.serve did not bind an ephemeral port');
        }
        const res = await rawFetch(bare.port, init);
        return toResult(res, await res.text());
      } finally {
        await bare.stop(true);
      }
    }
    const server = await serve(
      app,
      init?.timeout !== undefined ? { port: 0, timeout: init.timeout } : { port: 0 }
    );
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
    const records = scenarioRecords();
    expect(records.length).toBe(EXPECTED_CONFORMANCE_SCENARIO_COUNT);
    expect(records.map((record) => record.scenario)).toEqual([...EXPECTED_CONFORMANCE_SCENARIO_IDS]);
    expect(computeConformanceManifestHash(records.map((record) => record.scenario))).toBe(
      CONFORMANCE_MANIFEST_HASH
    );
    expect(records.every((r) => r.satisfied)).toBe(true);
    expect(records.every((r) => r.transport === 'socket')).toBe(true);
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

describe('bug regression — real-world scenarios over a real socket', () => {
  test('handler can probe invalid header names and freeze ctx.headers without throwing', async () => {
    const app = createApp({ router: createRouter() });
    app.get('/headers', (ctx) => {
      const invalidGet = ctx.headers['x bad'];
      const invalidHas = 'x bad' in ctx.headers;
      const emptyGet = ctx.headers[''];
      Object.freeze(ctx.headers);
      ctx.json({
        invalidGet: invalidGet ?? null,
        invalidHas,
        emptyGet: emptyGet ?? null,
        xa: ctx.headers['x-a'] ?? null,
        keys: Object.keys(ctx.headers).sort(),
      });
    });
    const server = await serve(app, { port: 0 });
    try {
      const res = await fetch(`http://127.0.0.1:${String(server.port)}/headers`, {
        headers: { 'x-a': '1' },
      });
      expect(res.status).toBe(200);
      const body = (await res.json()) as {
        invalidGet: unknown;
        invalidHas: boolean;
        emptyGet: unknown;
        xa: unknown;
        keys: string[];
      };
      expect(body.invalidGet).toBeNull();
      expect(body.invalidHas).toBe(false);
      expect(body.emptyGet).toBeNull();
      expect(body.xa).toBe('1');
      expect(body.keys).toContain('x-a');
    } finally {
      await server.close();
    }
  });

  test('timed-out native/fallback response does not leak context headers or invoke error handler late', async () => {
    const app = createApp({ router: createRouter() });
    let errorHandlerCalls = 0;
    app.use((ctx, next) => {
      ctx.set('x-ctx', 'leaked');
      return next();
    });
    app.get('/hang', async () => {
      await new Promise((resolve) => setTimeout(resolve, 200));
      throw new Error('late boom');
    });
    app.setErrorHandler((_err, ctx) => {
      errorHandlerCalls++;
      ctx.status = 500;
      ctx.json({ error: 'handled' });
    });
    const server = await serve(app, { port: 0, timeout: 50 });
    try {
      const res = await fetch(`http://127.0.0.1:${String(server.port)}/hang`);
      expect(res.status).toBe(504);
      expect(res.headers.get('x-ctx')).toBeNull();
      await new Promise((resolve) => setTimeout(resolve, 300));
      expect(errorHandlerCalls).toBe(0);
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
      stream(ctx, async (writer) => {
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
      stream(ctx, async () => {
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
      stream(ctx, async (writer) => {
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
      const isCleaned = (): boolean => cleaned;
      const deadline = Date.now() + 3000;
      while (!isCleaned() && Date.now() < deadline) {
        await new Promise((resolve) => setTimeout(resolve, 20));
      }
      expect(isCleaned()).toBe(true);
    } finally {
      await server.close();
    }
  });

  test('a producer error after the first write errors the stream instead of ending it cleanly', async () => {
    const app = createApp({ router: createRouter() });
    app.get('/fail-after-write', (ctx) =>
      stream(ctx, async (writer) => {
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
      stream(ctx, async (writer) => {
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
      const isProducerAborted = (): boolean => producerAborted;
      const deadline = Date.now() + 3000;
      while (!isProducerAborted() && Date.now() < deadline) {
        await new Promise((resolve) => setTimeout(resolve, 20));
      }
      expect(isProducerAborted()).toBe(true);
    } finally {
      await server.close();
    }
  });
});

describe('SEC-001 — Bun native parametric routes fail closed on dot-segment req.params', () => {
  function rawTcpGet(port: number, target: string): Promise<{ status: number; body: string }> {
    return new Promise((resolve, reject) => {
      const socket = netConnect(port, '127.0.0.1', () => {
        socket.write(`GET ${target} HTTP/1.1\r\nHost: 127.0.0.1:${String(port)}\r\nConnection: close\r\n\r\n`);
      });
      let raw = '';
      socket.setEncoding('utf8');
      socket.on('data', (chunk) => {
        raw += typeof chunk === 'string' ? chunk : chunk.toString('utf8');
      });
      socket.on('end', () => {
        const sep = raw.indexOf('\r\n\r\n');
        const head = sep === -1 ? raw : raw.slice(0, sep);
        resolve({
          status: Number.parseInt(head.split(' ')[1] ?? '0', 10),
          body: sep === -1 ? '' : raw.slice(sep + 4),
        });
      });
      socket.on('error', reject);
    });
  }

  test('rejects ., .., %2e, and %2e%2e in Bun native route params with 400 before middleware/handler while allowing valid 1..5 segments', async () => {
    const app = createApp({ router: createRouter() });
    let middlewareCalls = 0;
    let handlerCalls = 0;

    app.get(
      '/files/:dir/:file',
      (ctx, next) => {
        middlewareCalls++;
        if (!ctx.path.startsWith('/files/')) {
          ctx.status = 403;
          ctx.json({ forbidden: true });
          return;
        }
        return next();
      },
      (ctx) => {
        handlerCalls++;
        ctx.json({ served: true, path: ctx.path, params: ctx.params });
      }
    );

    app.get('/users/:id', (ctx) => {
      handlerCalls++;
      ctx.json({ id: ctx.params.id });
    });

    const mounted = createRouter();
    mounted.get('/items/:id', (ctx) => {
      handlerCalls++;
      ctx.json({ mountedId: ctx.params.id });
    });
    app.route('/mounted', mounted);

    app.get('/ranges/:span', (ctx) => {
      ctx.json({ span: ctx.params.span });
    });

    const server = await serve(app, { port: 0 });
    try {
      const port = server.port;
      for (const badTarget of [
        '/files/%2e%2e/secret',
        '/files/a/%2e%2e',
        '/files/a/..',
        '/files/./secret',
        '/files/a/..#frag',
        '/files/a/.#frag',
        '/mounted/items/..#frag',
        '/mounted/items/%2e%2e#frag',
        '/users/%2e',
        '/users/.',
        '/users/..',
        '/users/..#frag',
        '/users/%2e%2e#frag',
        '/users/.#frag',
        '/users/%2e#frag',
      ]) {
        const res = await rawTcpGet(port, badTarget);
        expect(res.status).toBe(400);
      }

      expect(middlewareCalls).toBe(0);
      expect(handlerCalls).toBe(0);

      const fragUser = await rawTcpGet(port, '/users/a#b');
      expect(fragUser.status).toBe(200);
      expect(JSON.parse(fragUser.body)).toEqual({ id: 'a' });

      for (const safeFragTarget of [
        '/users/alice#sec%2e1',
        '/users/alice#a\\b',
        '/users/alice#%00',
      ]) {
        const res = await rawTcpGet(port, safeFragTarget);
        expect(res.status).toBe(200);
        expect(JSON.parse(res.body)).toEqual({ id: 'alice' });
      }

      const doubleEncodedDot = await rawTcpGet(port, '/files/%252e/secret');
      expect(doubleEncodedDot.status).toBe(200);
      expect(JSON.parse(doubleEncodedDot.body).params).toEqual({
        dir: '%2e',
        file: 'secret',
      });

      const goodFile = await rawTcpGet(port, '/files/docs/readme');
      expect(goodFile.status).toBe(200);
      expect(JSON.parse(goodFile.body)).toEqual({
        served: true,
        path: '/files/docs/readme',
        params: { dir: 'docs', file: 'readme' },
      });

      const goodRange = await rawTcpGet(port, '/ranges/1..5');
      expect(goodRange.status).toBe(200);
      expect(JSON.parse(goodRange.body)).toEqual({ span: '1..5' });
    } finally {
      await server.close();
    }
  });
});
