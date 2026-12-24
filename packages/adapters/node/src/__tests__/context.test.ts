import { IncomingMessage, ServerResponse } from 'node:http';
import { Socket } from 'node:net';
import { beforeEach, describe, expect, it, vi } from 'vitest';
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
  vi.spyOn(res, 'writeHead').mockImplementation((status: number) => {
    res.statusCode = status;
    return res;
  });

  return res;
}

function writtenHeaders(res: ServerResponse): Record<string, unknown> {
  const calls = vi.mocked(res.writeHead).mock.calls;
  return (calls[0]?.[1] ?? {}) as Record<string, unknown>;
}

describe('NodeContext', () => {
  let req: IncomingMessage;
  let res: ServerResponse;
  let ctx: NodeContext;

  beforeEach(() => {
    req = createMockReq();
    res = createMockRes();
    ctx = new NodeContext(req, res);
  });

  describe('constructor', () => {
    it('derives method, path, url, and query from the request', () => {
      expect(ctx.method).toBe('GET');
      expect(ctx.path).toBe('/');
      expect(ctx.status).toBe(200);
      expect(ctx.params).toEqual({});
      expect(ctx.body).toBeUndefined();
      const cases: (readonly [string, string, Record<string, string>])[] = [
        ['/users/123', '/users/123', {}],
        ['/search?q=test&limit=10', '/search', { q: 'test', limit: '10' }],
        ['/users', '/users', {}],
      ];
      for (const [url, path, query] of cases) {
        const c = new NodeContext(createMockReq({ url }), res);
        expect(c.path).toBe(path);
        expect(c.url).toBe(url);
        expect(c.query).toEqual(query);
      }
      expect(new NodeContext(createMockReq({ method: 'POST' }), res).method).toBe('POST');
      const lower = createMockReq();
      lower.method = 'post';
      expect(new NodeContext(lower, res).method).toBe('POST');
    });
  });

  describe('json()', () => {
    it('should send JSON response', () => {
      ctx.json({ message: 'hello' });
      ctx.flushResponse();

      expect(res.writeHead).toHaveBeenCalledWith(200, {
        'Content-Type': 'application/json',
        'Content-Length': String(Buffer.byteLength('{"message":"hello"}')),
      });
      expect(res.end).toHaveBeenCalledWith('{"message":"hello"}');
    });

    it('should set status code', () => {
      ctx.status = 201;
      ctx.json({ created: true });
      ctx.flushResponse();

      expect(res.statusCode).toBe(201);
    });

    it('should not send response twice', () => {
      ctx.json({ first: true });
      ctx.json({ second: true });
      ctx.flushResponse();
      ctx.flushResponse();

      expect(res.end).toHaveBeenCalledTimes(1);
    });
  });

  describe('send()', () => {
    it.each([
      { label: 'string', input: 'Hello World' as unknown, type: 'text/plain;charset=UTF-8', body: 'Hello World' as unknown },
      { label: 'buffer', input: Buffer.from('binary data') as unknown, type: 'application/octet-stream', body: Buffer.from('binary data') as unknown },
      { label: 'object as JSON', input: { data: 'test' } as unknown, type: 'application/json', body: '{"data":"test"}' as unknown },
    ])('send $label', ({ input, type, body }) => {
      ctx.send(input as never);
      ctx.flushResponse();
      expect(writtenHeaders(res)).toMatchObject({
        'Content-Type': type,
        'Content-Length': String(Buffer.byteLength(body as string)),
      });
      expect(res.end).toHaveBeenCalledWith(body);
      expect(res.statusCode).toBe(200);
    });

    it.each([null, undefined] as const)('send %j sends an empty response', (input) => {
      ctx.send(input as never);
      ctx.flushResponse();
      expect(res.writeHead).toHaveBeenCalledWith(200, {});
      expect(res.end).toHaveBeenCalledWith();
    });
  });

  describe('html()', () => {
    it('should send HTML response', () => {
      ctx.html('<h1>Hello</h1>');
      ctx.flushResponse();

      expect(writtenHeaders(res)).toMatchObject({
        'Content-Type': 'text/html; charset=utf-8',
        'Content-Length': String(Buffer.byteLength('<h1>Hello</h1>')),
      });
      expect(res.end).toHaveBeenCalledWith('<h1>Hello</h1>');
    });
  });

  describe('redirect()', () => {
    it('should redirect with default 302 status', () => {
      ctx.redirect('/login');
      ctx.flushResponse();

      expect(res.statusCode).toBe(302);
      expect(writtenHeaders(res)).toMatchObject({
        Location: '/login',
        'Content-Type': 'text/plain;charset=UTF-8',
      });
      expect(res.end).toHaveBeenCalled();
    });

    it('should redirect with custom status', () => {
      ctx.redirect('/new-page', 301);
      ctx.flushResponse();

      expect(res.statusCode).toBe(301);
    });
  });

  describe('set()', () => {
    it.each([
      ['X-Custom', 'value', 'value'],
      ['Content-Length', 100, '100'],
    ] as const)('set(%s) writes %s', (name, value, want) => {
      ctx.set(name, value);
      ctx.flushResponse();
      expect(writtenHeaders(res)).toMatchObject({ [name]: want });
    });
  });

  describe('get()', () => {
    it.each([
      { headers: { 'content-type': 'application/json' }, name: 'content-type', want: 'application/json' },
      { headers: { 'content-type': 'application/json' }, name: 'Content-Type', want: 'application/json' },
      { headers: {}, name: 'X-Missing', want: undefined },
      { headers: { 'set-cookie': ['a=1', 'b=2'] }, name: 'set-cookie', want: 'a=1' },
    ])('get($name) reads $want', ({ headers, name, want }) => {
      const c = new NodeContext(createMockReq({ headers: headers as never }), res);
      expect(c.get(name)).toBe(want);
    });
  });

});

describe('NodeContext.set — Set-Cookie contract', () => {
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

  it('appends multiple Set-Cookie headers instead of overwriting (matches web adapter)', () => {
    const headers = flushedHeaders((ctx) => {
      ctx.set('Set-Cookie', 'a=1; Path=/');
      ctx.set('Set-Cookie', 'b=2; Path=/');
    });
    expect(headers['Set-Cookie']).toEqual(['a=1; Path=/', 'b=2; Path=/']);
  });

  it('replaces the header when given an array (set-these semantics)', () => {
    const headers = flushedHeaders((ctx) => {
      ctx.set('Set-Cookie', 'stale=1');
      ctx.set('Set-Cookie', ['a=1', 'b=2']);
    });
    expect(headers['Set-Cookie']).toEqual(['a=1', 'b=2']);
  });

  it('still overwrites non-cookie headers', () => {
    const headers = flushedHeaders((ctx) => {
      ctx.set('X-Test', '1');
      ctx.set('X-Test', '2');
    });
    expect(headers['X-Test']).toBe('2');
  });
});
