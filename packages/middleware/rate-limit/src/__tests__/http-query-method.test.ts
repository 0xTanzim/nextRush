import type { Context, HttpMethod } from '@nextrush/types';
import { describe, expect, it } from 'vitest';
import { rateLimit } from '../index';

function createMockContext(method: HttpMethod = 'QUERY'): {
  ctx: Context;
  getStatus: () => number;
  getNextCalls: () => number;
  getHeaders: () => Map<string, string | number>;
} {
  const responseHeaders = new Map<string, string | number>();
  let statusCode = 200;
  let nextCalls = 0;

  const ctx: Context = {
    method,
    url: '/search',
    path: '/search',
    query: {},
    headers: {},
    ip: '198.51.100.10',
    body: null,
    readBody: async <T = unknown>() => null as T,
    params: {},
    get status() {
      return statusCode;
    },
    set status(val: number) {
      statusCode = val;
    },
    state: {},
    raw: { req: {} as never, res: {} as never },
    json() {
      responseHeaders.set('Content-Type', 'application/json');
    },
    send() {},
    html() {},
    redirect() {},
    set(field: string, value: string | number) {
      responseHeaders.set(field, value);
    },
    get(field: string) {
      return (ctx.headers as Record<string, string>)[field.toLowerCase()];
    },
    async next() {
      nextCalls++;
    },
  } as unknown as Context;

  return {
    ctx,
    getStatus: () => statusCode,
    getNextCalls: () => nextCalls,
    getHeaders: () => responseHeaders,
  };
}

describe('HTTP QUERY method in @nextrush/rate-limit', () => {
  it('enforces rate limit quotas and headers identically for QUERY requests', async () => {
    const mw = rateLimit({ max: 2, window: '1m' });

    const first = createMockContext('QUERY');
    await mw(first.ctx, async () => {
      await first.ctx.next();
    });
    expect(first.getStatus()).toBe(200);
    expect(first.getNextCalls()).toBe(1);
    expect(first.getHeaders().get('X-RateLimit-Remaining')).toBe('1');

    const second = createMockContext('QUERY');
    await mw(second.ctx, async () => {
      await second.ctx.next();
    });
    expect(second.getStatus()).toBe(200);
    expect(second.getNextCalls()).toBe(1);
    expect(second.getHeaders().get('X-RateLimit-Remaining')).toBe('0');

    const blocked = createMockContext('QUERY');
    await mw(blocked.ctx, async () => {
      await blocked.ctx.next();
    });
    expect(blocked.getStatus()).toBe(429);
    expect(blocked.getNextCalls()).toBe(0);
    expect(blocked.getHeaders().get('X-RateLimit-Remaining')).toBe('0');
  });
});
