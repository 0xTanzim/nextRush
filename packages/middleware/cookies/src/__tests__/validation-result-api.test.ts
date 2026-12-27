import { describe, expect, it } from 'vitest';
import { validatePath } from '../path-validation.js';
import { validateDomain } from '../domain-validation.js';
import {
  validateHostPrefix,
  validatePrefixes,
  validateSecurePrefix,
} from '../prefix-validation.js';
import {
  sanitizeForLogging,
  validateCookie,
  validateExpires,
  validateMaxAge,
  validateSameSiteSecure,
} from '../validation.js';

describe('validatePath (ValidationResult form)', () => {
  it('returns valid for an empty path', () => {
    expect(validatePath('')).toEqual({ valid: true, errors: [] });
  });

  it('returns valid for a normal path', () => {
    expect(validatePath('/api/v1')).toEqual({ valid: true, errors: [] });
  });

  it('flags CRLF in the path', () => {
    const result = validatePath('/api\r\n');
    expect(result.valid).toBe(false);
    expect(result.errors[0]).toMatch(/CRLF/);
  });

  it('flags a path missing the leading slash', () => {
    const result = validatePath('api');
    expect(result.valid).toBe(false);
    expect(result.errors[0]).toMatch(/must start with/);
  });

  it('flags a null byte in the path', () => {
    const result = validatePath('/api\0hidden');
    expect(result.valid).toBe(false);
    expect(result.errors[0]).toMatch(/null byte/);
  });

  it('accumulates multiple errors for a path with several problems', () => {
    const result = validatePath('bad\0path');
    expect(result).toEqual({
      valid: false,
      errors: ['Path must start with "/"', 'Path contains null byte'],
    });
  });
});

describe('validateDomain (ValidationResult form)', () => {
  it('returns valid for an empty domain', () => {
    expect(validateDomain('')).toEqual({ valid: true, errors: [] });
  });

  it('returns valid for a private domain', () => {
    expect(validateDomain('example.com')).toEqual({ valid: true, errors: [] });
  });

  it('flags CRLF and stops before format checks', () => {
    const result = validateDomain('exa\r\nmple.com');
    expect(result.valid).toBe(false);
    expect(result.errors).toHaveLength(1);
    expect(result.errors[0]).toMatch(/CRLF/);
  });

  it('flags a curated public suffix', () => {
    const result = validateDomain('com');
    expect(result.valid).toBe(false);
    expect(result.errors[0]).toMatch(/public suffix/);
  });

  it('flags an invalid domain format', () => {
    const result = validateDomain('-bad-.com');
    expect(result.valid).toBe(false);
    expect(result.errors.some((e) => e.includes('invalid format'))).toBe(true);
  });

  it('flags the domain itself when it equals an injected publicSuffixList entry', () => {
    const result = validateDomain('internal-hosting', {
      publicSuffixList: ['internal-hosting'],
    });
    expect(result.valid).toBe(false);
    expect(result.errors[0]).toMatch(/public suffix/);
  });

  it('still accepts a sub-domain under an injected publicSuffixList entry', () => {
    const result = validateDomain('tenant.internal-hosting', {
      publicSuffixList: ['internal-hosting'],
    });
    expect(result.valid).toBe(true);
  });
});

describe('validateSecurePrefix / validateHostPrefix / validatePrefixes', () => {
  it('validateSecurePrefix flags __Secure- without secure', () => {
    const result = validateSecurePrefix('__Secure-token', {});
    expect(result.valid).toBe(false);
    expect(result.errors[0]).toMatch(/Secure attribute/);
  });

  it('validateSecurePrefix accepts __Secure- with secure', () => {
    expect(validateSecurePrefix('__Secure-token', { secure: true })).toEqual({
      valid: true,
      errors: [],
    });
  });

  it('validateHostPrefix flags every unmet __Host- requirement at once', () => {
    const result = validateHostPrefix('__Host-session', {
      domain: 'example.com',
      path: '/api',
    });
    expect(result.valid).toBe(false);
    expect(result.errors).toHaveLength(3);
  });

  it('validateHostPrefix accepts a fully-compliant __Host- cookie', () => {
    expect(validateHostPrefix('__Host-session', { secure: true, path: '/' })).toEqual({
      valid: true,
      errors: [],
    });
  });

  it('validatePrefixes merges errors from both prefix checks', () => {
    const result = validatePrefixes('__Host-session', { domain: 'example.com' });
    expect(result).toEqual({
      valid: false,
      errors: [
        'Cookie with __Host- prefix must have Secure attribute',
        'Cookie with __Host- prefix must not have Domain attribute',
      ],
    });
  });

  it('validatePrefixes is valid for a non-prefixed name', () => {
    expect(validatePrefixes('session', {})).toEqual({ valid: true, errors: [] });
  });
});

