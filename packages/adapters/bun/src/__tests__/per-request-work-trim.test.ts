import { beforeEach, afterEach, describe, expect, it, vi } from 'vitest';

vi.mock('@nextrush/runtime/core', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@nextrush/runtime/core')>();
  return { ...actual, getClientIp: vi.fn(actual.getClientIp) };
});

import { getClientIp } from '@nextrush/runtime/core';
import { BunContext, createBunContext } from '../context';

const CLIENT_IP = '203.0.113.7';

function makeRequest(headers?: Record<string, string>): Request {
  return new Request('http://localhost/', headers ? { headers } : undefined);
}

const getClientIpMock = vi.mocked(getClientIp);

beforeEach(() => {
  getClientIpMock.mockClear();
});

afterEach(() => {
  vi.restoreAllMocks();
});

describe('HP-1: Bun ctx.ip resolution', () => {

  it('2.6 [trim] proxy: false + clientIp present does NOT invoke getClientIp', () => {
    const ctx = new BunContext(makeRequest(), CLIENT_IP, false);
    expect(ctx).toBeInstanceOf(BunContext);
    expect(getClientIpMock).not.toHaveBeenCalled();
  });

  it('2.6 [trim] proxy: false + clientIp absent does NOT invoke getClientIp', () => {
    const ctx = new BunContext(makeRequest(), undefined, false);
    expect(ctx).toBeInstanceOf(BunContext);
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
