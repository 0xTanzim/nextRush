import { describeThrown, NextRushError } from '@nextrush/errors';
import {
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
import { irSchemaVersionMismatch } from './ir-schema';
import { isStandardSchemaObject, verifyIR } from './verify-ir';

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
      fix: `Ensure CompiledAppIR and every IrPass preserve irSchemaVersion: ${String(mismatch.expected)}.`,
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

function cloneMetadataValue(value: unknown, seen: WeakMap<object, unknown>): unknown {
  if (typeof value !== 'object' || value === null) return value;
  if (isStandardSchemaObject(value)) return value;
  if (seen.has(value)) return seen.get(value);
  if (Array.isArray(value)) {
    const out: unknown[] = new Array(value.length);
    seen.set(value, out);
    for (let i = 0; i < value.length; i++) {
      out[i] = cloneMetadataValue(value[i], seen);
    }
    return out;
  }
  if (value instanceof Map) {
    const out = new Map<unknown, unknown>();
    seen.set(value, out);
    for (const [k, v] of value) {
      out.set(cloneMetadataValue(k, seen), cloneMetadataValue(v, seen));
    }
    return out;
  }
  if (value instanceof Set) {
    const out = new Set<unknown>();
    seen.set(value, out);
    for (const item of value) {
      out.add(cloneMetadataValue(item, seen));
    }
    return out;
  }
  const proto = Object.getPrototypeOf(value) as object | null;
  const out = (proto === null ? Object.create(null) : {}) as Record<string, unknown>;
  seen.set(value, out);
  for (const key of Object.keys(value)) {
    const desc = Object.getOwnPropertyDescriptor(value, key);
    if (desc === undefined) continue;
    if (desc.get !== undefined) {
      if (key === 'authPolicy') {
        out[key] = cloneMetadataValue((value as Record<string, unknown>)[key], seen);
      }
      continue;
    }
    out[key] = cloneMetadataValue(desc.value, seen);
  }
  if (!Object.hasOwn(out, 'authPolicy') && 'authPolicy' in value) {
    out.authPolicy = cloneMetadataValue((value as Record<string, unknown>).authPolicy, seen);
  }
  return out;
}

function freezeMetadataValue(value: unknown, seen: WeakSet<object>): void {
  if (typeof value !== 'object' || value === null) return;
  if (isStandardSchemaObject(value)) return;
  if (seen.has(value)) return;
  seen.add(value);
  if (Array.isArray(value)) {
    for (const item of value) freezeMetadataValue(item, seen);
  } else if (value instanceof Map) {
    for (const [k, v] of value) {
      freezeMetadataValue(k, seen);
      freezeMetadataValue(v, seen);
    }
  } else if (value instanceof Set) {
    for (const item of value) freezeMetadataValue(item, seen);
  } else {
    for (const key of Object.keys(value)) {
      const desc = Object.getOwnPropertyDescriptor(value, key);
      if (desc === undefined || desc.get !== undefined) continue;
      freezeMetadataValue(desc.value, seen);
    }
  }
  Object.freeze(value);
}

function freezeParam(param: ParamDescriptorIR): void {
  if (param.constraint !== undefined) {
    if (param.constraint.kind === 'enum') {
      Object.freeze(param.constraint.values);
    }
    Object.freeze(param.constraint);
  }
  Object.freeze(param);
}

function freezeStageList(stages: readonly StageIR[], seen = new WeakSet<object>()): void {
  for (const stage of stages) {
    if (stage.metadata !== undefined) freezeMetadataValue(stage.metadata, seen);
    Object.freeze(stage);
  }
  Object.freeze(stages);
}

function freezeRoute(route: CompiledRouteIR, seen = new WeakSet<object>()): void {
  freezeStageList(route.stages, seen);
  for (const param of route.params) freezeParam(param);
  if (route.metadata !== undefined) freezeMetadataValue(route.metadata, seen);
  Object.freeze(route.params);
  Object.freeze(route.staticSegments);
  Object.freeze(route);
}

function freezeStructuralIr(ir: CompiledAppIR): void {
  const seen = new WeakSet<object>();
  for (const route of ir.routes) freezeRoute(route, seen);
  Object.freeze(ir.routes);
  freezeStageList(ir.fallbackStages, seen);
  Object.freeze(ir);
}

function safeList<T>(list: readonly T[] | undefined): readonly T[] {
  return list ?? [];
}

function cloneParam(param: ParamDescriptorIR): ParamDescriptorIR {
  if (param.constraint === undefined) return { ...param };
  const constraint =
    param.constraint.kind === 'enum'
      ? { ...param.constraint, values: param.constraint.values.slice() }
      : { ...param.constraint };
  return { ...param, constraint };
}

function cloneStage(stage: StageIR, seen: WeakMap<object, unknown>): StageIR {
  if (stage.metadata === undefined) return { ...stage };
  return {
    ...stage,
    metadata: cloneMetadataValue(stage.metadata, seen) as Readonly<Record<string, unknown>>,
  };
}

function snapshotStructuralIr(ir: CompiledAppIR): CompiledAppIR {
  const seen = new WeakMap<object, unknown>();
  const frozenMeta = new WeakSet<object>();
  const routes = safeList(ir.routes).map((route) => {
    const clonedMeta =
      route.metadata === undefined
        ? undefined
        : (cloneMetadataValue(route.metadata, seen) as CompiledRouteIR['metadata']);
    if (clonedMeta !== undefined) freezeMetadataValue(clonedMeta, frozenMeta);
    const clonedStages = safeList(route.stages).map((stage) => {
      const copy = cloneStage(stage, seen);
      if (copy.metadata !== undefined) freezeMetadataValue(copy.metadata, frozenMeta);
      return copy;
    });
    const clonedParams = safeList(route.params).map(cloneParam);
    const clonedSegments = safeList(route.staticSegments).slice();
    return {
      ...route,
      ...(route.metadata !== undefined ? { metadata: clonedMeta } : {}),
      stages: clonedStages,
      params: clonedParams,
      staticSegments: clonedSegments,
    };
  });
  const fallbackStages = safeList(ir.fallbackStages).map((stage) => {
    const copy = cloneStage(stage, seen);
    if (copy.metadata !== undefined) freezeMetadataValue(copy.metadata, frozenMeta);
    return copy;
  });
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
  if (passes.some((pass) => pass.phase !== 'analyze')) {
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
