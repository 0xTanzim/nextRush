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

let server: Server;
let baseUrl: string;

function serve(handler: (ctx: NodeContext) => void): Promise<void> {
  server = createServer((req, res) => {
    const ctx = new NodeContext(req, res);
    try {
      handler(ctx);
    } catch {
      if (!res.headersSent) {
        res.statusCode = 500;
        res.end();
      }
    }
    ctx.flushResponse();
  });
  return new Promise((resolve) => {
    server.listen(0, () => {
      const { port } = server.address() as AddressInfo;
      baseUrl = `http://127.0.0.1:${port}`;
      resolve();
    });
  });
}

function writtenHeaders(res: ServerResponse): Record<string, unknown> {
  const calls = vi.mocked(res.writeHead).mock.calls;
  return (calls[0]?.[1] ?? {}) as Record<string, unknown>;
}

function headerValue(headers: Record<string, unknown>, name: string): unknown {
  const key = Object.keys(headers).find((candidate) => candidate.toLowerCase() === name.toLowerCase());
  return key === undefined ? undefined : headers[key];
}

afterEach(() => {
  return new Promise<void>((resolve) => {
    if (server?.listening) server.close(() => resolve());
    else resolve();
  });
});

describe('HP-2: query-less request uses a shared frozen empty query object', () => {

  it('a request with no query string has an empty query', () => {
    const ctx = new NodeContext(createMockReq({ url: '/users' }), createMockRes());
    expect(ctx.path).toBe('/users');
    expect({ ...ctx.query }).toEqual({});
  });

  it('a request with a query string is parsed identically to today', () => {
    const ctx = new NodeContext(
      createMockReq({ url: '/search?q=test&limit=10' }),
      createMockRes()
    );
    expect(ctx.path).toBe('/search');
    expect(ctx.query).toEqual({ q: 'test', limit: '10' });
  });

  it('[trim] two query-less requests share the SAME query reference (no per-request alloc)', () => {
    const a = new NodeContext(createMockReq({ url: '/a' }), createMockRes());
    const b = new NodeContext(createMockReq({ url: '/b' }), createMockRes());
    expect(a.query).toBe(b.query);
  });

  it('[trim] the shared empty query object is frozen (read-only contract)', () => {
    const ctx = new NodeContext(createMockReq({ url: '/no-query' }), createMockRes());
    expect(Object.isFrozen(ctx.query)).toBe(true);
  });

  it('a with-query request does NOT return the shared frozen instance', () => {
    const shared = new NodeContext(createMockReq({ url: '/no-query' }), createMockRes()).query;
    const parsed = new NodeContext(createMockReq({ url: '/x?a=1' }), createMockRes()).query;
    expect(parsed).not.toBe(shared);
    expect(parsed).toEqual({ a: '1' });
  });

  it('[trim] parses a query string on the first read only, then reuses that bag', () => {
    const decode = vi.spyOn(globalThis, 'decodeURIComponent');
    try {
      const ctx = new NodeContext(createMockReq({ url: '/search?q=%41' }), createMockRes());
      expect(decode).not.toHaveBeenCalled();

      const first = ctx.query;
      expect(first).toEqual({ q: 'A' });
      expect(decode).toHaveBeenCalledTimes(1);

      expect(ctx.query).toBe(first);
      expect(decode).toHaveBeenCalledTimes(1);
    } finally {
      decode.mockRestore();
    }
  });
});

