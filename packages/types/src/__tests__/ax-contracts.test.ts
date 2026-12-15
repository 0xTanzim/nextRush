import { describe, expect, expectTypeOf, it } from 'vitest';
import { NEXTRUSH_ERROR_BRAND } from '../index';
import type {
  DiagnosticEvidence,
  DoctorCheck,
  DoctorReport,
  ErrorChainEntry,
  ErrorSeverity,
  NextRushDiagnosticError,
  NextRushErrorEnvelope,
} from '../index';

describe('AX wire contracts and epistemic invariants', () => {
  it('enforces versioned schema tags and brand-matched diagnostic errors', () => {
    const envelope: NextRushErrorEnvelope = {
      schema: 'nextrush.error.v1',
      error: 'RouterError',
      code: 'NR_ROUTER_INVALID_PATH',
      message: 'Route path must be a string.',
      status: 500,
      fix: 'Pass a non-empty string path starting with "/".',
      severity: 'error',
      retryable: false,
      causeChain: [{ message: 'root', relation: 'root' }],
    };
    expect(envelope.schema).toBe('nextrush.error.v1');
    expectTypeOf<ErrorSeverity>().toEqualTypeOf<'fatal' | 'error' | 'warn' | 'info'>();
    expectTypeOf<ErrorChainEntry['relation']>().toEqualTypeOf<
      'root' | 'cause' | 'suppressed' | 'aggregate'
    >();
    expectTypeOf<NextRushDiagnosticError[typeof NEXTRUSH_ERROR_BRAND]>().toEqualTypeOf<true>();
  });

  it('remains compatible with @nextrush/telemetry DoctorReport while supporting evidence metadata', () => {
    const telemetryCompatibleReport: DoctorReport = {
      schema: 'nextrush.doctor.v1',
      status: 'healthy',
      service: 'orders-api',
      environment: 'production',
      runtime: 'long-lived',
      checks: [
        {
          id: 'NR_TEL_CLOCK_CLAMPED',
          code: 'CLOCK_CLAMPED',
          severity: 'info',
          target: 'performance.now',
          message: 'Clock clamped',
          fix: 'Informational only',
          retryable: false,
        },
      ],
    };
    expect(telemetryCompatibleReport.checks[0]?.code).toBe('CLOCK_CLAMPED');
    expectTypeOf<DoctorCheck['evidence']>().toEqualTypeOf<
      readonly DiagnosticEvidence[] | undefined
    >();
  });

});
