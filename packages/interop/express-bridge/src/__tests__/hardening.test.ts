import http from 'node:http';
import { HeaderValidationError } from '@nextrush/errors';
import type { Context } from '@nextrush/types';
import {
  GET_RESPONSE_HEADER_KEY,
  OUTGOING_RESPONSE,
  REMOVE_RESPONSE_HEADER_KEY,
} from '@nextrush/http-codec/symbols';
import { OutgoingResponse } from '@nextrush/runtime/core';
import { describe, expect, it, vi } from 'vitest';
import { compat } from '../compat';
import { createRequestProxy } from '../request-proxy';
import { createResponseProxy } from '../response-proxy';

function makeCtx(host?: string): Context {
  const reqHeaders: Record<string, string | string[]> = {};
  if (host !== undefined) reqHeaders.host = host;
  const outgoing = new OutgoingResponse();
  const ctx = {
    method: 'GET',
    url: '/',
    path: '/',
    query: {},
    headers: reqHeaders,
    ip: '127.0.0.1',
    body: undefined,
    params: {},
    status: 200,
    state: {},
    cookies: {} as never,
    raw: { req: {}, res: {} },
    runtime: 'node',
    platform: undefined,
    json: vi.fn(),
    send: vi.fn(),
    html: vi.fn(),
    redirect: vi.fn(),
    throw: vi.fn(),
    assert: vi.fn(),
    set: vi.fn((field: string, value: string | number | string[]) => {
      outgoing.set(field, value);
    }),
    get: vi.fn((field: string) => {
      const val = reqHeaders[field.toLowerCase()];
      return typeof val === 'string' ? val : undefined;
    }),
    [OUTGOING_RESPONSE]: outgoing,
    [GET_RESPONSE_HEADER_KEY]: (field: string) => outgoing.getHeader(field),
    [REMOVE_RESPONSE_HEADER_KEY]: (field: string) => {
      outgoing.removeHeader(field);
    },
    next: vi.fn(),
    responded: false,
    bodySource: {} as never,
    signal: new AbortController().signal,
    sendStream: vi.fn(),
    stream: vi.fn(),
    sse: vi.fn(),
    ndjson: vi.fn(),
  };
  return ctx as unknown as Context;
}

describe('express-bridge IPv6 host parsing & proxy trust gating', () => {
  it('preserves bare IPv6 hosts and strips ports on bracketed IPv6 and IPv4/domain hosts', () => {
    const cases: [string, string][] = [
      ['::1', '::1'],
      ['2001:db8::1', '2001:db8::1'],
      ['[::1]:3000', '[::1]'],
      ['[::1]', '[::1]'],
      ['example.com:8080', 'example.com'],
      ['example.com', 'example.com'],
      ['127.0.0.1:4000', '127.0.0.1'],
    ];
    for (const [host, expected] of cases) {
      const req = createRequestProxy(makeCtx(host), {
        socket: { encrypted: false },
      }) as { hostname: string };
      expect(req.hostname, `host=${host}`).toBe(expected);
    }
  });

  it('never truncates bare IPv6 addresses containing multiple colons', () => {
    for (const ipv6 of ['::1', 'fe80::1', '2001:db8::8a2e:370:7334', '::ffff:192.0.2.1']) {
      const req = createRequestProxy(makeCtx(ipv6), {}) as { hostname: string };
      expect(req.hostname).toBe(ipv6);
    }
  });

  it('does not trust spoofed X-Forwarded-Proto or X-Forwarded-Host without proxy trust', () => {
    const c = makeCtx('real.example.com');
    const headers = c.headers as Record<string, string | string[]>;
    headers['x-forwarded-proto'] = 'https';
    headers['x-forwarded-host'] = 'evil.example.com';
    const req = createRequestProxy(c, {
      socket: { encrypted: false },
    }) as { protocol: string; secure: boolean; hostname: string };

    expect(req.protocol).toBe('http');
    expect(req.secure).toBe(false);
    expect(req.hostname).toBe('real.example.com');
  });
});

