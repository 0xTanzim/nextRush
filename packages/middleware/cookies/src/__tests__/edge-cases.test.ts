import { afterEach, describe, expect, it, vi } from 'vitest';
import { UNINITIALIZED_COOKIES } from '@nextrush/errors/capabilities';
import { MAX_COOKIES_PER_DOMAIN } from '../constants.js';
import { cookies, secureOptions, sessionOptions, signedCookies } from '../middleware.js';
import { parseCookies } from '../parser.js';
import {
  clearKeyCache,
  signCookie,
  unsignCookie,
} from '../signing.js';
import type { CookieContext, SignedCookieContext } from '../middleware-types.js';

function createMockContext(cookieHeader?: string) {
  const responseHeaders: Record<string, string | string[]> = {};
  const state: Record<string, unknown> = {};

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
    state,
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
        if (existing === undefined) {
          responseHeaders[key] = [String(value)];
        } else if (Array.isArray(existing)) {
          existing.push(String(value));
        } else {
          responseHeaders[key] = [existing, String(value)];
        }
        return;
      }
      responseHeaders[key] = Array.isArray(value) ? value : String(value);
    }),
    get: vi.fn((field: string) => {
      if (field.toLowerCase() === 'cookie') return cookieHeader;
      return undefined;
    }),
    _responseHeaders: responseHeaders,
  };
}

function createMockContextWithoutRaw(cookieHeader?: string) {
  const responseHeaders: Record<string, string | string[]> = {};
  const state: Record<string, unknown> = {};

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
    state,
    cookies: UNINITIALIZED_COOKIES,
    raw: { req: {}, res: {} },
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
      responseHeaders[key] = Array.isArray(value) ? value : String(value);
    }),
    get: vi.fn((field: string) => {
      if (field.toLowerCase() === 'cookie') return cookieHeader;
      return undefined;
    }),
    _responseHeaders: responseHeaders,
  };
}

const createNext = () => vi.fn(async () => {});

describe('prototype-safe parsing (COOKIES-004)', () => {
  it('should not inherit Object.prototype properties', () => {
    const result = parseCookies('name=value');
    let proto: unknown = Object.getPrototypeOf(result);
    let hops = 0;
    while (proto !== null) {
      expect(proto).not.toBe(Object.prototype);
      proto = Object.getPrototypeOf(proto as object);
      expect(++hops).toBeLessThan(10);
    }
    expect((result as unknown as object) instanceof Object).toBe(false);
    expect((result as Record<string, unknown>)['toString']).toBeUndefined();
  });

  it('should safely handle __proto__ cookie name', () => {
    const result = parseCookies('__proto__=malicious');
    expect(result.__proto__).toBe('malicious');
    expect(({} as Record<string, unknown>).__proto__).not.toBe('malicious');
  });

  it('should safely handle toString cookie name', () => {
    const result = parseCookies('toString=evil');
    expect(result.toString).toBe('evil');
  });

  it('should safely handle constructor cookie name', () => {
    const result = parseCookies('constructor=bad');
    expect(result.constructor).toBe('bad');
  });

  it('should safely handle hasOwnProperty cookie name', () => {
    const result = parseCookies('hasOwnProperty=trick');
    expect(result.hasOwnProperty).toBe('trick');
  });

  it('should safely handle valueOf cookie name', () => {
    const result = parseCookies('valueOf=sneaky');
    expect(result.valueOf).toBe('sneaky');
  });

  it('should not confuse prototype method names with existing cookies', () => {
    const result = parseCookies('toString=1; valueOf=2; constructor=3');
    expect(result.toString).toBe('1');
    expect(result.valueOf).toBe('2');
    expect(result.constructor).toBe('3');
  });

  it('should use Object.hasOwn for duplicate detection', () => {
    const result = parseCookies('name=first; name=second');
    expect(result.name).toBe('first');
  });
});

describe('cookie count limit (COOKIES-008/010)', () => {
  it('should enforce default MAX_COOKIES_PER_DOMAIN', () => {
    const pairs = Array.from({ length: 100 }, (_, i) => `c${i}=v${i}`);
    const header = pairs.join('; ');
    const result = parseCookies(header);
    expect(Object.keys(result).length).toBe(MAX_COOKIES_PER_DOMAIN);
  });

  it('should accept custom maxCookies option', () => {
    const pairs = Array.from({ length: 20 }, (_, i) => `c${i}=v${i}`);
    const header = pairs.join('; ');
    const result = parseCookies(header, { maxCookies: 5 });
    expect(Object.keys(result).length).toBe(5);
  });

  it('should work when cookie count is exactly at limit', () => {
    const pairs = Array.from({ length: 50 }, (_, i) => `c${i}=v${i}`);
    const header = pairs.join('; ');
    const result = parseCookies(header);
    expect(Object.keys(result).length).toBe(50);
  });



  it('should preserve first N cookies and discard the rest', () => {
    const pairs = Array.from({ length: 10 }, (_, i) => `c${i}=v${i}`);
    const header = pairs.join('; ');
    const result = parseCookies(header, { maxCookies: 3 });
    expect(result.c0).toBe('v0');
    expect(result.c1).toBe('v1');
    expect(result.c2).toBe('v2');
    expect(result.c3).toBeUndefined();
  });
});

