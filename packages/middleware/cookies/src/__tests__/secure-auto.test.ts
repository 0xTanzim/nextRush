import { describe, expect, it, vi } from 'vitest';
import { cookies } from '../middleware.js';
import type { CookieContext } from '../middleware-types.js';

function createMockContext(options: {
  ip: string;
  encrypted?: boolean;
  headers?: Record<string, string>;
}) {
  const responseHeaders: Record<string, string | string[]> = {};
  const state: Record<string, unknown> = {};

  return {
    method: 'GET',
    url: '/',
    path: '/',
    query: {},
    headers: options.headers ?? {},
    ip: options.ip,
    body: undefined,
    params: {},
    status: 200,
    state,
    raw: {
      req: { socket: { encrypted: options.encrypted ?? false } },
      res: {
        getHeader: (name: string) => responseHeaders[name.toLowerCase()],
        setHeader: (name: string, value: string | string[]) => {
          responseHeaders[name.toLowerCase()] = value;
        },
      },
    },
    json: vi.fn(),
    send: vi.fn(),
    html: vi.fn(),
    redirect: vi.fn(),
    throw: vi.fn(),
    assert: vi.fn(),
    set: vi.fn((field: string, value: string | number | string[]) => {
      const key = field.toLowerCase();
      if (key === 'set-cookie' && !Array.isArray(value)) {
        const existing = responseHeaders[key];
        if (existing === undefined) {
          responseHeaders[key] = [String(value)];
        } else if (Array.isArray(existing)) {
          existing.push(String(value));
        } else {
          responseHeaders[key] = [existing, String(value)];
        }
        return;
      }
      responseHeaders[key] = typeof value === 'number' ? String(value) : value;
    }),
    get: vi.fn((field: string) => options.headers?.[field.toLowerCase()]),
    _responseHeaders: responseHeaders,
    cookies: undefined as CookieContext | undefined,
  };
}

async function setAndCapture(ctx: ReturnType<typeof createMockContext>): Promise<string> {
  const middleware = cookies();
  const next = vi.fn(async () => {
    const api = ctx.cookies!;
    api.set('session', 'value');
  });
  await middleware(ctx as never, next);
  const setCookie = ctx._responseHeaders['set-cookie'] as string[];
  const first = setCookie[0];
  if (!first) throw new Error('expected set-cookie header');
  return first;
}

