import type { Context } from '@nextrush/types';
import { describe, expect, it, vi } from 'vitest';
import { compat } from '../compat';

function createBridgeContext(partial: Partial<Context> = {}): Context {
  const state: Record<string, unknown> = {};
  const headers: Record<string, string | string[]> = { 'content-type': 'application/json' };
  return {
    method: 'QUERY',
    url: '/search?view=full',
    path: '/search',
    query: { view: 'full' },
    headers,
    ip: '127.0.0.1',
    body: { filter: 'active' },
    params: {},
    status: 200,
    state,
    cookies: {} as never,
    raw: {
      req: { on() {}, pipe() {}, read() {}, method: 'QUERY', url: '/search?view=full', headers },
      res: { setHeader() {}, end() {}, headersSent: false, statusCode: 200, writeHead() {} },
    },
    runtime: 'node',
    platform: undefined,
    json: vi.fn(),
    send: vi.fn(),
    html: vi.fn(),
    redirect: vi.fn(),
    throw: vi.fn(),
    assert: vi.fn(),
    set: vi.fn(),
    get: vi.fn((name: string) => headers[name.toLowerCase()]),
    next: vi.fn(),
    responded: false,
    bodySource: {} as never,
    signal: new AbortController().signal,
    sendStream: vi.fn(),
    stream: vi.fn(),
    sse: vi.fn(),
    ndjson: vi.fn(),
    ...partial,
  };
}

describe('HTTP QUERY method parity in @nextrush/express-bridge', () => {
  it('exposes req.method === "QUERY" and parsed req.body to bridged Express middleware', async () => {
    const seen: { method?: string; body?: unknown } = {};
    const expressMw = compat((req, _res, next) => {
      seen.method = (req as { method: string }).method;
      seen.body = (req as { body: unknown }).body;
      next();
    });

    const c = createBridgeContext();
    const next = vi.fn(async () => {});
    await expressMw(c, next);

    expect(seen.method).toBe('QUERY');
    expect(seen.body).toEqual({ filter: 'active' });
    expect(next).toHaveBeenCalledTimes(1);
  });
});
