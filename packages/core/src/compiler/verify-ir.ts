import {
  CLASS_OBSERVED_KEY,
  DYNAMIC_OVERFLOW_ROUTE_ID,
  EFFECTS_FORBIDDEN_AFTER_HANDLER,
  RouteCaps,
  SECURITY_CORE_EFFECTS_MASK,
  SECURITY_PARITY_EFFECTS_MASK,
  SKIP_BODYLESS_FORBIDDEN_EFFECTS_MASK,
  StageEffects,
  StageKind,
  UNMATCHED_ROUTE_ID,
} from '@nextrush/stage-meta';
import type {
  CompiledAppIR,
  CompiledRouteIR,
  RouteAuthPolicy,
  SecurityCapability,
  StageIR,
} from '@nextrush/types';
import {
  classifySecurityCapabilities,
  classifyStageEffects,
  isSecurityCapability,
  isValidExecutionTier,
  isValidRouteCapsMask,
  isValidStageEffectsMask,
  isValidStageKind,
  readClassLoweredPreStages,
  stageWrapsOrigin,
} from '@nextrush/stage-meta';
import { verifyRouteSecurityPolicy } from '@nextrush/stage/exec';
import { isMutatingMethod } from '@nextrush/http-codec/http';
import { isAuthPolicyPreserved, readCanonicalAuthPolicy } from '@nextrush/stage-meta';
import { routeIdentityKey } from './route-path';
import { isStandardSchema } from '@nextrush/schema';
import { NextRushError } from '@nextrush/errors';
import { irSchemaVersionMismatch } from './ir-schema';
import type { GlobalStackModel } from './dispatch-plan';
import { guardOwnsRoute } from './dispatch-guard-cache';
import { resolveRoutePreStages } from './pipeline-segments';

export { isStandardSchema as isStandardSchemaObject } from '@nextrush/schema';

export type VerifyIRStage = 'pre-pass' | 'post-transform' | 'final';

export interface VerifyIRContext {
  readonly stage?: VerifyIRStage;
  readonly syncDispatchSafe?: boolean;
  readonly hasGlobalFallback?: boolean;
  readonly stackModel?: GlobalStackModel;
  readonly prevIr?: CompiledAppIR;
  readonly passName?: string;
}

const FIX_PLAIN_META = 'Use a plain acyclic object for IR metadata.';
const FIX_AUTH_POLICY = 'Set route.metadata.authPolicy to a static RouteAuthPolicy string.';
const FIX_PRESERVE_SEC = 'Preserve security stages and provenance across IR transforms.';
const FIX_STAGE_ORDER = 'Emit distinct valid StageIR entries with pre-stages before a single HANDLER.';
const FIX_ROUTE_SHAPE = 'Recompile route params, caps, mountPrefix, and executionTier consistently.';

const STAGE_KIND_LABELS = ['ONION', 'BEFORE', 'GUARD', 'BODY', 'VALIDATE', 'HANDLER', 'AFTER', 'FILTER'] as const;

function failInvariant(id: string, detail: string, fix: string, passName?: string): never {
  throw new NextRushError(`${id}: ${detail}`, {
    status: 500,
    code: 'NR_IR_INVARIANT_VIOLATION',
    details: passName === undefined ? { invariant: id } : { invariant: id, passName },
    fix,
  });
}

function readVerifiedAuthPolicy(
  metadata: unknown,
  label: string,
  passName?: string,
  rejectAccessor = false,
): RouteAuthPolicy | undefined {
  const res = readCanonicalAuthPolicy(metadata);
  if (res.status === 'absent') return undefined;
  if (res.status === 'valid') return res.value;
  if (res.status === 'accessor') {
    if (rejectAccessor) {
      failInvariant('IR-INV-08', `${label} authPolicy is accessor.`, FIX_AUTH_POLICY, passName);
    }
    return undefined;
  }
  if (res.status === 'invalid') {
    failInvariant('IR-INV-08', `${label} invalid authPolicy.`, FIX_AUTH_POLICY, passName);
  }
  failInvariant('IR-INV-08', `${label} metadata failed: ${res.reason}.`, FIX_PLAIN_META, passName);
}

