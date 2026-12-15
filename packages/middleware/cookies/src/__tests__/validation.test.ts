import { describe, expect, it } from 'vitest';
import {
    SecurityError,
    isPublicSuffix,
    isValidCookieName,
    isValidCookieValue,
    isValidDomain,
    isValidPath,
    sanitizeCookieValue,
    validateCookieName,
    validateCookieOptions,
    validateCookiePrefix,
    validateCookieValue,
    validatePath
} from '../validation.js';
import { timingSafeEqual } from '../signing.js';

function expectSecurityError(fn: () => unknown, code: string, message: string) {
  let error: unknown;
  try {
    fn();
  } catch (caught) {
    error = caught;
  }
  expect(error).toBeInstanceOf(SecurityError);
  expect(error).toBeInstanceOf(Error);
  const err = error as SecurityError & Record<string, unknown>;
  expect(err.name).toBe('SecurityError');
  expect(err.code).toBe(code);
  expect(err.message).toBe(message);
  expect(err.status).toBeUndefined();
}

describe('SecurityError', () => {
  it('carries exact message, code, name, constructor, and no status field', () => {
    const error = new SecurityError('Test error', 'TEST_CODE');
    expect(error.message).toBe('Test error');
    expect(error.code).toBe('TEST_CODE');
    expect(error.name).toBe('SecurityError');
    expect(error.constructor).toBe(SecurityError);
    expect((error as unknown as Record<string, unknown>).status).toBeUndefined();
    expect(Object.hasOwn(error, 'status')).toBe(false);
  });
});

describe('isValidCookieName', () => {
  it.each(['session', 'user_id', 'token123', 'my-cookie', 'X-Custom', 'a', 'a.b', 'a!b', 'a~b', 'a+b', 'café', '__Secure-token', '__Host-session', '__proto__', 'constructor'])(
    'accepts %j',
    (name) => {
      expect(isValidCookieName(name)).toBe(true);
    }
  );

  it.each([
    '',
    'name=value',
    'name;value',
    'name,value',
    'name value',
    'name()',
    'name[]',
    'name{}',
    'name"',
    'name/',
    'name@',
    'name:',
    'name\\value',
    'name<value>',
    'name?value',
    'name\x00',
    'name\t',
    'name\r',
    'name\n',
    'name\x1f',
    'name\x7f',
  ])('rejects %j', (name) => {
    expect(isValidCookieName(name)).toBe(false);
  });

  it('accepts exactly 256 chars and rejects 257', () => {
    expect(isValidCookieName('a'.repeat(256))).toBe(true);
    expect(isValidCookieName('a'.repeat(257))).toBe(false);
  });

  it('validateCookieName returns exact result objects', () => {
    expect(validateCookieName('session')).toEqual({ valid: true, errors: [] });
    expect(validateCookieName('')).toEqual({ valid: false, errors: ['Cookie name must be a non-empty string'] });
    expect(validateCookieName('a'.repeat(257))).toEqual({
      valid: false,
      errors: ['Cookie name exceeds maximum length of 256'],
    });
    expect(validateCookieName('bad name')).toEqual({
      valid: false,
      errors: ['Cookie name contains invalid characters (CTLs or separators)'],
    });
    expect(validateCookieName('bad\rname')).toEqual({
      valid: false,
      errors: [
        'Cookie name contains invalid characters (CTLs or separators)',
        'Cookie name contains CRLF characters (potential header injection)',
      ],
    });
  });
});

