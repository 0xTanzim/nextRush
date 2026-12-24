import * as fc from 'fast-check';
import { describe, expect, it, vi } from 'vitest';
import { UNINITIALIZED_COOKIES, UNINITIALIZED_SIGNED_COOKIES } from '@nextrush/errors/capabilities';
import { cookies, secureOptions, sessionOptions, signedCookies } from '../middleware';
import type { CookieContext } from '../middleware-types';
import { parseCookies } from '../parser';
import { serializeCookie } from '../serializer';

const EPOCH = 'Thu, 01 Jan 1970 00:00:00 GMT';

function mockCtx(cookieHeader?: string) {
  const responseHeaders: Record<string, string | string[]> = {};
  return {
    method: 'GET',
    url: '/',
    path: '/',
    query: {},
    headers: cookieHeader ? { cookie: cookieHeader } : {},
    ip: '127.0.0.1',
    body: undefined,
    params: {},
    status: 200,
    state: {} as Record<string, unknown>,
    cookies: UNINITIALIZED_COOKIES,
    raw: {
      req: {},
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
        if (Array.isArray(existing)) existing.push(String(value));
        else responseHeaders[key] = [String(value)];
        return;
      }
      responseHeaders[key] = Array.isArray(value) ? value : String(value);
    }),
    get: vi.fn((field: string) => (field.toLowerCase() === 'cookie' ? cookieHeader : undefined)),
    _responseHeaders: responseHeaders,
  };
}

function captureError(fn: () => unknown): Error & Record<string, unknown> {
  try {
    fn();
  } catch (error) {
    return error as Error & Record<string, unknown>;
  }
  throw new Error('expected function to throw');
}

async function captureAsyncError(run: () => unknown): Promise<(Error & Record<string, unknown>) | null> {
  try {
    await run();
    return null;
  } catch (error) {
    return error as Error & Record<string, unknown>;
  }
}

async function runWith(
  header: string | undefined,
  act: (api: CookieContext) => void | Promise<void>
) {
  const ctx = mockCtx(header);
  const mw = cookies();
  await mw(ctx as never, async () => {
    await act(ctx.cookies as CookieContext);
  });
  return ctx;
}

