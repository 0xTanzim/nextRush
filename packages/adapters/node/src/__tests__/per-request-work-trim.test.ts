import { createApp } from '@nextrush/core';
import { IncomingMessage, ServerResponse } from 'node:http';
import { Socket } from 'node:net';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('@nextrush/runtime', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@nextrush/runtime')>();
  return { ...actual, resolveClientIp: vi.fn(actual.resolveClientIp) };
});

vi.mock('../context', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../context')>();
  return { ...actual, createNodeContext: vi.fn(actual.createNodeContext) };
});

import { resolveClientIp } from '@nextrush/runtime';
import { createHandler } from '../adapter';
import { createNodeContext, NodeContext } from '../context';

const SOCKET_IP = '203.0.113.7';

function makeReq(
  opts: {
    remoteAddress?: string | undefined;
    headers?: Record<string, string | string[]>;
    method?: string;
    url?: string;
  } = {}
): IncomingMessage {
  const socket = new Socket();
  const remoteAddress = 'remoteAddress' in opts ? opts.remoteAddress : SOCKET_IP;
  Object.defineProperty(socket, 'remoteAddress', {
    value: remoteAddress,
    configurable: true,
  });
  const req = new IncomingMessage(socket);
  req.method = opts.method ?? 'GET';
  req.url = opts.url ?? '/';
  req.headers = opts.headers ?? {};
  return req;
}

function makeRes(): ServerResponse {
  const socket = new Socket();
  const req = new IncomingMessage(socket);
  const res = new ServerResponse(req);
  vi.spyOn(res, 'setHeader').mockImplementation(() => res);
  vi.spyOn(res, 'end').mockImplementation(() => res);
  return res;
}

const resolveClientIpMock = vi.mocked(resolveClientIp);
const createNodeContextMock = vi.mocked(createNodeContext);

beforeEach(() => {
  resolveClientIpMock.mockClear();
  createNodeContextMock.mockClear();
});

afterEach(() => {
  vi.restoreAllMocks();
});

describe('HP-1: ctx.ip resolution', () => {

  it('2.1 proxy false → ctx.ip equals the socket remote address', () => {
    const ctx = new NodeContext(makeReq(), makeRes(), { proxy: false });
    expect(ctx.ip).toBe(SOCKET_IP);
  });

  it('2.2 proxy false ignores x-forwarded-for / x-real-ip (parity with today)', () => {
    const ctx = new NodeContext(
      makeReq({ headers: { 'x-forwarded-for': '9.9.9.9', 'x-real-ip': '8.8.8.8' } }),
      makeRes(),
      { proxy: false }
    );
    expect(ctx.ip).toBe(SOCKET_IP);
  });

  it('2.3 proxy true (hop count 1) with a valid x-forwarded-for resolves via the shared policy', () => {
    const ctx = new NodeContext(
      makeReq({ headers: { 'x-forwarded-for': '9.9.9.9' } }),
      makeRes(),
      { proxy: 1 }
    );
    expect(ctx.ip).toBe('9.9.9.9');
  });

  it('2.4 socket with no remoteAddress yields the empty string', () => {
    const ctx = new NodeContext(makeReq({ remoteAddress: undefined }), makeRes(), {
      proxy: false,
    });
    expect(ctx.ip).toBe('');
  });

  it('2.5 ctx.ip is stable and never undefined regardless of read timing', () => {
    const req = makeReq();
    const ctx = new NodeContext(req, makeRes(), { proxy: false });
    const first = ctx.ip;
    Object.defineProperty(req.socket, 'remoteAddress', { value: undefined, configurable: true });
    const second = ctx.ip;
    expect(first).toBe(SOCKET_IP);
    expect(second).toBe(SOCKET_IP);
    expect(ctx.ip).not.toBeUndefined();
  });

  it('2.6 [trim] proxy false does NOT invoke the proxy-header resolution policy', () => {
    void new NodeContext(makeReq(), makeRes(), { proxy: false });
    expect(resolveClientIpMock).not.toHaveBeenCalled();
  });

  it('2.7 [trim] proxy true (hop count 1) still resolves via the shared policy', () => {
    void new NodeContext(
      makeReq({ headers: { 'x-forwarded-for': '9.9.9.9' } }),
      makeRes(),
      { proxy: 1 }
    );
    expect(resolveClientIpMock).toHaveBeenCalledTimes(1);
  });
});

