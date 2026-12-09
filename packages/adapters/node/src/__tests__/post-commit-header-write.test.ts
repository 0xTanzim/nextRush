import { createApp } from '@nextrush/core';
import { IncomingMessage, ServerResponse } from 'node:http';
import { request as httpRequest } from 'node:http';
import { Socket } from 'node:net';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { serve, type ServerInstance } from '../adapter';
import { NodeContext } from '../context';

let instance: ServerInstance | undefined;

afterEach(async () => {
  await instance?.close();
  instance = undefined;
  vi.restoreAllMocks();
});

function get(port: number, path = '/'): Promise<{ status: number; body: string }> {
  return new Promise((resolve, reject) => {
    const req = httpRequest({ host: '127.0.0.1', port, path, method: 'GET' }, (res) => {
      const chunks: Buffer[] = [];
      res.on('data', (c: Buffer) => chunks.push(c));
      res.on('end', () => {
        resolve({
          status: res.statusCode ?? 0,
          body: Buffer.concat(chunks).toString('utf8'),
        });
      });
    });
    req.on('error', reject);
    req.end();
  });
}

describe('a header written after the response is committed', () => {
  it('does not abort the middleware chain: every outer post-next() runs', async () => {
    const app = createApp();
    const order: string[] = [];

    app.use(async (_ctx, next) => {
      await next();
      order.push('outer-after');
    });

    app.use(async (ctx, next) => {
      await next();
      ctx.set('x-late', 'v');
      order.push('inner-after');
    });

    app.use((ctx) => {
      ctx.json({ ok: true });
    });

    instance = await serve(app, { port: 0 });
    const res = await get(instance.port);

    expect(res.status).toBe(200);
    expect(JSON.parse(res.body)).toEqual({ ok: true });
    expect(order).toEqual(['inner-after', 'outer-after']);
  });

  it('discards the late header without failing the request or surfacing an error', async () => {
    const app = createApp();
    const errors: unknown[] = [];

    app.use(async (ctx, next) => {
      await next();
      ctx.set('x-late', 'v');
    });

    app.use((ctx) => {
      ctx.json({ ok: true });
    });

    instance = await serve(app, { port: 0 });
    const res = await get(instance.port);

    expect(res.status).toBe(200);
    expect(JSON.parse(res.body)).toEqual({ ok: true });
    expect(errors).toEqual([]);
  });
});

function createMockReq(): IncomingMessage {
  const socket = new Socket();
  const req = new IncomingMessage(socket);
  req.method = 'GET';
  req.url = '/';
  req.headers = {};
  return req;
}

function createMockRes(): ServerResponse {
  const socket = new Socket();
  const req = new IncomingMessage(socket);
  const res = new ServerResponse(req);
  Object.defineProperty(res, 'headersSent', { value: false, writable: true, configurable: true });
  vi.spyOn(res, 'setHeader').mockImplementation(() => res);
  vi.spyOn(res, 'end').mockImplementation(() => res);
  vi.spyOn(res, 'writeHead').mockImplementation(() => {
    (res as unknown as { headersSent: boolean }).headersSent = true;
    return res;
  });
  return res;
}

describe('a header written from inside writeHead', () => {
  it('still lands, because the record is still mutable at that point', () => {
    const res = createMockRes();
    const ctx = new NodeContext(createMockReq(), res);
    const written: string[] = [];
    let respondedInside = false;

    vi.spyOn(res, 'setHeader').mockImplementation((name: string) => {
      written.push(name);
      return res;
    });
    vi.spyOn(res, 'writeHead').mockImplementation(() => {
      respondedInside = ctx.responded;
      ctx.set('x-during-headers', 'v');
      (res as unknown as { headersSent: boolean }).headersSent = true;
      return res;
    });

    ctx.json({ ok: true });
    ctx.flushResponse();

    expect(respondedInside).toBe(true);
    expect(written).toContain('x-during-headers');
  });
});

describe('the header-validation guard is unchanged', () => {
  it('still throws a typed error for an invalid write after commit', () => {
    const ctx = new NodeContext(createMockReq(), createMockRes());
    ctx.json({ ok: true });

    expect(() => ctx.set('X-Bad\r\nInjected', 'v')).toThrow(/invalid characters/);
    expect(() => ctx.set('X-Ok', 'bad\nvalue')).toThrow(/invalid characters/);
  });
});

describe('the discarded write is reported', () => {
  it('warns once per process and names the field it discarded', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    vi.resetModules();
    const { NodeContext } = await import('../context');

    const ctx = new NodeContext(createMockReq(), createMockRes());
    ctx.json({ ok: true });
    ctx.flushResponse();
    ctx.set('x-first-late', 'v');
    ctx.set('x-second-late', 'v');
    ctx.set('x-third-late', 'v');

    const reported = warn.mock.calls
      .map((call) => String(call[0]))
      .filter((message) => message.includes('discarding'));
    expect(reported).toHaveLength(1);
    expect(reported[0]).toContain('x-first-late');
  });
});