interface VerifyStageListOptions {
  readonly kind: 'route' | 'fallback';
  readonly label: string;
  readonly seenStages: Set<object>;
  readonly passName?: string;
}

function verifyStageList(
  stages: readonly StageIR[],
  options: VerifyStageListOptions,
): { hasOnion: boolean; handlerFn: unknown } {
  const { kind, label, seenStages, passName } = options;
  let handlerCount = 0;
  let handlerFn: unknown;
  let seenHandler = false;
  let hasOnion = false;
  seenStages.clear();
  for (const stage of stages) {
    if (seenStages.has(stage)) {
      failInvariant('IR-INV-01', `${label} duplicate StageIR.`, FIX_STAGE_ORDER, passName);
    }
    seenStages.add(stage);
    let stageKind: StageIR['kind'];
    let stageEffects: StageIR['effects'];
    let stageCaps: StageIR['securityCapabilities'];
    let stageName: string;
    let rawFn: unknown;
    let skipOnBodyless: unknown;
    try {
      stageKind = stage.kind;
      stageEffects = stage.effects;
      stageCaps = stage.securityCapabilities;
      stageName = stage.name;
      rawFn = stage.fn;
      skipOnBodyless = stage.skipOnBodyless;
    } catch {
      failInvariant('IR-INV-08', `${label} stage threw.`, FIX_PRESERVE_SEC, passName);
    }
    if (!isValidStageKind(stageKind)) {
      failInvariant('IR-INV-01', `${label} invalid StageKind ${String(stageKind)}.`, FIX_STAGE_ORDER, passName);
    }
    if (stageEffects !== undefined && !isValidStageEffectsMask(stageEffects)) {
      failInvariant('IR-INV-08', `${label} invalid StageEffects ${String(stageEffects)}.`, FIX_PRESERVE_SEC, passName);
    }
    if (stageCaps !== undefined && !Array.isArray(stageCaps)) {
      failInvariant('IR-INV-08', `${label} invalid securityCapabilities.`, FIX_PRESERVE_SEC, passName);
    }
    const claimedEffects = stageEffects ?? 0;
    const claimedParityEffects = claimedEffects & SECURITY_PARITY_EFFECTS_MASK;
    if (typeof rawFn !== 'function') {
      failInvariant('IR-INV-01', `${label} stage "${stageName}" has non-function fn.`, FIX_PRESERVE_SEC, passName);
    }
    let classifiedEffects = 0;
    let classifiedCaps: readonly SecurityCapability[] = [];
    try {
      classifiedEffects = classifyStageEffects(rawFn as StageIR['fn']);
      classifiedCaps = classifySecurityCapabilities(rawFn as StageIR['fn']);
    } catch {
      failInvariant('IR-INV-08', `${label} stage "${stageName}" threw.`, FIX_PRESERVE_SEC, passName);
    }
    const classifiedCapSet = new Set<SecurityCapability>(classifiedCaps);
    if (stageCaps !== undefined) {
      for (const cap of stageCaps) {
        if (!isSecurityCapability(cap) || !classifiedCapSet.has(cap)) {
          failInvariant('IR-INV-08', `${label} mismatched security capability "${String(cap)}" on "${stageName}".`, FIX_PRESERVE_SEC, passName);
        }
      }
      const claimedCapSet = new Set<SecurityCapability>(stageCaps);
      for (const cap of classifiedCaps) {
        if (!claimedCapSet.has(cap)) {
          failInvariant('IR-INV-08', `${label} stripped security capability "${cap}" on "${stageName}".`, FIX_PRESERVE_SEC, passName);
        }
      }
    }
    if (
      (claimedParityEffects !== 0 &&
        (classifiedEffects & claimedParityEffects) !== claimedParityEffects) ||
      (classifiedEffects !== 0 && (claimedEffects & classifiedEffects) !== classifiedEffects)
    ) {
      failInvariant('IR-INV-08', `${label} mismatched stage effects on "${stageName}".`, FIX_PRESERVE_SEC, passName);
    }
    if (
      skipOnBodyless === true &&
      (stageKind === StageKind.GUARD ||
        stageKind === StageKind.HANDLER ||
        ((claimedEffects | classifiedEffects) & SKIP_BODYLESS_FORBIDDEN_EFFECTS_MASK) !== 0 ||
        classifiedCaps.some((cap) => cap !== 'body-limit'))
    ) {
      failInvariant('IR-INV-08', `${label} forbids skipOnBodyless on "${stageName}".`, FIX_PRESERVE_SEC, passName);
    }
    if (kind === 'fallback') {
      if (stageKind === StageKind.HANDLER || stageKind === StageKind.FILTER) {
        failInvariant('IR-INV-01', `${label} forbids ${STAGE_KIND_LABELS[stageKind]}.`, FIX_STAGE_ORDER, passName);
      }
      continue;
    }
    if (
      seenHandler &&
      (((claimedEffects | classifiedEffects) & EFFECTS_FORBIDDEN_AFTER_HANDLER) !== 0 ||
        classifiedCaps.length > 0)
    ) {
      failInvariant('IR-INV-08', `${label} security/input stage after HANDLER.`, FIX_PRESERVE_SEC, passName);
    }
    if (stageKind === StageKind.HANDLER) {
      handlerCount++;
      handlerFn = rawFn;
      seenHandler = true;
    } else if (stageKind === StageKind.FILTER) {
      if (!seenHandler) failInvariant('IR-INV-01', `${label} FILTER stage before HANDLER.`, FIX_STAGE_ORDER, passName);
    } else if (stageKind !== StageKind.AFTER) {
      if (seenHandler) failInvariant('IR-INV-01', `${label} ${STAGE_KIND_LABELS[stageKind]} stage after HANDLER.`, FIX_STAGE_ORDER, passName);
    }
    if (stageKind === StageKind.ONION) {
      hasOnion = true;
    }
  }
  if (kind === 'route' && handlerCount !== 1) {
    failInvariant('IR-INV-01', `${label} must have exactly 1 HANDLER stage (found ${String(handlerCount)}).`, FIX_STAGE_ORDER, passName);
  }
  return { hasOnion, handlerFn };
}

