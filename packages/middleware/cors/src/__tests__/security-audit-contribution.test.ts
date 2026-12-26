import { describe, expect, it } from 'vitest';
import { NextRushError } from '@nextrush/errors';
import { SECURITY_AUDIT } from '@nextrush/stage-meta';
import type { SecurityAuditCheck } from '@nextrush/types';
import { cors } from '../middleware';

function auditOf(mw: unknown): SecurityAuditCheck {
  const check = (mw as Record<typeof SECURITY_AUDIT, SecurityAuditCheck>)[SECURITY_AUDIT];
  expect(typeof check).toBe('function');
  return check;
}

describe('cors() — security-boundaries boot audit contribution', () => {
  it('fails closed at factory creation time for origin: true + credentials: true', () => {
    let caught: unknown;
    try {
      cors({ origin: true, credentials: true });
    } catch (err) {
      caught = err;
    }
    expect(caught).toBeInstanceOf(NextRushError);
    expect((caught as NextRushError).code).toBe('CORS_INVALID_CONFIG');
  });

  it('reports ok for credentials without reflected origin', () => {
    const mw = cors({ origin: 'https://example.com', credentials: true });
    expect(auditOf(mw)()).toEqual({ level: 'ok' });
  });

  it('reports ok for reflected origin without credentials', () => {
    const mw = cors({ origin: true });
    expect(auditOf(mw)()).toEqual({ level: 'ok' });
  });

  it('reports ok for default options', () => {
    const mw = cors();
    expect(auditOf(mw)()).toEqual({ level: 'ok' });
  });
});
