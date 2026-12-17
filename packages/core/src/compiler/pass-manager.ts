import { describeThrown, NextRushError } from '@nextrush/errors';
import {
  CURRENT_IR_SCHEMA_VERSION,
  type CompiledAppIR,
  type GlobalStackStages,
  type IrPass,
  type IrPassContext,
  type TelemetryEnvelopeHooks,
  type TelemetryObserver,
} from '@nextrush/types';

export interface RunIrPassesResult {
  readonly ir: CompiledAppIR;
  readonly stackStages: GlobalStackStages;
  readonly envelopeHooks?: TelemetryEnvelopeHooks;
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

export function runIrPasses(
  initialIr: CompiledAppIR,
  passes: readonly IrPass[],
  context: IrPassContext
): RunIrPassesResult {
  assertIrSchemaVersion(initialIr, '');

  const ordered = passes
    .map((pass, index) => ({ pass, index }))
    .sort((a, b) => a.pass.order - b.pass.order || a.index - b.index);

  let ir = initialIr;
  let stackStages = context.stackStages;
  let envelopeHooks: TelemetryEnvelopeHooks | undefined;

  for (const { pass } of ordered) {
    let res;
    try {
      res = pass.apply(ir, { app: context.app, stackStages });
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
  }

  return { ir, stackStages, envelopeHooks };
}
