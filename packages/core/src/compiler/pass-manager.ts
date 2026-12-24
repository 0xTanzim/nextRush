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
import { freezeStandardSchemaWrapper, isStandardSchema } from '@nextrush/shared/schema';
import { readDescriptorChain } from '@nextrush/shared/metadata';
import { irSchemaVersionMismatch } from './ir-schema';
import { verifyIR } from './verify-ir';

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

const THROW_FROZEN = (): never => {
  throw new NextRushError('Cannot mutate frozen IR metadata.', {
    status: 500,
    code: 'NR_IR_FROZEN_MUTATION',
    fix: 'Clone IR metadata before mutating it inside a pass; never mutate a frozen IR snapshot.',
  });
};

const DATE_MUTATORS = [
  'setTime',
  'setMilliseconds',
  'setUTCMilliseconds',
  'setSeconds',
  'setUTCSeconds',
  'setMinutes',
  'setUTCMinutes',
  'setHours',
  'setUTCHours',
  'setDate',
  'setUTCDate',
  'setMonth',
  'setUTCMonth',
  'setFullYear',
  'setUTCFullYear',
  'setYear',
] as const;

function sealCollectionMutators(target: object, keys: readonly string[]): void {
  for (const key of keys) {
    Object.defineProperty(target, key, {
      value: THROW_FROZEN,
      writable: false,
      enumerable: false,
      configurable: false,
    });
  }
}

function failSnapshotInvariant(detail: string, cause?: unknown): never {
  const suffix = cause !== undefined ? ` (${describeThrown(cause)})` : '';
  throw new NextRushError(`IR-INV-11: ${detail}${suffix}`, {
    status: 500,
    code: 'NR_IR_INVARIANT_VIOLATION',
    cause,
    details: { invariant: 'IR-INV-11' },
    fix: 'Use plain, acyclic, non-hostile values in IR metadata.',
  });
}

function cloneMetadataValue(
  value: unknown,
  seen: WeakMap<object, unknown>,
  isRoot?: boolean,
): unknown {
  if (typeof value !== 'object' || value === null) return value;
  if (seen.has(value)) return seen.get(value);
  if (!isRoot) {
    const frozen = freezeStandardSchemaWrapper(value);
    if (frozen !== undefined) {
      seen.set(value, frozen);
      return frozen;
    }
  }
  if (ArrayBuffer.isView(value) || value instanceof ArrayBuffer) {
    failSnapshotInvariant('TypedArray or ArrayBuffer is not allowed in IR metadata.');
  }
  if (value instanceof Date) {
    const out = new Date(Date.prototype.getTime.call(value));
    seen.set(value, out);
    return out;
  }
  if (value instanceof RegExp) {
    const out = new RegExp(value.source, value.flags);
    seen.set(value, out);
    return out;
  }
  if (Array.isArray(value)) {
    const out: unknown[] = new Array(value.length);
    seen.set(value, out);
    for (let i = 0; i < value.length; i++) out[i] = cloneMetadataValue(value[i], seen);
    return out;
  }
  if (value instanceof Map) {
    const out = new Map<unknown, unknown>();
    seen.set(value, out);
    for (const [k, v] of Map.prototype.entries.call(value)) {
      out.set(cloneMetadataValue(k, seen), cloneMetadataValue(v, seen));
    }
    return out;
  }
  if (value instanceof Set) {
    const out = new Set<unknown>();
    seen.set(value, out);
    for (const item of Set.prototype.values.call(value)) {
      out.add(cloneMetadataValue(item, seen));
    }
    return out;
  }
  const proto = Object.getPrototypeOf(value) as object | null;
  const out = (proto === null ? Object.create(null) : {}) as Record<PropertyKey, unknown>;
  seen.set(value, out);
  for (const key of Reflect.ownKeys(value)) {
    const desc = Object.getOwnPropertyDescriptor(value, key);
    if (desc === undefined || (typeof key === 'string' && !desc.enumerable)) continue;
    let clonedVal: unknown;
    if (desc.get !== undefined) {
      if (key !== 'authPolicy') continue;
      clonedVal = cloneMetadataValue((value as Record<string, unknown>)[key], seen);
    } else {
      clonedVal = cloneMetadataValue(desc.value, seen);
    }
    Object.defineProperty(out, key, {
      value: clonedVal,
      enumerable: true,
      writable: true,
      configurable: true,
    });
  }
  if (!Object.hasOwn(out, 'authPolicy')) {
    const inherited = readDescriptorChain(value, 'authPolicy');
    if (inherited.status === 'depth-exceeded' || inherited.status === 'error') {
      failSnapshotInvariant('Hostile or overly deep authPolicy prototype chain in IR metadata.');
    }
    if (inherited.status === 'found') {
      const policyVal: unknown =
        inherited.descriptor.get !== undefined
          ? inherited.descriptor.get.call(value)
          : inherited.descriptor.value;
      Object.defineProperty(out, 'authPolicy', {
        value: cloneMetadataValue(policyVal, seen),
        enumerable: true,
        writable: true,
        configurable: true,
      });
    }
  }
  return out;
}

