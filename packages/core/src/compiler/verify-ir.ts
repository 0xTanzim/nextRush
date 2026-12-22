import { NextRushError } from '@nextrush/errors';
import {
  isValidExecutionTier,
  isValidRouteCapsMask,
  isValidStageEffectsMask,
  isValidStageKind,
} from '@nextrush/shared/executor';
import {
  DYNAMIC_OVERFLOW_ROUTE_ID,
  EFFECTS_FORBIDDEN_AFTER_HANDLER,
  RouteCaps,
  StageEffects,
  StageKind,
  UNMATCHED_ROUTE_ID,
  type CompiledAppIR,
  type CompiledRouteIR,
  type RouteAuthPolicy,
  type StageIR,
} from '@nextrush/types';
import { guardOwnsRoute, type GlobalStackModel } from './dispatch-plan';
import { irSchemaVersionMismatch } from './ir-schema';
import { resolveRoutePreStages } from './pipeline-segments';

export interface VerifyIRContext {
  readonly stage?: 'pre-pass' | 'post-transform' | 'final';
  readonly syncDispatchSafe?: boolean;
  readonly hasGlobalFallback?: boolean;
  readonly stackModel?: GlobalStackModel;
  readonly prevIr?: CompiledAppIR;
  readonly passName?: string;
}

function isPolicyPreserved(prev: RouteAuthPolicy, next: RouteAuthPolicy | undefined): boolean {
  if (next === undefined) return false;
  if (prev === next || prev === 'public') return true;
  return prev === 'authenticated' && next === 'authorized';
}

function failInvariant(id: string, detail: string, fix: string, passName?: string): never {
  throw new NextRushError(`${id}: ${detail}`, {
    status: 500,
    code: 'NR_IR_INVARIANT_VIOLATION',
    details: passName === undefined ? { invariant: id } : { invariant: id, passName },
    fix,
  });
}

const STAGE_KIND_LABELS = ['ONION', 'BEFORE', 'GUARD', 'BODY', 'VALIDATE', 'HANDLER', 'AFTER', 'FILTER'] as const;

function stageKindLabel(kind: (typeof StageKind)[keyof typeof StageKind]): string {
  return STAGE_KIND_LABELS[kind];
}

function isMutatingMethod(method: string): boolean {
  return method === 'POST' || method === 'PUT' || method === 'PATCH' || method === 'DELETE';
}

interface VerifyStageListOptions {
  readonly kind: 'route' | 'fallback';
  readonly label: string;
  readonly seenStages: Set<object>;
  readonly passName?: string;
}

function verifyStageList(stages: readonly StageIR[], options: VerifyStageListOptions): boolean {
  const { kind, label, seenStages, passName } = options;
  let handlerCount = 0;
  let seenHandler = false;
  let hasOnion = false;
  seenStages.clear();
  for (const stage of stages) {
    if (seenStages.has(stage)) {
      failInvariant('IR-INV-01', `${label} contains duplicate StageIR references.`, 'Emit distinct StageIR objects per pipeline position.', passName);
    }
    seenStages.add(stage);
    if (!isValidStageKind(stage.kind)) {
      failInvariant('IR-INV-01', `${label} contains invalid StageKind ${String(stage.kind)}.`, 'Use an integer StageKind value in [0, 7] (StageKind.ONION..StageKind.FILTER).', passName);
    }
    if (stage.effects !== undefined && !isValidStageEffectsMask(stage.effects)) {
      failInvariant('IR-INV-08', `${label} contains invalid StageEffects mask ${String(stage.effects)}.`, 'Use a valid StageEffects bitmask within 0xff.', passName);
    }
    if (kind === 'fallback') {
      if (stage.kind === StageKind.HANDLER) {
        failInvariant('IR-INV-01', `${label} must not contain a HANDLER stage.`, 'Keep fallbackStages limited to middleware stages without HANDLER.', passName);
      }
      if (stage.kind === StageKind.FILTER) {
        failInvariant('IR-INV-01', `${label} must not contain a FILTER stage.`, 'Remove FILTER stages from fallbackStages.', passName);
      }
      continue;
    }
    if (seenHandler && (stage.effects ?? 0) & EFFECTS_FORBIDDEN_AFTER_HANDLER) {
      failInvariant('IR-INV-08', `${label} moves a security or input effect behind HANDLER.`, 'Keep authentication, authorization, request-security, rate-limit, identity, validation, and body-reading stages before HANDLER.', passName);
    }
    if (stage.kind === StageKind.HANDLER) {
      handlerCount++;
      seenHandler = true;
    } else if (stage.kind === StageKind.FILTER) {
      if (!seenHandler) failInvariant('IR-INV-01', `${label} has a ${stageKindLabel(stage.kind)} stage before HANDLER.`, 'Place FILTER stages after HANDLER.', passName);
    } else if (stage.kind !== StageKind.AFTER) {
      if (seenHandler) failInvariant('IR-INV-01', `${label} has a ${stageKindLabel(stage.kind)} stage after HANDLER.`, 'Place ONION, BEFORE, GUARD, BODY, and VALIDATE stages before HANDLER.', passName);
    }
    if (stage.kind === StageKind.ONION) {
      hasOnion = true;
    }
  }
  if (kind === 'route' && handlerCount !== 1) {
    failInvariant('IR-INV-01', `${label} must have exactly 1 HANDLER stage (found ${String(handlerCount)}).`, 'Ensure every CompiledRouteIR includes exactly one StageKind.HANDLER stage.', passName);
  }
  return hasOnion;
}

