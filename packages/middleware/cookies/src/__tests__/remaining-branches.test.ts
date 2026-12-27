import { describe, expect, it } from 'vitest';
import type { Context, Middleware } from '@nextrush/types';
import { UNINITIALIZED_COOKIES } from '@nextrush/errors/capabilities';
import { serializeCookie } from '../serializer.js';
import { resolveSecureOption } from '../secure-resolution.js';
import { splitNewFormat } from '../signing-message.js';
import { signedCookies } from '../signed-middleware.js';
import { signCookie } from '../signing.js';
import { cookies as cookiesMiddleware } from '../middleware.js';
import type { SignedCookieContext } from '../middleware-types.js';

describe('normalizeSameSite boolean forms', () => {
  it('serializes sameSite: true as SameSite=Strict', () => {
    const cookie = serializeCookie('name', 'value', { sameSite: true });
    expect(cookie).toMatch(/SameSite=Strict/);
  });

  it('serializes sameSite: false as SameSite=None', () => {
    const cookie = serializeCookie('name', 'value', { sameSite: false, secure: true });
    expect(cookie).toMatch(/SameSite=None/);
  });
});

describe('resolveSecureOption transport detection edge cases', () => {
  function contextWith(raw: unknown, ip: string, headers: Record<string, string> = {}) {
    return {
      ip,
      headers,
      get(name: string) {
        return headers[name.toLowerCase()];
      },
      raw,
    } as unknown as Context;
  }

  it('recognizes req.encrypted (not just req.socket.encrypted) as TLS', () => {
    const ctx = contextWith({ req: { encrypted: true } }, '203.0.113.5');
    expect(resolveSecureOption(ctx, {}, false)).toBe(true);
  });

  it('falls through to loopback carve-out when raw.req is absent entirely', () => {
    const ctx = contextWith(undefined, '127.0.0.1');
    expect(resolveSecureOption(ctx, {}, false)).toBe(false);
  });

  it('reads a forwarded-proto claim from an array header via ctx.headers fallback', () => {
    const ctx = {
      ip: '203.0.113.5',
      headers: { 'x-forwarded-proto': ['https', 'http'] },
      get() {
        return undefined;
      },
      raw: { req: {} },
    } as unknown as Context;
    expect(resolveSecureOption(ctx, {}, true)).toBe(true);
  });
});

describe('splitNewFormat malformed-input branches', () => {
  it('rejects a value with no separator at all', () => {
    expect(splitNewFormat('novalueseparator')).toBeUndefined();
  });

  it('rejects a value with only one separator (no issuedAt segment)', () => {
    expect(splitNewFormat('value.signature')).toBeUndefined();
  });

  it('rejects a value whose issuedAt segment is not all digits', () => {
    expect(splitNewFormat('value.notanumber.signature')).toBeUndefined();
  });

  it('rejects a value with an empty signature segment', () => {
    expect(splitNewFormat('value.123.')).toBeUndefined();
  });

  it('rejects a value with an empty value segment', () => {
    expect(splitNewFormat('.123.signature')).toBeUndefined();
  });
});

describe('signedCookies middleware: array-valued Cookie header (CK-9 parity)', () => {
  it('parses signed cookies when the Cookie header arrives as an array', async () => {
    const signed = await signCookie('a', 'alpha', 'secret');
    const middleware: Middleware = signedCookies({ secret: 'secret' });
    const state: Record<string, unknown> = {};
    const ctx = {
      method: 'GET',
      headers: { cookie: [`a=${signed}`, 'b=2'] },
      state,
      cookies: UNINITIALIZED_COOKIES,
      get: () => undefined,
      set: () => undefined,
    } as unknown as Context;

    await cookiesMiddleware()(ctx, async () => {
    });
    await middleware(ctx, async () => {
    });

    const api = ctx.cookies.signed as SignedCookieContext;
    await expect(api.get('a')).resolves.toBe('alpha');
    await expect(api.get('b')).resolves.toBeUndefined();
  });
});