describe('cookies middleware', () => {
  it('installs its own store, calls next once with no args, writes no state keys', async () => {
    const ctx = mockCtx('s=1');
    const next = vi.fn().mockResolvedValue(undefined);
    await cookies()(ctx as never, next);
    expect(next.mock.calls).toEqual([[]]);
    expect(ctx.cookies).not.toBe(UNINITIALIZED_COOKIES);
    expect(ctx.state).toEqual({});
    const api = ctx.cookies as CookieContext;
    expect(api.get('s')).toBe('1');
    expect(api.get('missing')).toBeUndefined();
    expect(api.has('missing')).toBe(false);
  });

  describe('parse matrix via get/all', () => {
    const getCases: Array<[string, string, string | undefined]> = [
      ['session=abc123', 'session', 'abc123'],
      ['session=abc123', 'missing', undefined],
      ['a=1; a=2; a=3', 'a', '1'],
      ['a=b=c=d', 'a', 'b=c=d'],
      ['a=; b=2', 'a', ''],
      ['a=hello%20world%3D%3B', 'a', 'hello world=;'],
      ['a=%E0%A4%A', 'a', '%E0%A4%A'],
      ['  a  =  "hello world"  ; b=2', 'a', 'hello world'],
      ['a=x%0d%0ay', 'a', 'xy'],
      ['__proto__=polluted', '__proto__', 'polluted'],
      ['constructor=x', 'constructor', 'x'],
    ];

    it.each(getCases)('get(%j, %j) === %j', async (header, name, expected) => {
      const ctx = await runWith(header, () => undefined);
      const api = ctx.cookies as CookieContext;
      expect(api.get(name)).toBe(expected);
      expect(api.has(name)).toBe(expected !== undefined);
    });

    const allCases: Array<[string | undefined, Record<string, string>]> = [
      ['name=value; session=abc123; token=xyz', { name: 'value', session: 'abc123', token: 'xyz' }],
      [undefined, {}],
      ['a=1; a=2', { a: '1' }],
      ['a; b=2; =orphan', { b: '2' }],
      ['a=', { a: '' }],
    ];

    it.each(allCases)('all(%j) exact', async (header, expected) => {
      const ctx = await runWith(header, () => undefined);
      const api = ctx.cookies as CookieContext;
      const all = api.all();
      expect(all).toEqual(expected);
      expect(Object.getPrototypeOf(all)).toBe(Object.prototype);
      expect(Object.keys(all)).toEqual(Object.keys(expected));
    });

    it('prototype-shaped names are own data, Object.prototype unpolluted', async () => {
      const ctx = await runWith('__proto__=polluted; constructor=x; prototype=y; toString=z', () => undefined);
      const api = ctx.cookies as CookieContext;
      const all = api.all();
      expect(Object.keys(all)).toEqual(['__proto__', 'constructor', 'prototype', 'toString']);
      expect(Object.getOwnPropertyDescriptor(all, '__proto__')?.value).toBe('polluted');
      expect(Object.getOwnPropertyDescriptor(all, 'constructor')?.value).toBe('x');
      expect(Object.getPrototypeOf(all)).toBe(Object.prototype);
      expect(({} as Record<string, unknown>).polluted).toBeUndefined();
      expect((Object.prototype as unknown as Record<string, unknown>).polluted).toBeUndefined();
    });

    it('all() returns a copy isolated from the store', async () => {
      const ctx = mockCtx('a=1');
      await cookies()(ctx as never, vi.fn().mockResolvedValue(undefined));
      const api = ctx.cookies as CookieContext;
      const all = api.all();
      all['a'] = 'mutated';
      all['b'] = '2';
      expect(api.get('a')).toBe('1');
      expect(api.get('b')).toBeUndefined();
      expect(api.all()).toEqual({ a: '1' });
    });
  });

  describe('set serialization matrix', () => {
    const cases: Array<{ label: string; name?: string; value: string; options?: object; expected: string }> = [
      { label: 'default', value: 'abc123', expected: 'session=abc123; Path=/; HttpOnly; SameSite=Lax', name: 'session' },
      { label: 'httpOnly secure maxAge', name: 'session', value: 'abc123', options: { httpOnly: true, secure: true, maxAge: 3600 }, expected: 'session=abc123; Path=/; Max-Age=3600; HttpOnly; Secure; SameSite=Lax' },
      { label: 'every attribute in source order', name: 'session', value: 'abc123', options: { domain: 'example.com', path: '/api', expires: new Date('2030-01-02T03:04:05Z'), maxAge: 3600.9, httpOnly: true, secure: true, sameSite: 'strict', priority: 'high', partitioned: true }, expected: 'session=abc123; Domain=example.com; Path=/api; Expires=Wed, 02 Jan 2030 03:04:05 GMT; Max-Age=3600; HttpOnly; Secure; SameSite=Strict; Priority=High; Partitioned' },
      { label: 'equals encoded', name: 's', value: 'a=b=c', expected: 's=a%3Db%3Dc; Path=/; HttpOnly; SameSite=Lax' },
      { label: 'semicolon encoded', name: 's', value: 'a;b', expected: 's=a%3Bb; Path=/; HttpOnly; SameSite=Lax' },
      { label: 'space encoded', name: 's', value: 'a b', expected: 's=a%20b; Path=/; HttpOnly; SameSite=Lax' },
      { label: 'empty value', name: 's', value: '', expected: 's=; Path=/; HttpOnly; SameSite=Lax' },
      { label: 'unicode utf8 encoded', name: 's', value: 'café', expected: 's=caf%C3%A9; Path=/; HttpOnly; SameSite=Lax' },
      { label: 'percent double-encoded', name: 's', value: 'a%20b', expected: 's=a%2520b; Path=/; HttpOnly; SameSite=Lax' },
      { label: 'CRLF sanitized', name: 's', value: 'a\r\nb', expected: 's=ab; Path=/; HttpOnly; SameSite=Lax' },
      { label: 'CR sanitized', name: 's', value: 'a\rb', expected: 's=ab; Path=/; HttpOnly; SameSite=Lax' },
      { label: 'control bytes sanitized', name: 's', value: 'a\x00b\x1fc\x7fd', expected: 's=abcd; Path=/; HttpOnly; SameSite=Lax' },
      { label: 'encoded CRLF sanitized', name: 's', value: 'a%0d%0ab', expected: 's=ab; Path=/; HttpOnly; SameSite=Lax' },
      { label: 'unknown SameSite falls back to Lax', name: 's', value: 'v', options: { sameSite: 'bogus\r\nX-Injected: evil', secure: true }, expected: 's=v; Path=/; HttpOnly; Secure; SameSite=Lax' },
      { label: 'prototype name serialized', name: '__proto__', value: 'x', expected: '__proto__=x; Path=/; HttpOnly; SameSite=Lax' },
    ];

    it.each(cases)('$label', async ({ name, value, options, expected }) => {
      const ctx = await runWith(undefined, (api) => {
        api.set(name ?? 'session', value, options as never);
      });
      expect(ctx._responseHeaders['set-cookie']).toEqual([expected]);
    });

    it('writes Set-Cookie eagerly inside the handler (CK-1)', async () => {
      const ctx = mockCtx();
      const next = vi.fn(async () => {
        (ctx.cookies as CookieContext).set('session', 'abc123');
        expect(ctx._responseHeaders['set-cookie']).toEqual(['session=abc123; Path=/; HttpOnly; SameSite=Lax']);
      });
      await cookies()(ctx as never, next);
      expect(next.mock.calls).toEqual([[]]);
    });

    it('two sets in one request emit both exact strings in order and read back the last', async () => {
      const ctx = await runWith('k=old', (api) => {
        api.set('k', 'new1');
        api.set('k', 'new2');
      });
      expect(ctx._responseHeaders['set-cookie']).toEqual([
        'k=new1; Path=/; HttpOnly; SameSite=Lax',
        'k=new2; Path=/; HttpOnly; SameSite=Lax',
      ]);
      const api = ctx.cookies as CookieContext;
      expect(api.get('k')).toBe('new2');
      expect(api.all()).toEqual({ k: 'new2' });
    });
  });

  describe('set rejections (exact errors, no Set-Cookie emitted)', () => {
    const cases: Array<{
      label: string;
      name: string;
      value: string;
      options?: object;
      errorName: string;
      code?: string;
      message: string;
    }> = [
      { label: 'CRLF in name', name: 'bad\r\nname', value: 'v', errorName: 'SecurityError', code: 'INVALID_COOKIE_NAME', message: 'Invalid cookie name: "bad\r\nname". Cookie names must be RFC 6265 tokens.' },
      { label: 'CRLF in priority', name: 's', value: 'v', options: { priority: 'low\r\nX-Injected: evil' }, errorName: 'SecurityError', code: 'INVALID_PRIORITY', message: 'Invalid cookie priority: "low\r\nX-Injected: evil". Priority must not contain control characters or semicolons.' },
      { label: 'semicolon in priority', name: 's', value: 'v', options: { priority: 'low; Path=/evil' }, errorName: 'SecurityError', code: 'INVALID_PRIORITY', message: 'Invalid cookie priority: "low; Path=/evil". Priority must not contain control characters or semicolons.' },
      { label: 'NUL in path', name: 's', value: 'v', options: { path: '/api\x00evil' }, errorName: 'SecurityError', code: 'INVALID_PATH', message: 'Invalid path: "/api\x00evil"' },
      { label: 'control byte in path', name: 's', value: 'v', options: { path: '/api\x1fevil' }, errorName: 'SecurityError', code: 'INVALID_PATH', message: 'Invalid path: "/api\x1fevil"' },
      { label: 'SameSite false without Secure', name: 's', value: 'v', options: { sameSite: false, secure: false }, errorName: 'SecurityError', code: 'SAMESITE_NONE_REQUIRES_SECURE', message: 'SameSite=None requires the Secure attribute' },
      { label: 'negative maxAge', name: 's', value: 'v', options: { maxAge: -1 }, errorName: 'RangeError', message: 'maxAge must be a non-negative number' },
    ];

    it.each(cases)('$label', async ({ name, value, options, errorName, code, message }) => {
      const ctx = mockCtx();
      const error = await captureAsyncError(() =>
        cookies()(ctx as never, async () => {
          (ctx.cookies as CookieContext).set(name, value, options as never);
        })
      );
      expect(error?.name).toBe(errorName);
      if (code !== undefined) expect(error?.code).toBe(code);
      expect(error?.message).toBe(message);
      expect(ctx._responseHeaders).toEqual({});
    });

    it('serialized length exactly 4096 accepted, 4097 rejected with exact RangeError', async () => {
      const exactValue = 'a'.repeat(4062);
      const okCtx = await runWith(undefined, (api) => {
        api.set('s', exactValue, { secure: false });
      });
      const expected = `s=${exactValue}; Path=/; HttpOnly; SameSite=Lax`;
      expect(expected.length).toBe(4096);
      expect(okCtx._responseHeaders['set-cookie']).toEqual([expected]);

      const ctx = mockCtx();
      const error = await captureAsyncError(() =>
        cookies()(ctx as never, async () => {
          (ctx.cookies as CookieContext).set('s', 'a'.repeat(4063), { secure: false });
        })
      );
      expect(error).toBeInstanceOf(RangeError);
      expect(error?.message).toBe('Cookie "s" exceeds maximum size of 4096 bytes (got 4097)');
      expect(ctx._responseHeaders).toEqual({});
    });
  });

  describe('delete matrix', () => {
    const cases: Array<{ label: string; header?: string; name: string; options?: object; expected: string[] }> = [
      { label: 'default', header: 'session=abc123', name: 'session', expected: [`session=; Path=/; Expires=${EPOCH}; Max-Age=0`] },
      { label: 'domain and path', header: 'session=abc123', name: 'session', options: { domain: 'example.com', path: '/api' }, expected: [`session=; Domain=example.com; Path=/api; Expires=${EPOCH}; Max-Age=0`] },
      { label: 'absent cookie still emits once', name: 'missing', expected: [`missing=; Path=/; Expires=${EPOCH}; Max-Age=0`] },
    ];

    it.each(cases)('$label', async ({ header, name, options, expected }) => {
      const ctx = await runWith(header, (api) => {
        api.delete(name, options as never);
      });
      expect(ctx._responseHeaders['set-cookie']).toEqual(expected);
      const api = ctx.cookies as CookieContext;
      expect(api.get(name)).toBeUndefined();
      expect(api.has(name)).toBe(false);
    });
  });
});