describe('parser error handling (COOKIES-001)', () => {
  it('should handle malformed percent-encoding gracefully', () => {
    const result = parseCookies('name=%E0%A4%A');
    expect(result.name).toBe('%E0%A4%A');
  });

  it('should handle double-encoded percent values', () => {
    const result = parseCookies('name=%2520test');
    expect(result.name).toBe('%20test');
  });







  it('should handle empty string header', () => {
    expect(Object.keys(parseCookies('')).length).toBe(0);
  });

  it('should handle header with only semicolons', () => {
    expect(Object.keys(parseCookies(';;;')).length).toBe(0);
  });

  it('should handle header with no equals sign', () => {
    const result = parseCookies('nameonly');
    expect(Object.keys(result).length).toBe(0);
  });



  it('should handle empty cookie name', () => {
    const result = parseCookies('=value');
    expect(Object.keys(result).length).toBe(0);
  });


});

describe('post-decode CRLF sanitization (COOKIES-006)', () => {
  it('should sanitize CRLF injected by custom decode', async () => {
    const maliciousDecode = () => 'value\r\nSet-Cookie: evil=injected';

    const middleware = cookies({ decode: maliciousDecode });
    const ctx = createMockContext('target=anything');

    await middleware(ctx as never, createNext());

    const cookieApi = ctx.cookies as CookieContext;
    const value = cookieApi.get('target');
    expect(value).toBe('valueSet-Cookie: evil=injected');
  });






});

describe('Set-Cookie header accumulation (COOKIES-002)', () => {


  it('should append to existing Set-Cookie headers', async () => {
    const middleware = cookies();
    const ctx = createMockContext();
    ctx._responseHeaders['set-cookie'] = ['existing=cookie'];

    const next = vi.fn(async () => {
      const api = ctx.cookies as CookieContext;
      api.set('new', 'value');
    });

    await middleware(ctx as never, next);

    const setCookie = ctx._responseHeaders['set-cookie'] as unknown as string[];
    expect(setCookie).toHaveLength(2);
    expect(setCookie[0]).toBe('existing=cookie');
    expect(setCookie[1]).toContain('new=value');
  });

  it('should append when existing Set-Cookie is a single string', async () => {
    const middleware = cookies();
    const ctx = createMockContext();
    ctx._responseHeaders['set-cookie'] = 'legacy=single';

    const next = vi.fn(async () => {
      const api = ctx.cookies as CookieContext;
      api.set('added', 'value');
    });

    await middleware(ctx as never, next);

    const setCookie = ctx._responseHeaders['set-cookie'] as unknown as string[];
    expect(setCookie).toHaveLength(2);
    expect(setCookie[0]).toBe('legacy=single');
    expect(setCookie[1]).toContain('added=value');
  });

  it('should fall back to ctx.set when raw.res is unavailable', async () => {
    const middleware = cookies();
    const ctx = createMockContextWithoutRaw();

    const next = vi.fn(async () => {
      const api = ctx.cookies as CookieContext;
      api.set('session', 'abc');
    });

    await middleware(ctx as never, next);

    expect(ctx.set).toHaveBeenCalledWith('Set-Cookie', expect.stringContaining('session=abc'));
  });

  it('should not set any cookies when none were added', async () => {
    const middleware = cookies();
    const ctx = createMockContext('existing=value');

    await middleware(ctx as never, createNext());

    expect(ctx._responseHeaders['set-cookie']).toBeUndefined();
  });
});

describe('CryptoKey cache (COOKIES-009)', () => {
  afterEach(() => {
    clearKeyCache();
  });





  it('should verify after cache clear', async () => {
    const signed = await signCookie('name', 'hello', 'my-secret');
    clearKeyCache();
    const result = await unsignCookie('name', signed, 'my-secret');
    expect(result).toBe('hello');
  });


});

describe('signing edge cases', () => {
  afterEach(() => {
    clearKeyCache();
  });







  it('should return undefined for malformed base64 signature', async () => {
    const result = await unsignCookie('name', 'value.1700000000000.!!!invalid!!!base64', 'secret');
    expect(result).toBeUndefined();
  });



  it('should return undefined for truncated signature', async () => {
    const signed = await signCookie('name', 'data', 'secret');
    const truncated = signed.slice(0, -5);
    const result = await unsignCookie('name', truncated, 'secret');
    expect(result).toBeUndefined();
  });



  it('should handle very long values', async () => {
    const longValue = 'x'.repeat(4000);
    const signed = await signCookie('name', longValue, 'secret');
    const result = await unsignCookie('name', signed, 'secret');
    expect(result).toBe(longValue);
  });




});