function verifyRouteInvariants(
  route: CompiledRouteIR,
  routeMeta: CompiledRouteIR['metadata'],
  seenStages: Set<object>,
  rejectAccessorAuthPolicy: boolean,
  passName?: string,
): void {
  const label = `Route ${route.method} ${route.pattern}`;
  const { hasOnion, handlerFn } = verifyStageList(route.stages, { kind: 'route', label, seenStages, passName });
  if (
    typeof route.handler === 'function' &&
    handlerFn !== route.handler &&
    !stageWrapsOrigin(handlerFn, route.handler) &&
    !stageWrapsOrigin(route.handler, handlerFn)
  ) {
    failInvariant('IR-INV-08', `${label} route.handler mismatches HANDLER stage.`, FIX_PRESERVE_SEC, passName);
  }

  if (!isValidRouteCapsMask(route.caps)) {
    failInvariant('IR-INV-03', `${label} invalid RouteCaps ${String(route.caps)}.`, FIX_ROUTE_SHAPE, passName);
  }
  if (!isValidExecutionTier(route.executionTier)) {
    failInvariant('IR-INV-03', `${label} invalid executionTier "${String(route.executionTier)}".`, FIX_ROUTE_SHAPE, passName);
  }

  const segLen = route.staticSegments.length;
  for (const param of route.params) {
    if (
      param.segmentIndex < 0 ||
      param.segmentIndex >= segLen ||
      (!route.isWildcard && route.staticSegments[param.segmentIndex] !== null)
    ) {
      failInvariant('IR-INV-02', `${label} param "${param.name}" misaligned.`, FIX_ROUTE_SHAPE, passName);
    }
  }

  const hasOnionCap = (route.caps & RouteCaps.HAS_ONION_WRAPPER) !== 0;
  if (hasOnionCap && route.executionTier !== 'tier1-onion') {
    failInvariant('IR-INV-03', `${label} HAS_ONION_WRAPPER requires tier1-onion.`, FIX_ROUTE_SHAPE, passName);
  }
  if (route.executionTier === 'route-first-lean' && (hasOnionCap || hasOnion)) {
    failInvariant('IR-INV-03', `${label} route-first-lean forbids onion stages.`, FIX_ROUTE_SHAPE, passName);
  }

  const isAny = (route as { readonly isAnyMethod?: boolean }).isAnyMethod === true;
  if (isAny && route.allowHeader.length === 0) {
    failInvariant('IR-INV-04', `${label} isAnyMethod missing allowHeader.`, FIX_ROUTE_SHAPE, passName);
  }
  if (routeMeta !== undefined) {
    readVerifiedAuthPolicy(routeMeta, label, passName, rejectAccessorAuthPolicy);
  }
}