describe('runtime-typed cookie options fail closed with SecurityError', () => {
  function thrownCode(fn: () => unknown): unknown {
    try {
      fn();
      return undefined;
    } catch (err) {
      return (err as { code?: unknown }).code;
    }
  }

  it('rejects non-string priority with INVALID_PRIORITY instead of TypeError', () => {
    expect(thrownCode(() => serializeCookie('n', 'v', { priority: 123 as never }))).toBe('INVALID_PRIORITY');
    expect(thrownCode(() => serializeCookie('n', 'v', { priority: {} as never }))).toBe('INVALID_PRIORITY');
  });

  it('rejects non-string domain with INVALID_DOMAIN instead of TypeError', () => {
    expect(thrownCode(() => serializeCookie('n', 'v', { domain: 123 as never }))).toBe('INVALID_DOMAIN');
  });

  it('defaults non-string sameSite to Lax', () => {
    expect(serializeCookie('n', 'v', { sameSite: 0 as never })).toBe('n=v; Path=/; HttpOnly; Secure; SameSite=Lax');
    expect(serializeCookie('n', 'v', { sameSite: {} as never })).toBe('n=v; Path=/; HttpOnly; Secure; SameSite=Lax');
  });

  it('rejects percent-encoded CRLF/semicolon/NUL and raw backslash/quote in path at emission', () => {
    for (const path of ['/a%0d%0ab', '/a%3bb', '/a%00b', '/a\\b', '/a"b']) {
      expect(thrownCode(() => serializeCookie('n', 'v', { path }))).toBe('INVALID_PATH');
    }
  });
});

