import { describe, expect, it } from 'vitest';
import {
    parseCookies,
    sanitizeCookieValue,
    SecurityError,
    serializeCookie,
    signCookie,
    unsignCookie
} from '../index.js';

function expectSecurityError(fn: () => unknown, code: string, message: string) {
  let error: unknown;
  try {
    fn();
  } catch (caught) {
    error = caught;
  }
  expect(error).toBeInstanceOf(SecurityError);
  const err = error as SecurityError;
  expect(err.code).toBe(code);
  expect(err.message).toBe(message);
}

describe('HTTP Response Splitting Prevention', () => {
  it('should prevent CRLF injection in cookie values', () => {
    const maliciousValue = 'hello\r\nSet-Cookie: evil=injected';
    const cookie = serializeCookie('safe', maliciousValue);

    expect(cookie).toBe(
      'safe=helloSet-Cookie%3A%20evil%3Dinjected; Path=/; HttpOnly; Secure; SameSite=Lax'
    );
  });

  it('should prevent URL-encoded CRLF injection', () => {
    const maliciousValue = 'hello%0d%0aSet-Cookie: evil=injected';
    const sanitized = sanitizeCookieValue(maliciousValue);

    expect(sanitized).not.toContain('%0d');
    expect(sanitized).not.toContain('%0a');
  });

  it('should sanitize CRLF in parsed cookies', () => {
    const parsed = parseCookies('name=value%0d%0aevil');

    expect(parsed).toEqual({ name: 'valueevil' });
  });

  it('should handle mixed CRLF variants', () => {
    const variants = [
      'a\rb',
      'a\nb',
      'a\r\nb',
      'a%0db',
      'a%0ab',
      'a%0d%0ab',
      'a%0D%0Ab'
    ];

    for (const variant of variants) {
      const sanitized = sanitizeCookieValue(variant);
      expect(sanitized).toBe('ab');
    }
  });
});

describe('Cookie Tampering Prevention', () => {
  it('should detect tampered signatures', async () => {
    const secret = 'super-secret-key-123';
    const signed = await signCookie('session', 'user:admin', secret);

    const parts = signed.split('.');
    const signature = parts[2];
    if (!signature) throw new Error('expected signature segment');
    const original = signature[10];
    const replacement = original === 'A' ? 'B' : 'A';
    parts[2] = signature.slice(0, 10) + replacement + signature.slice(11);
    const tampered = parts.join('.');
    expect(tampered).not.toBe(signed);

    const result = await unsignCookie('session', tampered, secret);

    expect(result).toBeUndefined();
  });

  it('should detect modified values', async () => {
    const secret = 'super-secret-key-123';
    const signed = await signCookie('session', 'user:admin', secret);

    const parts = signed.split('.');
    parts[0] = 'user:hacker';
    const tampered = parts.join('.');
    const result = await unsignCookie('session', tampered, secret);

    expect(result).toBeUndefined();
  });

  it('should reject unsigned cookies as signed', async () => {
    const secret = 'super-secret-key-123';
    const result = await unsignCookie('session', 'just-a-value', secret);

    expect(result).toBeUndefined();
  });

  it('should reject cookies signed with different secret', async () => {
    const signed = await signCookie('session', 'data', 'secret-1');
    const result = await unsignCookie('session', signed, 'secret-2');

    expect(result).toBeUndefined();
  });
});

describe('Cookie Prefix Enforcement', () => {
  it('should enforce __Secure- requirements', () => {
    expectSecurityError(
      () => serializeCookie('__Secure-token', 'value', { secure: false }),
      'PREFIX_REQUIRES_SECURE',
      'Cookie with __Secure- prefix must have Secure attribute'
    );

    const cookie = serializeCookie('__Secure-token', 'value', { secure: true });
    expect(cookie).toContain('Secure');
  });

  it('should enforce __Host- requirements', () => {
    expectSecurityError(
      () => serializeCookie('__Host-session', 'value', { path: '/' }),
      'PREFIX_REQUIRES_SECURE',
      'Cookie with __Host- prefix must have Secure attribute'
    );

    expectSecurityError(
      () =>
        serializeCookie('__Host-session', 'value', {
          secure: true,
          path: '/',
          domain: 'example.com',
        }),
      'PREFIX_NO_DOMAIN',
      'Cookie with __Host- prefix must not have Domain attribute'
    );

    expectSecurityError(
      () =>
        serializeCookie('__Host-session', 'value', {
          secure: true,
          path: '/api',
        }),
      'PREFIX_REQUIRES_ROOT_PATH',
      'Cookie with __Host- prefix must have Path set to "/"'
    );

    const cookie = serializeCookie('__Host-session', 'value', {
      secure: true,
      path: '/'
    });
    expect(cookie).toContain('__Host-session');
  });
});

