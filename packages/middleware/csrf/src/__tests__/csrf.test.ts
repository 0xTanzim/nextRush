import { beforeEach, describe, expect, it, vi } from 'vitest';
import { CSRF_FIELD, CSRF_HEADER, DEFAULT_COOKIE_NAME, ERRORS, XSRF_HEADER } from '../constants.js';
import { csrf } from '../middleware.js';
import { clearKeyCache, constantTimeEqual, generateToken, validateToken } from '../token.js';

interface MockContext {
  method: string;
  path: string;
  url: string;
  status: number;
  body: unknown;
  readBody: <T = unknown>() => Promise<T>;
  query: Record<string, string>;
  state: Record<string, unknown>;
  requestHeaders: Record<string, string>;
  responseHeaders: Record<string, string>;
  get: (name: string) => string | undefined;
  set: (name: string, value: string) => void;
  json: ReturnType<typeof vi.fn>;
}

function createMockContext(
  overrides: Partial<{
    method: string;
    path: string;
    body: unknown;
    query: Record<string, string>;
    headers: Record<string, string | undefined>;
    state: Record<string, unknown>;
  }> = {}
): MockContext {
  const requestHeaders: Record<string, string> = {};
  for (const [k, v] of Object.entries(overrides.headers ?? {})) {
    if (v !== undefined) requestHeaders[k] = v;
  }
  const responseHeaders: Record<string, string> = {};

  return {
    method: overrides.method ?? 'GET',
    path: overrides.path ?? '/',
    url: overrides.path ?? '/',
    status: 200,
    body: overrides.body,
    readBody: async <T = unknown>() => overrides.body as T,
    query: overrides.query ?? {},
    state: overrides.state ?? {},
    requestHeaders,
    responseHeaders,
    get: (name: string) => requestHeaders[name.toLowerCase()],
    set: (name: string, value: string) => {
      responseHeaders[name] = value;
    },
    json: vi.fn(function (this: MockContext, data: unknown) {
      this.body = data;
    }),
  };
}

const TEST_SECRET = 'a-very-secure-secret-that-is-at-least-32-characters-long';
const TEST_SESSION_ID = 'session-abc-123';

function defaultOptions() {
  return { secret: TEST_SECRET, sessionBinding: 'none' as const, originCheck: false };
}

function sessionOptions() {
  return {
    secret: TEST_SECRET,
    getSessionIdentifier: (ctx: MockContext) =>
      (ctx.state as Record<string, string>).sessionId ?? TEST_SESSION_ID,
    originCheck: false,
  };
}

