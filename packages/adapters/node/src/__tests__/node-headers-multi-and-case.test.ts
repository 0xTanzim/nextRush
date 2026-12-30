import { createServer, IncomingMessage, ServerResponse, type Server } from 'node:http';
import { Socket, type AddressInfo } from 'node:net';
import { afterEach, describe, expect, it } from 'vitest';
import { hdrBit } from '@nextrush/http-codec/http';
import {
  GET_RESPONSE_HEADER_KEY,
  REMOVE_RESPONSE_HEADER_KEY,
  SET_TRUSTED_HEADERS,
} from '@nextrush/http-codec/symbols';
import { ResponseState } from '@nextrush/runtime/core';
import { DRAIN_STATE_KEY, NodeContext, type NodeContextOptions } from '../context';

function makeNodeContext(): NodeContext {
  const socket = new Socket();
  const req = new IncomingMessage(socket);
  req.method = 'GET';
  req.url = '/ok';
  const res = new ServerResponse(req);
  return new NodeContext(req, res);
}

describe('NodeContext.nodeHeaders multi-value and case-insensitive special headers', () => {
  it('accumulates repeated headers in order and avoids duplicate content-length or Connection casing', () => {
    const ctx = makeNodeContext();
    const record = new ResponseState();
    record.status = 200;
    for (let i = 0; i < 20; i++) {
      record.append('set-cookie', `c${String(i)}=v${String(i)}`);
    }
    record.set('content-length', '999');
    record.set('connection', 'keep-alive');

    const headers = (
      ctx as unknown as {
        nodeHeaders(
          rec: ResponseState,
          body: string | Uint8Array | null,
          draining?: boolean
        ): Record<string, string | string[] | undefined>;
      }
    ).nodeHeaders(record, 'hello', true);

    expect(headers['set-cookie']).toHaveLength(20);
    expect((headers['set-cookie'] as string[])[0]).toBe('c0=v0');
    expect((headers['set-cookie'] as string[])[19]).toBe('c19=v19');
    expect(headers['Content-Length']).toBe('5');
    expect(headers['content-length']).toBeUndefined();
    expect(headers['connection']).toBe('keep-alive');
    expect(headers['Connection']).toBeUndefined();
  });

  it('does not append a duplicate Connection: close header in flushBareJson when connection is already set while draining', () => {
    const socket = new Socket();
    const req = new IncomingMessage(socket);
    req.method = 'GET';
    req.url = '/ok';
    req.httpVersionMajor = 1;
    const res = new ServerResponse(req);
    let capturedHead: unknown;
    res.writeHead = ((_status: number, head?: unknown) => {
      capturedHead = head;
      return res;
    }) as typeof res.writeHead;
    res.end = (() => res) as typeof res.end;

    const ctx = new NodeContext(
      req,
      res,
      { [DRAIN_STATE_KEY]: { draining: true } } as NodeContextOptions
    );
    ctx.set('CONNECTION', 'keep-alive');
    ctx.json({ ok: true });
    ctx.flushResponse();

    expect(Array.isArray(capturedHead)).toBe(false);
    const bag = capturedHead as Record<string, unknown>;
    expect(bag['CONNECTION']).toBe('keep-alive');
    expect(bag['Connection']).toBeUndefined();
  });

  it('does not emit duplicate Connection headers on the native writeHead flat-array path while draining', () => {
    const socket = new Socket();
    const req = new IncomingMessage(socket);
    req.method = 'GET';
    req.url = '/ok';
    req.httpVersionMajor = 1;
    const res = new ServerResponse(req);
    const ctx = new NodeContext(
      req,
      res,
      { [DRAIN_STATE_KEY]: { draining: true } } as NodeContextOptions
    );
    ctx.set('Connection', 'keep-alive');
    ctx.json({ ok: true });
    ctx.flushResponse();

    const rawHeader = (res as unknown as { _header?: string })._header ?? '';
    const connLines = rawHeader
      .split('\r\n')
      .filter((line) => line.toLowerCase().startsWith('connection:'));
    expect(connLines).toEqual(['Connection: keep-alive']);
  });
});

