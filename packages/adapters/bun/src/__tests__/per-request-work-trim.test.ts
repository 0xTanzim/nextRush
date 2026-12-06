import { createApp } from '@nextrush/core';
import { beforeEach, afterEach, describe, expect, it, vi } from 'vitest';

vi.mock('@nextrush/runtime', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@nextrush/runtime')>();
  return { ...actual, getClientIp: vi.fn(actual.getClientIp) };
});

import { getClientIp } from '@nextrush/runtime';
import { createHandler } from '../adapter';
import { BunContext, createBunContext } from '../context';

const CLIENT_IP = '203.0.113.7';

function makeRequest(headers?: Record<string, string>): Request {
  return new Request('http://localhost/', headers ? { headers } : undefined);
}

function makeServerStub(address: string) {
  return { requestIP: () => ({ address, family: 'IPv4', port: 0 }) };
}

const getClientIpMock = vi.mocked(getClientIp);

beforeEach(() => {
  getClientIpMock.mockClear();
});

afterEach(() => {
  vi.restoreAllMocks();
});

describe('HP-1: Bun ctx.ip resolution', () => {

  it('2.1 proxy: false + clientIp present → ctx.ip equals the clientIp', () => {
    const ctx = new BunContext(makeRequest(), CLIENT_IP, false);
    expect(ctx.ip).toBe(CLIENT_IP);
  });

  it('2.1 proxy: false + clientIp absent → ctx.ip is the empty string', () => {
    const ctx = new BunContext(makeRequest(), undefined, false);
    expect(ctx.ip).toBe('');
  });

  it('2.2 proxy: 1 (hop count) + clientIp present + valid x-forwarded-for → policy result', () => {
    const ctx = new BunContext(
      makeRequest({ 'x-forwarded-for': '9.9.9.9' }),
      CLIENT_IP,
      1
    );
    expect(ctx.ip).toBe('9.9.9.9');
  });

  it('2.2 proxy: 1 (hop count) + clientIp absent + no proxy header → directIp fallback ""', () => {
    const ctx = new BunContext(makeRequest(), undefined, 1);
    expect(ctx.ip).toBe('');
  });

  it('2.5 proxy: false ignores x-forwarded-for / x-real-ip (returns clientIp)', () => {
    const ctx = new BunContext(
      makeRequest({ 'x-forwarded-for': '9.9.9.9', 'x-real-ip': '8.8.8.8' }),
      CLIENT_IP,
      false
    );
    expect(ctx.ip).toBe(CLIENT_IP);
  });

  it('2.6 [trim] proxy: false + clientIp present does NOT invoke getClientIp', () => {
    void new BunContext(makeRequest(), CLIENT_IP, false);
    expect(getClientIpMock).not.toHaveBeenCalled();
  });

  it('2.6 [trim] proxy: false + clientIp absent does NOT invoke getClientIp', () => {
    void new BunContext(makeRequest(), undefined, false);
    expect(getClientIpMock).not.toHaveBeenCalled();
  });

  it('2.6 [trim] proxy: 1 (hop count) resolves via getClientIp on the first ctx.ip read, once (directIp = clientIp)', () => {
    const ctx = new BunContext(makeRequest({ 'x-forwarded-for': '9.9.9.9' }), CLIENT_IP, 1);
    expect(getClientIpMock).not.toHaveBeenCalled();

    expect(ctx.ip).toBe('9.9.9.9');
    expect(ctx.ip).toBe('9.9.9.9');
    expect(getClientIpMock).toHaveBeenCalledTimes(1);
    expect(getClientIpMock).toHaveBeenCalledWith(expect.any(Request), CLIENT_IP, 1);
  });
});

