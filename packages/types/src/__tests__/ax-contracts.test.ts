import { describe, expect, expectTypeOf, it } from 'vitest';
import {
  AX_CAPTURE,
  DOCTOR_PROVIDER,
  INSPECT_PROVIDER,
  MIDDLEWARE_META,
  NEXTRUSH_ERROR_BRAND,
} from '../index';
import type {
  AXFragment,
  AXProvider,
  ApplicationModel,
  BatchRunReport,
  BatchStep,
  BatchStepResult,
  CapabilityAccess,
  CapabilityContract,
  CliEnvelope,
  CliFailureEnvelope,
  CliSuccessEnvelope,
  DiagnosticEvidence,
  DoctorCheck,
  DoctorReport,
  ErrorChainEntry,
  ErrorSeverity,
  KnowledgeState,
  MiddlewareIdentity,
  ModelHashes,
  NextRushDiagnosticError,
  NextRushErrorEnvelope,
  OperatorErrorRecord,
  ReceiptCheckEntry,
  ReceiptStatus,
  ReplayabilityLevel,
  ReproStub,
  RequestTraceReport,
  RouteExplainReport,
  SourceOrigin,
  TraceHop,
  TrustSurface,
  VerificationReceipt,
  WorkspaceProjectModel,
} from '../index';

describe('AX runtime protocol symbols', () => {
  it('uses global Symbol.for registries so identity holds across duplicate package copies', () => {
    expect(NEXTRUSH_ERROR_BRAND).toBe(Symbol.for('nextrush.error.v1'));
    expect(MIDDLEWARE_META).toBe(Symbol.for('nextrush.middleware.meta'));
    expect(INSPECT_PROVIDER).toBe(Symbol.for('nextrush.inspect.provider'));
    expect(DOCTOR_PROVIDER).toBe(Symbol.for('nextrush.doctor.provider'));
    expect(AX_CAPTURE).toBe(Symbol.for('nextrush.ax.capture'));

    const allSymbols = [
      NEXTRUSH_ERROR_BRAND,
      MIDDLEWARE_META,
      INSPECT_PROVIDER,
      DOCTOR_PROVIDER,
      AX_CAPTURE,
    ];
    expect(new Set(allSymbols).size).toBe(5);
  });
});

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

  it('enforces honest replayability levels on production operator error records', () => {
    const repro: ReproStub = {
      method: 'POST',
      path: '/api/v1/orders',
      headerKeys: ['content-type', 'x-request-id'],
      queryKeys: ['dryRun'],
      replayability: 'metadata-only',
    };
    const record: OperatorErrorRecord = {
      schema: 'nextrush.error.v1',
      fingerprint: 'nr-fp-01',
      error: 'DatabaseError',
      code: 'NR_INTERNAL_ERROR',
      message: 'Connection refused',
      status: 500,
      stage: 'handler',
      method: 'POST',
      routePattern: '/api/v1/orders',
      retryable: true,
      reproStub: repro,
    };
    expect(record.reproStub?.replayability).toBe('metadata-only');
    expectTypeOf<ReplayabilityLevel>().toEqualTypeOf<
      'metadata-only' | 'fixture-backed' | 'environment-reproduced'
    >();
  });

  it('keeps four independent model hashes and four epistemic knowledge states', () => {
    expectTypeOf<KnowledgeState>().toEqualTypeOf<
      'declared' | 'observed' | 'inferred' | 'unknown'
    >();
    expectTypeOf<ModelHashes>().toEqualTypeOf<{
      readonly apiHash: string;
      readonly topologyHash: string;
      readonly securityHash: string;
      readonly modelHash: string;
    }>();
    expectTypeOf<ApplicationModel['schema']>().toEqualTypeOf<'nextrush.model.v1'>();
    expectTypeOf<WorkspaceProjectModel['schema']>().toEqualTypeOf<'nextrush.project.v1'>();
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

  it('separates PASS, FAIL, NOT_RUN, and SKIPPED in verification receipts and CLI envelopes', () => {
    expectTypeOf<ReceiptStatus>().toEqualTypeOf<'PASS' | 'FAIL' | 'NOT_RUN' | 'SKIPPED'>();
    expectTypeOf<TrustSurface>().toEqualTypeOf<'dev' | 'ci' | 'ops'>();
    expectTypeOf<CapabilityAccess>().toEqualTypeOf<
      'read-only' | 'in-memory-exec' | 'workspace-write'
    >();

    const checkEntry: ReceiptCheckEntry = {
      id: 'deno-conformance',
      status: 'NOT_RUN',
      reason: 'Deno binary not requested in local quick check',
    };
    const receipt: VerificationReceipt = {
      schema: 'nextrush.receipt.v1',
      ok: true,
      capturedAt: '2026-12-10T00:00:00.000Z',
      overridesUsed: true,
      hashes: {
        apiHash: 'a1',
        topologyHash: 't1',
        securityHash: 's1',
        modelHash: 'm1',
      },
      summary: { pass: 3, fail: 0, notRun: 1, skipped: 0 },
      checks: [checkEntry],
    };
    expect(receipt.overridesUsed).toBe(true);
    expect(receipt.checks[0]?.status).toBe('NOT_RUN');

    const okCli: CliEnvelope<{ readonly count: number }> = {
      schema: 'nextrush.cli.v1',
      ok: true,
      command: 'routes',
      data: { count: 2 },
    };
    expect(okCli.ok).toBe(true);

    type RemainingContracts = [
      AXFragment,
      AXProvider,
      BatchRunReport,
      BatchStep,
      BatchStepResult,
      CapabilityContract,
      CliFailureEnvelope,
      CliSuccessEnvelope,
      MiddlewareIdentity,
      RequestTraceReport,
      RouteExplainReport,
      SourceOrigin,
      TraceHop,
    ];
    expectTypeOf<RemainingContracts>().not.toBeNever();
  });
});
