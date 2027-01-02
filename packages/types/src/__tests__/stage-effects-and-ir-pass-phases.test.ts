import { describe, expect, expectTypeOf, it } from 'vitest';
import type {
  AnalyzeIrPass,
  CompiledApp,
  CompiledAppIR,
  InlineRouteContract,
  IrDiagnostic,
  IrPass,
  IrPassAnalysisResult,
  IrPassContext,
  IrPassResult,
  RouteAuthPolicy,
  RouteMetadata,
  SecurityCapability,
  StageEffectsMask,
  TransformIrPass,
} from '../index';

const emptyIr: CompiledAppIR = {
  irSchemaVersion: 2,
  routes: [],
  fallbackStages: [],
  hasTelemetry: false,
  isProduction: true,
  strict: false,
  caseSensitive: false,
};

const context = {
  app: {},
  stackStages: { guardPreStages: [], rootPreStages: [], postStages: [], fallbackStages: [] },
} satisfies IrPassContext;

describe('StageEffectsMask and SecurityCapability types', () => {
  it('defines the numeric mask alias and closed security capability union', () => {
    expectTypeOf<StageEffectsMask>().toEqualTypeOf<number>();
    expectTypeOf<SecurityCapability>().toEqualTypeOf<
      'cors' | 'csrf' | 'authn' | 'authz' | 'webhook-hmac' | 'rate-limit' | 'body-limit'
    >();
  });
});

describe('RouteAuthPolicy', () => {
  it('admits only the five published policy values on metadata and inline contracts', () => {
    expectTypeOf<RouteAuthPolicy>().toEqualTypeOf<
      'public' | 'optional' | 'authenticated' | 'authorized' | 'webhook-hmac'
    >();

    const metadata: RouteMetadata = { authPolicy: 'authorized' };
    expect(metadata.authPolicy).toBe('authorized');
    const contract: InlineRouteContract = { authPolicy: 'webhook-hmac' };
    expect(contract.authPolicy).toBe('webhook-hmac');
    const omitted: RouteMetadata = {};
    expect(omitted.authPolicy).toBeUndefined();

    // @ts-expect-error authPolicy is a closed union of four policies
    const badPolicy: RouteMetadata = { authPolicy: 'private' };
    expect(badPolicy.authPolicy).toBe('private');
  });
});

describe('IrDiagnostic', () => {
  it('carries a code, a closed severity and an optional route, stage and fix', () => {
    const diagnostic: IrDiagnostic = {
      code: 'NR_IR_ROUTE_SHADOWED',
      severity: 'warning',
      message: 'Route "/users/:id" shadows "/users/me".',
      route: 'GET /users/:id',
      stage: 'guard',
      fix: 'Register the static route before the parameterised one.',
    };
    expect(diagnostic.severity).toBe('warning');
    expect(diagnostic.fix).toContain('static route');

    const minimal: IrDiagnostic = { code: 'NR_IR_OK', severity: 'info', message: 'ok' };
    expect(minimal.route).toBeUndefined();
    expect(minimal.stage).toBeUndefined();
    expect(minimal.fix).toBeUndefined();

    expectTypeOf<IrDiagnostic['severity']>().toEqualTypeOf<'error' | 'warning' | 'info'>();
    expectTypeOf<IrDiagnostic['code']>().toEqualTypeOf<string>();

    // @ts-expect-error severity is a closed union
    const badSeverity: IrDiagnostic = { code: 'c', severity: 'fatal', message: 'm' };
    expect(badSeverity.severity).toBe('fatal');
    // @ts-expect-error code is required
    const missingCode: IrDiagnostic = { severity: 'error', message: 'm' };
    expect(missingCode.code).toBeUndefined();
  });
});