describe('Token Engine', () => {
  beforeEach(() => {
    clearKeyCache();
  });

  describe('generateToken', () => {
    it('emits hex hmac.random parts and unique tokens', async () => {
      const token = await generateToken(TEST_SECRET);
      expect(token).toMatch(/^[0-9a-f]+\.[0-9a-f]+$/);
      const tokens = await Promise.all(Array.from({ length: 10 }, () => generateToken(TEST_SECRET)));
      expect(new Set(tokens).size).toBe(10);
    });

    it.each([
      [16, 32],
      [64, 128],
    ] as const)('encodes a %i-byte random part as %i hex chars', async (size, hex) => {
      const [, random] = (await generateToken(TEST_SECRET, undefined, size)).split('.');
      expect(random?.length).toBe(hex);
    });

    it('binds tokens to the session', async () => {
      const token = await generateToken(TEST_SECRET, TEST_SESSION_ID);
      expect(await validateToken(token, TEST_SECRET, TEST_SESSION_ID)).toBe(true);
    });
  });

  describe('validateToken', () => {
    it.each(['', 'abcdef1234567890', 'not-hex.also-not-hex', '.abcdef', 'abcdef.', '.abcdef1234567890', 'abcdef1234567890.', 'zzzz.abcdef1234567890', 'abcdef1234567890.zzzz'])('rejects malformed token %j', async (bad) => {
      expect(await validateToken(bad, TEST_SECRET)).toBe(false);
    });

    it.each([null, undefined, 123, {}])('rejects non-string token %j', async (bad) => {
      expect(await validateToken(bad as never, TEST_SECRET)).toBe(false);
    });

    it('accepts only the matching secret and session binding', async () => {
      const plain = await generateToken(TEST_SECRET);
      const bound = await generateToken(TEST_SECRET, TEST_SESSION_ID);
      expect(await validateToken(plain, TEST_SECRET)).toBe(true);
      expect(await validateToken(bound, TEST_SECRET, TEST_SESSION_ID)).toBe(true);
      expect(await validateToken(plain, 'different-secret-that-is-also-32-characters-lo')).toBe(false);
      expect(await validateToken(bound, TEST_SECRET, 'session-2')).toBe(false);
      expect(await validateToken(plain, TEST_SECRET, TEST_SESSION_ID)).toBe(false);
      expect(await validateToken(bound, TEST_SECRET)).toBe(false);
    });

    it('rejects tampering either part', async () => {
      const token = await generateToken(TEST_SECRET);
      const [hmac, random] = token.split('.') as [string, string];
      const flip = (s: string) => (s.startsWith('a') ? 'b' : 'a') + s.slice(1);
      expect(await validateToken(`${flip(hmac)}.${random}`, TEST_SECRET)).toBe(false);
      expect(await validateToken(`${hmac}.${flip(random)}`, TEST_SECRET)).toBe(false);
    });
  });

  describe('constantTimeEqual', () => {
    it.each([
      ['hello', 'hello', true],
      ['hello', 'world', false],
      ['short', 'longer-string', false],
      ['', '', true],
      ['abcdef', 'abcdeg', false],
    ] as const)('constantTimeEqual(%j, %j) is %s', async (a, b, want) => {
      expect(await constantTimeEqual(a, b)).toBe(want);
    });

    it('rejects non-string inputs', async () => {
      expect(await constantTimeEqual(null as unknown as string, 'test')).toBe(false);
      expect(await constantTimeEqual('test', undefined as unknown as string)).toBe(false);
      expect(await constantTimeEqual(123 as unknown as string, 456 as unknown as string)).toBe(false);
    });
  });
});

