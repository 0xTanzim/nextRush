import type { Context } from '@nextrush/types';
import { describe, expect, it } from 'vitest';
import { csrf } from '../middleware.js';

const SECRET = 'a'.repeat(40);

function createMockCtx(method: string, path: string, headersMap: Record<string, string> = {}) {
  const responseHeaders: Record<string, string[]> = {};
  const ctx = {
    method,
    path,
    state: {} as Record<string, unknown>,
    status: 200,
    body: undefined as unknown,
    headers: headersMap,
    get(name: string) {
      return headersMap[name.toLowerCase()];
    },
    set(name: string, value: string | string[]) {
      const key = name.toLowerCase();
      responseHeaders[key] ??= [];
      if (Array.isArray(value)) responseHeaders[key].push(...value);
      else responseHeaders[key].push(value);
      return ctx;
    },
    json(data: unknown, status?: number) {
      ctx.body = data;
      if (status !== undefined) ctx.status = status;
    },
  } as unknown as Context;
  return { ctx, responseHeaders };
}

describe('Adversarial overhaul — CSRF double generateToken, cookie injection & exclude traversal (AO-06)', () => {
  it('AO-06a: concurrent and sequential generateToken() in one request return the same token written to Set-Cookie', async () => {
    const mw = csrf({
      secret: SECRET,
      sessionBinding: 'none',
      originCheck: false,
    });
    const { ctx, responseHeaders } = createMockCtx('GET', '/form');

    await mw(ctx, async () => {
      const csrfApi = ctx.state.csrf as { generateToken: () => Promise<string>; cookieToken?: string };
      const [t1, t2, t3] = await Promise.all([
        csrfApi.generateToken(),
        csrfApi.generateToken(),
        csrfApi.generateToken(),
      ]);
      expect(t2).toBe(t1);
      expect(t3).toBe(t1);
      expect(csrfApi.cookieToken).toBe(t1);
      expect(await csrfApi.generateToken()).toBe(t1);
    });

    const setCookies = responseHeaders['set-cookie'] ?? [];
    expect(setCookies).toHaveLength(1);
    const cookieToken = setCookies[0]!.split(';')[0]!.split('=').slice(1).join('=');
    const csrfApi = ctx.state.csrf as { generateToken: () => Promise<string> };
    expect(await csrfApi.generateToken()).toBe(cookieToken);
  });

  it('AO-06b: rejects CRLF and semicolon attribute injection in cookie name, path, and domain', () => {
    expect(() =>
      csrf({
        secret: SECRET,
        sessionBinding: 'none',
        originCheck: false,
        cookie: { name: 'csrf\r\nX-Injected: 1' },
      }),
    ).toThrow(/cookie/i);

    expect(() =>
      csrf({
        secret: SECRET,
        sessionBinding: 'none',
        originCheck: false,
        cookie: { path: '/; Secure; Domain=evil.com' },
      }),
    ).toThrow(/cookie/i);

    expect(() =>
      csrf({
        secret: SECRET,
        sessionBinding: 'none',
        originCheck: false,
        cookie: { domain: 'example.com\r\nSet-Cookie: evil=1' },
      }),
    ).toThrow(/cookie/i);
  });

  it('AO-06c: does not bypass CSRF protection on dot-segment path traversal under excludePaths', async () => {
    const mw = csrf({
      secret: SECRET,
      sessionBinding: 'none',
      originCheck: false,
      excludePaths: ['/public/**'],
    });

    let nextCalled = false;
    const { ctx } = createMockCtx('POST', '/public/../admin/delete');
    await mw(ctx, async () => {
      nextCalled = true;
    });

    expect(nextCalled).toBe(false);
    expect(ctx.status).toBe(403);
  });

  it('trims only RFC 6265 OWS (space and tab) when reading the CSRF cookie', async () => {
    const mw = csrf({
      secret: SECRET,
      sessionBinding: 'none',
      originCheck: false,
      cookie: { name: 'csrf-token' },
    });

    const seed = createMockCtx('GET', '/form');
    let validToken = '';
    await mw(seed.ctx, async () => {
      const api = seed.ctx.state.csrf as { generateToken: () => Promise<string> };
      validToken = await api.generateToken();
    });

    let smuggledAccepted = false;
    const smuggled = createMockCtx('POST', '/submit', {
      cookie: `\x0bcsrf-token=${validToken}`,
      'x-csrf-token': validToken,
    });
    await mw(smuggled.ctx, async () => {
      smuggledAccepted = true;
    });
    expect(smuggledAccepted).toBe(false);
    expect(smuggled.ctx.status).toBe(403);

    let owsAccepted = false;
    const validOws = createMockCtx('POST', '/submit', {
      cookie: ` \tcsrf-token=${validToken}\t `,
      'x-csrf-token': validToken,
    });
    await mw(validOws.ctx, async () => {
      owsAccepted = true;
    });
    expect(owsAccepted).toBe(true);
  });
});
