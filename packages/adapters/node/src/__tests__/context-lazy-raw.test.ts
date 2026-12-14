import { createServer, type Server } from 'node:http';
import { IncomingMessage, ServerResponse } from 'node:http';
import type { AddressInfo } from 'node:net';
import { Socket } from 'node:net';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { NodeContext } from '../context';

function createMockReq(overrides: Partial<IncomingMessage> = {}): IncomingMessage {
  const socket = new Socket();
  const req = new IncomingMessage(socket);
  req.method = overrides.method ?? 'GET';
  req.url = overrides.url ?? '/';
  req.headers = overrides.headers ?? {};
  return req;
}

function createMockRes(): ServerResponse {
  const socket = new Socket();
  const req = new IncomingMessage(socket);
  const res = new ServerResponse(req);
  vi.spyOn(res, 'setHeader').mockImplementation(() => res);
  vi.spyOn(res, 'end').mockImplementation(() => res);
  vi.spyOn(res, 'writeHead').mockImplementation(() => res);
  return res;
}

function withRawReadCounter(
  req: IncomingMessage,
  res: ServerResponse
): { ctx: NodeContext; reads: () => number } {
  const ctx = new NodeContext(req, res);
  let count = 0;
  Object.defineProperty(ctx, 'raw', {
    configurable: true,
    get() {
      count++;
      return { req, res };
    },
  });
  return { ctx, reads: () => count };
}

let server: Server;
let baseUrl: string;

