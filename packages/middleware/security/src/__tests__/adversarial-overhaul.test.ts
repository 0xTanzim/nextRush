import { SECURITY_AUDIT } from '@nextrush/stage-meta';
import type { SecurityAuditCheck } from '@nextrush/types';
import { describe, expect, it } from 'vitest';
import { composeSecurityAudits } from '../audit.js';
import { security } from '../security.js';

function withAudit(check: SecurityAuditCheck) {
  const fn = () => {};
  Object.defineProperty(fn, SECURITY_AUDIT, { value: check, enumerable: false });
  return fn;
}

describe('Adversarial overhaul — Security preset audit aggregation (AO-14)', () => {
  it('propagates warn and ok SECURITY_AUDIT verdicts from inner layers', () => {
    const warnMw = security({
      csrf: {
        secret: 'a'.repeat(40),
        sessionBinding: 'none',
        originCheck: false,
        cookie: { name: 'csrf-token', secure: false },
      },
    });
    const warnAudit = (warnMw as Partial<Record<typeof SECURITY_AUDIT, SecurityAuditCheck>>)[
      SECURITY_AUDIT
    ];
    expect(typeof warnAudit).toBe('function');
    expect(warnAudit!().level).toBe('warn');

    const okMw = security({
      csrf: {
        secret: 'a'.repeat(40),
        sessionBinding: 'none',
        originCheck: false,
      },
    });
    const okAudit = (okMw as Partial<Record<typeof SECURITY_AUDIT, SecurityAuditCheck>>)[
      SECURITY_AUDIT
    ];
    expect(typeof okAudit).toBe('function');
    expect(okAudit!()).toEqual({ level: 'ok' });
  });

  it('aggregates multiple inner audits with strict throw > warn > ok precedence', () => {
    expect(composeSecurityAudits([null, () => {}])).toBeUndefined();

    const throwWins = composeSecurityAudits([
      withAudit(() => ({ level: 'warn', message: 'first-warn' })),
      withAudit(() => ({ level: 'throw', message: 'fatal' })),
      withAudit(() => ({ level: 'warn', message: 'second-warn' })),
    ]);
    expect(throwWins!()).toEqual({ level: 'throw', message: 'fatal' });

    const firstWarnWins = composeSecurityAudits([
      withAudit(() => ({ level: 'ok' })),
      withAudit(() => ({ level: 'warn', message: 'first-warn' })),
      withAudit(() => ({ level: 'warn', message: 'second-warn' })),
    ]);
    expect(firstWarnWins!()).toEqual({ level: 'warn', message: 'first-warn' });

    const allOk = composeSecurityAudits([
      withAudit(() => ({ level: 'ok' })),
      withAudit(() => ({ level: 'ok' })),
    ]);
    expect(allOk!()).toEqual({ level: 'ok' });
  });
});
