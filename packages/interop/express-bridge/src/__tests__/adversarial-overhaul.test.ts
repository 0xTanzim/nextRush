import { describe, expect, it } from 'vitest';
import { serializeCookie } from '../cookie-serialize.js';

describe('Adversarial overhaul — Express bridge cookie header/attribute injection (AO-12)', () => {
  it('rejects CRLF, control characters, and semicolon smuggling in cookie attributes', () => {
    expect(() => serializeCookie('sid\r\nX-Pwn: 1', 'v')).toThrow();
    expect(() => serializeCookie('bad;name', 'v')).toThrow();
    expect(() => serializeCookie('sid', 'v', { domain: 'example.com; Secure\r\nSet-Cookie: a=b' })).toThrow();
    expect(() => serializeCookie('sid', 'v', { path: '/; HttpOnly' })).toThrow();
    expect(() => serializeCookie('sid', 'v', { priority: 'High\r\nX-Injected: 1' })).toThrow();
    expect(() => serializeCookie('sid', 'v', { sameSite: 'Strict\r\nX-Injected: 1' as 'strict' })).toThrow();
  });
});