function freezeMetadataValue(value: unknown, seen: WeakSet<object>, isRoot?: boolean): void {
  if (typeof value !== 'object' || value === null) return;
  if (!isRoot && isStandardSchema(value)) return;
  if (seen.has(value)) return;
  seen.add(value);
  if (ArrayBuffer.isView(value) || value instanceof ArrayBuffer) {
    failSnapshotInvariant('TypedArray or ArrayBuffer cannot be frozen in IR metadata.');
  }
  if (value instanceof Date) {
    sealCollectionMutators(value, DATE_MUTATORS);
  } else if (Array.isArray(value)) {
    for (const item of value) freezeMetadataValue(item, seen);
  } else if (value instanceof Map) {
    for (const [k, v] of Map.prototype.entries.call(value)) {
      freezeMetadataValue(k, seen);
      freezeMetadataValue(v, seen);
    }
    sealCollectionMutators(value, ['set', 'delete', 'clear']);
  } else if (value instanceof Set) {
    for (const item of Set.prototype.values.call(value)) freezeMetadataValue(item, seen);
    sealCollectionMutators(value, ['add', 'delete', 'clear']);
  } else {
    for (const key of Reflect.ownKeys(value)) {
      const desc = Object.getOwnPropertyDescriptor(value, key);
      if (desc === undefined || desc.get !== undefined || (typeof key === 'string' && !desc.enumerable)) continue;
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
    if (stage.metadata !== undefined) freezeMetadataValue(stage.metadata, seen, true);
    if (stage.securityCapabilities !== undefined) Object.freeze(stage.securityCapabilities);
    Object.freeze(stage);
  }
  Object.freeze(stages);
}

function freezeRoute(route: CompiledRouteIR, seen = new WeakSet<object>()): void {
  freezeStageList(route.stages, seen);
  for (const param of route.params) freezeParam(param);
  if (route.metadata !== undefined) freezeMetadataValue(route.metadata, seen, true);
  if (route.acceptQuery !== undefined) Object.freeze(route.acceptQuery);
  if (route.origin !== undefined) freezeMetadataValue(route.origin, seen, true);
  Object.freeze(route.params);
  Object.freeze(route.staticSegments);
  Object.freeze(route);
}

function freezeStructuralIr(ir: CompiledAppIR): void {
  try {
    const seen = new WeakSet<object>();
    for (const route of ir.routes) freezeRoute(route, seen);
    Object.freeze(ir.routes);
    freezeStageList(ir.fallbackStages, seen);
    Object.freeze(ir);
  } catch (err: unknown) {
    if (err instanceof NextRushError && err.code === 'NR_IR_INVARIANT_VIOLATION') throw err;
    failSnapshotInvariant('Failed to freeze structural IR snapshot.', err);
  }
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
  const securityCapabilities =
    stage.securityCapabilities === undefined ? undefined : stage.securityCapabilities.slice();
  if (stage.metadata === undefined) {
    return securityCapabilities === undefined ? { ...stage } : { ...stage, securityCapabilities };
  }
  return {
    ...stage,
    ...(securityCapabilities !== undefined ? { securityCapabilities } : {}),
    metadata: cloneMetadataValue(stage.metadata, seen, true) as Readonly<Record<string, unknown>>,
  };
}

export function snapshotStructuralIr(ir: CompiledAppIR): CompiledAppIR {
  try {
    const seen = new WeakMap<object, unknown>();
    const frozenMeta = new WeakSet<object>();
    const routes = safeList(ir.routes).map((route) => {
      const clonedMeta =
        route.metadata === undefined
          ? undefined
          : (cloneMetadataValue(route.metadata, seen, true) as CompiledRouteIR['metadata']);
      if (clonedMeta !== undefined) freezeMetadataValue(clonedMeta, frozenMeta, true);
      const clonedStages = safeList(route.stages).map((stage) => {
        const copy = cloneStage(stage, seen);
        if (copy.metadata !== undefined) freezeMetadataValue(copy.metadata, frozenMeta, true);
        return copy;
      });
      const clonedParams = safeList(route.params).map(cloneParam);
      const clonedSegments = safeList(route.staticSegments).slice();
      const clonedAcceptQuery =
        route.acceptQuery === undefined ? undefined : route.acceptQuery.slice();
      const clonedOrigin =
        route.origin === undefined
          ? undefined
          : (cloneMetadataValue(route.origin, seen, true) as CompiledRouteIR['origin']);
      return {
        ...route,
        ...(route.metadata !== undefined ? { metadata: clonedMeta } : {}),
        ...(clonedAcceptQuery !== undefined ? { acceptQuery: clonedAcceptQuery } : {}),
        ...(clonedOrigin !== undefined ? { origin: clonedOrigin } : {}),
        stages: clonedStages,
        params: clonedParams,
        staticSegments: clonedSegments,
      };
    });
    const fallbackStages = safeList(ir.fallbackStages).map((stage) => {
      const copy = cloneStage(stage, seen);
      if (copy.metadata !== undefined) freezeMetadataValue(copy.metadata, frozenMeta, true);
      return copy;
    });
    const snapshot = { ...ir, routes, fallbackStages };
    freezeStructuralIr(snapshot);
    return snapshot;
  } catch (err: unknown) {
    if (err instanceof NextRushError && err.code === 'NR_IR_INVARIANT_VIOLATION') throw err;
    failSnapshotInvariant('Failed to snapshot structural IR metadata.', err);
  }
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
    const frozen = snapshotStructuralIr(ir);
    for (const pass of orderedAnalyses) {
      const res = applyPass(pass, () => pass.apply(frozen, { app: context.app, stackStages }));
      collectDiagnostics(diagnostics, res.diagnostics);
    }
  }

  return { ir, stackStages, envelopeHooks, diagnostics };
}