describe('signedCookies middleware', () => {
  async function withSigned(header: string | undefined, act: (signed: any) => Promise<void>) {
    const ctx = mockCtx(header);
    await cookies()(ctx as never, vi.fn().mockResolvedValue(undefined));
    await signedCookies({ secret: 'secret' })(ctx as never, async () => {
      await act(ctx.cookies.signed);
    });
    return ctx;
  }

  it('installs a real signed store distinct from the sentinel', async () => {
    const ctx = mockCtx();
    const next = vi.fn().mockResolvedValue(undefined);
    await cookies()(ctx as never, vi.fn().mockResolvedValue(undefined));
    await signedCookies({ secret: 'secret' })(ctx as never, next);
    expect(next.mock.calls).toEqual([[]]);
    expect(ctx.cookies.signed).not.toBe(UNINITIALIZED_SIGNED_COOKIES);
    const signedApi = ctx.cookies.signed as { get: (n: string) => Promise<string | undefined> };
    await expect(signedApi.get('missing')).resolves.toBeUndefined();
  });

  it('throws exact TypeError for empty, missing, and non-string secrets', () => {
    for (const secret of ['', undefined, 123] as unknown[]) {
      const error = captureError(() => signedCookies({ secret } as never));
      expect(error).toBeInstanceOf(TypeError);
      expect(error.name).toBe('TypeError');
      expect(error.message).toBe('signedCookies requires a secret string');
    }
  });

  it('sets a signed cookie with exact segment shapes and reads back exactly', async () => {
    let readBack: string | undefined;
    const ctx = await withSigned(undefined, async (signed) => {
      await signed.set('session', 'abc123');
      readBack = await signed.get('session');
    });
    expect(readBack).toBe('abc123');
    const setCookie = ctx._responseHeaders['set-cookie'] as string[];
    expect(setCookie.length).toBe(1);
    const segments = (setCookie[0] as string).split('; ');
    expect(segments.slice(1)).toEqual(['Path=/', 'HttpOnly', 'SameSite=Lax']);
    const parts = (segments[0] as string).slice('session='.length).split('.');
    expect(parts.length).toBe(3);
    expect(parts[0]).toBe('abc123');
    expect(parts[1]).toMatch(/^\d{13}$/);
    expect(parts[2]).toMatch(/^[A-Za-z0-9_-]{43}$/);
  });

  it.each([
    ['tampered signature', 'session=tampered.invalidsignature'],
    ['missing name', undefined],
  ])('get returns undefined exactly for %s', async (_label, header) => {
    let result: string | undefined | 'unset' = 'unset';
    await withSigned(header, async (signed) => {
      result = await signed.get('session');
    });
    expect(result).toBeUndefined();
  });

  it('get returns undefined exactly for a truncated signature', async () => {
    const ctx = await withSigned(undefined, async (signed) => {
      await signed.set('session', 'abc123');
    });
    const serialized = (ctx._responseHeaders['set-cookie'] as string[])[0] as string;
    const signedValue = serialized.slice('session='.length, serialized.indexOf(';'));
    let result: string | undefined | 'unset' = 'unset';
    await withSigned(`session=${signedValue.slice(0, -1)}`, async (signed) => {
      result = await signed.get('session');
    });
    expect(result).toBeUndefined();
  });

  it.each([
    ['plain', 'session', undefined, `session=; Path=/; Expires=${EPOCH}; Max-Age=0`],
    ['secure-prefixed', '__Secure-x', undefined, `__Secure-x=; Path=/; Expires=${EPOCH}; Max-Age=0; Secure`],
  ])('delete %s emits exact expiry serialization', async (_label, name, _opts, expected) => {
    const ctx = await withSigned(`${name}=abc123.signature`, async (signed) => {
      signed.delete(name);
    });
    expect(ctx._responseHeaders['set-cookie']).toEqual([expected]);
  });
});

