import { createApp, type Application } from '@nextrush/core';
import { createRouter } from '@nextrush/router';
import { createHandler, serve, type ServerInstance } from '@nextrush/adapter-deno';
import { bodyParser } from '@nextrush/body-parser';
import { detectRuntime, getRuntimeCapabilities } from '@nextrush/runtime';
import {
  EXPECTED_CONFORMANCE_SCENARIO_COUNT,
  buildConformanceApp,
  defineConformanceSuite,
  scenarioRecords,
  scenarioReport,
} from '@nextrush/adapter-conformance';
import type {
  ConformanceDriver,
  Configure,
  DispatchInit,
  DispatchResult,
} from '@nextrush/adapter-conformance';
import { expect } from '@nextrush/adapter-conformance/test-primitives';

Deno.test('sanity: runs under the real Deno runtime', () => {
  expect(detectRuntime()).toBe('deno');
});

function toHeaders(headers: DispatchInit['headers']): Headers | undefined {
  if (headers === undefined) return undefined;
  const built = new Headers();
  for (const [name, value] of Object.entries(headers)) {
    if (Array.isArray(value)) {
      for (const entry of value) built.append(name, entry);
    } else {
      built.append(name, value);
    }
  }
  return built;
}

async function rawFetch(port: number, init?: DispatchInit): Promise<Response> {
  return await fetch(`http://127.0.0.1:${String(port)}${init?.path ?? '/'}`, {
    method: init?.method ?? 'GET',
    headers: toHeaders(init?.headers),
    redirect: 'manual',
    ...(init?.body === undefined ? {} : { body: init.body }),
  });
}

async function toResult(response: Response): Promise<DispatchResult> {
  const bodyText = await response.text();
  return {
    status: response.status,
    header: (name) => response.headers.get(name) ?? undefined,
    setCookies: () => response.headers.getSetCookie(),
    text: () => bodyText,
  };
}

async function withServer<T>(
  app: Application,
  options: { timeout?: number },
  body: (server: ServerInstance) => Promise<T>
): Promise<T> {
  const server = await serve(app, { port: 0, host: '127.0.0.1', ...options });
  try {
    return await body(server);
  } finally {
    await server.close();
  }
}

const ENCODER = new TextEncoder();

async function readToEof(conn: Deno.TcpConn): Promise<string> {
  const decoder = new TextDecoder();
  const buffer = new Uint8Array(4096);
  let raw = '';
  for (;;) {
    const read = await conn.read(buffer);
    if (read === null) return raw;
    raw += decoder.decode(buffer.subarray(0, read), { stream: true });
  }
}

function decodeChunked(raw: string): string {
  let decoded = '';
  let index = 0;
  while (index < raw.length) {
    const sizeEnd = raw.indexOf('\r\n', index);
    if (sizeEnd === -1) break;
    const size = Number.parseInt(raw.slice(index, sizeEnd), 16);
    if (!Number.isFinite(size) || size === 0) break;
    decoded += raw.slice(sizeEnd + 2, sizeEnd + 2 + size);
    index = sizeEnd + 2 + size + 2;
  }
  return decoded;
}

function parseHttpResponse(raw: string): DispatchResult {
  const separator = raw.indexOf('\r\n\r\n');
  const head = separator === -1 ? raw : raw.slice(0, separator);
  const rawBody = separator === -1 ? '' : raw.slice(separator + 4);

  const lines = head.split('\r\n');
  const status = Number.parseInt((lines[0] ?? '').split(' ')[1] ?? '0', 10);

  const headers = new Map<string, string[]>();
  for (const line of lines.slice(1)) {
    const colon = line.indexOf(':');
    if (colon === -1) continue;
    const name = line.slice(0, colon).trim().toLowerCase();
    const value = line.slice(colon + 1).trim();
    const existing = headers.get(name);
    if (existing === undefined) {
      headers.set(name, [value]);
    } else {
      existing.push(value);
    }
  }

  const isChunked =
    headers.get('transfer-encoding')?.some((value) => value.toLowerCase().includes('chunked')) ??
    false;

  return {
    status,
    header: (name) => headers.get(name.toLowerCase())?.join(', '),
    setCookies: () => headers.get('set-cookie') ?? [],
    text: () => (isChunked ? decodeChunked(rawBody) : rawBody),
  };
}