describe('HP-7: Bun ctx.next() thunk forwarding', () => {

  it('3.1 [trim] ctx.next() returns the identical promise the wired thunk returns', () => {
    const ctx = new BunContext(makeRequest());
    const thunkPromise = Promise.resolve();
    ctx.setNext(() => thunkPromise);
    expect(ctx.next()).toBe(thunkPromise);
  });

  it('3.2 a rejection from the wired thunk propagates out of ctx.next()', async () => {
    const ctx = new BunContext(makeRequest());
    const boom = new Error('downstream failed');
    ctx.setNext(() => Promise.reject(boom));
    await expect(ctx.next()).rejects.toBe(boom);
  });

  it('3.3 ctx.next() with no wired thunk is a resolved no-op returning Promise<void>', async () => {
    const ctx = new BunContext(makeRequest());
    const result = ctx.next();
    expect(result).toBeInstanceOf(Promise);
    await expect(result).resolves.toBeUndefined();
  });

  it('3.1 await ctx.next() preserves onion ordering through the composed pipeline', async () => {
    const app = createApp();
    const order: string[] = [];
    app.use(async (ctx) => {
      order.push('a-before');
      await ctx.next();
      order.push('a-after');
    });
    app.use((ctx) => {
      order.push('b');
      ctx.json({ ok: true });
    });
    const handler = createHandler(app, { timeout: 0 });
    await handler(makeRequest(), makeServerStub(CLIENT_IP) as never);
    expect(order).toEqual(['a-before', 'b', 'a-after']);
  });

  it('3.4 the composer multiple-next guard still fires for the chain ctx.next() forwards to', async () => {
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
    const handler = createHandler(app, { timeout: 0 });
    await handler(makeRequest(), makeServerStub(CLIENT_IP) as never);
    expect(secondNextError).toBeInstanceOf(Error);
    expect((secondNextError as Error).message).toMatch(/next\(\)/i);
  });
});

describe('RFC-044: Bun ctx.ip resolves from the platform server without a per-request closure', () => {

  it('4.1 resolves from the platform server on the first ctx.ip read, never before, memoized once', () => {
    let platformCalls = 0;
    const server = {
      requestIP: () => {
        platformCalls++;
        return { address: CLIENT_IP, family: 'IPv4', port: 0 };
      },
    };

    const ctx = createBunContext(makeRequest(), undefined, false, server as never);

    expect(platformCalls).toBe(0);
    expect(ctx.ip).toBe(CLIENT_IP);
    expect(platformCalls).toBe(1);
    expect(ctx.ip).toBe(CLIENT_IP);
    expect(platformCalls).toBe(1);
  });

  it('4.2 trusted mode resolves via the shared policy on first read with the platform address as directIp', () => {
    let platformCalls = 0;
    const server = {
      requestIP: () => {
        platformCalls++;
        return { address: CLIENT_IP, family: 'IPv4', port: 0 };
      },
    };
    const ctx = createBunContext(
      makeRequest({ 'x-forwarded-for': '9.9.9.9' }),
      undefined,
      1,
      server as never
    );

    expect(getClientIpMock).not.toHaveBeenCalled();
    expect(ctx.ip).toBe('9.9.9.9');
    expect(platformCalls).toBe(1);
    expect(getClientIpMock).toHaveBeenCalledTimes(1);
    expect(getClientIpMock).toHaveBeenCalledWith(expect.any(Request), CLIENT_IP, 1);
  });

  it('4.3 proxy: false returns the platform address and ignores forwarded headers', () => {
    const server = {
      requestIP: () => ({ address: CLIENT_IP, family: 'IPv4', port: 0 }),
    };
    const ctx = createBunContext(
      makeRequest({ 'x-forwarded-for': '9.9.9.9', 'x-real-ip': '8.8.8.8' }),
      undefined,
      false,
      server as never
    );
    expect(ctx.ip).toBe(CLIENT_IP);
  });

  it('4.4 legacy three-argument form keeps a function clientIp lazy and memoized', () => {
    let calls = 0;
    const thunk = (): string => {
      calls++;
      return CLIENT_IP;
    };
    const ctx = new BunContext(makeRequest(), thunk, false);

    expect(calls).toBe(0);
    expect(ctx.ip).toBe(CLIENT_IP);
    expect(ctx.ip).toBe(CLIENT_IP);
    expect(calls).toBe(1);
  });
});
