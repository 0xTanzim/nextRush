import type { CompiledApp } from '@nextrush/types';
import {
  compileApp,
  type CompilableApplication,
  type CompileAppOptions,
} from './compile-app';
import { registerCompilerPlugin } from './compiler-registry';
import { expandInlineContractEntries } from './inline-contract';
import { runPlanObservers } from './plan-builder';
import {
  createTelemetryEnvelope,
  finalizeTelemetryCarrier,
  readTelemetryCarrier,
} from './telemetry-envelope';
import { DEFAULT_PLAN_OBSERVERS } from './telemetry-plan-observer';

let compilerRegistered = false;

export function registerCompiler(): void {
  if (compilerRegistered) return;
  compilerRegistered = true;
  registerCompilerPlugin({
    runPlanObservers,
    defaultPlanObservers: DEFAULT_PLAN_OBSERVERS,
    createTelemetryEnvelope,
    readTelemetryCarrier,
    finalizeTelemetryCarrier,
    expandInlineContractEntries,
  });
}

// Register immediately when @nextrush/core/compiler is evaluated directly in ESM;
// bundled callers under sideEffects:false should call registerCompiler() or compileWithPlanBuilder().
registerCompiler();

export function compileWithPlanBuilder(
  app: CompilableApplication,
  options?: CompileAppOptions
): CompiledApp {
  registerCompiler();
  return compileApp(app, options);
}

export {
  createPlanBuilder,
  extractClosedRouteMeta,
  failIrInv,
  readOwnProp,
  readSafeMeta,
  runPlanObservers,
  type ClosedRouteMeta,
  type ClosedRouteMetaSchemas,
  type PlanBuilder,
  type PlanBuilderOptions,
  type PlanObserver,
  type PlanObserverContext,
  type SealedPlan,
  type StageTarget,
  type StageWrapperFn,
  type WrapHandlerOptions,
} from './plan-builder';
export {
  DEFAULT_PLAN_OBSERVERS,
  telemetryPlanObserver,
} from './telemetry-plan-observer';
export {
  assertIrSchema,
  irSchemaVersionMismatch,
  type IrSchemaVersionMismatch,
} from './ir-schema';
export {
  createTelemetryEnvelope,
  finalizeTelemetryCarrier,
  readTelemetryCarrier,
  resetPartialObserverWarning,
} from './telemetry-envelope';
export {
  expandInlineContractEntries,
  isInlineRouteContract,
} from './inline-contract';
export { verifyCompiledAppFast } from './ir-verify-fast';