describe('HP-4: context-options object is not allocated per request', () => {
  it('3.1 [trim] many requests share one frozen options object (no per-request allocation)', async () => {
    const app = createApp({ proxy: 1 });
    const seenIps: string[] = [];
    app.use(async (ctx) => {
      seenIps.push(ctx.ip);
      ctx.json({ ok: true });
    });
    const handler = createHandler(app);

    for (let i = 0; i < 5; i++) {
      handler(makeReq({ headers: { 'x-forwarded-for': '9.9.9.9' } }), makeRes());
    }
    await new Promise((r) => setImmediate(r));

    const optionArgs = createNodeContextMock.mock.calls.map((call) => call[2]);
    expect(optionArgs.length).toBeGreaterThanOrEqual(5);
    const [firstOptions] = optionArgs;
    expect(firstOptions).toBeDefined();
    for (const opt of optionArgs) {
      expect(opt).toBe(firstOptions);
      expect(Object.isFrozen(opt)).toBe(true);
    }
    expect(seenIps).toEqual(['9.9.9.9', '9.9.9.9', '9.9.9.9', '9.9.9.9', '9.9.9.9']);
  });

  it('3.2 [trim] concurrent requests observe the same proxy trust value via the shared object', async () => {
    const app = createApp({ proxy: 1 });
    const seenIps: string[] = [];
    app.use(async (ctx) => {
      seenIps.push(ctx.ip);
      ctx.json({ ok: true });
    });
    const handler = createHandler(app);

    await Promise.all(
      Array.from({ length: 4 }, () => {
        handler(makeReq({ headers: { 'x-forwarded-for': '9.9.9.9' } }), makeRes());
        return new Promise((r) => setImmediate(r));
      })
    );

    const optionArgs = createNodeContextMock.mock.calls.map((call) => call[2]);
    const [firstOptions] = optionArgs;
    for (const opt of optionArgs) {
      expect(opt).toBe(firstOptions);
    }
    expect(seenIps.every((ip) => ip === '9.9.9.9')).toBe(true);
  });
});

describe('HP-7: ctx.next() thunk forwarding', () => {

  it('3.3 [trim] ctx.next() returns the identical promise the wired thunk returns', () => {
    const ctx = new NodeContext(makeReq(), makeRes());
    const thunkPromise = Promise.resolve();
    ctx.setNext(() => thunkPromise);
    expect(ctx.next()).toBe(thunkPromise);
  });

  it('3.4 await ctx.next() preserves onion ordering', async () => {
    const app = createApp();
    const order: string[] = [];
    app.use(async (ctx) => {
      order.push('a-before');
      await ctx.next();
      order.push('a-after');
    });
    app.use(async (ctx) => {
      order.push('b');
      ctx.json({ ok: true });
    });
    const handler = createHandler(app);
    handler(makeReq(), makeRes());
    await new Promise((r) => setImmediate(r));
    expect(order).toEqual(['a-before', 'b', 'a-after']);
  });

  it('3.5 a rejection from the wired thunk propagates out of ctx.next()', async () => {
    const ctx = new NodeContext(makeReq(), makeRes());
    const boom = new Error('downstream failed');
    ctx.setNext(() => Promise.reject(boom));
    await expect(ctx.next()).rejects.toBe(boom);
  });

  it('3.6 ctx.next() with no wired thunk is a resolved no-op', async () => {
    const ctx = new NodeContext(makeReq(), makeRes());
    await expect(ctx.next()).resolves.toBeUndefined();
  });

  it('3.7 ctx.next() always returns a Promise<void> (wired and unwired)', async () => {
    const unwired = new NodeContext(makeReq(), makeRes());
    const unwiredResult = unwired.next();
    expect(unwiredResult).toBeInstanceOf(Promise);
    await expect(unwiredResult).resolves.toBeUndefined();

    const wired = new NodeContext(makeReq(), makeRes());
    let advanced = false;
    wired.setNext(() => {
      advanced = true;
      return Promise.resolve();
    });
    const wiredResult = wired.next();
    expect(wiredResult).toBeInstanceOf(Promise);
    expect(advanced).toBe(true);
    await expect(wiredResult).resolves.toBeUndefined();
  });

  it('3.8 the composer guard still protects the chain ctx.next() forwards to (multiple-next fires)', async () => {
    const app = createApp();
    let secondNextError: unknown;
    app.use(async (_ctx, next) => {
      await next();
      try {
        await next();
      } catch (err) {
        secondNextError = err;
      }
    });
    const handler = createHandler(app);
    handler(makeReq(), makeRes());
    await new Promise((r) => setImmediate(r));
    expect(secondNextError).toBeInstanceOf(Error);
    expect((secondNextError as Error).message).toMatch(/next\(\)/i);
  });
});