describe('express-bridge res.writeHead / res.end propagation', () => {
  it('propagates res.status() and staged res.setHeader() onto rawRes on res.end()', () => {
    const c = makeCtx();
    const rawHeaders = new Map<string, unknown>();
    const rawRes = {
      statusCode: 200,
      headersSent: false,
      setHeader(name: string, value: unknown) {
        rawHeaders.set(name.toLowerCase(), value);
      },
      getHeader(name: string) {
        return rawHeaders.get(name.toLowerCase());
      },
      removeHeader(name: string) {
        rawHeaders.delete(name.toLowerCase());
      },
      end() {
        rawRes.headersSent = true;
      },
      writeHead() {},
    };

    const res = createResponseProxy({ ctx: c, rawRes, onTerminal: vi.fn() }) as {
      status: (n: number) => typeof res;
      setHeader: (n: string, v: unknown) => typeof res;
      removeHeader: (n: string) => typeof res;
      end: (chunk?: unknown) => unknown;
    };

    res.status(201).setHeader('X-Bridge', 'yes').setHeader('X-Drop', 'no').removeHeader('X-Drop').end('created');

    expect(rawRes.statusCode).toBe(201);
    expect(rawHeaders.get('x-bridge')).toBe('yes');
    expect(rawHeaders.has('x-drop')).toBe(false);
  });

  it('syncs res.writeHead status and headers back to ctx and rejects CRLF in flat raw header arrays', () => {
    const c = makeCtx();
    const rawRes = {
      statusCode: 200,
      headersSent: false,
      setHeader() {},
      getHeader() {
        return undefined;
      },
      removeHeader() {},
      end() {},
      writeHead: vi.fn(),
    };
    const res = createResponseProxy({ ctx: c, rawRes, onTerminal: vi.fn() }) as {
      writeHead: (...args: unknown[]) => unknown;
      getHeader: (n: string) => unknown;
    };

    res.writeHead(404, { 'X-Found': 'no' });
    expect(c.status).toBe(404);
    expect(res.getHeader('x-found')).toBe('no');

    expect(() => res.writeHead(200, ['X-Bad', 'a\r\nSet-Cookie: evil=1'])).toThrow(
      HeaderValidationError,
    );
  });

  it('delivers staged and overridden headers on a real Node http.ServerResponse via writeHead', async () => {
    const server = http.createServer((req, res) => {
      const c = makeCtx();
      const mw = compat((_req, proxyRes) => {
        const r = proxyRes as {
          setHeader: (n: string, v: string) => void;
          writeHead: (status: number, headers: Record<string, string>) => unknown;
          end: (body: string) => void;
        };
        r.setHeader('X-Keep', 'kept');
        r.setHeader('X-Test', 'first');
        const ret = r.writeHead(202, { 'X-Test': 'override' });
        expect(ret).toBe(proxyRes);
        r.end('ok');
      });
      void mw(Object.assign(c, { raw: { req, res } }), async () => {});
    });

    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', () => resolve()));
    try {
      const addr = server.address() as { port: number };
      const response = await fetch(`http://127.0.0.1:${addr.port}/`);
      expect(response.status).toBe(202);
      expect(response.headers.get('x-keep')).toBe('kept');
      expect(response.headers.get('x-test')).toBe('override');
      expect(await response.text()).toBe('ok');
    } finally {
      await new Promise<void>((resolve) => server.close(() => resolve()));
    }
  });

  it('flushes status and staged headers on res.write() and preserves multiple res.cookie() values', () => {
    const c = makeCtx();
    const rawHeaders = new Map<string, unknown>();
    const chunks: unknown[] = [];
    const rawRes = {
      statusCode: 200,
      headersSent: false,
      setHeader(name: string, value: unknown) {
        rawHeaders.set(name.toLowerCase(), value);
      },
      getHeader(name: string) {
        return rawHeaders.get(name.toLowerCase());
      },
      removeHeader(name: string) {
        rawHeaders.delete(name.toLowerCase());
      },
      write(chunk: unknown) {
        chunks.push(chunk);
        rawRes.headersSent = true;
        return true;
      },
      end(chunk?: unknown) {
        if (chunk !== undefined) chunks.push(chunk);
        rawRes.headersSent = true;
      },
      writeHead() {},
    };

    const res = createResponseProxy({ ctx: c, rawRes, onTerminal: vi.fn() }) as {
      status: (n: number) => typeof res;
      setHeader: (n: string, v: unknown) => typeof res;
      write: (chunk: unknown) => boolean;
      end: (chunk?: unknown) => unknown;
    };

    res.status(201).setHeader('X-Chunked', 'yes');
    res.write('a');
    res.end('b');
    expect(rawRes.statusCode).toBe(201);
    expect(rawHeaders.get('x-chunked')).toBe('yes');
    expect(chunks).toEqual(['a', 'b']);

    const cookieHeaders = new Map<string, unknown>();
    const cookieRawRes = {
      statusCode: 200,
      headersSent: false,
      setHeader(name: string, value: unknown) {
        cookieHeaders.set(name.toLowerCase(), value);
      },
      getHeader(name: string) {
        return cookieHeaders.get(name.toLowerCase());
      },
      removeHeader(name: string) {
        cookieHeaders.delete(name.toLowerCase());
      },
      write() {
        return true;
      },
      end() {
        cookieRawRes.headersSent = true;
      },
      writeHead() {},
    };
    const cookieRes = createResponseProxy({
      ctx: makeCtx(),
      rawRes: cookieRawRes,
      onTerminal: vi.fn(),
    }) as {
      cookie: (name: string, value: string) => typeof cookieRes;
      end: (chunk?: unknown) => unknown;
    };

    cookieRes.cookie('a', '1').cookie('b', '2').end('ok');
    const setCookie = cookieHeaders.get('set-cookie');
    expect(Array.isArray(setCookie)).toBe(true);
    expect(setCookie).toHaveLength(2);
    expect((setCookie as string[])[0]).toContain('a=1');
    expect((setCookie as string[])[1]).toContain('b=2');
  });

  it('coerces non-primitive toString header values before CRLF validation in writeHead', () => {
    const c = makeCtx();
    const rawRes = {
      statusCode: 200,
      headersSent: false,
      setHeader() {},
      getHeader: () => undefined,
      removeHeader() {},
      end() {},
      writeHead: vi.fn(),
    };
    const res = createResponseProxy({ ctx: c, rawRes, onTerminal: vi.fn() }) as {
      writeHead: (...args: unknown[]) => unknown;
    };

    const evilScalar = { toString: () => 'ok\r\nSet-Cookie: evil=1' };
    expect(() => res.writeHead(200, { 'X-Evil': evilScalar })).toThrow(HeaderValidationError);
    expect(() => res.writeHead(200, ['X-Evil', evilScalar])).toThrow(HeaderValidationError);
  });

  it('does not mutate a caller-owned Set-Cookie array passed to setHeader when res.cookie appends', () => {
    const recorded = new Map<string, unknown>();
    const rawRes = {
      statusCode: 200,
      headersSent: false,
      setHeader(name: string, value: unknown) {
        recorded.set(name.toLowerCase(), value);
      },
      getHeader(name: string) {
        return recorded.get(name.toLowerCase());
      },
      removeHeader(name: string) {
        recorded.delete(name.toLowerCase());
      },
      write() {
        return true;
      },
      end() {
        rawRes.headersSent = true;
      },
      writeHead() {},
    };
    const res = createResponseProxy({ ctx: makeCtx(), rawRes, onTerminal: vi.fn() }) as {
      setHeader: (name: string, value: unknown) => void;
      cookie: (name: string, value: string) => typeof res;
      end: (chunk?: unknown) => unknown;
    };

    const callerCookies = ['a=1'];
    res.setHeader('Set-Cookie', callerCookies);
    res.cookie('b', '2').end('ok');

    expect(callerCookies).toEqual(['a=1']);
    const flushed = recorded.get('set-cookie') as string[];
    expect(flushed).toHaveLength(2);
    expect(flushed[0]).toBe('a=1');
    expect(flushed[1]).toContain('b=2');
  });
});