describe('CSRF Middleware', () => {
  let next: ReturnType<typeof vi.fn<() => Promise<void>>>;

  beforeEach(() => {
    clearKeyCache();
    next = vi.fn<() => Promise<void>>().mockResolvedValue(undefined);
  });

  async function attempt(overrides: Parameters<typeof createMockContext>[0], options: unknown = defaultOptions()) {
    const ctx = createMockContext(overrides);
    await csrf(options as never)(ctx as never, next);
    return ctx;
  }

  async function attempt2(
    protect: ReturnType<typeof csrf>,
    overrides: Parameters<typeof createMockContext>[0]
  ) {
    const ctx = createMockContext(overrides);
    await protect(ctx as never, next);
    return ctx;
  }

  async function withPair(cookieToken: string, presented: string) {
    return attempt({ method: 'POST', headers: { cookie: `${DEFAULT_COOKIE_NAME}=${cookieToken}`, [CSRF_HEADER]: presented } });
  }

  async function issueAndCheck(mw: ReturnType<typeof csrf>, secret: string) {
    const ctx = createMockContext({ method: 'GET' });
    await mw(ctx as never, next);
    const token = await (ctx.state.csrf as { generateToken: () => Promise<string> }).generateToken();
    expect(token).toMatch(/^[0-9a-f]{64}\.[0-9a-f]{64}$/);
    expect(await validateToken(token, secret)).toBe(true);
    return { ctx, token };
  }

  describe('options validation', () => {
    it('should throw on missing secret', () => {
      expect(() => csrf({ secret: '' })).toThrow(ERRORS.MISSING_SECRET);
    });

    it('should throw on short secret', () => {
      expect(() => csrf({ secret: 'too-short' })).toThrow(ERRORS.SECRET_TOO_SHORT);
    });

    it('accepts a secret of exactly 32 characters and issues a valid token', async () => {
      const exactSecret = '12345678901234567890123456789012';
      const mw = csrf({ secret: exactSecret, sessionBinding: 'none', originCheck: false });
      expect(typeof mw).toBe('function');
      expect(typeof mw.tokenProvider).toBe('function');
      const { ctx, token } = await issueAndCheck(mw, exactSecret);
      expect(ctx.responseHeaders['Set-Cookie']).toBe(`${DEFAULT_COOKIE_NAME}=${token}; Path=/; Secure; SameSite=Strict`);
    });

    it('accepts a function secret and issues a valid token', async () => {
      const dynamicSecret = 'a-dynamic-secret-that-is-at-least-32-chars-long';
      const mw = csrf({ secret: () => dynamicSecret, sessionBinding: 'none', originCheck: false });
      const { ctx, token } = await issueAndCheck(mw, dynamicSecret);
      expect(ctx.responseHeaders['Set-Cookie']).toBe(`${DEFAULT_COOKIE_NAME}=${token}; Path=/; Secure; SameSite=Strict`);
    });

    it('should throw if function secret returns short string', () => {
      expect(() => csrf({ secret: () => 'short' })).toThrow(ERRORS.SECRET_TOO_SHORT);
    });

    it.each([
      { label: '__Host- without secure', cookie: { secure: false }, message: '__Host- prefix require secure: true' },
      { label: '__Host- with domain', cookie: { domain: 'example.com' }, message: '__Host- prefix cannot have a Domain' },
      { label: '__Host- with non-root path', cookie: { path: '/api' }, message: '__Host- prefix must have path: "/"' },
    ])('rejects $label', ({ cookie, message }) => {
      expect(() => csrf({ ...defaultOptions(), cookie: { name: '__Host-csrf', ...cookie } })).toThrow(message);
    });

    it('allows a custom cookie name with domain and non-root path', async () => {
      const mw = csrf({ ...defaultOptions(), cookie: { name: 'csrf-token', secure: false, path: '/api', domain: 'example.com' } });
      const { ctx, token } = await issueAndCheck(mw, TEST_SECRET);
      expect(ctx.responseHeaders['Set-Cookie']).toBe(`csrf-token=${token}; Path=/api; Domain=example.com; SameSite=Strict`);
    });
  });

  describe('safe methods', () => {
    for (const method of ['GET', 'HEAD', 'OPTIONS', 'TRACE']) {
      it(`should pass through ${method} requests without validation`, async () => {
        const protect = csrf(defaultOptions());
        const ctx = createMockContext({ method });
        await protect(ctx as never, next);
        expect(next).toHaveBeenCalledOnce();
      });

      it(`should attach csrf context on ${method} requests`, async () => {
        const protect = csrf(defaultOptions());
        const ctx = createMockContext({ method });
        await protect(ctx as never, next);
        const csrfCtx = ctx.state.csrf as {
          generateToken: () => Promise<string>;
          cookieToken: string | undefined;
        };
        expect(typeof csrfCtx.generateToken).toBe('function');
        expect(csrfCtx.cookieToken).toBeUndefined();
        const token = await csrfCtx.generateToken();
        expect(token).toMatch(/^[0-9a-f]{64}\.[0-9a-f]{64}$/);
        expect(csrfCtx.cookieToken).toBe(token);
        expect(ctx.responseHeaders['Set-Cookie']).toBe(
          `${DEFAULT_COOKIE_NAME}=${token}; Path=/; Secure; SameSite=Strict`
        );
        expect(ctx.status).toBe(200);
      });
    }

    it('should handle lowercase method names', async () => {
      const protect = csrf(defaultOptions());
      const ctx = createMockContext({ method: 'get' });
      await protect(ctx as never, next);
      expect(next).toHaveBeenCalledOnce();
    });
  });

  describe('unsafe methods', () => {
    for (const method of ['POST', 'PUT', 'PATCH', 'DELETE']) {
      it(`should reject ${method} without cookie`, async () => {
        const protect = csrf(defaultOptions());
        const ctx = createMockContext({ method });
        await protect(ctx as never, next);
        expect(next).not.toHaveBeenCalled();
        expect(ctx.status).toBe(403);
        expect(ctx.json).toHaveBeenCalledWith({
          schema: 'nextrush.error.v1',
          error: 'ForbiddenError',
          code: 'CSRF_VALIDATION_FAILED',
          message: ERRORS.MISSING_COOKIE,
          status: 403,
        });
        expect(ctx.body).toEqual({
          schema: 'nextrush.error.v1',
          error: 'ForbiddenError',
          code: 'CSRF_VALIDATION_FAILED',
          message: ERRORS.MISSING_COOKIE,
          status: 403,
        });
      });

      it(`should reject ${method} with cookie but no submitted token`, async () => {
        const token = await generateToken(TEST_SECRET);
        const protect = csrf(defaultOptions());
        const ctx = createMockContext({
          method,
          headers: { cookie: `${DEFAULT_COOKIE_NAME}=${token}` },
        });
        await protect(ctx as never, next);
        expect(next).not.toHaveBeenCalled();
        expect(ctx.status).toBe(403);
        expect(ctx.body).toEqual({
          schema: 'nextrush.error.v1',
          error: 'ForbiddenError',
          code: 'CSRF_VALIDATION_FAILED',
          message: ERRORS.MISSING_TOKEN,
          status: 403,
        });
      });

      it(`should accept ${method} with valid cookie and header token`, async () => {
        const token = await generateToken(TEST_SECRET);
        const protect = csrf(defaultOptions());
        const ctx = createMockContext({
          method,
          headers: {
            cookie: `${DEFAULT_COOKIE_NAME}=${token}`,
            [CSRF_HEADER]: token,
          },
        });
        await protect(ctx as never, next);
        expect(next).toHaveBeenCalledOnce();
        expect(ctx.status).toBe(200);
        expect(ctx.body).toBeUndefined();
      });
    }
  });

  describe('token extraction', () => {
    it('accepts tokens via each extraction path and rejects a non-string body token', async () => {
      const token = await generateToken(TEST_SECRET);
      const cookie = `${DEFAULT_COOKIE_NAME}=${token}`;
      const cases: Parameters<typeof createMockContext>[0][] = [
        { method: 'POST', headers: { cookie, [CSRF_HEADER]: token } },
        { method: 'POST', headers: { cookie, [XSRF_HEADER]: token } },
        { method: 'POST', headers: { cookie }, body: { [CSRF_FIELD]: token } },
        { method: 'POST', headers: { cookie, [CSRF_HEADER]: token }, body: { [CSRF_FIELD]: 'wrong.token' }, query: { [CSRF_FIELD]: 'wrong.token' } },
      ];
      for (const over of cases) {
        next.mockClear();
        const ctx = await attempt(over);
        expect(ctx.status).toBe(200);
        expect(next).toHaveBeenCalledOnce();
      }
      next.mockClear();
      const queryOnly = await attempt({ method: 'POST', headers: { cookie }, query: { [CSRF_FIELD]: token } });
      expect(next).not.toHaveBeenCalled();
      expect(queryOnly.status).toBe(403);
      const customExtractor = vi.fn((ctx: MockContext) => ctx.requestHeaders['x-custom-csrf']);
      next.mockClear();
      const customCtx = await attempt({ method: 'POST', headers: { cookie, 'x-custom-csrf': token } }, { ...defaultOptions(), getTokenFromRequest: customExtractor as never });
      expect(customExtractor).toHaveBeenCalledOnce();
      expect(customCtx.status).toBe(200);
      expect(next).toHaveBeenCalledOnce();
      next.mockClear();
      const badBody = await attempt({ method: 'POST', headers: { cookie }, body: { [CSRF_FIELD]: 12345 } });
      expect(next).not.toHaveBeenCalled();
      expect(badBody.status).toBe(403);
    });
  });

  describe('token validation', () => {
    it('rejects mismatched, tampered, and foreign-secret tokens', async () => {
      const token = await generateToken(TEST_SECRET);
      const other = await generateToken(TEST_SECRET);
      const [hmac, random] = token.split('.') as [string, string];
      const tampered = `${hmac.startsWith('a') ? 'b' : 'a'}${hmac.slice(1)}.${random}`;
      const foreign = await generateToken('another-secret-that-is-also-at-least-32-characters-long');
      const pairs: (readonly [string, string])[] = [[token, other], [tampered, tampered], [foreign, foreign]];
      for (const [cookieToken, presented] of pairs) {
        next.mockClear();
        const ctx = await withPair(cookieToken, presented);
        expect(next).not.toHaveBeenCalled();
        expect(ctx.status).toBe(403);
      }
    });
  });

  describe('session binding', () => {
    it.each([
      { gen: TEST_SESSION_ID, at: TEST_SESSION_ID, ok: true },
      { gen: 'session-1', at: 'session-2', ok: false },
      { gen: undefined, at: TEST_SESSION_ID, ok: false },
    ])('gen=$gen at=$at ok=$ok', async ({ gen, at, ok }) => {
      const token = await generateToken(TEST_SECRET, gen);
      const ctx = await attempt(
        { method: 'POST', headers: { cookie: `${DEFAULT_COOKIE_NAME}=${token}`, [CSRF_HEADER]: token }, state: { sessionId: at } },
        sessionOptions()
      );
      expect(next).toHaveBeenCalledTimes(ok ? 1 : 0);
      if (!ok) expect(ctx.status).toBe(403);
    });
  });

  describe('path exclusion', () => {
    it.each([
      { pattern: '/api/webhooks/stripe', path: '/api/webhooks/stripe', called: true },
      { pattern: '/api/webhooks/stripe', path: '/api/users', called: false },
      { pattern: '/api/webhooks/*', path: '/api/webhooks/stripe', called: true },
      { pattern: '/api/webhooks/*', path: '/api/webhooks/github', called: true },
      { pattern: '/api/webhooks/**', path: '/api/webhooks/stripe/events', called: true },
      { pattern: '/api/webhooks/**', path: '/api/webhooks', called: true },
      { pattern: '/api/webhooks/*', path: '/api/users/123', called: false },
    ])('exclude $pattern path=$path called=$called', async ({ pattern, path, called }) => {
      const ctx = await attempt({ method: 'POST', path }, { ...defaultOptions(), excludePaths: [pattern] });
      expect(next).toHaveBeenCalledTimes(called ? 1 : 0);
      if (!called) expect(ctx.status).toBe(403);
    });
  });

  describe('token generation', () => {
    it('should provide generateToken on ctx.state.csrf', async () => {
      const protect = csrf(defaultOptions());
      const ctx = createMockContext({ method: 'GET' });
      await protect(ctx as never, next);

      const csrfCtx = ctx.state.csrf as { generateToken: () => Promise<string> };
      const token = await csrfCtx.generateToken();
      expect(token).toContain('.');
      expect(token).toMatch(/^[0-9a-f]+\.[0-9a-f]+$/);
    });

    it('should set cookie when token is generated', async () => {
      const protect = csrf(defaultOptions());
      const ctx = createMockContext({ method: 'GET' });
      await protect(ctx as never, next);

      const token = await (ctx.state.csrf as { generateToken: () => Promise<string> }).generateToken();
      expect(token).toMatch(/^[0-9a-f]{64}\.[0-9a-f]{64}$/);
      expect(ctx.responseHeaders['Set-Cookie']).toBe(
        `${DEFAULT_COOKIE_NAME}=${token}; Path=/; Secure; SameSite=Strict`
      );
    });



    it('should set cookie only once per request', async () => {
      const protect = csrf(defaultOptions());
      const ctx = createMockContext({ method: 'GET' });
      const setCalls: string[] = [];
      ctx.set = (name: string, value: string) => {
        setCalls.push(name);
        ctx.responseHeaders[name] = value;
      };

      await protect(ctx as never, next);

      const csrfCtx = ctx.state.csrf as { generateToken: () => Promise<string> };
      await csrfCtx.generateToken();
      await csrfCtx.generateToken();

      const setCookieCalls = setCalls.filter((n) => n === 'Set-Cookie');
      expect(setCookieCalls).toHaveLength(1);
    });

    it('should report existing cookie token via cookieToken', async () => {
      const token = await generateToken(TEST_SECRET);
      const protect = csrf(defaultOptions());
      const ctx = createMockContext({
        method: 'GET',
        headers: { cookie: `${DEFAULT_COOKIE_NAME}=${token}` },
      });
      await protect(ctx as never, next);

      const csrfCtx = ctx.state.csrf as { cookieToken: string | undefined };
      expect(csrfCtx.cookieToken).toBe(token);
    });

    it('should return undefined cookieToken when no cookie exists', async () => {
      const protect = csrf(defaultOptions());
      const ctx = createMockContext({ method: 'GET' });
      await protect(ctx as never, next);

      const csrfCtx = ctx.state.csrf as { cookieToken: string | undefined };
      expect(csrfCtx.cookieToken).toBeUndefined();
    });
  });

  describe('tokenProvider middleware', () => {
    it('should attach csrf context without enforcing protection', async () => {
      const { tokenProvider } = csrf(defaultOptions());
      const ctx = createMockContext({ method: 'POST' });
      await tokenProvider(ctx as never, next);
      expect(next).toHaveBeenCalledOnce();
      const csrfCtx = ctx.state.csrf as {
        generateToken: () => Promise<string>;
        cookieToken: string | undefined;
      };
      expect(typeof csrfCtx.generateToken).toBe('function');
      expect(csrfCtx.cookieToken).toBeUndefined();
      const token = await csrfCtx.generateToken();
      expect(token).toMatch(/^[0-9a-f]{64}\.[0-9a-f]{64}$/);
      expect(csrfCtx.cookieToken).toBe(token);
      expect(ctx.responseHeaders['Set-Cookie']).toBe(
        `${DEFAULT_COOKIE_NAME}=${token}; Path=/; Secure; SameSite=Strict`
      );
      expect(ctx.status).toBe(200);
    });


  });

  describe('custom ignored methods', () => {
    it.each([
      { ignored: ['GET'], method: 'HEAD', called: false },
      { ignored: ['get', 'post'], method: 'POST', called: true },
    ])('ignored=$ignored method=$method called=$called', async ({ ignored, method, called }) => {
      await attempt({ method }, { ...defaultOptions(), ignoredMethods: ignored });
      expect(next).toHaveBeenCalledTimes(called ? 1 : 0);
    });
  });

  describe('custom error handler', () => {
    it('reports the exact failure reason for each class', async () => {
      const t1 = await generateToken(TEST_SECRET);
      const t2 = await generateToken(TEST_SECRET);
      const cases = [
        { headers: {}, reason: ERRORS.MISSING_COOKIE },
        { headers: { cookie: `${DEFAULT_COOKIE_NAME}=${t1}` }, reason: ERRORS.MISSING_TOKEN },
        { headers: { cookie: `${DEFAULT_COOKIE_NAME}=${t1}`, [CSRF_HEADER]: t2 }, reason: ERRORS.TOKEN_MISMATCH },
      ];
      for (const c of cases) {
        const onError = vi.fn();
        next.mockClear();
        const ctx = await attempt({ method: 'POST', headers: c.headers }, { ...defaultOptions(), onError });
        expect(onError).toHaveBeenCalledWith(ctx, c.reason);
        expect(next).not.toHaveBeenCalled();
      }
    });
  });

  describe('origin check', () => {
    it.each([
      { label: 'cross-site rejected even with allowlisted origin', headers: { 'sec-fetch-site': 'cross-site', origin: 'https://example.com' }, ok: false },
      { label: 'same-origin allowlisted', headers: { 'sec-fetch-site': 'same-origin', origin: 'https://example.com' }, ok: true },
      { label: 'same-origin not allowlisted', headers: { 'sec-fetch-site': 'same-origin', origin: 'https://not-allowlisted.example' }, ok: false },
      { label: 'none not allowlisted', headers: { 'sec-fetch-site': 'none', origin: 'https://not-allowlisted.example' }, ok: false },
      { label: 'never falls back to origin-vs-host equality', headers: { origin: 'https://evil.com', host: 'evil.com' }, ok: false },
      { label: 'allowlisted origin regardless of host', headers: { origin: 'https://example.com', host: 'internal-service' }, ok: true },
      { label: 'trusted origin allowlisted', headers: { origin: 'https://trusted.com', host: 'api.example.com' }, allowed: ['https://trusted.com'], ok: true },
      { label: 'disabled check accepts cross-site', headers: { 'sec-fetch-site': 'cross-site', origin: 'https://example.com' }, enabled: false, ok: true },
      { label: 'malformed origin rejected', headers: { origin: 'not-a-valid-url', host: 'example.com' }, ok: false },
      { label: 'evil origin without host rejected', headers: { origin: 'https://evil.com' }, ok: false },
      { label: 'cross-origin without sec-fetch rejected', headers: { origin: 'https://evil.com', host: 'example.com' }, ok: false },
      { label: 'no origin and no sec-fetch fails closed', headers: { host: 'example.com' }, ok: false },
      { label: 'unknown sec-fetch evaluates allowlist', headers: { 'sec-fetch-site': 'unknown-value', origin: 'https://example.com', host: 'example.com' }, ok: true },
      { label: 'allowed origin without sec-fetch', headers: { origin: 'https://allowed.com', host: 'api.example.com' }, allowed: ['https://allowed.com'], ok: true },
      { label: 'unlisted origin without sec-fetch', headers: { origin: 'https://evil.com', host: 'api.example.com' }, allowed: ['https://allowed.com'], ok: false },
    ])('$label', async ({ headers, allowed, enabled, ok }) => {
      const token = await generateToken(TEST_SECRET);
      const ctx = await attempt(
        { method: 'POST', headers: { cookie: `${DEFAULT_COOKIE_NAME}=${token}`, [CSRF_HEADER]: token, ...headers } },
        { ...defaultOptions(), originCheck: enabled ?? true, allowedOrigins: allowed ?? ['https://example.com'] }
      );
      expect(next).toHaveBeenCalledTimes(ok ? 1 : 0);
      expect(ctx.status).toBe(ok ? 200 : 403);
      if (!ok && headers['sec-fetch-site'] === 'cross-site') {
        expect(ctx.body).toEqual({
          schema: 'nextrush.error.v1', error: 'ForbiddenError', code: 'CSRF_VALIDATION_FAILED',
          message: ERRORS.ORIGIN_MISMATCH, status: 403,
        });
      }
    });
  });

  describe('cookie parsing', () => {
    it.each([
      { label: 'multi-cookie header', header: (t: string) => `session=abc; ${DEFAULT_COOKIE_NAME}=${t}; other=value`, options: () => defaultOptions() },
      { label: 'leading whitespace', header: (t: string) => `  ${DEFAULT_COOKIE_NAME}=${t}`, options: () => defaultOptions() },
      { label: 'custom cookie name', header: (t: string) => `my-csrf=${t}`, options: () => ({ ...defaultOptions(), cookie: { name: 'my-csrf', secure: false } }) },
    ])('parses $label', async ({ header, options }) => {
      const token = await generateToken(TEST_SECRET);
      const ctx = await attempt({ method: 'POST', headers: { cookie: header(token), [CSRF_HEADER]: token } }, options());
      expect(next).toHaveBeenCalledOnce();
      expect(ctx.status).toBe(200);
    });
  });

  describe('cookie attributes', () => {
    it.each([
      { cookie: { sameSite: 'lax' as const }, needle: 'SameSite=Lax', present: true },
      { cookie: { name: 'csrf', domain: 'example.com', secure: false }, needle: 'Domain=example.com', present: true },
      { cookie: { maxAge: 3600 }, needle: 'Max-Age=3600', present: true },
      { cookie: { name: 'csrf', httpOnly: true, secure: false }, needle: 'HttpOnly', present: true },
      { cookie: { name: 'csrf', sameSite: '' as 'strict', secure: false }, needle: 'SameSite', present: false },
      { cookie: { name: 'csrf', path: '', secure: false }, needle: 'Path=', present: false },
    ])('cookie attr $needle present=$present', async ({ cookie, needle, present }) => {
      const protect = csrf({ ...defaultOptions(), cookie });
      const ctx = createMockContext({ method: 'GET' });
      await protect(ctx as never, next);
      await (ctx.state.csrf as { generateToken: () => Promise<string> }).generateToken();
      if (present) expect(ctx.responseHeaders['Set-Cookie']).toContain(needle);
      else expect(ctx.responseHeaders['Set-Cookie']).not.toContain(needle);
    });
  });

  describe('dynamic secret', () => {
    it('should call secret function on each validation', async () => {
      const secretFn = vi.fn(() => TEST_SECRET);
      const token = await generateToken(TEST_SECRET);
      const protect = csrf({
        secret: secretFn,
        sessionBinding: 'none',
        originCheck: false,
      });
      const ctx = createMockContext({
        method: 'POST',
        headers: {
          cookie: `${DEFAULT_COOKIE_NAME}=${token}`,
          [CSRF_HEADER]: token,
        },
      });
      await protect(ctx as never, next);
      expect(secretFn).toHaveBeenCalled();
      expect(next).toHaveBeenCalledOnce();
    });
  });

  describe('edge cases', () => {
    it('rejects every malformed submission shape with 403 and no next', async () => {
      const token = await generateToken(TEST_SECRET);
      const cookie = `${DEFAULT_COOKIE_NAME}=${token}`;
      const cases: Parameters<typeof createMockContext>[0][] = [
        { method: 'POST' },
        { method: 'POST', headers: { cookie: '' } },
        { method: 'POST', headers: { cookie: 'session=abc; other=value' } },
        { method: 'POST', headers: { cookie }, body: null },
        { method: 'POST', headers: { cookie }, body: 'plain text body' },
        { method: 'POST', headers: { cookie, [CSRF_HEADER]: '' } },
        { method: 'POST', headers: { cookie }, query: { [CSRF_FIELD]: 12345 as unknown as string } },
      ];
      for (const over of cases) {
        next.mockClear();
        const ctx = await attempt(over);
        expect(next).not.toHaveBeenCalled();
        expect(ctx.status).toBe(403);
      }
    });
  });

  describe('full lifecycle', () => {
    it.each([
      { make: () => defaultOptions(), getSession: undefined, postSession: undefined, ok: true },
      { make: () => sessionOptions(), getSession: TEST_SESSION_ID, postSession: TEST_SESSION_ID, ok: true },
      { make: () => sessionOptions(), getSession: 'session-A', postSession: 'session-B', ok: false },
    ])('lifecycle getSession=$getSession postSession=$postSession ok=$ok', async ({ make, getSession, postSession, ok }) => {
      const protect = csrf(make() as never);
      const getCtx = createMockContext({ method: 'GET', state: getSession ? { sessionId: getSession } : {} });
      await protect(getCtx as never, next);
      const token = await (getCtx.state.csrf as { generateToken: () => Promise<string> }).generateToken();
      expect(token).toMatch(/^[0-9a-f]{64}\.[0-9a-f]{64}$/);
      expect(await validateToken(token, TEST_SECRET, getSession)).toBe(true);
      next.mockClear();
      const postCtx = await attempt2(protect, { method: 'POST', headers: { cookie: `${DEFAULT_COOKIE_NAME}=${token}`, [CSRF_HEADER]: token }, state: postSession ? { sessionId: postSession } : {} });
      expect(next).toHaveBeenCalledTimes(ok ? 1 : 0);
      if (!ok) expect(postCtx.status).toBe(403);
    });
  });

  describe('interleaved concurrent attempts', () => {
    it('decides 60 seeded mixed attempts independently under Promise.all', async () => {
      const good = await generateToken(TEST_SECRET);
      const [h, r] = good.split('.') as [string, string];
      const tampered = `${h.startsWith('a') ? 'b' : 'a'}${h.slice(1)}.${r}`;
      let seed = 0xc0ffee;
      const rnd = () => {
        seed = (seed * 1664525 + 1013904223) >>> 0;
        return seed / 2 ** 32;
      };
      const kinds = ['valid', 'mismatch', 'tampered', 'missing'] as const;
      const plan = Array.from({ length: 60 }, () => kinds[Math.floor(rnd() * 4)]!);
      const protect = csrf(defaultOptions());
      const results = await Promise.all(
        plan.map(async (kind, i) => {
          if (i % 7 === 0) await new Promise((res) => setTimeout(res, i % 5));
          const headers: Record<string, string> = {};
          if (kind !== 'missing') headers.cookie = `${DEFAULT_COOKIE_NAME}=${kind === 'tampered' ? tampered : good}`;
          if (kind === 'valid') headers[CSRF_HEADER] = good;
          if (kind === 'tampered') headers[CSRF_HEADER] = tampered;
          if (kind === 'mismatch') headers[CSRF_HEADER] = await generateToken(TEST_SECRET);
          const call = vi.fn(async () => undefined);
          const ctx = createMockContext({ method: 'POST', headers });
          await protect(ctx as never, call);
          return { kind, called: call.mock.calls.length, status: ctx.status };
        })
      );
      for (const result of results) {
        const ok = result.kind === 'valid';
        expect(result.called).toBe(ok ? 1 : 0);
        expect(result.status).toBe(ok ? 200 : 403);
      }
      expect(results.some((x) => x.kind === 'valid')).toBe(true);
      expect(results.some((x) => x.kind !== 'valid')).toBe(true);
    });
  });

  describe('key cache eviction', () => {
    it('should evict oldest key when cache exceeds MAX_CACHED_KEYS', async () => {
      clearKeyCache();

      const secrets = Array.from(
        { length: 12 },
        (_, i) => `secret-number-${i}-that-is-at-least-32-characters-long!!`
      );

      for (const secret of secrets) {
        await generateToken(secret);
      }

      const lastSecret = secrets[11]!;
      const token = await generateToken(lastSecret);
      const isValid = await validateToken(token, lastSecret);
      expect(isValid).toBe(true);
    });
  });







});
