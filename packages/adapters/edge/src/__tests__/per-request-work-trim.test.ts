import { beforeEach, afterEach, describe, expect, it, vi } from 'vitest';

vi.mock('@nextrush/runtime', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@nextrush/runtime')>();
  return { ...actual, getEdgeClientIp: vi.fn(actual.getEdgeClientIp) };
});

import { getEdgeClientIp } from '@nextrush/runtime';
import { EdgeContext } from '../context';

function makeRequest(headers?: Record<string, string>): Request {
  return new Request('http://localhost/', headers ? { headers } : undefined);
}

const getEdgeClientIpMock = vi.mocked(getEdgeClientIp);

beforeEach(() => {
  getEdgeClientIpMock.mockClear();
});

afterEach(() => {
  vi.restoreAllMocks();
});

describe('HP-1: Edge ctx.ip resolution', () => {
  it('2.6 [trim] proxy: false does NOT invoke getEdgeClientIp', () => {
    void new EdgeContext(makeRequest(), undefined, false);
    expect(getEdgeClientIpMock).not.toHaveBeenCalled();
  });

  it('2.6 [trim] proxy: 1 (hop count) resolves via getEdgeClientIp on the first ctx.ip read, once', () => {
    const ctx = new EdgeContext(makeRequest({ 'cf-connecting-ip': '198.51.100.5' }), undefined, 1);
    expect(getEdgeClientIpMock).not.toHaveBeenCalled();

    expect(ctx.ip).toBe('198.51.100.5');
    expect(ctx.ip).toBe('198.51.100.5');
    expect(getEdgeClientIpMock).toHaveBeenCalledTimes(1);
    expect(getEdgeClientIpMock).toHaveBeenCalledWith(expect.any(Request), 1);
  });
});