function verifyRouteInvariants(route: CompiledRouteIR, seenStages: Set<object>, passName?: string): void {
  const label = `Route ${route.method} ${route.pattern}`;
  const hasOnion = verifyStageList(route.stages, { kind: 'route', label, seenStages, passName });

  if (!isValidRouteCapsMask(route.caps)) {
    failInvariant('IR-INV-03', `${label} has invalid RouteCaps mask ${String(route.caps)}.`, 'Use a valid RouteCaps bitmask within 0x07.', passName);
  }
  if (!isValidExecutionTier(route.executionTier)) {
    failInvariant('IR-INV-03', `${label} has invalid executionTier "${String(route.executionTier)}".`, 'Use one of "route-first-lean", "tier1-direct", or "tier1-onion".', passName);
  }

  const segLen = route.staticSegments.length;
  for (const param of route.params) {
    if (
      param.segmentIndex < 0 ||
      param.segmentIndex >= segLen ||
      (!route.isWildcard && route.staticSegments[param.segmentIndex] !== null)
    ) {
      failInvariant('IR-INV-02', `${label} param "${param.name}" segmentIndex ${String(param.segmentIndex)} does not align with staticSegments.`, 'Recompile route params and staticSegments from the router pattern.', passName);
    }
  }

  const hasOnionCap = (route.caps & RouteCaps.HAS_ONION_WRAPPER) !== 0;
  if (hasOnionCap && route.executionTier !== 'tier1-onion') {
    failInvariant('IR-INV-03', `${label} has HAS_ONION_WRAPPER cap with executionTier "${route.executionTier}".`, 'Set executionTier to "tier1-onion" when HAS_ONION_WRAPPER is present.', passName);
  }
  if (route.executionTier === 'route-first-lean' && (hasOnionCap || hasOnion)) {
    failInvariant('IR-INV-03', `${label} uses "route-first-lean" despite onion stages.`, 'Promote executionTier to "tier1-onion" when onion stages are present.', passName);
  }

  const isAny = (route as { readonly isAnyMethod?: boolean }).isAnyMethod === true;
  if (isAny && route.allowHeader.length === 0) {
    failInvariant('IR-INV-04', `${label} marks isAnyMethod without an allowHeader.`, 'Populate allowHeader for any-method routes.', passName);
  }
}

function verifyMountPrefixAlignment(ir: CompiledAppIR, route: CompiledRouteIR, passName?: string): void {
  const prefix = route.mountPrefix;
  if (prefix === undefined || prefix === '/') return;
  let wanted = ir.caseSensitive ? prefix : prefix.toLowerCase();
  while (wanted.length > 1 && wanted.endsWith('/')) wanted = wanted.slice(0, -1);
  const pattern = ir.caseSensitive ? route.pattern : route.pattern.toLowerCase();
  if (pattern === wanted || pattern.startsWith(`${wanted}/`)) return;
  failInvariant('IR-INV-09', `Route ${route.method} ${route.pattern} is outside its mountPrefix "${prefix}".`, 'Compile mounted routes with patterns prefixed by their mount path.', passName);
}

function effectsOf(route: CompiledRouteIR): number {
  let union = 0;
  for (const stage of route.stages) {
    if (stage.effects !== undefined) union |= stage.effects;
  }
  return union;
}

