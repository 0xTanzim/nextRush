import { describe, expect, expectTypeOf, it } from 'vitest';
import * as csrfApi from '../index';
import { CSRF_FIELD, CSRF_HEADER, DEFAULT_COOKIE_NAME, DEFAULT_IGNORED_METHODS, DEFAULT_TOKEN_SIZE, ERRORS, XSRF_HEADER } from '../index';
import type { CsrfContext, CsrfCookieOptions, CsrfMiddleware, CsrfOptions, SessionBinding, SessionIdentifierExtractor, TokenExtractor } from '../index';

describe('Public API surface (runtime exports)', () => {
  it('exports exactly the intended runtime symbols', () => {
    const actualExports = Object.keys(csrfApi).sort();

    const expectedRuntime = [
      'csrf',
      'constantTimeEqual',
      'generateToken',
      'validateToken',
      'CSRF_FIELD',
      'CSRF_HEADER',
      'DEFAULT_COOKIE_NAME',
      'DEFAULT_IGNORED_METHODS',
      'DEFAULT_TOKEN_SIZE',
      'ERRORS',
      'XSRF_HEADER',
    ].sort();

    expect(actualExports).toEqual(expectedRuntime);
    expect(CSRF_FIELD).toBe('_csrf');
    expect(CSRF_HEADER).toBe('x-csrf-token');
    expect(DEFAULT_COOKIE_NAME).toBe('__Host-csrf');
    expect(DEFAULT_IGNORED_METHODS).toEqual(['GET', 'HEAD', 'OPTIONS', 'TRACE', 'QUERY']);
    expect(DEFAULT_TOKEN_SIZE).toBe(32);
    expect(Object.keys(ERRORS).sort()).toEqual([
      'CROSS_SITE',
      'INVALID_MAX_AGE',
      'INVALID_SESSION_BINDING',
      'INVALID_TOKEN',
      'MISSING_ALLOWED_ORIGINS',
      'MISSING_COOKIE',
      'MISSING_SECRET',
      'MISSING_SESSION_DECISION',
      'MISSING_TOKEN',
      'ORIGIN_MISMATCH',
      'SECRET_TOO_SHORT',
      'TOKEN_MISMATCH',
    ]);
    expect(XSRF_HEADER).toBe('x-xsrf-token');
  });
});

describe('Public API surface (type-only exports)', () => {
  it('the type-only surface stays importable from the barrel', () => {
    type Surface = [
      CsrfContext,
      CsrfCookieOptions,
      CsrfMiddleware,
      CsrfOptions,
      SessionBinding,
      SessionIdentifierExtractor,
      TokenExtractor,
    ];
    expectTypeOf<Surface>().not.toBeNever();
  });
});