describe('Domain Validation', () => {
  it('should reject public suffix domains', () => {
    const publicSuffixes = ['com', 'org', 'net', 'co.uk', 'com.au', '.com', '.org'];

    for (const suffix of publicSuffixes) {
      expectSecurityError(
        () => serializeCookie('name', 'value', { domain: suffix }),
        'PUBLIC_SUFFIX_DOMAIN',
        `Domain "${suffix}" is a public suffix`
      );
    }
  });

  it('should accept valid private domains', () => {
    const validDomains = ['example.com', '.example.com', 'sub.example.com'];

    for (const domain of validDomains) {
      const cookie = serializeCookie('name', 'value', { domain });
      expect(cookie).toContain(`Domain=${domain}`);
    }
  });

  it('should reject domains with special characters', () => {
    const invalidDomains = [
      'example;.com',
      'example,.com',
      'example\r\n.com',
      'example .com'
    ];

    for (const domain of invalidDomains) {
      expectSecurityError(
        () => serializeCookie('name', 'value', { domain }),
        'INVALID_DOMAIN',
        `Invalid domain format: "${domain}"`
      );
    }
  });
});

describe('Path Validation', () => {
  it('should reject path traversal attempts', () => {
    const maliciousPaths = [
      '/api/../secret',
      '/api/..%2f',
      '/..%5c',
      '/../../../etc/passwd'
    ];

    for (const path of maliciousPaths) {
      expectSecurityError(
        () => serializeCookie('name', 'value', { path }),
        'INVALID_PATH',
        `Invalid path: "${path}"`
      );
    }
  });

  it('should accept valid paths', () => {
    const validPaths = ['/', '/api', '/api/v1', '/users/profile'];

    for (const path of validPaths) {
      const cookie = serializeCookie('name', 'value', { path });
      expect(cookie).toContain(`Path=${path}`);
    }
  });

  it('should reject paths without leading slash', () => {
    expectSecurityError(
      () => serializeCookie('name', 'value', { path: 'api' }),
      'INVALID_PATH',
      'Invalid path: "api"'
    );
  });
});

describe('Size Limit Enforcement', () => {
  it('should enforce maximum cookie size', () => {
    const largeValue = 'x'.repeat(5000);

    expect(() => {
      serializeCookie('name', largeValue);
    }).toThrow(
      new RangeError('Cookie "name" exceeds maximum size of 4096 bytes (got 5045)')
    );
  });

  it('should accept cookies under size limit', () => {
    const value = 'x'.repeat(3000);
    const cookie = serializeCookie('name', value);
    expect(cookie.length).toBe(3045);
    expect(cookie).toContain('name=');
  });
});

describe('SameSite None Security', () => {
  it('should require Secure with SameSite=None', () => {
    expectSecurityError(
      () => serializeCookie('name', 'value', { sameSite: 'none', secure: false }),
      'SAMESITE_NONE_REQUIRES_SECURE',
      'SameSite=None requires the Secure attribute'
    );

    expectSecurityError(
      () => serializeCookie('name', 'value', { sameSite: 'none' }),
      'SAMESITE_NONE_REQUIRES_SECURE',
      'SameSite=None requires the Secure attribute'
    );
  });

  it('should allow SameSite=None with Secure', () => {
    const cookie = serializeCookie('name', 'value', {
      sameSite: 'none',
      secure: true
    });
    expect(cookie).toContain('SameSite=None');
    expect(cookie).toContain('Secure');
  });
});

describe('Control Character Removal', () => {
  it('should remove null bytes', () => {
    const sanitized = sanitizeCookieValue('hello\x00world');
    expect(sanitized).toBe('helloworld');
  });

  it('should remove other control characters', () => {
    const sanitized = sanitizeCookieValue('hello\x01\x02\x03world');
    expect(sanitized).toBe('helloworld');
  });

  it('should remove DEL character', () => {
    const sanitized = sanitizeCookieValue('hello\x7fworld');
    expect(sanitized).toBe('helloworld');
  });

  it('should preserve printable characters', () => {
    const value = 'Hello World! @#$%^&*()';
    const sanitized = sanitizeCookieValue(value);
    expect(sanitized).toBe(value);
  });
});
