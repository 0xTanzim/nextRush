import { describe, expect, it } from 'vitest';
import {
  isSensitiveHeader,
  isSensitiveKey,
  REDACTED,
  REDACTION_POLICY_VERSION,
  redactJsonValue,
} from '../redact';

describe('@nextrush/http-codec/redact', () => {
  it('exports stable redaction literal and policy version', () => {
    expect(REDACTED).toBe('[REDACTED]');
    expect(REDACTION_POLICY_VERSION).toBe(1);
  });

  it('classifies sensitive HTTP headers including modern OAuth/AWS headers', () => {
    for (const name of [
      'Authorization',
      'proxy-authorization',
      'Cookie',
      'Set-Cookie',
      'X-Api-Key',
      'X-Auth-Token',
      'X-CSRF-Token',
      'DPoP',
      'WWW-Authenticate',
      'X-Amz-Security-Token',
    ]) {
      expect(isSensitiveHeader(name)).toBe(true);
    }
    for (const name of ['content-type', 'accept', 'x-request-id', 'etag']) {
      expect(isSensitiveHeader(name)).toBe(false);
    }
  });

  it('classifies sensitive JSON keys across snake_case, kebab-case, dot, and camelCase', () => {
    for (const key of [
      'password',
      'passwd',
      'token',
      'secret',
      'apiKey',
      'api_key',
      'accessToken',
      'refresh_token',
      'clientSecret',
      'privateKey',
      'jwt',
      'myServiceToken',
      'db.password',
      'user_api_key',
    ]) {
      expect(isSensitiveKey(key)).toBe(true);
    }
    for (const key of ['id', 'name', 'email', 'status', 'count', 'createdAt', 'role']) {
      expect(isSensitiveKey(key)).toBe(false);
    }
  });

  it('redacts sensitive JSON keys recursively, applies extra patterns, and skips forbidden proto keys', () => {
    const input: Record<string, unknown> = {
      user: 'alice',
      token: 'secret-jwt',
      nested: { password: 'pw', safe: 'hello', note: 'custom-secret-val' },
      items: [{ apiKey: 'k-123' }, 'plain'],
    };
    Object.defineProperty(input, '__proto__', {
      value: { polluted: true },
      enumerable: true,
    });
    const res = redactJsonValue(input, { extraPatterns: ['custom-secret-val'] });
    expect(res.redacted).toBe(true);
    expect(res.value).toEqual({
      user: 'alice',
      token: '[REDACTED]',
      nested: { password: '[REDACTED]', safe: 'hello', note: '[REDACTED]' },
      items: [{ apiKey: '[REDACTED]' }, 'plain'],
    });
    expect(Object.hasOwn(res.value as Record<string, unknown>, '__proto__')).toBe(false);
  });

  it('reports redacted: false when no sensitive keys or patterns match', () => {
    const res = redactJsonValue({ ok: true, count: 3, name: 'widget' });
    expect(res.redacted).toBe(false);
    expect(res.value).toEqual({ ok: true, count: 3, name: 'widget' });
  });
});