function verifyEffectAndPolicyPreservation(ir: CompiledAppIR, prevIr: CompiledAppIR, passName?: string): void {
  const prevByKey = new Map<string, CompiledRouteIR>();
  const prevById = new Map<number, CompiledRouteIR>();
  for (const route of prevIr.routes) {
    prevByKey.set(`${route.method}\0${route.pattern}`, route);
    if (route.id >= 2) prevById.set(route.id, route);
  }

  for (const after of ir.routes) {
    const before =
      prevByKey.get(`${after.method}\0${after.pattern}`) ??
      (after.id >= 2 ? prevById.get(after.id) : undefined);
    if (before === undefined) {
      if (
        isMutatingMethod(after.method) &&
        (effectsOf(after) & (StageEffects.ENFORCES_AUTHN | StageEffects.ENFORCES_AUTHZ)) === 0 &&
        after.metadata?.authPolicy === undefined
      ) {
        failInvariant('IR-INV-08', `Route ${after.method} ${after.pattern} was introduced without declared security effects or authPolicy.`, 'Declare authPolicy or authentication/authorization effects when introducing mutating routes.', passName);
      }
      continue;
    }

    const prevEffects = effectsOf(before);
    const nextEffects = effectsOf(after);
    if (prevEffects !== 0 && (prevEffects & nextEffects) !== prevEffects) {
      failInvariant('IR-INV-08', `Route ${after.method} ${after.pattern} lost stage effects (${String(prevEffects)} -> ${String(nextEffects)}).`, 'Preserve every declared stage effect when transforming CompiledRouteIR.', passName);
    }

    const prevPolicy = before.metadata?.authPolicy;
    if (prevPolicy === undefined) continue;
    const nextPolicy = after.metadata?.authPolicy;
    if (!isPolicyPreserved(prevPolicy, nextPolicy)) {
      failInvariant('IR-INV-08', `Route ${after.method} ${after.pattern} authPolicy ${prevPolicy} -> ${String(nextPolicy)}.`, 'Never drop or weaken route.metadata.authPolicy across IR transforms.', passName);
    }
  }

  let prevFallbackEffects = 0;
  for (const stage of prevIr.fallbackStages) prevFallbackEffects |= stage.effects ?? 0;
  let nextFallbackEffects = 0;
  for (const stage of ir.fallbackStages) nextFallbackEffects |= stage.effects ?? 0;
  if (prevFallbackEffects !== 0 && (prevFallbackEffects & nextFallbackEffects) !== prevFallbackEffects) {
    failInvariant(
      'IR-INV-08',
      `fallbackStages lost stage effects (${String(prevFallbackEffects)} -> ${String(nextFallbackEffects)}).`,
      'Preserve every declared stage effect on fallbackStages across IR transforms.',
      passName
    );
  }
}

function verifyMountOwnershipPartition(ir: CompiledAppIR, stackModel: GlobalStackModel, passName?: string): void {
  const guards = stackModel.guardSegments;
  if (guards.length < 2) return;
  for (const route of ir.routes) {
    let owners = 0;
    for (const guard of guards) {
      if (guardOwnsRoute(guard.assignment, route) && ++owners > 1) {
        failInvariant('IR-INV-07', `Route ${route.method} ${route.pattern} is claimed by ${String(owners)} guard segments.`, 'Assign each route to at most one mounted guard segment.', passName);
      }
    }
  }
}

export function isStandardSchemaObject(value: object): boolean {
  if (!('~standard' in value)) return false;
  const std = (value as { '~standard'?: unknown })['~standard'];
  return (
    std !== null &&
    typeof std === 'object' &&
    typeof (std as { validate?: unknown }).validate === 'function'
  );
}

function metadataCycleDetected(value: unknown, visiting: Set<object>, visited: Set<object>): boolean {
  if (typeof value !== 'object' || value === null) return false;
  if (isStandardSchemaObject(value)) return false;
  if (visited.has(value)) return false;
  if (visiting.has(value)) return true;
  visiting.add(value);
  if (Array.isArray(value)) {
    for (const item of value) {
      if (metadataCycleDetected(item, visiting, visited)) return true;
    }
  } else if (value instanceof Map) {
    for (const [k, v] of value) {
      if (metadataCycleDetected(k, visiting, visited) || metadataCycleDetected(v, visiting, visited)) {
        return true;
      }
    }
  } else if (value instanceof Set) {
    for (const item of value) {
      if (metadataCycleDetected(item, visiting, visited)) return true;
    }
  } else {
    for (const key of Object.keys(value)) {
      const desc = Object.getOwnPropertyDescriptor(value, key);
      if (desc === undefined || desc.get !== undefined) continue;
      if (metadataCycleDetected(desc.value, visiting, visited)) return true;
    }
  }
  visiting.delete(value);
  visited.add(value);
  return false;
}

function verifyMetadataAcyclicity(route: CompiledRouteIR, visiting: Set<object>, visited: Set<object>, passName?: string): void {
  const routeMeta = route.metadata;
  if (routeMeta !== undefined && metadataCycleDetected(routeMeta, visiting, visited)) {
    failInvariant('IR-INV-11', `Route ${route.method} ${route.pattern} has cyclic IR metadata.`, 'Keep route and stage metadata acyclic so serialization terminates.', passName);
  }
  for (const stage of route.stages) {
    const stageMeta = stage.metadata;
    if (stageMeta !== undefined && metadataCycleDetected(stageMeta, visiting, visited)) {
      failInvariant('IR-INV-11', `Route ${route.method} ${route.pattern} has cyclic IR metadata.`, 'Keep route and stage metadata acyclic so serialization terminates.', passName);
    }
  }
}

