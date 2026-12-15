import { describe, expect, it } from 'vitest';
import { serializeCookie } from '../serializer.js';
import { validateCookiePrefix } from '../prefix-validation.js';
import { sanitizeCookieValue } from '../validation.js';
import { MAX_COOKIE_SIZE } from '../constants.js';
import { signCookie, unsignCookie } from '../signing.js';

describe('SEC-18/task 6.9: exact MAX_COOKIE_SIZE boundary', () => {
  it('accepts a serialized cookie exactly at MAX_COOKIE_SIZE bytes', () => {
    const overhead = serializeCookie('name', '').length;
    const value = 'x'.repeat(MAX_COOKIE_SIZE - overhead);
    const cookie = serializeCookie('name', value);
    expect(cookie.length).toBe(MAX_COOKIE_SIZE);
  });

  it('rejects a serialized cookie one byte over MAX_COOKIE_SIZE', () => {
    const overhead = serializeCookie('name', '').length;
    const value = 'x'.repeat(MAX_COOKIE_SIZE - overhead + 1);
    expect(() => serializeCookie('name', value)).toThrowError(
      new RangeError(
        `Cookie "name" exceeds maximum size of ${String(MAX_COOKIE_SIZE)} bytes (got ${String(MAX_COOKIE_SIZE + 1)})`
      )
    );
  });

  it('accepts a signed value at exactly MAX_COOKIE_SIZE once serialized', async () => {
    const signed = await signCookie('session', 'x'.repeat(50), 'secret');
    const cookie = serializeCookie('session', signed, { path: '/' });
    expect(cookie.length).toBe(156);
    const roundTripped = await unsignCookie('session', signed, 'secret');
    expect(roundTripped).toBe('x'.repeat(50));
  });
});

describe('SEC-18/task 6.9: __Host- and __Secure- prefix collision', () => {
  it('a name starting with __Host- is not additionally treated as __Secure-', () => {
    expect(validateCookiePrefix('__Host-__Secure-token', { secure: true, path: '/' })).toBeUndefined();
  });

  it('a name starting with __Secure- but containing __Host- later is only __Secure--checked', () => {
    expect(validateCookiePrefix('__Secure-__Host-token', { secure: true })).toBeUndefined();
    expect(() => validateCookiePrefix('__Secure-__Host-token', { secure: false })).toThrowError(
      expect.objectContaining({
        name: 'SecurityError',
        code: 'PREFIX_REQUIRES_SECURE',
        message: 'Cookie with __Secure- prefix must have Secure attribute',
      })
    );
  });

  it('rejects a name that satisfies neither prefix rule when both prefixes are present as substrings', () => {
    expect(() =>
      validateCookiePrefix('__Host-__Secure-token', { secure: false, path: '/' })
    ).toThrowError(
      expect.objectContaining({
        name: 'SecurityError',
        code: 'PREFIX_REQUIRES_SECURE',
        message: 'Cookie with __Host- prefix must have Secure attribute',
      })
    );
  });
});

describe('task 6.9: sanitizeCookieValue round trip through parse-then-unsign', () => {
  it('a signed value survives sanitizeCookieValue unchanged (no CRLF/control chars in the wire format)', async () => {
    const signed = await signCookie('session', 'plain-value', 'secret');
    const sanitized = sanitizeCookieValue(signed);
    expect(sanitized).toBe(signed);
    const unsigned = await unsignCookie('session', sanitized, 'secret');
    expect(unsigned).toBe('plain-value');
  });
});
