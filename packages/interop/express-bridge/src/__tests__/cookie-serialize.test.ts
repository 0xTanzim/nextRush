import { describe, expect, it } from 'vitest';
import { NextRushError } from '@nextrush/errors';
import { serializeCookie } from '../cookie-serialize';
import { UnsupportedExpressApiError } from '../errors';

describe('serializeCookie', () => {
  it('serializes maxAge in milliseconds to Max-Age in seconds', () => {
    const header = serializeCookie('sid', 'x', { maxAge: 1000 });
    expect(header).toContain('Max-Age=1');
  });

  it('omits httpOnly/secure/sameSite unless provided (Express defaults)', () => {
    const header = serializeCookie('sid', 'x');
    expect(header).not.toContain('HttpOnly');
    expect(header).not.toContain('Secure');
    expect(header).not.toContain('SameSite');
  });

  it('defaults path to /', () => {
    expect(serializeCookie('sid', 'x')).toContain('Path=/');
  });

  it('emits HttpOnly, Secure, SameSite when provided', () => {
    const header = serializeCookie('sid', 'x', { httpOnly: true, secure: true, sameSite: 'lax' });
    expect(header).toContain('HttpOnly');
    expect(header).toContain('Secure');
    expect(header).toContain('SameSite=lax');
  });

  it('traps signed: true', () => {
    expect(() => serializeCookie('sid', 'x', { signed: true })).toThrow(
      UnsupportedExpressApiError
    );
  });

  it('encodes the value by default', () => {
    const header = serializeCookie('sid', 'a b');
    expect(header).toContain('sid=a%20b');
  });

  it('rejects CRLF, control characters, and semicolon smuggling in cookie attributes', () => {
    const expectRejected = (
      name: string,
      value: string,
      options?: Parameters<typeof serializeCookie>[2]
    ) => {
      let caught: unknown;
      try {
        serializeCookie(name, value, options);
      } catch (error) {
        caught = error;
      }
      expect(caught).toBeInstanceOf(NextRushError);
      expect((caught as NextRushError).code).toBe('EXPRESS_INVALID_COOKIE');
    };
    expectRejected('sid\r\nX-Pwn: 1', 'v');
    expectRejected('bad;name', 'v');
    expectRejected('sid', 'v', { domain: 'example.com; Secure\r\nSet-Cookie: a=b' });
    expectRejected('sid', 'v', { path: '/; HttpOnly' });
    expectRejected('sid', 'v', { priority: 'High\r\nX-Injected: 1' });
    expectRejected('sid', 'v', { sameSite: 'Strict\r\nX-Injected: 1' as 'strict' });
  });
});
