import { describeThrown, NextRushError } from '@nextrush/errors';
import {
  CURRENT_IR_SCHEMA_VERSION,
  type CompiledAppIR,
  type CompiledRouteIR,
  type GlobalStackStages,
  type IrDiagnostic,
  type IrPass,
  type IrPassContext,
  type ParamDescriptorIR,
  type StageIR,
  type TelemetryEnvelopeHooks,
  type TelemetryObserver,
} from '@nextrush/types';
import { verifyIR } from './verify-ir';

export interface RunIrPassesResult {
  readonly ir: CompiledAppIR;
  readonly stackStages: GlobalStackStages;
  readonly envelopeHooks?: TelemetryEnvelopeHooks;
  readonly diagnostics: readonly IrDiagnostic[];
}

function assertIrSchemaVersion(ir: CompiledAppIR, passName: string): void {
  if ((ir as { irSchemaVersion?: unknown }).irSchemaVersion !== CURRENT_IR_SCHEMA_VERSION) {
    throw new NextRushError(
      `IR schema version mismatch${passName ? ` after pass "${passName}"` : ''}: expected 1, received ${String((ir as { irSchemaVersion?: unknown }).irSchemaVersion)}`,
      {
        status: 500,
        code: 'NR_IR_SCHEMA_MISMATCH',
        fix: 'Ensure CompiledAppIR and every IrPass preserve irSchemaVersion: 1.',
      }
    );
  }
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

function freezeParam(param: ParamDescriptorIR): void {
  if (param.constraint !== undefined) Object.freeze(param.constraint);
  Object.freeze(param);
}

function freezeStageList(stages: readonly StageIR[]): void {
  for (const stage of stages) Object.freeze(stage);
  Object.freeze(stages);
}

function freezeRoute(route: CompiledRouteIR): void {
  freezeStageList(route.stages);
  for (const param of route.params) freezeParam(param);
  Object.freeze(route.params);
  Object.freeze(route.staticSegments);
  Object.freeze(route);
}

// Stage fns, handlers, route metadata, origins and StandardSchemaV1 objects stay mutable:
// user closures and validators own their internal caches.
function freezeStructuralIr(ir: CompiledAppIR): void {
  for (const route of ir.routes) freezeRoute(route);
  Object.freeze(ir.routes);
  freezeStageList(ir.fallbackStages);
  Object.freeze(ir);
}

function safeList<T>(list: readonly T[] | undefined): readonly T[] {
  return list ?? [];
}

function snapshotStructuralIr(ir: CompiledAppIR): CompiledAppIR {
  const routes = safeList(ir.routes).map((route) => ({
    ...route,
    stages: safeList(route.stages).map((stage) => ({ ...stage })),
  }));
  const fallbackStages = safeList(ir.fallbackStages).map((stage) => ({ ...stage }));
  const snapshot = { ...ir, routes, fallbackStages };
  freezeStructuralIr(snapshot);
  return snapshot;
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
    const prevSnapshot = snapshotStructuralIr(prevIr);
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

    verifyIR(ir, { stage: 'post-transform', prevIr: prevSnapshot, passName: pass.name });
  }

  if (orderedAnalyses.length > 0) {
    freezeStructuralIr(ir);
    for (const pass of orderedAnalyses) {
      const frozen = ir;
      const res = applyPass(pass, () => pass.apply(frozen, { app: context.app, stackStages }));
      collectDiagnostics(diagnostics, res.diagnostics);
    }
  }

  return { ir, stackStages, envelopeHooks, diagnostics };
}