export function verifyIR(ir: CompiledAppIR, ctx?: VerifyIRContext): void {
  const passName = ctx?.passName;
  const schemaMismatch = irSchemaVersionMismatch(ir);
  if (schemaMismatch !== undefined) {
    failInvariant('IR-INV-06', `CompiledAppIR.irSchemaVersion is ${String(schemaMismatch.actual)}, expected ${String(schemaMismatch.expected)}.`, `Preserve irSchemaVersion: ${String(schemaMismatch.expected)} across all IR transformations.`, passName);
  }

  if (ctx?.syncDispatchSafe === true && (ir.hasTelemetry || ctx.hasGlobalFallback === true || ir.fallbackStages.length > 0)) {
    failInvariant('IR-INV-05', 'syncDispatchSafe is true while telemetry or a global fallback is active.', 'Disable syncDispatchSafe whenever hasTelemetry or hasGlobalFallback is true.', passName);
  }

  const finalStage = ctx?.stage === 'final' || (ctx?.stage === undefined && ir.hasTelemetry);
  const seenRouteIds = new Set<number>();
  const seenStages = new Set<object>();
  let visiting: Set<object> | undefined;
  let visited: Set<object> | undefined;

  for (const route of ir.routes) {
    if (route.id !== UNMATCHED_ROUTE_ID && route.id !== DYNAMIC_OVERFLOW_ROUTE_ID) {
      if (seenRouteIds.has(route.id)) {
        failInvariant('IR-INV-01', `Duplicate route.id ${String(route.id)} on ${route.method} ${route.pattern}.`, 'Give every non-overflow route a unique route.id.', passName);
      }
      seenRouteIds.add(route.id);
    }
    verifyRouteInvariants(route, seenStages, passName);
    verifyMountPrefixAlignment(ir, route, passName);
    let hasMetadata = route.metadata !== undefined;
    if (!hasMetadata) {
      for (const stage of route.stages) {
        if (stage.metadata !== undefined) {
          hasMetadata = true;
          break;
        }
      }
    }
    if (hasMetadata) {
      visiting ??= new Set<object>();
      visited ??= new Set<object>();
      verifyMetadataAcyclicity(route, visiting, visited, passName);
    }
    if (finalStage && route.metadata?.trace === false && (route.caps & RouteCaps.HAS_TELEMETRY) !== 0) {
      failInvariant('IR-INV-10', `Route ${route.method} ${route.pattern} opts out of tracing but carries HAS_TELEMETRY.`, 'Strip RouteCaps.HAS_TELEMETRY when metadata.trace is false.', passName);
    }
  }

  if (ir.fallbackStages.length > 0) {
    verifyStageList(ir.fallbackStages, {
      kind: 'fallback',
      label: 'fallbackStages',
      seenStages,
      passName,
    });
    for (const stage of ir.fallbackStages) {
      if (stage.metadata !== undefined) {
        visiting ??= new Set<object>();
        visited ??= new Set<object>();
        if (metadataCycleDetected(stage.metadata, visiting, visited)) {
          failInvariant('IR-INV-11', 'fallbackStages has cyclic IR metadata.', 'Keep fallback stage metadata acyclic so serialization terminates.', passName);
        }
      }
    }
  }

  if (ctx?.hasGlobalFallback !== undefined && ctx.hasGlobalFallback !== (ir.fallbackStages.length > 0)) {
    failInvariant('IR-INV-12', 'hasGlobalFallback does not match fallbackStages.', 'Keep hasGlobalFallback equal to whether fallbackStages contains stages.', passName);
  }
  if (ctx?.stackModel !== undefined) {
    verifyMountOwnershipPartition(ir, ctx.stackModel, passName);
    for (const route of ir.routes) {
      const expected = resolveRoutePreStages(route, ctx.stackModel);
      if (
        route.stages.length < expected.length + 1 ||
        expected.some((stage, index) => route.stages[index]?.kind !== stage.kind)
      ) {
        failInvariant('IR-INV-12', `Route ${route.method} ${route.pattern} pre-stages do not match stackModel.`, 'Preserve resolved stack pre-stages on every compiled route.', passName);
      }
    }
  }
  if (ctx?.prevIr !== undefined) verifyEffectAndPolicyPreservation(ir, ctx.prevIr, passName);
}