describe('validateSameSiteSecure', () => {
  it('flags SameSite=None without Secure', () => {
    const result = validateSameSiteSecure({ sameSite: 'none' });
    expect(result).toEqual({
      valid: false,
      errors: ['SameSite=None requires the Secure attribute'],
    });
  });

  it('accepts SameSite=None with Secure', () => {
    expect(validateSameSiteSecure({ sameSite: 'none', secure: true })).toEqual({
      valid: true,
      errors: [],
    });
  });

  it('accepts any other SameSite value regardless of Secure', () => {
    expect(validateSameSiteSecure({ sameSite: 'lax' })).toEqual({ valid: true, errors: [] });
  });
});

describe('validateMaxAge', () => {
  it('accepts an omitted maxAge', () => {
    expect(validateMaxAge(undefined)).toEqual({ valid: true, errors: [] });
  });

  it('accepts a positive finite maxAge', () => {
    expect(validateMaxAge(3600)).toEqual({ valid: true, errors: [] });
  });

  it('flags a negative maxAge', () => {
    const result = validateMaxAge(-1);
    expect(result.valid).toBe(false);
    expect(result.errors[0]).toMatch(/non-negative/);
  });

  it('flags a non-finite maxAge', () => {
    expect(validateMaxAge(Number.POSITIVE_INFINITY)).toEqual({
      valid: false,
      errors: ['maxAge must be a finite number'],
    });
    expect(validateMaxAge(Number.NaN)).toEqual({
      valid: false,
      errors: ['maxAge must be a finite number'],
    });
  });
});

describe('validateExpires', () => {
  it('accepts an omitted expires', () => {
    expect(validateExpires(undefined)).toEqual({ valid: true, errors: [] });
  });

  it('accepts a valid Date', () => {
    expect(validateExpires(new Date())).toEqual({ valid: true, errors: [] });
  });

  it('accepts a valid numeric timestamp', () => {
    expect(validateExpires(Date.now())).toEqual({ valid: true, errors: [] });
  });

  it('flags a non-finite numeric timestamp', () => {
    expect(validateExpires(Number.NaN)).toEqual({
      valid: false,
      errors: ['expires must be a valid timestamp'],
    });
  });

  it('flags an invalid Date object', () => {
    expect(validateExpires(new Date('not-a-date'))).toEqual({
      valid: false,
      errors: ['expires must be a valid Date'],
    });
  });

  it('flags a non-Date, non-number value', () => {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    expect(validateExpires('tomorrow' as any)).toEqual({
      valid: false,
      errors: ['expires must be a Date object or timestamp'],
    });
  });
});

describe('validateCookie (whole-cookie aggregator)', () => {
  it('accepts a fully valid cookie', () => {
    const result = validateCookie('session', 'abc123', { path: '/', secure: true });
    expect(result).toEqual({ valid: true, errors: [] });
  });

  it('aggregates errors from name, value, prefix, domain, path, and attribute checks', () => {
    const result = validateCookie('__Host-bad name', 'value\r\n', {
      domain: 'com',
      path: 'no-slash',
      sameSite: 'none',
      secure: false,
      maxAge: -1,
      expires: Number.NaN,
    });
    expect(result).toEqual({
      valid: false,
      errors: [
        'Cookie name contains invalid characters (CTLs or separators)',
        'Cookie value contains CRLF characters (potential header injection)',
        'Cookie with __Host- prefix must have Secure attribute',
        'Cookie with __Host- prefix must not have Domain attribute',
        'Cookie with __Host- prefix must have Path set to "/"',
        'Domain "com" appears to be a public suffix',
        'Path must start with "/"',
        'SameSite=None requires the Secure attribute',
        'maxAge must be non-negative',
        'expires must be a valid timestamp',
      ],
    });
  });

  it('flags a cookie whose serialized size would exceed the size limit', () => {
    const result = validateCookie('name', 'x'.repeat(4090));
    expect(result.valid).toBe(false);
    expect(result.errors.some((e) => e.includes('exceeds maximum size'))).toBe(true);
  });
});

describe('sanitizeForLogging', () => {
  it('strips the first CRLF-class character for safe logging', () => {
    expect(sanitizeForLogging('line1\rline2')).toBe('line1line2');
    expect(sanitizeForLogging('line1\nline2')).toBe('line1line2');
  });

  it('leaves clean strings unchanged', () => {
    expect(sanitizeForLogging('clean value')).toBe('clean value');
  });
});