function verifyMountPrefixAlignment(ir: CompiledAppIR, route: CompiledRouteIR, passName?: string): void {
  const prefix = route.mountPrefix;
  if (prefix === undefined || prefix === '/') return;
  let wanted = ir.caseSensitive ? prefix : prefix.toLowerCase();
  while (wanted.length > 1 && wanted.endsWith('/')) wanted = wanted.slice(0, -1);
  const pattern = ir.caseSensitive ? route.pattern : route.pattern.toLowerCase();
  if (pattern === wanted || pattern.startsWith(`${wanted}/`)) return;
  failInvariant('IR-INV-09', `Route ${route.method} ${route.pattern} outside mountPrefix "${prefix}".`, FIX_ROUTE_SHAPE, passName);
}

function effectsOf(route: CompiledRouteIR): number {
  let union = 0;
  for (const stage of route.stages) {
    if (stage.effects !== undefined) union |= stage.effects;
  }
  return union;
}

function isClassObservedFn(fn: unknown): boolean {
  try {
    const d = typeof fn === 'function' ? Object.getOwnPropertyDescriptor(fn, CLASS_OBSERVED_KEY) : undefined;
    return d !== undefined && !d.get && !d.set && d.value === true;
  } catch {
    return false;
  }
}

function routeHandlerStageFn(route: CompiledRouteIR): unknown {
  for (const stage of route.stages) {
    if (stage.kind === StageKind.HANDLER) return stage.fn;
  }
  return route.handler;
}

function capabilitiesOfStage(stage: StageIR): readonly SecurityCapability[] {
  const fnCaps = typeof stage.fn === 'function' ? classifySecurityCapabilities(stage.fn) : [];
  if (fnCaps.length === 0) return [];
  const claimed = stage.securityCapabilities;
  if (claimed === undefined) return fnCaps;
  const fnSet = new Set<SecurityCapability>(fnCaps);
  return claimed.filter((cap) => fnSet.has(cap));
}

function capabilitiesOf(route: CompiledRouteIR): Set<SecurityCapability> {
  const union = new Set<SecurityCapability>();
  for (const stage of route.stages) {
    for (const cap of capabilitiesOfStage(stage)) union.add(cap);
  }
  return union;
}

const PROTECTION_CAPABILITIES: ReadonlySet<SecurityCapability> = new Set<SecurityCapability>([
  'authn',
  'authz',
  'webhook-hmac',
  'csrf',
  'cors',
]);

function hasStageProtectionCapability(stage: StageIR): boolean {
  for (const cap of capabilitiesOfStage(stage)) {
    if (PROTECTION_CAPABILITIES.has(cap)) return true;
  }
  return false;
}

function hasRouteProtection(route: CompiledRouteIR, passName?: string): boolean {
  if ((effectsOf(route) & SECURITY_CORE_EFFECTS_MASK) !== 0) return true;
  if (route.stages.some((stage) => hasStageProtectionCapability(stage))) return true;
  if (route.stages.some((stage) => stage.kind === StageKind.GUARD)) return true;
  const policy = readVerifiedAuthPolicy(route.metadata, `Route ${route.method} ${route.pattern}`, passName);
  return policy !== undefined && policy !== 'public';
}

