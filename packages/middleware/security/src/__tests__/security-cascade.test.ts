import type { Context, HttpMethod } from '@nextrush/types';
import { describe, expect, it, vi } from 'vitest';
import { security } from '../security.js';

function createStubContext(overrides: { method?: string; headers?: Record<string, string>; ip?: string } = {}) {
  const reqHeaders: Record<string, string> = {};
  for (const [k, v] of Object.entries(overrides.headers ?? {})) {
    reqHeaders[k.toLowerCase()] = v;
  }
  const resHeaders = new Map<string, string | string[]>();
  const state: Record<string, unknown> = {};
  const ctx: Partial<Context> & { _resHeaders: Map<string, string | string[]> } = {
    method: (overrides.method ?? 'GET') as HttpMethod,
    url: '/',
    path: '/',
    query: {},
    headers: reqHeaders,
    ip: overrides.ip ?? '127.0.0.1',
    body: undefined,
    params: {},
    status: 200,
    state,
    responded: false,
    _resHeaders: resHeaders,
    signal: new AbortController().signal,
    get(field: string) {
      return reqHeaders[field.toLowerCase()];
    },
    set(field: string, value: string | number | string[]) {
      const normalized = field.toLowerCase();
      resHeaders.set(normalized, Array.isArray(value) ? value : String(value));
    },
    json(payload: unknown) {
      (ctx as { responded: boolean }).responded = true;
      ctx.body = payload;
      resHeaders.set('content-type', 'application/json');
    },
    send(payload: unknown) {
      (ctx as { responded: boolean }).responded = true;
      ctx.body = payload;
    },
    html(payload: string) {
      (ctx as { responded: boolean }).responded = true;
      ctx.body = payload;
    },
    redirect(url: string, status = 302) {
      (ctx as { responded: boolean }).responded = true;
      ctx.status = status;
      resHeaders.set('location', url);
    },
    throw(status: number, message?: string) {
      const err = Object.assign(new Error(message ?? String(status)), { status });
      throw err;
    },
    next: vi.fn(async () => {}),
  };
  return ctx as Context & { _resHeaders: Map<string, string | string[]> };
}

describe('security() cascade execution', () => {
  const csrfConfig = {
    secret: 'a'.repeat(32),
    sessionBinding: 'none' as const,
    originCheck: false as const,
  };

  it('throws at construction when required CSRF configuration is missing', () => {
    expect(() => security({ csrf: { secret: 'a'.repeat(32) } } as never)).toThrow(
      /getSessionIdentifier|sessionBinding/
    );
  });

  it('runs helmet, cookies, rateLimit, csrf, and calls next() on safe GET requests', async () => {
    const mw = security({ csrf: csrfConfig });
    const ctx = createStubContext({ method: 'GET' });
    const next = vi.fn(async () => {
      ctx.status = 200;
    });

    await mw(ctx, next);

    expect(next).toHaveBeenCalledOnce();
    expect(ctx.status).toBe(200);
    expect(ctx._resHeaders.get('x-content-type-options')).toBe('nosniff');
    expect(ctx.cookies).toBeDefined();
  });

  it('rejects a state-changing POST request without a CSRF token before reaching next()', async () => {
    const mw = security({ csrf: csrfConfig });
    const ctx = createStubContext({ method: 'POST' });
    const next = vi.fn(async () => {});

    await mw(ctx, next);

    expect(next).not.toHaveBeenCalled();
    expect(ctx.status).toBe(403);
    expect(ctx._resHeaders.get('x-content-type-options')).toBe('nosniff');
  });

  it('allows safe QUERY requests without a CSRF token under default security()', async () => {
    const mw = security({ csrf: csrfConfig });
    const ctx = createStubContext({
      method: 'QUERY',
      headers: { 'content-type': 'application/json' },
    });
    const next = vi.fn(async () => {});

    await mw(ctx, next);

    expect(next).toHaveBeenCalledOnce();
    expect(ctx._resHeaders.get('x-content-type-options')).toBe('nosniff');
  });

  it('honors a rateLimit override and short-circuits with 429 on repeat requests', async () => {
    const mw = security({
      csrf: csrfConfig,
      rateLimit: { max: 1, window: '1m' },
    });

    const first = createStubContext({ method: 'GET', ip: '10.0.0.1' });
    const firstNext = vi.fn(async () => {});
    await mw(first, firstNext);
    expect(firstNext).toHaveBeenCalledOnce();
    expect(first.status).toBe(200);
    expect(first._resHeaders.get('x-content-type-options')).toBe('nosniff');

    const second = createStubContext({ method: 'GET', ip: '10.0.0.1' });
    const secondNext = vi.fn(async () => {});
    await mw(second, secondNext);
    expect(secondNext).not.toHaveBeenCalled();
    expect(second.status).toBe(429);
  });
});
