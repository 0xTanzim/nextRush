import { describe, expect, it } from 'vitest';
import { SECURITY_AUDIT } from '@nextrush/stage-meta';
import type { SecurityAuditCheck } from '@nextrush/types';
import { errorHandler } from '../middleware';

function auditOf(mw: unknown): SecurityAuditCheck {
  const check = (mw as Record<typeof SECURITY_AUDIT, SecurityAuditCheck>)[SECURITY_AUDIT];
  expect(typeof check).toBe('function');
  return check;
}

describe('errorHandler() — security-boundaries boot audit contribution', () => {
  it('reports a warn-level verdict for includeStack: true with isProduction never wired', () => {
    const mw = errorHandler({ includeStack: true });
    const verdict = auditOf(mw)();

    expect(verdict.level).toBe('warn');
    expect(verdict).toMatchObject({ message: expect.stringContaining('includeStack') });
  });

  it('reports ok when includeStack: true is paired with an explicit isProduction', () => {
    const mw = errorHandler({ includeStack: true, isProduction: true });
    expect(auditOf(mw)()).toEqual({ level: 'ok' });
  });

  it('reports ok for the default options (includeStack: false)', () => {
    const mw = errorHandler();
    expect(auditOf(mw)()).toEqual({ level: 'ok' });
  });
});