describe('NodeContext inline response header slots and shared flat writeHead arrays', () => {
  let server: Server | undefined;

  afterEach(async () => {
    if (server?.listening) {
      await new Promise<void>((resolve) => server!.close(() => resolve()));
    }
    server = undefined;
  });

  it('isolates 0-, 1-, 2-, and 3-header JSON responses across sequential HTTP requests without leaking shared array entries', async () => {
    server = createServer((req, res) => {
      const ctx = new NodeContext(req, res);
      if (req.url === '/h0') {
        ctx.json({ n: 0 });
      } else if (req.url === '/h1-a') {
        ctx.set('X-One', 'alpha');
        ctx.json({ n: 1 });
      } else if (req.url === '/h1-b') {
        ctx.set('X-Other', 'beta');
        ctx.json({ n: 11 });
      } else if (req.url === '/h2-a') {
        ctx.set('X-One', 'a1');
        ctx.set('X-Two', 'a2');
        ctx.json({ n: 2 });
      } else if (req.url === '/h2-b') {
        ctx.set('X-Alpha', 'b1');
        ctx.set('X-Beta', 'b2');
        ctx.json({ n: 22 });
      } else if (req.url === '/h3') {
        ctx.set('X-One', 'c1');
        ctx.set('X-Two', 'c2');
        ctx.set('X-Three', 'c3');
        ctx.json({ n: 3 });
      }
      ctx.flushResponse();
    });
    await new Promise<void>((resolve) => server!.listen(0, '127.0.0.1', () => resolve()));
    const { port } = server.address() as AddressInfo;
    const base = `http://127.0.0.1:${String(port)}`;

    const r1a = await fetch(`${base}/h1-a`);
    expect(r1a.headers.get('x-one')).toBe('alpha');
    expect(await r1a.json()).toEqual({ n: 1 });

    const r1b = await fetch(`${base}/h1-b`);
    expect(r1b.headers.get('x-one')).toBeNull();
    expect(r1b.headers.get('x-other')).toBe('beta');
    expect(await r1b.json()).toEqual({ n: 11 });

    const r2a = await fetch(`${base}/h2-a`);
    expect(r2a.headers.get('x-one')).toBe('a1');
    expect(r2a.headers.get('x-two')).toBe('a2');
    expect(await r2a.json()).toEqual({ n: 2 });

    const r2b = await fetch(`${base}/h2-b`);
    expect(r2b.headers.get('x-one')).toBeNull();
    expect(r2b.headers.get('x-two')).toBeNull();
    expect(r2b.headers.get('x-alpha')).toBe('b1');
    expect(r2b.headers.get('x-beta')).toBe('b2');
    expect(await r2b.json()).toEqual({ n: 22 });

    const r0 = await fetch(`${base}/h0`);
    expect(r0.headers.get('x-alpha')).toBeNull();
    expect(r0.headers.get('content-type')).toBe('application/json');
    expect(await r0.json()).toEqual({ n: 0 });

    const r3 = await fetch(`${base}/h3`);
    expect(r3.headers.get('x-one')).toBe('c1');
    expect(r3.headers.get('x-two')).toBe('c2');
    expect(r3.headers.get('x-three')).toBe('c3');
    expect(await r3.json()).toEqual({ n: 3 });
  });

  it('overwrites inline slots case-insensitively, reads via GET_RESPONSE_HEADER_KEY, removes cleanly, and mixes with SET_TRUSTED_HEADERS', () => {
    const ctx = makeNodeContext();
    ctx.set('X-Request-Id', 'first');
    expect(ctx[GET_RESPONSE_HEADER_KEY]('x-request-id')).toBe('first');
    ctx.set('x-request-id', 'second');
    expect(ctx[GET_RESPONSE_HEADER_KEY]('X-REQUEST-ID')).toBe('second');

    ctx[SET_TRUSTED_HEADERS](['X-Trace'], ['t1'], hdrBit('X-Trace'));
    expect(ctx[GET_RESPONSE_HEADER_KEY]('x-trace')).toBe('t1');

    ctx.set('x-trace', 't2');
    expect(ctx[GET_RESPONSE_HEADER_KEY]('X-Trace')).toBe('t2');

    ctx.set('X-Third', 'v3');
    expect(ctx[GET_RESPONSE_HEADER_KEY]('x-request-id')).toBe('second');
    expect(ctx[GET_RESPONSE_HEADER_KEY]('x-trace')).toBe('t2');
    expect(ctx[GET_RESPONSE_HEADER_KEY]('x-third')).toBe('v3');

    ctx[REMOVE_RESPONSE_HEADER_KEY]('x-trace');
    expect(ctx[GET_RESPONSE_HEADER_KEY]('x-trace')).toBeUndefined();
    expect(ctx[GET_RESPONSE_HEADER_KEY]('x-third')).toBe('v3');
  });

  it('handles 2-header SET_TRUSTED_HEADERS and non-native writeHead fallback with an object bag', () => {
    const socket = new Socket();
    const req = new IncomingMessage(socket);
    req.method = 'GET';
    req.url = '/ok';
    const res = new ServerResponse(req);
    let capturedHead: unknown;
    res.writeHead = ((_status: number, head?: unknown) => {
      capturedHead = head;
      return res;
    }) as typeof res.writeHead;
    res.end = (() => res) as typeof res.end;

    const ctx = new NodeContext(req, res);
    ctx[SET_TRUSTED_HEADERS](['X-A', 'X-B'], ['1', '2'], hdrBit('X-A') | hdrBit('X-B'));
    ctx.json({ ok: true });
    ctx.flushResponse();

    expect(Array.isArray(capturedHead)).toBe(false);
    expect(capturedHead).toEqual({
      'X-A': '1',
      'X-B': '2',
      'Content-Type': 'application/json',
      'Content-Length': '11',
    });
  });
});