describe('SEC-08: secure "auto" default', () => {
  it('emits Secure on a TLS request', async () => {
    const ctx = createMockContext({ ip: '203.0.113.5', encrypted: true });
    const cookie = await setAndCapture(ctx);
    expect(cookie).toMatch(/(^|; )Secure(;|$)/);
  });

  it('emits Secure on a trusted-forwarded HTTPS request', async () => {
    const middleware = cookies({ trustProxy: true });
    const ctx = createMockContext({
      ip: '203.0.113.5',
      encrypted: false,
      headers: { 'x-forwarded-proto': 'https' },
    });
    const next = vi.fn(async () => {
      const api = ctx.cookies!;
      api.set('session', 'value');
    });
    await middleware(ctx as never, next);
    const setCookie = ctx._responseHeaders['set-cookie'] as string[];
    expect(setCookie[0]).toMatch(/(^|; )Secure(;|$)/);
  });

  it('omits Secure on plaintext loopback', async () => {
    const ctx = createMockContext({ ip: '127.0.0.1', encrypted: false });
    const cookie = await setAndCapture(ctx);
    expect(cookie).not.toMatch(/(^|; )Secure(;|$)/);
  });

  it('omits Secure on plaintext IPv6 loopback', async () => {
    const ctx = createMockContext({ ip: '::1', encrypted: false });
    const cookie = await setAndCapture(ctx);
    expect(cookie).not.toMatch(/(^|; )Secure(;|$)/);
  });

  it('fails closed: emits Secure anyway when an untrusted X-Forwarded-Proto: https claim arrives on plaintext non-loopback', async () => {
    const ctx = createMockContext({
      ip: '203.0.113.5',
      encrypted: false,
      headers: { 'x-forwarded-proto': 'https' },
    });
    const cookie = await setAndCapture(ctx);
    expect(cookie).toMatch(/(^|; )Secure(;|$)/);
  });

  it('emits Secure on plaintext non-loopback with no forwarded-proto claim at all', async () => {
    const ctx = createMockContext({ ip: '203.0.113.5', encrypted: false });
    const cookie = await setAndCapture(ctx);
    expect(cookie).toMatch(/(^|; )Secure(;|$)/);
  });

  it('honors an explicit secure: false override even on a TLS request', async () => {
    const middleware = cookies();
    const ctx = createMockContext({ ip: '203.0.113.5', encrypted: true });
    const next = vi.fn(async () => {
      const api = ctx.cookies!;
      api.set('session', 'value', { secure: false });
    });
    await middleware(ctx as never, next);
    const setCookie = ctx._responseHeaders['set-cookie'] as string[];
    expect(setCookie[0]).not.toMatch(/(^|; )Secure(;|$)/);
  });

  it('honors an explicit secure: true override on plaintext loopback', async () => {
    const middleware = cookies();
    const ctx = createMockContext({ ip: '127.0.0.1', encrypted: false });
    const next = vi.fn(async () => {
      const api = ctx.cookies!;
      api.set('session', 'value', { secure: true });
    });
    await middleware(ctx as never, next);
    const setCookie = ctx._responseHeaders['set-cookie'] as string[];
    expect(setCookie[0]).toMatch(/(^|; )Secure(;|$)/);
  });

  it('omits Secure on plaintext IPv4-mapped IPv6 loopback', async () => {
    const ctx = createMockContext({ ip: '::ffff:127.0.0.1', encrypted: false });
    const cookie = await setAndCapture(ctx);
    expect(cookie).not.toMatch(/(^|; )Secure(;|$)/);
  });

  it('fails closed: treats unspecified address :: as non-loopback and emits Secure', async () => {
    const ctx = createMockContext({ ip: '::', encrypted: false });
    const cookie = await setAndCapture(ctx);
    expect(cookie).toMatch(/(^|; )Secure(;|$)/);
  });

  it('reads rightmost x-forwarded-proto hop so spoofed leftmost https cannot override trailing http', async () => {
    const middleware = cookies({ trustProxy: true });
    const ctx = createMockContext({
      ip: '127.0.0.1',
      encrypted: false,
      headers: { 'x-forwarded-proto': 'https, http' },
    });
    const next = vi.fn(async () => {
      const api = ctx.cookies!;
      api.set('session', 'value');
    });
    await middleware(ctx as never, next);
    const setCookie = ctx._responseHeaders['set-cookie'] as string[];
    expect(setCookie[0]).not.toMatch(/(^|; )Secure(;|$)/);
  });

  it('emits Secure when rightmost x-forwarded-proto hop is https', async () => {
    const middleware = cookies({ trustProxy: true });
    const ctx = createMockContext({
      ip: '127.0.0.1',
      encrypted: false,
      headers: { 'x-forwarded-proto': 'http, https' },
    });
    const next = vi.fn(async () => {
      const api = ctx.cookies!;
      api.set('session', 'value');
    });
    await middleware(ctx as never, next);
    const setCookie = ctx._responseHeaders['set-cookie'] as string[];
    expect(setCookie[0]).toMatch(/(^|; )Secure(;|$)/);
  });

  it('does not treat empty trailing x-forwarded-proto hop as https', async () => {
    const middleware = cookies({ trustProxy: true });
    const ctx = createMockContext({
      ip: '127.0.0.1',
      encrypted: false,
      headers: { 'x-forwarded-proto': 'https, ' },
    });
    const next = vi.fn(async () => {
      const api = ctx.cookies!;
      api.set('session', 'value');
    });
    await middleware(ctx as never, next);
    const setCookie = ctx._responseHeaders['set-cookie'] as string[];
    expect(setCookie[0]).not.toMatch(/(^|; )Secure(;|$)/);
  });

  it('reads the last element when x-forwarded-proto arrives as an array header', async () => {
    const middleware = cookies({ trustProxy: true });
    const ctx = createMockContext({
      ip: '127.0.0.1',
      encrypted: false,
    });
    (ctx.headers as Record<string, string | string[]>)['x-forwarded-proto'] = ['https', 'http'];
    ctx.get = vi.fn(() => undefined);
    const next = vi.fn(async () => {
      const api = ctx.cookies!;
      api.set('session', 'value');
    });
    await middleware(ctx as never, next);
    const setCookie = ctx._responseHeaders['set-cookie'] as string[];
    expect(setCookie[0]).not.toMatch(/(^|; )Secure(;|$)/);
  });

  it('omits Secure on the full RFC 1122 127.0.0.0/8 loopback range and mapped/expanded IPv6 loopback', async () => {
    for (const ip of [
      '127.0.0.1',
      '127.0.0.2',
      '127.255.255.254',
      '::1',
      '0:0:0:0:0:0:0:1',
      '::ffff:127.0.0.1',
      '::ffff:127.0.0.2',
      '::ffff:7f00:1',
    ]) {
      const ctx = createMockContext({ ip, encrypted: false });
      const cookie = await setAndCapture(ctx);
      expect(cookie, `ip=${ip}`).not.toMatch(/(^|; )Secure(;|$)/);
    }
  });

  it('fails closed and emits Secure for non-loopback, unspecified, zoned, or malformed loopback-like IPs', async () => {
    for (const ip of [
      '::',
      '0.0.0.0',
      '127.0.0.256',
      '127.0.0.01',
      '127.0.0.1%lo',
      '::1%lo0',
      '::ffff:127.0.0.256',
      '::ffff:128.0.0.1',
      '128.0.0.1',
      '10.0.0.1',
      '203.0.113.5',
      '',
      ' 127.0.0.1 ',
    ]) {
      const ctx = createMockContext({ ip, encrypted: false });
      const cookie = await setAndCapture(ctx);
      expect(cookie, `ip=${ip}`).toMatch(/(^|; )Secure(;|$)/);
    }
  });
});