async function verbatimFetch(port: number, init: DispatchInit): Promise<DispatchResult> {
  const conn = await Deno.connect({ hostname: '127.0.0.1', port });
  try {
    const target = init.path ?? '/';
    const body = init.body ?? '';
    const headerLines = Object.entries(init.headers ?? {})
      .flatMap(([name, value]) =>
        (Array.isArray(value) ? value : [value]).map((entry) => `${name}: ${entry}\r\n`)
      )
      .join('');

    await conn.write(
      ENCODER.encode(
        `${init.method ?? 'GET'} ${target} HTTP/1.1\r\n` +
          `Host: 127.0.0.1:${String(port)}\r\n` +
          headerLines +
          `content-length: ${String(ENCODER.encode(body).byteLength)}\r\n` +
          'Connection: close\r\n\r\n' +
          body
      )
    );

    return parseHttpResponse(await readToEof(conn));
  } finally {
    try {
      conn.close();
    } catch {
    }
  }
}

const realDenoDriver: ConformanceDriver = {
  name: 'deno',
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
      const server = Deno.serve({
        port: 0,
        hostname: '127.0.0.1',
        handler: createHandler(app),
      });
      try {
        return await toResult(await rawFetch(server.addr.port, init));
      } finally {
        await server.shutdown();
      }
    }
    return await withServer(
      app,
      init?.timeout !== undefined ? { timeout: init.timeout } : {},
      async (server) => {
        if (init?.verbatimTarget === true) return await verbatimFetch(server.port, init);
      const response = await rawFetch(server.port, init);
      return await toResult(response);
    });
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
        signal.addEventListener(
          'abort',
          () => {
            fired = true;
            resolve();
          },
          { once: true }
        );
      });
    });

    return await withServer(app, {}, async (server) => {
      const controller = new AbortController();
      const pending = fetch(`http://127.0.0.1:${String(server.port)}/`, {
        signal: controller.signal,
      }).catch(() => undefined);
      setTimeout(() => {
        controller.abort();
      }, 10);
      await pending;
      await new Promise((resolve) => setTimeout(resolve, 50));
      return fired;
    });
  },

  async timeoutResult(): Promise<{ status: number; signalFired: boolean }> {
    let signalFired = false;
    const app = createApp();
    app.use(async (ctx) => {
      const signal = ctx.signal;
      await new Promise<void>((resolve) => {
        signal.addEventListener(
          'abort',
          () => {
            signalFired = true;
            resolve();
          },
          { once: true }
        );
      });
    });

    return await withServer(app, { timeout: 10 }, async (server) => {
      const response = await rawFetch(server.port);
      return { status: response.status, signalFired };
    });
  },

  async committedResponseOutlivesTimeout(): Promise<{ status: number; body: unknown }> {
    const app = createApp();
    app.use(async (ctx) => {
      await Promise.resolve();
      ctx.json({ ok: true });
      await new Promise<void>((resolve) => setTimeout(resolve, 40));
    });

    return await withServer(app, { timeout: 10 }, async (server) => {
      const response = await rawFetch(server.port);
      return { status: response.status, body: await response.json() };
    });
  },
};

defineConformanceSuite(realDenoDriver);

Deno.test('proof levels', () => {
  console.log(scenarioReport());
  const records = scenarioRecords();
  expect(records.length).toBe(EXPECTED_CONFORMANCE_SCENARIO_COUNT);
  expect(records.every((r) => r.satisfied)).toBe(true);
  expect(records.every((r) => r.transport === 'socket')).toBe(true);
});

Deno.test('lazy body parsing on real Deno: an unread malformed body answers 200', async () => {
  const app = createApp({ router: createRouter() });
  app.use(bodyParser({ lazy: true }));
  app.post('/unread', (ctx) => {
    ctx.json({ read: false });
  });

  await withServer(app, { timeout: 10 }, async (server) => {
    const res = await rawFetch(server.port, {
      method: 'POST',
      path: '/unread',
      headers: { 'content-type': 'application/json' },
      body: '{"broken": ',
    });
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ read: false });
  });
});

Deno.test('lazy body parsing on real Deno: readBody() parses and maps errors', async () => {
  const app = createApp({ router: createRouter() });
  app.use(bodyParser({ lazy: true }));
  app.post('/read', async (ctx) => {
    ctx.json({ body: await ctx.readBody() });
  });

  await withServer(app, { timeout: 10 }, async (server) => {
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
  });
});