describe('middleware has() prototype safety', () => {
  it('should correctly report prototype-named cookies', async () => {
    const middleware = cookies();
    const ctx = createMockContext('toString=x; constructor=y');

    await middleware(ctx as never, createNext());

    const api = ctx.cookies as CookieContext;
    expect(api.has('toString')).toBe(true);
    expect(api.has('constructor')).toBe(true);
    expect(api.has('nonexistent')).toBe(false);
  });

  it('should correctly report absence of prototype methods as cookies', async () => {
    const middleware = cookies();
    const ctx = createMockContext('real=value');

    await middleware(ctx as never, createNext());

    const api = ctx.cookies as CookieContext;
    expect(api.has('real')).toBe(true);
    expect(api.has('toString')).toBe(false);
    expect(api.has('valueOf')).toBe(false);
    expect(api.has('hasOwnProperty')).toBe(false);
  });
});

describe('middleware set/delete interaction', () => {
  it('should handle set followed by delete of same cookie', async () => {
    const middleware = cookies();
    const ctx = createMockContext();

    const next = vi.fn(async () => {
      const api = ctx.cookies as CookieContext;
      api.set('session', 'value');
      api.delete('session');
    });

    await middleware(ctx as never, next);

    const setCookie = ctx._responseHeaders['set-cookie'] as unknown as string[];
    expect(setCookie).toHaveLength(2);
    expect(setCookie[1]).toContain('Max-Age=0');
  });



  it('should remove from parsed cookies after delete', async () => {
    const middleware = cookies();
    const ctx = createMockContext('session=abc');

    const next = vi.fn(async () => {
      const api = ctx.cookies as CookieContext;
      expect(api.has('session')).toBe(true);
      api.delete('session');
      expect(api.has('session')).toBe(false);
      expect(api.get('session')).toBeUndefined();
    });

    await middleware(ctx as never, next);
  });
});

describe('secureOptions helper', () => {






  it('should override sameSite from options', () => {
    const opts = secureOptions({ sameSite: 'lax' });
    expect(opts.sameSite).toBe('strict');
  });
});

describe('sessionOptions helper', () => {


  it('should force remove maxAge even if provided', () => {
    const opts = sessionOptions({ maxAge: 3600 });
    expect(opts.maxAge).toBeUndefined();
  });

  it('should force remove expires even if provided', () => {
    const opts = sessionOptions({ expires: new Date() });
    expect(opts.expires).toBeUndefined();
  });


});





describe('signed cookie middleware full flow', () => {
  afterEach(() => {
    clearKeyCache();
  });





  it('should handle missing signed cookie', async () => {
    const middleware = signedCookies({ secret: 'secret' });
    const ctx = createMockContext();

    await cookies()(ctx as never, createNext());
    await middleware(ctx as never, createNext());

    const api = ctx.cookies.signed as SignedCookieContext;
    const result = await api.get('nonexistent');
    expect(result).toBeUndefined();
  });

  it('should delete signed cookie with Max-Age=0', async () => {
    const middleware = signedCookies({ secret: 'secret' });
    const ctx = createMockContext('session=value.sig');

    const next = vi.fn(async () => {
      const api = ctx.cookies.signed as SignedCookieContext;
      api.delete('session');
    });

    await cookies()(ctx as never, createNext());
    await middleware(ctx as never, next);

    const setCookie = ctx._responseHeaders['set-cookie'] as unknown as string[];
    expect(setCookie).toHaveLength(1);
    expect(setCookie[0]).toContain('Max-Age=0');
  });
});

describe('middleware isolation', () => {
  it('should not leak state between requests', async () => {
    const middleware = cookies();

    const ctx1 = createMockContext();
    const next1 = vi.fn(async () => {
      const api = ctx1.cookies as CookieContext;
      api.set('session', 'user1');
    });
    await middleware(ctx1 as never, next1);

    const ctx2 = createMockContext();
    await middleware(ctx2 as never, createNext());

    const api2 = ctx2.cookies as CookieContext;
    expect(api2.get('session')).toBeUndefined();
    expect(api2.has('session')).toBe(false);
  });

  it('should not share setCookies array between requests', async () => {
    const middleware = cookies();

    const ctx1 = createMockContext();
    const next1 = vi.fn(async () => {
      const api = ctx1.cookies as CookieContext;
      api.set('a', '1');
    });
    await middleware(ctx1 as never, next1);

    const ctx2 = createMockContext();
    const next2 = vi.fn(async () => {
      const api = ctx2.cookies as CookieContext;
      api.set('b', '2');
    });
    await middleware(ctx2 as never, next2);

    const set1 = ctx1._responseHeaders['set-cookie'] as string[];
    const set2 = ctx2._responseHeaders['set-cookie'] as string[];
    expect(set1).toHaveLength(1);
    expect(set2).toHaveLength(1);
    expect(set1[0]).toContain('a=1');
    expect(set2[0]).toContain('b=2');
  });
});

describe('middleware all() returns a copy', () => {
  it('should return a shallow copy that is not mutable from outside', async () => {
    const middleware = cookies();
    const ctx = createMockContext('a=1; b=2');

    await middleware(ctx as never, createNext());

    const api = ctx.cookies as CookieContext;
    const all = api.all();
    all.a = 'mutated';

    expect(api.get('a')).toBe('1');
  });
});