describe('express-bridge proxy trust, writeHead reassignment guard, and ctx staged headers', () => {
  it('blocks CRLF header injection even after middleware reassigns res.writeHead', () => {
    const c = makeCtx();
    const origRawWriteHead = vi.fn(function (this: unknown) {
      return this;
    });
    const rawRes = {
      statusCode: 200,
      headersSent: false,
      setHeader: vi.fn(),
      getHeader: () => undefined,
      removeHeader: vi.fn(),
      end: vi.fn(),
      writeHead: origRawWriteHead,
    };

    const res = createResponseProxy({ ctx: c, rawRes, onTerminal: vi.fn() }) as {
      writeHead: (...args: unknown[]) => unknown;
    };

    const orig = res.writeHead;
    const customWriteHead = function (this: unknown, status: unknown, headers: unknown) {
      return orig.call(this, status, headers);
    };
    res.writeHead = customWriteHead as (...args: unknown[]) => unknown;

    expect(res.writeHead).toBe(res.writeHead);
    expect(() => res.writeHead(200, { 'X-Evil': 'ok\r\nSet-Cookie: pwn=1' })).toThrow(
      HeaderValidationError,
    );
    expect(() => res.writeHead(200, 'OK', { 'X-Evil': 'ok\r\nSet-Cookie: pwn=1' })).toThrow(
      HeaderValidationError,
    );
    expect(() => res.writeHead(200, ['X-Evil', 'ok\r\nSet-Cookie: pwn=1'])).toThrow(
      HeaderValidationError,
    );
    expect(origRawWriteHead).not.toHaveBeenCalled();

    res.writeHead(201, { 'X-Safe': 'ok' });
    expect(c.status).toBe(201);
    expect(origRawWriteHead).toHaveBeenCalledTimes(1);

    const swallowRawWriteHead = vi.fn();
    res.writeHead = swallowRawWriteHead;
    expect(() => res.writeHead(200, { 'X-Evil': 'ok\r\nSet-Cookie: pwn=1' })).toThrow(
      HeaderValidationError,
    );
    expect(swallowRawWriteHead).not.toHaveBeenCalled();
  });

  it('flushes headers already staged on ctx via OUTGOING_RESPONSE when res.end() runs directly', async () => {
    const server = http.createServer((req, res) => {
      const c = makeCtx();
      c.set('X-Frame-Options', 'DENY');
      c.set('Content-Type', 'text/plain; charset=utf-8');
      c.set('Set-Cookie', 'a=1; HttpOnly');
      c.set('Set-Cookie', 'b=2; HttpOnly');
      c.set('X-Override', 'from-upstream');

      const mw = compat((_req, proxyRes) => {
        const r = proxyRes as {
          setHeader: (n: string, v: string) => void;
          end: (body: string) => void;
        };
        r.setHeader('X-Override', 'from-bridge');
        r.end('hi');
      });
      void mw(Object.assign(c, { raw: { req, res } }), async () => {});
    });

    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', () => resolve()));
    try {
      const addr = server.address() as { port: number };
      const response = await fetch(`http://127.0.0.1:${addr.port}/`);
      expect(response.status).toBe(200);
      expect(response.headers.get('x-frame-options')).toBe('DENY');
      expect(response.headers.get('content-type')).toBe('text/plain; charset=utf-8');
      expect(response.headers.get('x-override')).toBe('from-bridge');
      expect(response.headers.getSetCookie()).toEqual(['a=1; HttpOnly', 'b=2; HttpOnly']);
      expect(await response.text()).toBe('hi');
    } finally {
      await new Promise<void>((resolve) => server.close(() => resolve()));
    }
  });

  it('honors X-Forwarded-Proto and X-Forwarded-Host only when proxy trust allows the connection', () => {
    const untrustedCtx = makeCtx('real.example.com');
    (untrustedCtx.headers as Record<string, string | string[]>)['x-forwarded-proto'] = 'https';
    (untrustedCtx.headers as Record<string, string | string[]>)['x-forwarded-host'] = 'evil.com';

    const untrustedReq = createRequestProxy(
      untrustedCtx,
      { socket: { encrypted: false, remoteAddress: '203.0.113.9' } },
      { proxy: false },
    ) as { protocol: string; secure: boolean; hostname: string };
    expect(untrustedReq.protocol).toBe('http');
    expect(untrustedReq.secure).toBe(false);
    expect(untrustedReq.hostname).toBe('real.example.com');

    const trustedCtx = makeCtx('internal.local:3000');
    (trustedCtx.headers as Record<string, string | string[]>)['x-forwarded-proto'] = 'http, https';
    (trustedCtx.headers as Record<string, string | string[]>)['x-forwarded-host'] =
      'spoof.evil, app.example.com:8443';

    const trustedReq = createRequestProxy(
      trustedCtx,
      { socket: { encrypted: false, remoteAddress: '10.0.0.5' } },
      { proxy: 1 },
    ) as { protocol: string; secure: boolean; hostname: string };
    expect(trustedReq.protocol).toBe('https');
    expect(trustedReq.secure).toBe(true);
    expect(trustedReq.hostname).toBe('app.example.com');

    const spoofedLeftCtx = makeCtx('internal.local');
    (spoofedLeftCtx.headers as Record<string, string | string[]>)['x-forwarded-proto'] =
      'https, http';
    const spoofedLeftReq = createRequestProxy(
      spoofedLeftCtx,
      { socket: { encrypted: false, remoteAddress: '10.0.0.5' } },
      { proxy: 1 },
    ) as { protocol: string; secure: boolean };
    expect(spoofedLeftReq.protocol).toBe('http');
    expect(spoofedLeftReq.secure).toBe(false);

    const shortChainCtx = makeCtx('internal.local');
    (shortChainCtx.headers as Record<string, string | string[]>)['x-forwarded-proto'] = 'https';
    (shortChainCtx.headers as Record<string, string | string[]>)['x-forwarded-host'] = 'edge.test';
    const shortChainReq = createRequestProxy(
      shortChainCtx,
      { socket: { encrypted: false, remoteAddress: '10.0.0.5' } },
      { proxy: 2 },
    ) as { protocol: string; hostname: string };
    expect(shortChainReq.protocol).toBe('http');
    expect(shortChainReq.hostname).toBe('internal.local');

    const peerTrustedReq = createRequestProxy(
      trustedCtx,
      { socket: { encrypted: false, remoteAddress: '10.0.0.5' } },
      { proxy: ['10.0.0.0/8'] },
    ) as { protocol: string; hostname: string };
    expect(peerTrustedReq.protocol).toBe('https');
    expect(peerTrustedReq.hostname).toBe('app.example.com');

    const peerUntrustedReq = createRequestProxy(
      trustedCtx,
      { socket: { encrypted: false, remoteAddress: '203.0.113.9' } },
      { proxy: ['10.0.0.0/8'] },
    ) as { protocol: string; hostname: string };
    expect(peerUntrustedReq.protocol).toBe('http');
    expect(peerUntrustedReq.hostname).toBe('internal.local');

    const badHostCtx = makeCtx('safe.example.com');
    for (const badHost of [
      'user@evil.example.com',
      'evil.com?foo=bar',
      'evil.com#frag',
      'evil.com;x=1',
      'evil.com:notaport',
      'evil.com:70000',
    ]) {
      (badHostCtx.headers as Record<string, string | string[]>)['x-forwarded-host'] = badHost;
      const badHostReq = createRequestProxy(
        badHostCtx,
        { socket: { encrypted: false, remoteAddress: '10.0.0.5' } },
        { proxy: 1 },
      ) as { hostname: string };
      expect(badHostReq.hostname).toBe('safe.example.com');
    }
  });

  it('preserves pre-staged ctx Set-Cookie headers when Express middleware calls res.cookie()', () => {
    const ctx = makeCtx('example.com');
    ctx.set('Set-Cookie', 'a=1; HttpOnly');
    const setCalls: [string, unknown][] = [];
    const rawRes = {
      headersSent: false,
      statusCode: 200,
      setHeader(name: string, value: unknown) {
        setCalls.push([name, value]);
      },
      end() {},
    };
    const res = createResponseProxy({ ctx, rawRes, onTerminal: () => {} }) as {
      cookie: (name: string, value: string, opts?: Record<string, unknown>) => unknown;
      end: () => void;
    };
    res.cookie('b', '2');
    res.end();

    const cookieCall = setCalls.find(([name]) => name.toLowerCase() === 'set-cookie');
    expect(cookieCall?.[1]).toEqual(['a=1; HttpOnly', 'b=2; Path=/']);
  });

  it('rejects CRLF injection in tuple-array writeHead headers', () => {
    const ctx = makeCtx('example.com');
    const rawRes = {
      headersSent: false,
      statusCode: 200,
      writeHead: () => rawRes,
    };
    const res = createResponseProxy({ ctx, rawRes, onTerminal: () => {} }) as {
      writeHead: (status: number, headers: unknown) => unknown;
    };
    expect(() => res.writeHead(200, [['X-Evil', 'ok\r\nSet-Cookie: pwn=1']])).toThrow();
  });
});
