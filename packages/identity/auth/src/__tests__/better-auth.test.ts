import { describe, expect, it, vi } from 'vitest';
import type { Context } from '@nextrush/types';
import {
  betterAuthProvider,
  mountBetterAuth,
  type BetterAuthLike,
  type BetterAuthMountTarget,
  type BetterAuthSessionPayload,
} from '../better-auth.js';
import { authenticate } from '../provider.js';
import { getAuth } from '../context.js';
import { catchMiddlewareError, createMockContext, runMiddleware } from './_helpers.js';

function createSessionPayload(overrides: Partial<BetterAuthSessionPayload> = {}): BetterAuthSessionPayload {
  return {
    user: {
      id: 'usr_123',
      email: 'alice@example.com',
      name: 'Alice',
      role: 'admin',
    },
    session: {
      id: 'ses_456',
      expiresAt: '2030-01-01T00:00:00.000Z',
      createdAt: '2026-01-01T00:00:00.000Z',
    },
    ...overrides,
  };
}

describe('betterAuthProvider', () => {
  it('abstains without calling getSession when no cookie or authorization header is present', async () => {
    const getSession = vi.fn(async () => createSessionPayload());
    const provider = betterAuthProvider({ api: { getSession } });

    const ctx = createMockContext({ headers: {} });
    const res = await provider.authenticate(ctx);

    expect(res).toMatchObject({ status: 'abstain', provider: 'better-auth' });
    expect(getSession).not.toHaveBeenCalled();
  });

  it('abstains when getSession returns null or missing user.id', async () => {
    const getSession = vi
      .fn<BetterAuthLike['api']['getSession']>()
      .mockResolvedValueOnce(null)
      .mockResolvedValueOnce({ user: null, session: null });
    const provider = betterAuthProvider({ api: { getSession } });

    const ctx1 = createMockContext({ headers: { cookie: 'better-auth.session_token=abc' } });
    const res1 = await provider.authenticate(ctx1);
    expect(res1).toMatchObject({ status: 'abstain', provider: 'better-auth' });

    const ctx2 = createMockContext({ headers: { authorization: 'Bearer tok' } });
    const res2 = await provider.authenticate(ctx2);
    expect(res2).toMatchObject({ status: 'abstain', provider: 'better-auth' });

    expect(getSession).toHaveBeenCalledTimes(2);
    const passedHeaders = getSession.mock.calls[0]?.[0].headers;
    expect(passedHeaders).toBeInstanceOf(Headers);
    expect(passedHeaders?.get('cookie')).toBe('better-auth.session_token=abc');
  });

  it('returns authenticated context with frozen normalized fields and unfrozen vendor raw payload', async () => {
    const vendorRaw = createSessionPayload();
    const reactiveMarker = { count: 1 };
    Object.assign(vendorRaw, { reactive: reactiveMarker });

    const provider = betterAuthProvider(
      { api: { getSession: async () => vendorRaw } },
      { name: 'ba-session' }
    );
    const ctx = createMockContext({ headers: { cookie: 'better-auth.session_token=valid' } });
    const res = await provider.authenticate(ctx);

    expect(res.status).toBe('authenticated');
    if (res.status !== 'authenticated') return;

    expect(res.auth.provider).toBe('ba-session');
    expect(res.auth.method).toBe('session');
    expect(res.auth.sessionId).toBe('ses_456');
    expect(res.auth.principal.id).toBe('usr_123');
    expect(res.auth.principal.email).toBe('alice@example.com');
    expect(res.auth.principal.name).toBe('Alice');
    expect(res.auth.roles).toEqual(['admin']);
    expect(res.auth.expiresAt).toBe(Date.parse('2030-01-01T00:00:00.000Z'));
    expect(res.auth.issuedAt).toBe(Date.parse('2026-01-01T00:00:00.000Z'));

    expect(Object.isFrozen(res.auth)).toBe(true);
    expect(Object.isFrozen(res.auth.principal)).toBe(true);
    expect(Object.isFrozen(res.auth.roles)).toBe(true);
    expect(Object.isFrozen(res.auth.permissions)).toBe(true);

    expect(res.auth.raw).toBe(vendorRaw);
    expect(Object.isFrozen(res.auth.raw)).toBe(false);
    reactiveMarker.count = 2;
    expect((res.auth.raw as { reactive: { count: number } }).reactive.count).toBe(2);
  });

  it('works cleanly inside authenticate() middleware without mounting /api/auth/*', async () => {
    const handler = vi.fn(async () => new Response('should-not-run', { status: 200 }));
    const provider = betterAuthProvider({
      api: { getSession: async () => createSessionPayload() },
      handler,
    });

    const ctx = createMockContext({
      path: '/orders',
      headers: { cookie: 'better-auth.session_token=valid' },
    });
    let nextCalled = false;
    await runMiddleware(authenticate(provider), ctx, async () => {
      nextCalled = true;
    });

    expect(nextCalled).toBe(true);
    expect(getAuth(ctx)?.status).toBe('authenticated');
    expect(handler).not.toHaveBeenCalled();
  });

  it('returns unauthenticated when the adapter explicitly rejects', async () => {
    const rejection = Object.assign(new Error('Session revoked'), { status: 401 });
    const provider = betterAuthProvider({
      api: {
        getSession: async () => {
          throw rejection;
        },
      },
    });

    const ctx = createMockContext({ headers: { cookie: 'better-auth.session_token=revoked' } });
    const res = await provider.authenticate(ctx);
    expect(res).toMatchObject({
      status: 'unauthenticated',
      code: 'AUTH_INVALID_CREDENTIALS',
      statusCode: 401,
      provider: 'better-auth',
    });

    const err = await catchMiddlewareError(authenticate(provider), ctx, async () => {});
    expect(err).toMatchObject({
      status: 401,
      code: 'AUTH_INVALID_CREDENTIALS',
    });
  });

  it('does not leak internal non-401/403 rejection messages to unauthenticated reason', async () => {
    const provider = betterAuthProvider({
      api: {
        getSession: async () => {
          throw new Error('SELECT password_hash FROM users failed at db.internal:5432');
        },
      },
    });

    const ctx = createMockContext({ headers: { cookie: 'better-auth.session_token=x' } });
    const res = await provider.authenticate(ctx);
    expect(res.status).toBe('unauthenticated');
    if (res.status === 'unauthenticated') {
      expect(res.reason).not.toContain('db.internal');
      expect(res.reason).not.toContain('password_hash');
    }
  });
});