async function serve(handler: (ctx: NodeContext) => void | Promise<void>): Promise<void> {
  if (server?.listening) {
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
  server = createServer((req, res) => {
    const ctx = new NodeContext(req, res);
    Promise.resolve(handler(ctx)).then(
      () => {
        ctx.flushResponse();
      },
      () => {
        if (!res.headersSent) {
          res.statusCode = 500;
          res.end();
        }
      }
    );
  });
  return new Promise((resolve) => {
    server.listen(0, () => {
      const { port } = server.address() as AddressInfo;
      baseUrl = `http://127.0.0.1:${port}`;
      resolve();
    });
  });
}

afterEach(() => {
  return new Promise<void>((resolve) => {
    if (server?.listening) server.close(() => resolve());
    else resolve();
  });
});

describe('HP-5: ctx.raw shape and memoized identity', () => {
  it('returns the underlying req/res', () => {
    const req = createMockReq();
    const res = createMockRes();
    const ctx = new NodeContext(req, res);
    expect(ctx.raw.req).toBe(req);
    expect(ctx.raw.res).toBe(res);
  });

  it('is memoized — repeated reads return the same object', () => {
    const ctx = new NodeContext(createMockReq(), createMockRes());
    expect(ctx.raw).toBe(ctx.raw);
  });

  it('gives each context its own wrapper (no shared instance)', () => {
    const a = new NodeContext(createMockReq(), createMockRes());
    const b = new NodeContext(createMockReq(), createMockRes());
    expect(a.raw).not.toBe(b.raw);
  });
});

describe('HP-5: internal paths use private req/res, never ctx.raw', () => {
  it('[trim] json() does not read ctx.raw', () => {
    const { ctx, reads } = withRawReadCounter(createMockReq(), createMockRes());
    ctx.json({ ok: true });
    expect(reads()).toBe(0);
  });

  it('[trim] send() (string) does not read ctx.raw', () => {
    const { ctx, reads } = withRawReadCounter(createMockReq(), createMockRes());
    ctx.send('hello');
    expect(reads()).toBe(0);
  });

  it('[trim] html() does not read ctx.raw', () => {
    const { ctx, reads } = withRawReadCounter(createMockReq(), createMockRes());
    ctx.html('<p>hi</p>');
    expect(reads()).toBe(0);
  });

  it('[trim] redirect() does not read ctx.raw', () => {
    const { ctx, reads } = withRawReadCounter(createMockReq(), createMockRes());
    ctx.redirect('/elsewhere');
    expect(reads()).toBe(0);
  });

  it('[trim] set() does not read ctx.raw', () => {
    const { ctx, reads } = withRawReadCounter(createMockReq(), createMockRes());
    ctx.set('X-Test', 'v');
    expect(reads()).toBe(0);
  });

  it('[trim] reading ctx.signal does not read ctx.raw', () => {
    const { ctx, reads } = withRawReadCounter(createMockReq(), createMockRes());
    void ctx.signal;
    expect(reads()).toBe(0);
  });

  it('[trim] a full request that never reads ctx.raw touches it zero times', () => {
    const { ctx, reads } = withRawReadCounter(createMockReq(), createMockRes());
    ctx.set('X-A', '1');
    void ctx.signal;
    ctx.json({ ok: true });
    expect(reads()).toBe(0);
  });
});

describe('HP-5: response methods behave identically over private req/res', () => {
  it('json() produces a byte-identical JSON response', async () => {
    await serve((ctx) => ctx.json({ message: 'hello' }));
    const res = await fetch(baseUrl);
    const body = await res.text();
    expect(res.status).toBe(200);
    expect(res.headers.get('content-type')).toBe('application/json');
    expect(body).toBe('{"message":"hello"}');
  });

  it('send() sends text with the right content-type', async () => {
    await serve((ctx) => ctx.send('plain text'));
    const res = await fetch(baseUrl);
    expect(res.headers.get('content-type')).toBe('text/plain;charset=UTF-8');
    expect(await res.text()).toBe('plain text');
  });

  it('html() sends HTML with the right content-type', async () => {
    await serve((ctx) => ctx.html('<h1>Hi</h1>'));
    const res = await fetch(baseUrl);
    expect(res.headers.get('content-type')).toBe('text/html; charset=utf-8');
    expect(await res.text()).toBe('<h1>Hi</h1>');
  });

  it('redirect() sets Location and status', async () => {
    await serve((ctx) => ctx.redirect('/target', 301));
    const res = await fetch(baseUrl, { redirect: 'manual' });
    expect(res.status).toBe(301);
    expect(res.headers.get('location')).toBe('/target');
  });

  it('first committed response wins in both json/redirect orders over a real socket', async () => {
    await serve((ctx) => {
      ctx.json({ ok: true });
      ctx.redirect('/login');
    });
    const jsonFirst = await fetch(baseUrl, { redirect: 'manual' });
    expect(jsonFirst.status).toBe(200);
    expect(jsonFirst.headers.get('content-type')).toContain('application/json');
    expect(jsonFirst.headers.get('location')).toBeNull();
    expect(await jsonFirst.json()).toEqual({ ok: true });

    await serve((ctx) => {
      ctx.redirect('/login');
      ctx.json({ ok: true });
    });
    const redirectFirst = await fetch(baseUrl, { redirect: 'manual' });
    expect(redirectFirst.status).toBe(302);
    expect(redirectFirst.headers.get('location')).toBe('/login');
    expect(await redirectFirst.text()).toBe('Redirecting to /login');
  });

  it('sendStream() streams the source bytes to the client', async () => {
    await serve((ctx) => {
      const stream = new ReadableStream<Uint8Array>({
        start(controller) {
          controller.enqueue(new TextEncoder().encode('chunk1'));
          controller.enqueue(new TextEncoder().encode('chunk2'));
          controller.close();
        },
      });
      return ctx.sendStream(stream);
    });
    const res = await fetch(baseUrl);
    expect(await res.text()).toBe('chunk1chunk2');
  });

  it('ctx.signal aborts when the client disconnects', async () => {
    let aborted = false;
    await serve(async (ctx) => {
      ctx.signal.addEventListener('abort', () => {
        aborted = true;
      });
      await new Promise((r) => setTimeout(r, 200));
      if (!ctx.responded) ctx.json({ late: true });
    });
    const controller = new AbortController();
    const req = fetch(baseUrl, { signal: controller.signal }).catch(() => undefined);
    await new Promise((r) => setTimeout(r, 50));
    controller.abort();
    await req;
    await new Promise((r) => setTimeout(r, 100));
    expect(aborted).toBe(true);
  });

  it('ctx.ip resolves the client address', async () => {
    let seenIp = '';
    await serve((ctx) => {
      seenIp = ctx.ip;
      ctx.json({ ok: true });
    });
    await (await fetch(baseUrl)).text();
    expect(seenIp.length).toBeGreaterThan(0);
  });
});