function verifyPreservedStages(
  prevStages: readonly StageIR[],
  nextStages: readonly StageIR[],
  label: string,
  allowClassObserved: boolean,
  passName?: string,
  prevHandler?: unknown,
): void {
  const classLowered = allowClassObserved ? readClassLoweredPreStages(prevHandler) : undefined;
  let prevMatchedIdx = -1;
  let prevFirstBodyIdx = -1;
  for (let i = 0; i < prevStages.length; i++) {
    if (((prevStages[i]!.effects ?? 0) & StageEffects.READS_BODY) !== 0) {
      prevFirstBodyIdx = i;
      break;
    }
  }
  let nextFirstBodyIdx = -1;
  let nextFirstAuthn = -1;
  let nextFirstAuthz = -1;
  for (let i = 0; i < nextStages.length; i++) {
    const stage = nextStages[i]!;
    const eff = stage.effects ?? 0;
    const caps = capabilitiesOfStage(stage);
    if (nextFirstBodyIdx === -1 && (eff & StageEffects.READS_BODY) !== 0) nextFirstBodyIdx = i;
    if (nextFirstAuthn === -1 && ((eff & StageEffects.ENFORCES_AUTHN) !== 0 || caps.includes('authn'))) {
      nextFirstAuthn = i;
    }
    if (nextFirstAuthz === -1 && ((eff & StageEffects.ENFORCES_AUTHZ) !== 0 || caps.includes('authz'))) {
      nextFirstAuthz = i;
    }
  }
  if (nextFirstAuthn !== -1 && nextFirstAuthz !== -1 && nextFirstAuthz < nextFirstAuthn) {
    failInvariant('IR-INV-08', `${label} placed ENFORCES_AUTHZ before ENFORCES_AUTHN.`, FIX_PRESERVE_SEC, passName);
  }

  for (let pi = 0; pi < prevStages.length; pi++) {
    const prior = prevStages[pi]!;
    const priorSecBits = (prior.effects ?? 0) & SECURITY_CORE_EFFECTS_MASK;
    const priorSecCaps = capabilitiesOfStage(prior).filter((cap) => PROTECTION_CAPABILITIES.has(cap));
    const isSec = priorSecBits !== 0 || priorSecCaps.length > 0;
    const isGuard = prior.kind === StageKind.GUARD;
    if (!isSec && !isGuard) continue;

    let matchIdx = -1;
    for (let ni = 0; ni < nextStages.length; ni++) {
      const stage = nextStages[ni]!;
      if (prior.skipOnBodyless !== true && stage.skipOnBodyless === true) continue;
      const nextCaps = priorSecCaps.length > 0 ? new Set(capabilitiesOfStage(stage)) : undefined;
      const hasCaps =
        nextCaps === undefined || priorSecCaps.every((cap) => nextCaps.has(cap));
      const directMatch =
        (prior.kind === StageKind.HANDLER || stage.kind !== StageKind.HANDLER) &&
        (isSec
          ? ((stage.effects ?? 0) & priorSecBits) === priorSecBits && hasCaps
          : stage.kind === StageKind.GUARD) &&
        stageWrapsOrigin(stage.fn, prior.fn);
      const fusedMatch =
        allowClassObserved &&
        classLowered !== undefined &&
        classLowered.includes(prior.fn) &&
        stage.kind === StageKind.HANDLER &&
        isClassObservedFn(stage.fn) &&
        stageWrapsOrigin(stage.fn, prior.fn) &&
        (!isSec || (((stage.effects ?? 0) & priorSecBits) === priorSecBits && hasCaps));
      if (directMatch || fusedMatch) {
        matchIdx = ni;
        break;
      }
    }
    if (matchIdx === -1) {
      failInvariant('IR-INV-08', `${label} replaced or removed security stage "${prior.name}".`, FIX_PRESERVE_SEC, passName);
    }
    if (matchIdx < prevMatchedIdx) {
      failInvariant('IR-INV-08', `${label} reordered security stage "${prior.name}".`, FIX_PRESERVE_SEC, passName);
    }
    if (
      (prevFirstBodyIdx === -1 || pi < prevFirstBodyIdx) &&
      nextFirstBodyIdx !== -1 &&
      nextFirstBodyIdx < matchIdx
    ) {
      failInvariant('IR-INV-08', `${label} moved READS_BODY before "${prior.name}".`, FIX_PRESERVE_SEC, passName);
    }
    prevMatchedIdx = matchIdx;
  }
}