describe('IrPass analysis and transform results', () => {
  it('lets an analyze pass return diagnostics alone without a replacement IR', () => {
    const seen: string[] = [];
    const analyzePass: AnalyzeIrPass = {
      name: 'analyze-routes',
      order: 5,
      phase: 'analyze',
      apply(ir) {
        seen.push(`analyze:${String(ir.routes.length)}`);
        const result: IrPassAnalysisResult = {
          diagnostics: [
            { code: 'NR_IR_NO_ROUTES', severity: 'warning', message: 'No routes registered.' },
          ],
        };
        return result;
      },
    };

    const analyzeResult = analyzePass.apply(emptyIr, context);
    expect(analyzeResult.diagnostics?.[0]?.code).toBe('NR_IR_NO_ROUTES');
    expect('ir' in analyzeResult).toBe(false);

    // @ts-expect-error an analyze result carries no replacement IR
    const withIr: IrPassAnalysisResult = { ir: emptyIr };
    expect(withIr.diagnostics).toBeUndefined();
    expect(seen).toEqual(['analyze:0']);
  });

  it('returns the IR plus optional diagnostics for a transform pass', () => {
    const seen: string[] = [];
    const transformPass: TransformIrPass = {
      name: 'transform-telemetry',
      order: 6,
      phase: 'transform',
      apply(ir) {
        seen.push('transform');
        return { ir, diagnostics: [] };
      },
    };

    const transformResult: IrPassResult = transformPass.apply(emptyIr, context);
    expect(transformResult.ir).toBe(emptyIr);
    expect(transformResult.diagnostics).toEqual([]);
    expect(transformResult.stackStages).toBeUndefined();
    expect(transformResult.envelopeHooks).toBeUndefined();
    expect(seen).toEqual(['transform']);
  });

  it('keeps transform and analyze passes discriminated under IrPass', () => {
    const pass: TransformIrPass = { name: 'telemetry', order: 100, apply: (ir) => ({ ir }) };
    const result: IrPassResult = pass.apply(emptyIr, context);
    expect(result.ir.irSchemaVersion).toBe(2);
    expect(result.diagnostics).toBeUndefined();
    expect(pass.phase).toBeUndefined();

    expectTypeOf<IrPassResult['ir']>().toEqualTypeOf<CompiledAppIR>();
    expectTypeOf<IrPassResult['diagnostics']>().toEqualTypeOf<
      readonly IrDiagnostic[] | undefined
    >();
    expectTypeOf<IrPass>().toEqualTypeOf<TransformIrPass | AnalyzeIrPass>();

    const analyzed: IrPass = {
      name: 'analyze',
      order: 1,
      phase: 'analyze',
      apply: () => ({ diagnostics: [] }),
    };
    const passes: readonly IrPass[] = [pass, analyzed];
    expect(passes).toHaveLength(2);

    // @ts-expect-error a transform pass must return the compiled IR
    const missingIrPass: TransformIrPass = { name: 'no-ir', order: 1, apply: () => ({ diagnostics: [] }) };
    expect(missingIrPass.name).toBe('no-ir');
    // @ts-expect-error an analyze pass must declare phase: 'analyze'
    const analyzeWithoutPhase: AnalyzeIrPass = {
      name: 'no-phase',
      order: 1,
      apply: () => ({ diagnostics: [] }),
    };
    expect(analyzeWithoutPhase.name).toBe('no-phase');
  });
});

describe('IR schema version and compiled-app diagnostics', () => {
  it('types CompiledAppIR irSchemaVersion as literal 2 and diagnostics as an optional read-only list', () => {
    expectTypeOf<CompiledAppIR['irSchemaVersion']>().toEqualTypeOf<2>();
    expectTypeOf<CompiledApp['diagnostics']>().toEqualTypeOf<
      readonly IrDiagnostic[] | undefined
    >();
    const withDiagnostics: Pick<CompiledApp, 'diagnostics'> = {
      diagnostics: [{ code: 'NR_IR_NOTE', severity: 'info', message: 'compiled' }],
    };
    expect(withDiagnostics.diagnostics?.[0]?.code).toBe('NR_IR_NOTE');
    const withoutDiagnostics: Pick<CompiledApp, 'diagnostics'> = {};
    expect(withoutDiagnostics.diagnostics).toBeUndefined();
  });
});