describe('isValidCookieValue', () => {
  it.each(['abc123', 'hello-world', 'data_value', '', 'a+b=c', 'value;test', 'value%20encoded', 'value\x00', 'value\x1f', 'value\x7f', 'value\t'])(
    'accepts %j (only CRLF and length are rejected per source)',
    (value) => {
      expect(isValidCookieValue(value)).toBe(true);
    }
  );

  it.each(['value\r\n', 'value\r', 'value\n', '\r\n', 'a\rb\nc'])('rejects CRLF %j', (value) => {
    expect(isValidCookieValue(value)).toBe(false);
  });

  it('accepts exactly 4096 chars, rejects 4097 and non-strings', () => {
    expect(isValidCookieValue('a'.repeat(4096))).toBe(true);
    expect(isValidCookieValue('a'.repeat(4097))).toBe(false);
    expect(isValidCookieValue(123 as never)).toBe(false);
    expect(isValidCookieValue(undefined as never)).toBe(false);
    expect(isValidCookieValue(null as never)).toBe(false);
  });

  it('validateCookieValue returns exact result objects in source order', () => {
    expect(validateCookieValue('abc')).toEqual({ valid: true, errors: [] });
    expect(validateCookieValue('a\r\nb')).toEqual({
      valid: false,
      errors: ['Cookie value contains CRLF characters (potential header injection)'],
    });
    expect(validateCookieValue('a'.repeat(4097))).toEqual({
      valid: false,
      errors: ['Cookie value exceeds maximum length of 4096'],
    });
    expect(validateCookieValue(`${'a'.repeat(4097)}\r\n`)).toEqual({
      valid: false,
      errors: [
        'Cookie value exceeds maximum length of 4096',
        'Cookie value contains CRLF characters (potential header injection)',
      ],
    });
    expect(validateCookieValue(42 as never)).toEqual({ valid: false, errors: ['Cookie value must be a string'] });
  });
});

describe('sanitizeCookieValue', () => {
  it.each([
    ['hello', 'hello'],
    ['abc123', 'abc123'],
    ['', ''],
    ['100%', '100%'],
    ['%250d%250a', '%250d%250a'],
    ['a%20b', 'a%20b'],
    ['hello\r\nworld', 'helloworld'],
    ['hello\rworld', 'helloworld'],
    ['hello\nworld', 'helloworld'],
    ['hello%0d%0aworld', 'helloworld'],
    ['hello%0D%0Aworld', 'helloworld'],
    ['hello%0dworld', 'helloworld'],
    ['hello%0aworld', 'helloworld'],
    ['hello%0Dworld', 'helloworld'],
    ['hello%0Aworld', 'helloworld'],
    ['hello\x00world', 'helloworld'],
    ['hello\x1fworld', 'helloworld'],
    ['hello\x7fworld', 'helloworld'],
    ['hello\tworld', 'helloworld'],
    ['a\rb\nc\r\nd%0d%0ae', 'abcde'],
  ] as const)('sanitize(%j) === %j', (input, expected) => {
    expect(sanitizeCookieValue(input)).toBe(expected);
  });

  it('returns empty string for non-string input', () => {
    expect(sanitizeCookieValue(undefined as never)).toBe('');
    expect(sanitizeCookieValue(null as never)).toBe('');
    expect(sanitizeCookieValue(123 as never)).toBe('');
  });
});

describe('isValidDomain', () => {
  it.each(['example.com', '.example.com', 'sub.example.com', 'my-site.example.com', 'localhost', 'a', '1example.com', 'example.c', 'com', '.com'])(
    'accepts %j',
    (domain) => {
      expect(isValidDomain(domain)).toBe(true);
    }
  );

  it.each([
    '',
    '.',
    '..',
    '-',
    '-example.com',
    'example-.com',
    'sub.-example.com',
    'example.com.',
    'a..com',
    'a_b.com',
    'example.com-',
    'example\r\n.com',
    'example.com\n',
    'example.com\r',
    'example;.com',
    'example,.com',
    'example .com',
    'example<.com',
    'exam\tple.com',
  ])('rejects %j', (domain) => {
    expect(isValidDomain(domain)).toBe(false);
  });
});

describe('isPublicSuffix', () => {
  it.each(['com', 'org', 'net', 'co.uk', 'com.au', 'uk', 'COM', '.com', '.co.uk', 'Co.Uk', 'github.io', 'vercel.app', 'netlify.app', 'herokuapp.com', 'pages.dev', 'workers.dev'])(
    'identifies %j',
    (domain) => {
      expect(isPublicSuffix(domain)).toBe(true);
    }
  );

  it.each(['example.com', 'my-site.org', 'example.co.uk', 'localhost', ''])('does not match %j', (domain) => {
    expect(isPublicSuffix(domain)).toBe(false);
  });

  it('honours an injected suffix list exactly', () => {
    expect(isPublicSuffix('internal-hosting', { publicSuffixList: ['internal-hosting'] })).toBe(true);
    expect(isPublicSuffix('tenant.internal-hosting', { publicSuffixList: ['internal-hosting'] })).toBe(false);
  });
});