describe('option presets', () => {
  it('secureOptions forces preset fields exactly', () => {
    expect(secureOptions()).toEqual({ httpOnly: true, secure: true, sameSite: 'strict', path: '/' });
    expect(Object.keys(secureOptions())).toEqual(['httpOnly', 'secure', 'sameSite', 'path']);
    expect(
      secureOptions({ maxAge: 604800, path: '/api', secure: false, sameSite: 'lax', httpOnly: false })
    ).toEqual({ maxAge: 604800, path: '/api', httpOnly: true, secure: true, sameSite: 'strict' });
  });

  it('sessionOptions forces maxAge and expires undefined with exact keys', () => {
    const defaults = sessionOptions();
    expect(defaults).toEqual({ httpOnly: true, sameSite: 'lax', path: '/' });
    expect(Object.keys(defaults)).toEqual(['httpOnly', 'sameSite', 'path', 'maxAge', 'expires']);
    expect(defaults.secure).toBeUndefined();
    const custom = sessionOptions({ maxAge: 5, expires: new Date(0), path: '/app' });
    expect(Object.keys(custom)).toEqual(['maxAge', 'expires', 'path', 'httpOnly', 'sameSite']);
    expect(custom.maxAge).toBeUndefined();
    expect(custom.expires).toBeUndefined();
    expect(custom.path).toBe('/app');
  });
});

