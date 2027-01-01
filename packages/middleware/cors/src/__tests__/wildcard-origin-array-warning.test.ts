import { describe, expect, it } from 'vitest';
import { CorsConfigError } from '../errors.js';
import { cors } from '../middleware.js';

describe('cors origin array wildcard misconfiguration guard', () => {
  it('throws CorsConfigError when origin array contains "*" instead of bare string wildcard', () => {
    let caught: unknown;
    try {
      cors({ origin: ['*'] });
    } catch (err) {
      caught = err;
    }

    expect(caught).toBeInstanceOf(CorsConfigError);
    expect((caught as CorsConfigError).code).toBe('CORS_INVALID_WILDCARD_ORIGIN');
    expect((caught as CorsConfigError).fix).toContain("origin: '*'");
  });

  it('gives a credential-safe fix hint when origin array contains "*" and credentials is true', () => {
    let caught: unknown;
    try {
      cors({ origin: ['*'], credentials: true });
    } catch (err) {
      caught = err;
    }
    expect(caught).toBeInstanceOf(CorsConfigError);
    expect((caught as CorsConfigError).code).toBe('CORS_INVALID_WILDCARD_ORIGIN');
    expect((caught as CorsConfigError).fix).toContain('credentials: false');
  });

  it('throws CorsConfigError when origin array mixes concrete origins with "*"', () => {
    expect(() => cors({ origin: ['https://app.example.com', '*'] })).toThrow(CorsConfigError);
  });

  it('accepts origin arrays containing only concrete origins', () => {
    expect(() => cors({ origin: ['https://app.example.com'] })).not.toThrow();
  });

  it('accepts bare wildcard origin: "*"', () => {
    expect(() => cors({ origin: '*' })).not.toThrow();
  });
});
