import { describe, expect, it, vi } from 'vitest';
import { DEFAULT_IGNORED_METHODS } from '../constants.js';
import { csrf } from '../middleware.js';

const TEST_SECRET = 'a-very-secure-secret-that-is-at-least-32-characters-long';

function createMockContext(method: string, headers: Record<string, string> = {}) {
  const responseHeaders: Record<string, string> = {};
  const ctx = {
    method,
    path: '/search',
    url: '/search',
    status: 200,
    body: undefined as unknown,
    readBody: async () => undefined,
    query: {},
    state: {},
    get: (name: string) => headers[name.toLowerCase()],
    set: (name: string, value: string) => {
      responseHeaders[name.toLowerCase()] = value;
    },
    json: vi.fn((data: unknown, status?: number) => {
      if (typeof status === 'number') ctx.status = status;
      ctx.body = data;
    }),
  };
  return ctx;
}

describe('HTTP QUERY safe-method CSRF semantics (RFC 10008)', () => {
  it('includes QUERY in DEFAULT_IGNORED_METHODS and permits QUERY without a CSRF token by default', async () => {
    expect(DEFAULT_IGNORED_METHODS).toContain('QUERY');

    const mw = csrf({
      secret: TEST_SECRET,
      sessionBinding: 'none',
      allowedOrigins: ['https://app.example.com'],
    });

    const ctx = createMockContext('QUERY', {
      origin: 'https://evil.example.com',
      'sec-fetch-site': 'cross-site',
    });
    const next = vi.fn(async () => {});
    await mw(ctx as never, next);

    expect(next).toHaveBeenCalledTimes(1);
    expect(ctx.status).toBe(200);
  });

  it('enforces CSRF token and origin check on QUERY when overridden via ignoredMethods', async () => {
    const mw = csrf({
      secret: TEST_SECRET,
      sessionBinding: 'none',
      allowedOrigins: ['https://app.example.com'],
      ignoredMethods: ['GET', 'HEAD', 'OPTIONS'],
    });

    const ctx = createMockContext('QUERY', {
      origin: 'https://app.example.com',
    });
    const next = vi.fn(async () => {});
    await mw(ctx as never, next);

    expect(next).not.toHaveBeenCalled();
    expect(ctx.status).toBe(403);
  });
});