describe('CK-9 array Cookie header', () => {
  it('parses array-valued Cookie header exactly', async () => {
    const next = vi.fn().mockResolvedValue(undefined);
    const ctx = {
      method: 'GET',
      headers: { cookie: ['a=1', 'b=2'] },
      state: {},
      cookies: UNINITIALIZED_COOKIES,
      get: (field: string) => (field.toLowerCase() === 'cookie' ? undefined : undefined),
      set: vi.fn(),
    };
    await cookies()(ctx as never, next);
    expect(next.mock.calls).toEqual([[]]);
    const api = ctx.cookies as CookieContext;
    expect(api.all()).toEqual({ a: '1', b: '2' });
  });
});

describe('seeded hostile property: safe serialization or exact SecurityError', () => {
  const HOSTILE = ['\r\n', '\r', '\n', '\x00', '\x1f', '\x7f', ';', '=', ',', ' ', '"', '(', ')', '@', ':', '\\', '/', '%0d%0a', '%0D', '%0a', '%', '%20'];
  const SAFE_CHUNKS = ['a', 'bc', 'xyz', 'session', 'tok', 'Z'];
  const joined = (arbs: Array<fc.Arbitrary<string>>, min: number, max: number) =>
    fc.array(fc.oneof(...arbs), { minLength: min, maxLength: max }).map((parts) => parts.join(''));
  const nameArb = joined(
    [
      fc.constantFrom(...SAFE_CHUNKS),
      fc.constantFrom('abc', 'user_id', 'tok-1', '__proto__', 'constructor', 'prototype', 'toString', 'a!b', 'a~b', 'café'),
      fc.constantFrom(...HOSTILE),
    ],
    1,
    4
  );
  const valueArb = joined(
    [fc.constantFrom(...SAFE_CHUNKS), fc.constantFrom(...HOSTILE), fc.constantFrom('é', 'hello world', 'a=b', 'a;b')],
    0,
    5
  );
  const pathArb = fc.oneof(
    fc.constantFrom('/', '/api', '/a/b'),
    joined([fc.constantFrom('/api', '/x'), fc.constantFrom(...HOSTILE), fc.constantFrom('..', '%2e%2e', '%5c')], 1, 3)
  );
  const priorityArb = fc.constantFrom('low', 'medium', 'high').chain((base) =>
    fc.oneof(
      fc.constant(base),
      fc.constantFrom(...HOSTILE).map((h) => `${base}${h}`),
      fc.constantFrom(...HOSTILE).map((h) => `${h}${base}`)
    )
  );
  const domainArb = fc.oneof(
    fc.constantFrom(undefined, 'example.com'),
    fc.constantFrom('com', 'bad;host', 'example.com\r\nX: y', 'a..com')
  );

  function nameIsValid(name: string): boolean {
    if (name.length === 0 || name.length > 256) return false;
    for (let i = 0; i < name.length; i += 1) {
      const c = name.charCodeAt(i);
      if (c <= 0x20 || c === 0x7f) return false;
      if ('(),/:;<=>?@[\\]{}"'.includes(name.charAt(i))) return false;
    }
    return true;
  }

  function pathIsValid(path: string): boolean {
    if (!path.startsWith('/')) return false;
    for (let i = 0; i < path.length; i += 1) {
      const c = path.charCodeAt(i);
      if (c <= 0x1f || c === 0x7f) return false;
    }
    if (path.includes('\\') || path.includes('"')) return false;
    for (let i = 0; i + 2 < path.length; i += 1) {
      if (path.charCodeAt(i) !== 0x25) continue;
      const hex = path.slice(i + 1, i + 3);
      if (!/^[0-9a-f]{2}$/i.test(hex)) continue;
      const byte = Number.parseInt(hex, 16);
      if (byte <= 0x1f || byte === 0x7f || byte === 0x3b) return false;
    }
    return (
      !path.includes('..') &&
      !/%2e%2e|%2e\.|\.%2e/i.test(path) &&
      !/[;\s<>]/.test(path) &&
      !/%5c/i.test(path)
    );
  }

  function priorityIsUnsafe(priority: string): boolean {
    for (let i = 0; i < priority.length; i += 1) {
      const c = priority.charCodeAt(i);
      if (c <= 0x1f || c === 0x7f || c === 0x3b) return true;
    }
    return false;
  }

  function sanitizeOracle(value: string): string {
    let out = '';
    for (let i = 0; i < value.length; ) {
      const six = value.slice(i, i + 6).toLowerCase();
      const three = value.slice(i, i + 3).toLowerCase();
      if (six === '%0d%0a') {
        i += 6;
      } else if (three === '%0d' || three === '%0a') {
        i += 3;
      } else {
        const c = value.charCodeAt(i);
        if (c > 0x1f && c !== 0x7f) out += value.charAt(i);
        i += 1;
      }
    }
    return out;
  }

  function thrown(fn: () => unknown): (Error & Record<string, unknown>) | null {
    try {
      fn();
      return null;
    } catch (error) {
      return error as Error & Record<string, unknown>;
    }
  }

  it('for hostile name/value/path/priority/domain inputs, either exact safe serialization with round-trip or the exact SecurityError', () => {
    const seen = { name: 0, suffix: 0, domain: 0, path: 0, priority: 0, ok: 0 };
    fc.assert(
      fc.property(nameArb, valueArb, pathArb, priorityArb, domainArb, (name, value, path, priority, domain) => {
        const options = { secure: true, httpOnly: true, sameSite: 'lax' as const, path, priority: priority as never, domain };
        const error = thrown(() => serializeCookie(name, value, options));

        if (!nameIsValid(name)) {
          seen.name += 1;
          expect(error?.name).toBe('SecurityError');
          expect(error?.code).toBe('INVALID_COOKIE_NAME');
          expect(error?.message).toBe(`Invalid cookie name: "${name}". Cookie names must be RFC 6265 tokens.`);
          return;
        }
        if (domain === 'com') {
          seen.suffix += 1;
          expect(error?.code).toBe('PUBLIC_SUFFIX_DOMAIN');
          expect(error?.message).toBe('Domain "com" is a public suffix');
          return;
        }
        if (domain !== undefined && domain !== 'example.com') {
          seen.domain += 1;
          expect(error?.code).toBe('INVALID_DOMAIN');
          expect(error?.message).toBe(`Invalid domain format: "${domain}"`);
          return;
        }
        if (!pathIsValid(path)) {
          seen.path += 1;
          expect(error?.code).toBe('INVALID_PATH');
          expect(error?.message).toBe(`Invalid path: "${path}"`);
          return;
        }
        if (priorityIsUnsafe(priority)) {
          seen.priority += 1;
          expect(error?.code).toBe('INVALID_PRIORITY');
          expect(error?.message).toBe(
            `Invalid cookie priority: "${priority}". Priority must not contain control characters or semicolons.`
          );
          return;
        }

        seen.ok += 1;
        expect(error).toBeNull();
        const serialized = serializeCookie(name, value, options);
        for (let i = 0; i < serialized.length; i += 1) {
          const c = serialized.charCodeAt(i);
          expect(c > 0x1f && c !== 0x7f).toBe(true);
        }
        expect(serialized.startsWith(`${name}=`)).toBe(true);
        const segments = serialized.split('; ');
        expect(segments).toContain(`Path=${path}`);
        if (domain !== undefined) expect(segments).toContain(`Domain=${domain}`);
        const expectedPriority = `${priority.charAt(0).toUpperCase()}${priority.slice(1).toLowerCase()}`;
        expect(segments).toContain(`Priority=${expectedPriority}`);

        const parsed = parseCookies(serialized);
        const parsedPrototype = Object.getPrototypeOf(parsed) as object;
        expect(parsedPrototype).not.toBe(Object.prototype);
        expect(Object.getPrototypeOf(parsedPrototype)).toBeNull();
        expect(Object.isFrozen(parsedPrototype)).toBe(true);
        expect(Object.hasOwn(parsed, name)).toBe(true);
        expect(parsed[name]).toBe(sanitizeOracle(value));
        expect(({} as Record<string, unknown>).polluted).toBeUndefined();
        expect((Object.prototype as unknown as Record<string, unknown>).polluted).toBeUndefined();
      }),
      { seed: 20261214, numRuns: 300 }
    );
    expect(seen).toEqual({ name: 149, suffix: 18, domain: 51, path: 32, priority: 12, ok: 38 });
    expect(({} as Record<string, unknown>).polluted).toBeUndefined();
  });
});
