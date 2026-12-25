import { describeThrown, NextRushError } from '@nextrush/errors';
import { readCanonicalAuthPolicy } from '@nextrush/stage-meta';
import type {
  CompiledAppIR,
  GlobalStackStages,
  IrDiagnostic,
  IrPass,
  IrPassContext,
  StageIR,
  TelemetryEnvelopeHooks,
  TelemetryObserver,
} from '@nextrush/types';
import { irSchemaVersionMismatch } from './ir-schema';
import { verifyIR } from './verify-ir';

export { DEFAULT_PLAN_OBSERVERS, telemetryPlanObserver } from './telemetry-plan-observer';

export interface RunIrPassesResult {
  readonly ir: CompiledAppIR;
  readonly stackStages: GlobalStackStages;
  readonly envelopeHooks?: TelemetryEnvelopeHooks;
  readonly diagnostics: readonly IrDiagnostic[];
}

function assertIrSchemaVersion(ir: CompiledAppIR, passName: string): void {
  const mismatch = irSchemaVersionMismatch(ir);
  if (mismatch === undefined) return;
  throw new NextRushError(
    `IR schema version mismatch${passName ? ` after pass "${passName}"` : ''}: expected ${String(mismatch.expected)}, received ${String(mismatch.actual)}`,
    {
      status: 500,
      code: 'NR_IR_SCHEMA_MISMATCH',
      fix: `Ensure CompiledAppIR and every observer preserve irSchemaVersion: ${String(mismatch.expected)}.`,
    }
  );
}

const telemetryPass: IrPass = {
  name: 'telemetry',
  order: 100,
  apply(ir, context) {
    const app = context.app as { readonly _telemetryObserver?: TelemetryObserver };
    const observer = app._telemetryObserver;
    if (observer === undefined || typeof observer.irPass !== 'function') {
      return { ir };
    }
    const res = observer.irPass(ir, observer, context.stackStages);
    return {
      ir: res.ir,
      stackStages: res.stackStages,
      envelopeHooks: res.envelopeHooks,
    };
  },
};

export const PASS_REGISTRY: readonly IrPass[] = [telemetryPass];

function assertUniquePassNames(passes: readonly IrPass[]): void {
  if (passes.length < 2) return;
  const seen = new Set<string>();
  for (const pass of passes) {
    if (seen.has(pass.name)) {
      throw new NextRushError(
        `Duplicate IR pass name "${pass.name}".`,
        {
          status: 500,
          code: 'NR_IR_PASS_FAILED',
          fix: 'Give every registered IR pass a unique name.',
        }
      );
    }
    seen.add(pass.name);
  }
}

function sortPasses<T extends IrPass>(list: T[]): T[] {
  if (list.length < 2) return list;
  return list
    .map((pass, index) => ({ pass, index }))
    .sort((a, b) => a.pass.order - b.pass.order || a.index - b.index)
    .map((entry) => entry.pass);
}

function applyPass<T>(pass: IrPass, run: () => T): T {
  try {
    return run();
  } catch (err: unknown) {
    if (
      err instanceof NextRushError &&
      (err.code === 'NR_IR_SCHEMA_MISMATCH' || err.code === 'NR_IR_INVARIANT_VIOLATION')
    ) {
      throw err;
    }
    const message = err instanceof Error ? err.message : describeThrown(err);
    throw new NextRushError(
      `IR pass "${pass.name}" failed: ${message}`,
      {
        status: 500,
        code: 'NR_IR_PASS_FAILED',
        cause: err,
        fix: `Fix the "${pass.name}" IR pass or remove the invalid middleware/observer configuration.`,
      }
    );
  }
}

function captureBaselineIr(ir: CompiledAppIR): CompiledAppIR {
  const copyStage = (stage: StageIR): StageIR => ({
    kind: stage.kind,
    name: stage.name,
    fn: stage.fn,
    ...(stage.effects !== undefined ? { effects: stage.effects } : {}),
    ...(stage.securityCapabilities !== undefined
      ? { securityCapabilities: stage.securityCapabilities.slice() }
      : {}),
    ...(stage.skipOnBodyless !== undefined ? { skipOnBodyless: stage.skipOnBodyless } : {}),
  });
  return {
    irSchemaVersion: ir.irSchemaVersion,
    hasTelemetry: ir.hasTelemetry,
    isProduction: ir.isProduction,
    strict: ir.strict,
    caseSensitive: ir.caseSensitive,
    routes: ir.routes.map((route) => {
      const auth = readCanonicalAuthPolicy(route.metadata);
      const metadata =
        auth.status === 'valid' ? { authPolicy: auth.value } : undefined;
      return {
        ...route,
        ...(metadata !== undefined ? { metadata } : { metadata: undefined }),
        stages: route.stages.map(copyStage),
        params: route.params.slice(),
        staticSegments: route.staticSegments.slice(),
      };
    }),
    fallbackStages: ir.fallbackStages.map(copyStage),
  };
}

function collectDiagnostics(
  sink: IrDiagnostic[],
  diagnostics: readonly IrDiagnostic[] | undefined
): void {
  if (diagnostics === undefined) return;
  for (const diagnostic of diagnostics) sink.push(diagnostic);
}

export function runIrPasses(
  initialIr: CompiledAppIR,
  passes: readonly IrPass[],
  context: IrPassContext
): RunIrPassesResult {
  assertIrSchemaVersion(initialIr, '');
  assertUniquePassNames(passes);
  if (passes.length > 0) {
    verifyIR(initialIr, { stage: 'pre-pass' });
  }

  const transforms: Extract<IrPass, { readonly phase?: 'transform' }>[] = [];
  const analyses: Extract<IrPass, { readonly phase: 'analyze' }>[] = [];
  for (const pass of passes) {
    if (pass.phase === 'analyze') {
      analyses.push(pass);
    } else {
      transforms.push(pass);
    }
  }
  const orderedTransforms = sortPasses(transforms);
  const orderedAnalyses = sortPasses(analyses);

  let ir = initialIr;
  let stackStages = context.stackStages;
  let envelopeHooks: TelemetryEnvelopeHooks | undefined;
  const diagnostics: IrDiagnostic[] = [];

  for (const pass of orderedTransforms) {
    const prevIr = ir;
    const baseline = captureBaselineIr(prevIr);
    const res = applyPass(pass, () => pass.apply(prevIr, { app: context.app, stackStages }));

    assertIrSchemaVersion(res.ir, pass.name);
    ir = res.ir;
    if (res.stackStages !== undefined) {
      stackStages = res.stackStages;
    }
    if (res.envelopeHooks !== undefined) {
      if (envelopeHooks !== undefined) {
        throw new NextRushError(
          `IR pass "${pass.name}" attempted to overwrite envelopeHooks already provided by an earlier pass.`,
          {
            status: 500,
            code: 'NR_IR_PASS_FAILED',
            fix: 'Ensure at most one IR pass supplies TelemetryEnvelopeHooks.',
          }
        );
      }
      envelopeHooks = res.envelopeHooks;
    }
    collectDiagnostics(diagnostics, res.diagnostics);

    verifyIR(ir, { stage: 'post-transform', prevIr: baseline, passName: pass.name });
  }

  if (orderedAnalyses.length > 0) {
    for (const pass of orderedAnalyses) {
      const res = applyPass(pass, () => pass.apply(ir, { app: context.app, stackStages }));
      collectDiagnostics(diagnostics, res.diagnostics);
    }
  }

  return { ir, stackStages, envelopeHooks, diagnostics };
}