describe('isValidPath', () => {
  it.each(['/', '/api', '/api/v1', '/users/123', '/path-with-dash', '/path_with_underscore', '/a%20b'])(
    'accepts %j',
    (path) => {
      expect(isValidPath(path)).toBe(true);
    }
  );

  it.each([
    '',
    'api',
    'api/v1',
    'a',
    '/api\r\n',
    '/api\n',
    '/api\r',
    '/api/../secret',
    '/api/..%2f',
    '/..%5c',
    '/%2e%2e',
    '/a/%2e./b',
    '/a/.%2e/b',
    '/api;evil',
    '/api<script>',
    '/a b',
    '/a\tb',
    '/a%5cb',
    '/a%5Cb',
    '/a\x00b',
    '/a\x1fb',
    '/a\x7fb',
    '/a\x0bb',
    '/a%0d%0ab',
    '/a%0Ab',
    '/a%3bb',
    '/a%00b',
    '/a%1fb',
    '/a%7fb',
    '/a\\b',
    '/a"b',
  ])('rejects %j', (path) => {
    expect(isValidPath(path)).toBe(false);
  });
});

describe('validatePath agreement with isValidPath', () => {
  it.each(['/', '/api', '/a%20b'])('accepts %j', (path) => {
    expect(validatePath(path)).toEqual({ valid: true, errors: [] });
  });

  it.each(['/a;b', '/a/../b', '/a%0d%0ab', '/a%3bb', '/a%00b', '/a\\b', '/a%5cb'])('rejects %j', (path) => {
    expect(validatePath(path).valid).toBe(false);
    expect(isValidPath(path)).toBe(false);
  });
});

describe('validateCookiePrefix', () => {
  const rejections: Array<[string, object, string, string]> = [
    ['__Secure-token', { secure: false }, 'PREFIX_REQUIRES_SECURE', 'Cookie with __Secure- prefix must have Secure attribute'],
    ['__Secure-token', {}, 'PREFIX_REQUIRES_SECURE', 'Cookie with __Secure- prefix must have Secure attribute'],
    ['__Secure-token', { secure: 'auto' }, 'PREFIX_REQUIRES_SECURE', 'Cookie with __Secure- prefix must have Secure attribute'],
    ['__Host-session', { path: '/' }, 'PREFIX_REQUIRES_SECURE', 'Cookie with __Host- prefix must have Secure attribute'],
    ['__Host-session', { secure: true, path: '/api' }, 'PREFIX_REQUIRES_ROOT_PATH', 'Cookie with __Host- prefix must have Path set to "/"'],
    ['__Host-session', { secure: true }, 'PREFIX_REQUIRES_ROOT_PATH', 'Cookie with __Host- prefix must have Path set to "/"'],
    ['__Host-session', { secure: true, path: '/', domain: 'example.com' }, 'PREFIX_NO_DOMAIN', 'Cookie with __Host- prefix must not have Domain attribute'],
    ['__Host-session', { domain: 'example.com', path: '/api' }, 'PREFIX_REQUIRES_SECURE', 'Cookie with __Host- prefix must have Secure attribute'],
  ];

  it.each(rejections)('rejects %s with %s', (name, options, code, message) => {
    expectSecurityError(() => validateCookiePrefix(name, options as never), code, message);
  });

  it.each([
    ['session', {}],
    ['my_cookie', { secure: false }],
    ['__secure-token', {}],
    ['__host-session', {}],
    ['__Secure-token', { secure: true }],
    ['__Host-session', { secure: true, path: '/' }],
  ] as Array<[string, object]>)('accepts %s returning undefined', (name, options) => {
    expect(validateCookiePrefix(name, options as never)).toBeUndefined();
  });
});