describe('mountBetterAuth', () => {
  function createFakeMountTarget() {
    const routes = new Map<string, (ctx: Context) => unknown>();
    const target: BetterAuthMountTarget = {
      all(path, handler) {
        routes.set(path, handler);
      },
    };
    return { target, routes };
  }

  it('registers exact prefix and wildcard subpath and forwards matching requests to auth.handler', async () => {
    const { target, routes } = createFakeMountTarget();
    const handler = vi.fn(async (req: Request) => {
      const url = new URL(req.url);
      const headers = new Headers({ 'content-type': 'application/json' });
      headers.append('set-cookie', 'a=1; HttpOnly; Path=/');
      headers.append('set-cookie', 'b=2; Secure; Path=/');
      return new Response(JSON.stringify({ path: url.pathname, method: req.method }), {
        status: 201,
        headers,
      });
    });

    mountBetterAuth(target, { api: { getSession: async () => null }, handler }, '/api/auth/');

    expect(routes.has('/api/auth')).toBe(true);
    expect(routes.has('/api/auth/*')).toBe(true);

    const capturedHeaders: Record<string, string | number | string[]> = {};
    let sentStatus: number | undefined;
    let sentBody: unknown;
    const ctx = createMockContext({
      method: 'POST',
      url: 'http://example.com/api/auth/sign-in/email',
      path: '/api/auth/sign-in/email',
      headers: { 'content-type': 'application/json', host: 'example.com' },
      raw: {
        req: new Request('http://example.com/api/auth/sign-in/email', {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ email: 'a@b.com' }),
        }),
        res: undefined,
      },
    });
    ctx.set = (field, value) => {
      capturedHeaders[field.toLowerCase()] = value;
    };
    ctx.send = (data, status) => {
      sentBody = data;
      sentStatus = typeof status === 'number' ? status : ctx.status;
    };

    await routes.get('/api/auth/*')?.(ctx);

    expect(handler).toHaveBeenCalledTimes(1);
    const forwardedReq = handler.mock.calls[0]?.[0];
    expect(forwardedReq).toBeInstanceOf(Request);
    expect(new URL(forwardedReq!.url).pathname).toBe('/api/auth/sign-in/email');
    expect(sentStatus).toBe(201);
    expect(capturedHeaders['set-cookie']).toEqual([
      'a=1; HttpOnly; Path=/',
      'b=2; Secure; Path=/',
    ]);
    const text = new TextDecoder().decode(sentBody as Uint8Array);
    expect(JSON.parse(text)).toEqual({ path: '/api/auth/sign-in/email', method: 'POST' });
  });

  it('refuses to forward requests outside the mounted prefix boundary (/api/authz)', async () => {
    const { target, routes } = createFakeMountTarget();
    const handler = vi.fn(async () => new Response('ok', { status: 200 }));
    mountBetterAuth(target, { api: { getSession: async () => null }, handler }, '/api/auth');

    const ctx = createMockContext({
      method: 'GET',
      url: 'http://example.com/api/authz/roles',
      path: '/api/authz/roles',
    });
    await routes.get('/api/auth/*')?.(ctx);
    expect(handler).not.toHaveBeenCalled();
  });

  it('ignores x-forwarded-proto by default and sanitizes spoofed proto, host, and protocol-relative target URLs', async () => {
    const { target, routes } = createFakeMountTarget();
    const handler = vi.fn(async (_req: Request) => new Response('ok', { status: 200 }));
    mountBetterAuth(target, { api: { getSession: async () => null }, handler }, '/api/auth');

    const ctxUntrusted = createMockContext({
      method: 'GET',
      url: '//evil.com/api/auth/session',
      path: '/api/auth/session',
      headers: {
        'x-forwarded-proto': 'https://evil.com/foo?',
        host: 'good.example.com@evil.com',
      },
      raw: { req: {}, res: undefined },
    });
    await routes.get('/api/auth/*')?.(ctxUntrusted);
    const req1 = handler.mock.calls[0]?.[0];
    expect(new URL(req1!.url).protocol).toBe('http:');
    expect(new URL(req1!.url).host).toBe('localhost');
    expect(new URL(req1!.url).pathname).toBe('/evil.com/api/auth/session');

    // Explicit trustProxy: true allows strictly 'http' or 'https' only
    const { target: trustedTarget, routes: trustedRoutes } = createFakeMountTarget();
    const trustedHandler = vi.fn(async (_req: Request) => new Response('ok', { status: 200 }));
    mountBetterAuth(
      trustedTarget,
      { api: { getSession: async () => null }, handler: trustedHandler },
      '/api/auth',
      { trustProxy: true }
    );

    const ctxTrustedHttps = createMockContext({
      method: 'GET',
      url: '/api/auth/session',
      path: '/api/auth/session',
      headers: {
        'x-forwarded-proto': 'https',
        host: 'app.example.com:8443',
      },
      raw: { req: {}, res: undefined },
    });
    await trustedRoutes.get('/api/auth/*')?.(ctxTrustedHttps);
    const req2 = trustedHandler.mock.calls[0]?.[0];
    expect(req2!.url).toBe('https://app.example.com:8443/api/auth/session');

    const ctxSpoofedProto = createMockContext({
      method: 'GET',
      url: '/api/auth/session',
      path: '/api/auth/session',
      headers: {
        'x-forwarded-proto': 'javascript://evil',
        host: 'app.example.com\r\nX-Injected: 1',
      },
      raw: { req: {}, res: undefined },
    });
    await trustedRoutes.get('/api/auth/*')?.(ctxSpoofedProto);
    const req3 = trustedHandler.mock.calls[1]?.[0];
    expect(new URL(req3!.url).protocol).toBe('http:');
    expect(new URL(req3!.url).host).toBe('localhost');
  });

  it('rejects missing auth.handler and invalid prefixes at startup', () => {
    const { target } = createFakeMountTarget();
    expect(() =>
      mountBetterAuth(target, { api: { getSession: async () => null } }, '/api/auth')
    ).toThrow(/handler/i);
    expect(() =>
      mountBetterAuth(
        target,
        { api: { getSession: async () => null }, handler: async () => new Response() },
        'api/auth'
      )
    ).toThrow(/prefix/i);
    expect(() =>
      mountBetterAuth(
        target,
        { api: { getSession: async () => null }, handler: async () => new Response() },
        '/api/auth/*'
      )
    ).toThrow(/prefix/i);
  });
});
