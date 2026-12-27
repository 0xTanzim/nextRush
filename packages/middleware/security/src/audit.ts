import { SECURITY_AUDIT } from '@nextrush/stage-meta';
import type { SecurityAuditCheck } from '@nextrush/types';

export function composeSecurityAudits(layers: readonly unknown[]): SecurityAuditCheck | undefined {
  const checks: SecurityAuditCheck[] = [];
  for (const layer of layers) {
    if (layer !== null && (typeof layer === 'object' || typeof layer === 'function')) {
      const check = (layer as Partial<Record<typeof SECURITY_AUDIT, SecurityAuditCheck>>)[
        SECURITY_AUDIT
      ];
      if (typeof check === 'function') {
        checks.push(check);
      }
    }
  }

  if (checks.length === 0) return undefined;

  return () => {
    let firstWarn: ReturnType<SecurityAuditCheck> | undefined;
    for (const check of checks) {
      const verdict = check();
      if (verdict.level === 'throw') return verdict;
      if (verdict.level === 'warn' && firstWarn === undefined) {
        firstWarn = verdict;
      }
    }
    return firstWarn ?? { level: 'ok' };
  };
}