describe('validateCookieOptions', () => {
  const rejections: Array<[string, object, string, string]> = [
    ['public suffix com', { domain: 'com' }, 'PUBLIC_SUFFIX_DOMAIN', 'Domain "com" is a public suffix'],
    ['public suffix .org', { domain: '.org' }, 'PUBLIC_SUFFIX_DOMAIN', 'Domain ".org" is a public suffix'],
    ['public suffix co.uk', { domain: 'co.uk' }, 'PUBLIC_SUFFIX_DOMAIN', 'Domain "co.uk" is a public suffix'],
    ['hosting suffix vercel.app', { domain: 'vercel.app', secure: true }, 'PUBLIC_SUFFIX_DOMAIN', 'Domain "vercel.app" is a public suffix'],
    ['invalid domain semicolon', { domain: 'example;.com' }, 'INVALID_DOMAIN', 'Invalid domain format: "example;.com"'],
    ['domain CRLF', { domain: 'example.com\r\nX-Injected: evil' }, 'INVALID_DOMAIN', 'Invalid domain format: "example.com\r\nX-Injected: evil"'],
    ['domain double dot', { domain: 'a..com' }, 'INVALID_DOMAIN', 'Invalid domain format: "a..com"'],
    ['path without slash', { path: 'no-leading-slash' }, 'INVALID_PATH', 'Invalid path: "no-leading-slash"'],
    ['path traversal', { path: '/api/../secret' }, 'INVALID_PATH', 'Invalid path: "/api/../secret"'],
    ['path NUL', { path: '/api\x00evil' }, 'INVALID_PATH', 'Invalid path: "/api\x00evil"'],
    ['path CRLF', { path: '/api\r\nX-Injected: evil' }, 'INVALID_PATH', 'Invalid path: "/api\r\nX-Injected: evil"'],
    ['none without secure', { sameSite: 'none', secure: false }, 'SAMESITE_NONE_REQUIRES_SECURE', 'SameSite=None requires the Secure attribute'],
    ['none secure omitted', { sameSite: 'none' }, 'SAMESITE_NONE_REQUIRES_SECURE', 'SameSite=None requires the Secure attribute'],
    ['none secure auto', { sameSite: 'none', secure: 'auto' }, 'SAMESITE_NONE_REQUIRES_SECURE', 'SameSite=None requires the Secure attribute'],
    ['false form without secure', { sameSite: false, secure: false }, 'SAMESITE_NONE_REQUIRES_SECURE', 'SameSite=None requires the Secure attribute'],
    ['capitalized None without secure', { sameSite: 'None', secure: false }, 'SAMESITE_NONE_REQUIRES_SECURE', 'SameSite=None requires the Secure attribute'],
    ['uppercase NONE without secure', { sameSite: 'NONE', secure: false }, 'SAMESITE_NONE_REQUIRES_SECURE', 'SameSite=None requires the Secure attribute'],
    ['domain checked before path', { domain: 'example;.com', path: 'bad', sameSite: 'none' }, 'INVALID_DOMAIN', 'Invalid domain format: "example;.com"'],
    ['path checked before samesite', { path: 'bad', sameSite: 'none' }, 'INVALID_PATH', 'Invalid path: "bad"'],
  ];

  it.each(rejections)('$0 rejected with $2', (_label, options, code, message) => {
    expectSecurityError(() => validateCookieOptions(options as never), code, message);
  });

  it.each([
    ['valid domain path secure', { domain: 'example.com', path: '/', secure: true }],
    ['empty options', {}],
    ['secure httpOnly only', { secure: true, httpOnly: true }],
    ['none with secure', { sameSite: 'none', secure: true }],
    ['false form with secure', { sameSite: false, secure: true }],
    ['capitalized None with secure', { sameSite: 'None', secure: true }],
    ['lax without secure', { sameSite: 'lax', secure: false }],
    ['strict boolean without secure', { sameSite: true, secure: false }],
    ['subdomain of hosting suffix', { domain: 'myapp.vercel.app', secure: true }],
  ] as Array<[string, object]>)('accepts $0 returning undefined', (_label, options) => {
    expect(validateCookieOptions(options as never)).toBeUndefined();
  });
});

describe('CK-6: timingSafeEqual correctness', () => {
  it('exact boolean matrix', () => {
    expect(timingSafeEqual('', '')).toBe(true);
    expect(timingSafeEqual('abc', 'abc')).toBe(true);
    expect(timingSafeEqual('abc', 'abd')).toBe(false);
    expect(timingSafeEqual('', 'x')).toBe(false);
    expect(timingSafeEqual('abc', 'abcd')).toBe(false);
  });
});