describe('HP-14: ctx.json() writes headers with a single writeHead', () => {

  it('[trim] json() performs one writeHead and no Content-Type/Length setHeader', () => {
    const res = createMockRes();
    const ctx = new NodeContext(createMockReq(), res);
    ctx.json({ message: 'hello' });
    ctx.flushResponse();

    expect(res.writeHead).toHaveBeenCalledTimes(1);
    expect(res.writeHead).toHaveBeenCalledWith(200, {
      'Content-Type': 'application/json',
      'Content-Length': String(Buffer.byteLength('{"message":"hello"}')),
    });
    const setHeaderCalls = vi.mocked(res.setHeader).mock.calls.map((c) => c[0]);
    expect(setHeaderCalls).not.toContain('Content-Type');
    expect(setHeaderCalls).not.toContain('Content-Length');
  });

  it('[trim] json() writeHead carries the custom status', () => {
    const res = createMockRes();
    const ctx = new NodeContext(createMockReq(), res);
    ctx.status = 201;
    ctx.json({ created: true });
    ctx.flushResponse();
    expect(res.writeHead).toHaveBeenCalledWith(201, expect.any(Object));
  });

  it('produces a byte-identical JSON response (status/type/length/body)', async () => {
    await serve((ctx) => ctx.json({ message: 'hello' }));
    const res = await fetch(baseUrl);
    const body = await res.text();
    expect(res.status).toBe(200);
    expect(res.headers.get('content-type')).toBe('application/json');
    expect(res.headers.get('content-length')).toBe(String(Buffer.byteLength(body)));
    expect(body).toBe('{"message":"hello"}');
  });

  it('preserves a header set via ctx.set() before json() (writeHead merges)', async () => {
    await serve((ctx) => {
      ctx.set('X-Custom', 'v');
      ctx.json({ ok: true });
    });
    const res = await fetch(baseUrl);
    await res.text();
    expect(res.headers.get('x-custom')).toBe('v');
    expect(res.headers.get('content-type')).toBe('application/json');
  });

  it('preserves accumulated Set-Cookie across the writeHead', async () => {
    await serve((ctx) => {
      ctx.set('Set-Cookie', 'a=1; Path=/');
      ctx.set('Set-Cookie', 'b=2; Path=/');
      ctx.json({ ok: true });
    });
    const res = await fetch(baseUrl);
    await res.text();
    expect(res.headers.getSetCookie()).toEqual(['a=1; Path=/', 'b=2; Path=/']);
  });

  it('suppresses the body for a HEAD request', async () => {
    await serve((ctx) => ctx.json({ ok: true }));
    const res = await fetch(baseUrl, { method: 'HEAD' });
    expect(res.status).toBe(200);
    expect(res.headers.get('content-type')).toBe('application/json');
    expect(await res.text()).toBe('');
  });

  it('suppresses the body for status 204', async () => {
    await serve((ctx) => {
      ctx.status = 204;
      ctx.json({ ignored: true });
    });
    const res = await fetch(baseUrl);
    expect(res.status).toBe(204);
    expect(await res.text()).toBe('');
  });

  it('suppresses the body for status 304', async () => {
    await serve((ctx) => {
      ctx.status = 304;
      ctx.json({ ignored: true });
    });
    const res = await fetch(baseUrl);
    expect(res.status).toBe(304);
    expect(await res.text()).toBe('');
  });

  it('a second json() after commit is a no-op', () => {
    const res = createMockRes();
    const ctx = new NodeContext(createMockReq(), res);
    ctx.json({ first: true });
    ctx.json({ second: true });
    ctx.flushResponse();

    expect(res.end).toHaveBeenCalledTimes(1);
    expect(res.end).toHaveBeenCalledWith('{"first":true}');
  });
});

describe('HP-15: ctx.set() gates set-cookie detection behind a cheap pre-check', () => {
  function flushedHeaders(apply: (ctx: NodeContext) => void): Record<string, unknown> {
    const socket = new Socket();
    const rawReq = new IncomingMessage(socket);
    rawReq.method = 'GET';
    rawReq.url = '/';
    rawReq.headers = {};
    const rawRes = new ServerResponse(rawReq);

    let captured: Record<string, unknown> = {};
    vi.spyOn(rawRes, 'writeHead').mockImplementation(((
      _status: number,
      headers: Record<string, unknown>
    ) => {
      captured = headers;
      return rawRes;
    }) as never);
    vi.spyOn(rawRes, 'end').mockImplementation(() => rawRes);

    const ctx = new NodeContext(rawReq, rawRes);
    apply(ctx);
    ctx.flushResponse();
    return captured;
  }

  it.each(['Set-Cookie', 'set-cookie', 'SET-COOKIE', 'sET-cOOKIE'])(
    'detects and accumulates cookies for casing %s',
    (field) => {
      const headers = flushedHeaders((ctx) => {
        ctx.set(field, 'a=1; Path=/');
        ctx.set(field, 'b=2; Path=/');
      });
      expect(headerValue(headers, 'set-cookie')).toEqual(['a=1; Path=/', 'b=2; Path=/']);
    }
  );

  it('sets a non-cookie header correctly (overwrite semantics)', () => {
    const headers = flushedHeaders((ctx) => {
      ctx.set('X-Test', '1');
      ctx.set('X-Test', '2');
    });
    expect(headerValue(headers, 'x-test')).toBe('2');
  });

  it('still throws via assertHeaderSafe when the field contains CR/LF', () => {
    const res = createMockRes();
    const ctx = new NodeContext(createMockReq(), res);
    expect(() => ctx.set('X-Bad\r\nInjected', 'v')).toThrow(/invalid characters/);
  });

  it('still throws via assertHeaderSafe when the value contains CR/LF', () => {
    const res = createMockRes();
    const ctx = new NodeContext(createMockReq(), res);
    expect(() => ctx.set('X-Ok', 'bad\nvalue')).toThrow(/invalid characters/);
  });

  it('[trim] a non-cookie header does NOT allocate a lowercased field string', () => {
    const res = createMockRes();
    const ctx = new NodeContext(createMockReq(), res);
    const spy = vi.spyOn(String.prototype, 'toLowerCase');
    const before = spy.mock.calls.length;
    ctx.set('X-Custom-Header', 'value');
    const after = spy.mock.calls.length;
    spy.mockRestore();
    expect(after - before).toBe(0);
  });

  it('[trim] a real Set-Cookie still falls through to case-insensitive detection', () => {
    const headers = flushedHeaders((ctx) => {
      ctx.set('sabotage10', 'v');
      ctx.set('Set-Cookie', 'x=1');
      ctx.set('sET-cOOKIE', 'y=2');
    });
    expect(headerValue(headers, 'sabotage10')).toBe('v');
    expect(headerValue(headers, 'set-cookie')).toEqual(['x=1', 'y=2']);
  });
});