function assertPolicyEnforcement(
  policy: RouteAuthPolicy | undefined,
  capabilities: ReadonlySet<SecurityCapability>,
  label: string,
  passName?: string,
  isMutation = false,
): void {
  if (policy === 'public') return;
  if (policy === undefined && !isMutation) return;
  const verdict = verifyRouteSecurityPolicy({
    policy,
    capabilities,
    isMutation,
  });
  if (!verdict.ok) {
    failInvariant(
      'IR-INV-08',
      `${label} authPolicy "${String(policy)}" lacks enforcement capabilities (${verdict.violations.join(', ')}).`,
      FIX_PRESERVE_SEC,
      passName,
    );
  }
}

function verifyEffectAndPolicyPreservation(ir: CompiledAppIR, prevIr: CompiledAppIR, passName?: string): void {
  if (
    ir.caseSensitive !== prevIr.caseSensitive ||
    ir.strict !== prevIr.strict ||
    ir.isProduction !== prevIr.isProduction
  ) {
    failInvariant('IR-INV-08', 'Transform pass mutated app routing or production flags.', FIX_PRESERVE_SEC, passName);
  }

  const prevByKey = new Map<string, CompiledRouteIR[]>();
  const prevById = new Map<number, CompiledRouteIR>();
  const prevProtectedRoutes: CompiledRouteIR[] = [];
  for (const route of prevIr.routes) {
    const k = routeIdentityKey(route.method, route.pattern, prevIr);
    const list = prevByKey.get(k);
    if (list !== undefined) list.push(route);
    else prevByKey.set(k, [route]);
    if (route.id >= 2) prevById.set(route.id, route);
    if (hasRouteProtection(route, passName)) prevProtectedRoutes.push(route);
  }

  for (const after of ir.routes) {
    const label = `Route ${after.method} ${after.pattern}`;
    const afterStageFn = routeHandlerStageFn(after);
    const afterHandler = after.handler;
    const priors = new Set<CompiledRouteIR>();
    const byKey = prevByKey.get(routeIdentityKey(after.method, after.pattern, ir));
    if (byKey !== undefined) {
      for (const r of byKey) priors.add(r);
    }
    if (after.id >= 2) {
      const byId = prevById.get(after.id);
      if (byId !== undefined) priors.add(byId);
    }
    for (const candidate of prevProtectedRoutes) {
      const candStageFn = routeHandlerStageFn(candidate);
      const candHandler: unknown = candidate.handler;
      if (
        (candStageFn !== undefined && (stageWrapsOrigin(afterStageFn, candStageFn) || stageWrapsOrigin(afterHandler, candStageFn))) ||
        (candHandler !== undefined && (stageWrapsOrigin(afterStageFn, candHandler) || stageWrapsOrigin(afterHandler, candHandler)))
      ) {
        priors.add(candidate);
      }
    }

    const nextPolicy = readVerifiedAuthPolicy(after.metadata, label, passName, true);
    const nextEffects = effectsOf(after);
    const nextCapabilities = capabilitiesOf(after);
    if (priors.size === 0) {
      const isMutation = isMutatingMethod(after.method);
      if (isMutation && nextPolicy === 'public') {
        failInvariant(
          'IR-INV-08',
          `${label} transform pass cannot inject authPolicy "public" on a newly added mutating route.`,
          FIX_PRESERVE_SEC,
          passName,
        );
      }
      assertPolicyEnforcement(nextPolicy, nextCapabilities, label, passName, isMutation);
      continue;
    }

    for (const before of priors) {
      const prevEffects = effectsOf(before);
      if (prevEffects !== 0 && (prevEffects & nextEffects) !== prevEffects) {
        failInvariant('IR-INV-08', `${label} lost stage effects (${String(prevEffects)} -> ${String(nextEffects)}).`, FIX_PRESERVE_SEC, passName);
      }
      const prevCapabilities = capabilitiesOf(before);
      for (const cap of prevCapabilities) {
        if (!nextCapabilities.has(cap)) {
          failInvariant('IR-INV-08', `${label} lost security capability "${cap}".`, FIX_PRESERVE_SEC, passName);
        }
      }
      verifyPreservedStages(before.stages, after.stages, label, true, passName, routeHandlerStageFn(before));

      const prevPolicy = readVerifiedAuthPolicy(
        before.metadata,
        `Route ${before.method} ${before.pattern}`,
        passName,
      );
      if (prevPolicy !== undefined && !isAuthPolicyPreserved(prevPolicy, nextPolicy)) {
        failInvariant('IR-INV-08', `${label} authPolicy ${prevPolicy} -> ${String(nextPolicy)}.`, FIX_AUTH_POLICY, passName);
      }
      if (prevPolicy === undefined && nextPolicy === 'public' && isMutatingMethod(after.method)) {
        failInvariant(
          'IR-INV-08',
          `${label} transform pass cannot inject authPolicy "public" on an existing mutating route.`,
          FIX_PRESERVE_SEC,
          passName,
        );
      }
      if (nextPolicy !== prevPolicy) {
        assertPolicyEnforcement(nextPolicy, nextCapabilities, label, passName);
      }
    }
  }

  let prevFallbackEffects = 0;
  const prevFallbackCaps = new Set<SecurityCapability>();
  for (const stage of prevIr.fallbackStages) {
    prevFallbackEffects |= stage.effects ?? 0;
    for (const cap of capabilitiesOfStage(stage)) prevFallbackCaps.add(cap);
  }
  let nextFallbackEffects = 0;
  const nextFallbackCaps = new Set<SecurityCapability>();
  for (const stage of ir.fallbackStages) {
    nextFallbackEffects |= stage.effects ?? 0;
    for (const cap of capabilitiesOfStage(stage)) nextFallbackCaps.add(cap);
  }
  if (prevFallbackEffects !== 0 && (prevFallbackEffects & nextFallbackEffects) !== prevFallbackEffects) {
    failInvariant('IR-INV-08', `fallbackStages lost stage effects (${String(prevFallbackEffects)} -> ${String(nextFallbackEffects)}).`, FIX_PRESERVE_SEC, passName);
  }
  for (const cap of prevFallbackCaps) {
    if (!nextFallbackCaps.has(cap)) {
      failInvariant('IR-INV-08', `fallbackStages lost security capability "${cap}".`, FIX_PRESERVE_SEC, passName);
    }
  }
  verifyPreservedStages(prevIr.fallbackStages, ir.fallbackStages, 'fallbackStages', false, passName);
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

function metadataCycleDetected(
  value: unknown,
  visiting: Set<object>,
  visited: Set<object>,
  isRoot = false,
): boolean {
  if (typeof value !== 'object' || value === null) return false;
  if (visiting.has(value)) return true;
  if (!isRoot && isStandardSchema(value)) return false;
  if (visited.has(value)) return false;
  visiting.add(value);
  if (Array.isArray(value)) {
    for (const item of value) {
      if (metadataCycleDetected(item, visiting, visited, false)) return true;
    }
  } else if (value instanceof Map) {
    for (const [k, v] of Map.prototype.entries.call(value)) {
      if (
        metadataCycleDetected(k, visiting, visited, false) ||
        metadataCycleDetected(v, visiting, visited, false)
      ) {
        return true;
      }
    }
  } else if (value instanceof Set) {
    for (const item of Set.prototype.values.call(value)) {
      if (metadataCycleDetected(item, visiting, visited, false)) return true;
    }
  }
  const isArr = Array.isArray(value);
  for (const key of Reflect.ownKeys(value)) {
    if (isArr && key === 'length') continue;
    const desc = Object.getOwnPropertyDescriptor(value, key);
    if (desc === undefined || desc.get !== undefined) continue;
    if (metadataCycleDetected(desc.value, visiting, visited, false)) return true;
  }
  visiting.delete(value);
  visited.add(value);
  return false;
}

function assertAcyclicMetadata(
  meta: unknown,
  label: string,
  visiting: Set<object>,
  visited: Set<object>,
  passName?: string,
): void {
  if (meta === undefined) return;
  let cyclic = false;
  try {
    cyclic = metadataCycleDetected(meta, visiting, visited, true);
  } catch {
    cyclic = true;
  }
  if (cyclic) {
    failInvariant('IR-INV-11', `${label} has cyclic IR metadata.`, FIX_PLAIN_META, passName);
  }
}

function safeReadMetadata(carrier: { readonly metadata?: unknown }, label: string, passName?: string): unknown {
  try {
    return carrier.metadata;
  } catch {
    failInvariant('IR-INV-08', `${label} metadata getter threw.`, FIX_PLAIN_META, passName);
  }
}

function verifyMetadataAcyclicity(
  route: CompiledRouteIR,
  routeMeta: CompiledRouteIR['metadata'],
  visiting: Set<object>,
  visited: Set<object>,
  passName?: string,
): void {
  const label = `Route ${route.method} ${route.pattern}`;
  assertAcyclicMetadata(routeMeta, label, visiting, visited, passName);
  for (const stage of route.stages) {
    assertAcyclicMetadata(safeReadMetadata(stage, label, passName), label, visiting, visited, passName);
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
  const seenRouteKeys = new Set<string>();
  const seenStages = new Set<object>();
  let visiting: Set<object> | undefined;
  let visited: Set<object> | undefined;

  for (const route of ir.routes) {
    const label = `Route ${route.method} ${route.pattern}`;
    if (route.id !== UNMATCHED_ROUTE_ID && route.id !== DYNAMIC_OVERFLOW_ROUTE_ID) {
      if (seenRouteIds.has(route.id)) {
        failInvariant('IR-INV-01', `Duplicate route.id ${String(route.id)} on ${route.method} ${route.pattern}.`, 'Give every non-overflow route a unique route.id.', passName);
      }
      seenRouteIds.add(route.id);
    }
    const routeKey = routeIdentityKey(route.method, route.pattern, ir);
    if (seenRouteKeys.has(routeKey)) {
      failInvariant('IR-INV-01', `Duplicate normalized route "${routeKey}".`, 'Ensure every compiled route has a unique normalized method and pattern.', passName);
    }
    seenRouteKeys.add(routeKey);

    const routeMeta = safeReadMetadata(route, label, passName) as CompiledRouteIR['metadata'];
    verifyRouteInvariants(route, routeMeta, seenStages, ctx?.stage === 'post-transform', passName);
    verifyMountPrefixAlignment(ir, route, passName);
    let hasMetadata = routeMeta !== undefined;
    if (!hasMetadata) {
      for (const stage of route.stages) {
        if (safeReadMetadata(stage, label, passName) !== undefined) {
          hasMetadata = true;
          break;
        }
      }
    }
    if (hasMetadata) {
      visiting ??= new Set<object>();
      visited ??= new Set<object>();
      verifyMetadataAcyclicity(route, routeMeta, visiting, visited, passName);
    }
    if (finalStage && routeMeta !== undefined) {
      let traceOptOut = false;
      try {
        traceOptOut = routeMeta.trace === false;
      } catch {
        failInvariant('IR-INV-08', `${label} metadata.trace getter threw.`, FIX_PLAIN_META, passName);
      }
      if (traceOptOut && (route.caps & RouteCaps.HAS_TELEMETRY) !== 0) {
        failInvariant('IR-INV-10', `${label} opts out of tracing but carries HAS_TELEMETRY.`, 'Strip RouteCaps.HAS_TELEMETRY when metadata.trace is false.', passName);
      }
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
      const stageMeta = safeReadMetadata(stage, 'fallbackStages', passName);
      if (stageMeta !== undefined) {
        visiting ??= new Set<object>();
        visited ??= new Set<object>();
        assertAcyclicMetadata(stageMeta, 'fallbackStages', visiting, visited, passName);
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
      const preStagesValid =
        route.stages.length >= expected.length + 1 &&
        expected.every((stage, index) => {
          const actual = route.stages[index];
          return (
            actual !== undefined &&
            actual.kind === stage.kind &&
            stageWrapsOrigin(actual.fn, stage.fn) &&
            (actual.effects ?? 0) === (stage.effects ?? 0) &&
            Boolean(actual.skipOnBodyless) === Boolean(stage.skipOnBodyless)
          );
        });
      if (!preStagesValid) {
        failInvariant('IR-INV-12', `Route ${route.method} ${route.pattern} pre-stages do not match stackModel.`, 'Preserve resolved stack pre-stages on every compiled route.', passName);
      }
    }
  }
  if (ctx?.prevIr !== undefined) verifyEffectAndPolicyPreservation(ir, ctx.prevIr, passName);
}
