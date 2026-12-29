import { beforeEach, afterEach, describe, expect, it, vi } from 'vitest';

vi.mock('@nextrush/runtime/core', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@nextrush/runtime/core')>();
  return {
    ...actual,
    getEdgeClientIp: vi.fn(actual.getEdgeClientIp),
    isValidClientIp: vi.fn(actual.isValidClientIp),
  };
});

import { getEdgeClientIp, isValidClientIp } from '@nextrush/runtime/core';
import { EdgeContext } from '../context';

function makeRequest(headers?: Record<string, string>): Request {
  return new Request('http://localhost/', headers ? { headers } : undefined);
}

const getEdgeClientIpMock = vi.mocked(getEdgeClientIp);
const isValidClientIpMock = vi.mocked(isValidClientIp);

beforeEach(() => {
  getEdgeClientIpMock.mockClear();
  isValidClientIpMock.mockClear();
});

afterEach(() => {
  vi.restoreAllMocks();
});

describe('HP-1: Edge ctx.ip resolution', () => {
  it('2.6 [trim] proxy: false does NOT invoke getEdgeClientIp', () => {
    const ctx = new EdgeContext(makeRequest(), undefined, false);
    expect(ctx).toBeInstanceOf(EdgeContext);
    expect(getEdgeClientIpMock).not.toHaveBeenCalled();
  });

  it('2.6 [trim] proxy: 1 (hop count) resolves via getEdgeClientIp on the first ctx.ip read, once', () => {
    const ctx = new EdgeContext(
      makeRequest({ 'cf-connecting-ip': '198.51.100.5' }),
      undefined,
      1,
      undefined,
      true,
      'cloudflare-workers'
    );
    expect(getEdgeClientIpMock).not.toHaveBeenCalled();

    expect(ctx.ip).toBe('198.51.100.5');
    expect(ctx.ip).toBe('198.51.100.5');
    expect(getEdgeClientIpMock).toHaveBeenCalledTimes(1);
    expect(getEdgeClientIpMock).toHaveBeenCalledWith(expect.any(Request), 1);
  });

  it('defers peer IP validation until ctx.ip is read and still throws synchronously for CIDR proxy lists', () => {
    const ctx = new EdgeContext(makeRequest(), undefined, false, undefined, true, undefined, '203.0.113.7');
    expect(isValidClientIpMock).not.toHaveBeenCalled();

    expect(ctx.ip).toBe('203.0.113.7');
    expect(ctx.ip).toBe('203.0.113.7');
    expect(isValidClientIpMock).toHaveBeenCalledTimes(1);

    let thrown: unknown;
    try {
      new EdgeContext(makeRequest(), undefined, ['10.0.0.0/8']);
    } catch (err) {
      thrown = err;
    }
    expect(thrown).toMatchObject({ code: 'EDGE_PROXY_CIDR_UNSUPPORTED', status: 500 });
  });
});
