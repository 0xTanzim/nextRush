import { NextRushError } from '@nextrush/errors';
import {
  isForbiddenProtoKey,
  isPlainMetadataContainer,
  readDataProperty,
  readDescriptorChain,
} from '@nextrush/http-codec/metadata';
import {
  classifySecurityCapabilities,
  classifyStageEffects,
  EFFECTS_FORBIDDEN_AFTER_HANDLER,
  isSecurityCapability,
  isValidExecutionTier,
  isValidRouteCapsMask,
  isValidStageEffectsMask,
  isValidStageKind,
  readCanonicalAuthPolicy,
  RouteCaps,
  SECURITY_PARITY_EFFECTS_MASK,
  SKIP_BODYLESS_FORBIDDEN_EFFECTS_MASK,
  STAGE_SECURITY_CAPABILITIES,
  StageEffects,
  StageKind,
  stageWrapsOrigin,
} from '@nextrush/stage-meta';
import type {
  CompiledRouteIR,
  Middleware,
  RouteAuthPolicy,
  RouteMetadata,
  SecurityCapability,
  StageEffectsMask,
  StageIR,
} from '@nextrush/types';
import { routeOwner as resolveRouteOwner, type MountSeqTable } from './mount-seq-dispatch';
import type { GlobalStackModel } from './dispatch-plan';
import { routeIdentityKey } from './route-path';

const F = Object.freeze;
const gopd = Object.getOwnPropertyDescriptor;
const isF = Object.isFrozen;
const NO_CAPS: readonly SecurityCapability[] = [];
const EFF_CAP_MASK =
  StageEffects.ENFORCES_AUTHN | StageEffects.ENFORCES_AUTHZ | StageEffects.RATE_LIMITS;
const MAX_META_CLONE_DEPTH = 64;
const DATE_MUTATORS: readonly string[] = [
  'setTime',
  'setYear',
  ...['Milliseconds', 'Seconds', 'Minutes', 'Hours', 'Date', 'Month', 'FullYear'].flatMap((u) => [
    `set${u}`,
    `setUTC${u}`,
  ]),
];

const isAn = (e: number, c: readonly SecurityCapability[]) =>
  (e & StageEffects.ENFORCES_AUTHN) !== 0 || c.includes('authn');
const isAz = (e: number, c: readonly SecurityCapability[]) =>
  (e & StageEffects.ENFORCES_AUTHZ) !== 0 || c.includes('authz');

export function failIrInv(id: number, detail?: string): never {
  const invariant = `IR-INV-${id < 10 ? '0' : ''}${String(id)}`;
  throw new NextRushError(detail ? `${invariant}: ${detail}` : invariant, {
    status: 500,
    code: 'NR_IR_INVARIANT_VIOLATION',
    details: { invariant },
    fix: 'Preserve IR invariants.',
  });
}

export function readOwnProp(obj: object, key: string): unknown {
  try {
    const d = gopd(obj, key);
    return d && !d.get && !d.set ? d.value : undefined;
  } catch {
    failIrInv(8);
  }
}

export function readSafeMeta(c: { readonly metadata?: unknown }, label?: string): unknown {
  let m: unknown;
  try {
    m = c.metadata;
  } catch {
    failIrInv(8, label);
  }
  if (m === null) failIrInv(8, label);
  return m;
}

function isSchemaLike(value: unknown): boolean {
  if ((typeof value !== 'object' || value === null) && typeof value !== 'function') return false;
  const chain = readDescriptorChain(value, '~standard');
  if (chain.status !== 'found') return false;
  let std: unknown;
  if ('value' in chain.descriptor) {
    std = chain.descriptor.value;
  } else if (!chain.isOwn && typeof chain.descriptor.get === 'function') {
    try {
      std = chain.descriptor.get.call(value);
    } catch {
      return false;
    }
  } else {
    return false;
  }
  if (typeof std !== 'object' || std === null || Array.isArray(std)) return false;
  const vendor = readDataProperty(std, 'vendor');
  return (
    readDataProperty(std, 'version') === 1 &&
    typeof vendor === 'string' &&
    vendor.trim().length > 0 &&
    typeof readDataProperty(std, 'validate') === 'function'
  );
}

function freezeCollectionMutators(target: object, methods: readonly string[], label: string): object {
  const reject = (): never => {
    // ax-allow: web-spec
    throw new TypeError(`Cannot mutate frozen ${label} in SealedPlan metadata.`);
  };
  for (const method of methods) {
    Object.defineProperty(target, method, {
      value: reject,
      enumerable: false,
      writable: false,
      configurable: false,
    });
  }
  return F(target);
}

function clonePlainValue(
  v: unknown,
  label: string,
  visiting: Set<object>,
  freeze: boolean,
  depth = 0,
  root = false
): unknown {
  if (v === null || typeof v !== 'object') return v;
  if (visiting.has(v)) failIrInv(11, label);
  if (!root && isSchemaLike(v)) return v;
  if (depth > MAX_META_CLONE_DEPTH) failIrInv(8, label);
  if (Array.isArray(v)) {
    visiting.add(v);
    const arr = new Array<unknown>(v.length);
    for (let i = 0; i < v.length; i++) {
      const d = gopd(v, i);
      if (d !== undefined) {
        if (d.get || d.set) failIrInv(8, label);
        arr[i] = clonePlainValue(d.value, label, visiting, freeze, depth + 1);
      }
    }
    visiting.delete(v);
    return freeze ? F(arr) : arr;
  }
  if (v instanceof Map) {
    visiting.add(v);
    const cloned = new Map<unknown, unknown>();
    for (const [k, val] of Map.prototype.entries.call(v)) {
      cloned.set(
        clonePlainValue(k, label, visiting, freeze, depth + 1),
        clonePlainValue(val, label, visiting, freeze, depth + 1)
      );
    }
    visiting.delete(v);
    return freeze ? freezeCollectionMutators(cloned, ['set', 'delete', 'clear'], 'Map') : cloned;
  }
  if (v instanceof Set) {
    visiting.add(v);
    const cloned = new Set<unknown>();
    for (const item of Set.prototype.values.call(v)) {
      cloned.add(clonePlainValue(item, label, visiting, freeze, depth + 1));
    }
    visiting.delete(v);
    return freeze ? freezeCollectionMutators(cloned, ['add', 'delete', 'clear'], 'Set') : cloned;
  }
  if (v instanceof Date) {
    const cloned = new Date(Date.prototype.getTime.call(v));
    return freeze ? freezeCollectionMutators(cloned, DATE_MUTATORS, 'Date') : cloned;
  }
  if (v instanceof RegExp) {
    const cloned = new RegExp(v.source, v.flags);
    cloned.lastIndex = v.lastIndex;
    return freeze ? F(cloned) : cloned;
  }
  if (!isPlainMetadataContainer(v)) return v;
  visiting.add(v);
  const out: Record<PropertyKey, unknown> = {};
  for (const k of Reflect.ownKeys(v)) {
    const d = gopd(v, k);
    if (!d) continue;
    if (d.get || d.set) failIrInv(8, label);
    if (typeof k === 'string' && isForbiddenProtoKey(k)) continue;
    if (!d.enumerable) continue;
    Object.defineProperty(out, k, {
      value: clonePlainValue(d.value, label, visiting, freeze, depth + 1),
      enumerable: true,
      writable: true,
      configurable: true,
    });
  }
  visiting.delete(v);
  return freeze ? F(out) : out;
}

export function clonePlainMeta(
  meta: unknown,
  label: string,
  patch?: Record<string, unknown>,
  freeze = false
): RouteMetadata {
  let out: Record<string, unknown> = {};
  if (meta !== undefined) {
    try {
      if (!isPlainMetadataContainer(meta)) failIrInv(8, label);
      out = clonePlainValue(meta, label, new Set(), freeze && patch === undefined, 0, true) as Record<
        string,
        unknown
      >;
    } catch (err) {
      if (err instanceof NextRushError) throw err;
      failIrInv(8, label);
    }
  }
  if (patch !== undefined) Object.assign(out, patch);
  return freeze && !isF(out) ? F(out) : out;
}

function hasCycle(v: unknown, visiting: Set<object>, visited: Set<object>, root: boolean): boolean {
  if (typeof v !== 'object' || v === null) return false;
  if (visiting.has(v)) return true;
  if ((!root && isSchemaLike(v)) || visited.has(v)) return false;
  visiting.add(v);
  const isArr = Array.isArray(v);
  if (isArr) {
    for (const x of v) if (hasCycle(x, visiting, visited, false)) return true;
  } else if (v instanceof Map) {
    for (const [k, val] of Map.prototype.entries.call(v)) {
      if (hasCycle(k, visiting, visited, false) || hasCycle(val, visiting, visited, false)) {
        return true;
      }
    }
  } else if (v instanceof Set) {
    for (const x of Set.prototype.values.call(v)) {
      if (hasCycle(x, visiting, visited, false)) return true;
    }
  }
  for (const key of Reflect.ownKeys(v)) {
    if (isArr && key === 'length') continue;
    const d = gopd(v, key);
    if (d && !d.get && hasCycle(d.value, visiting, visited, false)) return true;
  }
  visiting.delete(v);
  visited.add(v);
  return false;
}

export function createMetaCycleChecker(): (m: unknown, l: string) => void {
  let visiting: Set<object> | undefined;
  let visited: Set<object> | undefined;
  return (m: unknown, l: string) => {
    visiting ??= new Set();
    visited ??= new Set();
    let cyclic = false;
    try {
      cyclic = hasCycle(m, visiting, visited, true);
    } catch {
      failIrInv(8, l);
    }
    if (cyclic) failIrInv(11, l);
  };
}

export function fastStageCaps(fn: Middleware, eff: StageEffectsMask): readonly SecurityCapability[] {
  return (fn as unknown as Partial<Record<symbol, unknown>>)[STAGE_SECURITY_CAPABILITIES] ===
    undefined && (eff & EFF_CAP_MASK) === 0
    ? NO_CAPS
    : classifySecurityCapabilities(fn);
}

export function checkStageInvariant(
  stage: StageIR,
  label: string,
  isFb: boolean
): { effects: number; caps: readonly SecurityCapability[] } {
  let kind: StageIR['kind'];
  let eff: StageIR['effects'];
  let caps: StageIR['securityCapabilities'];
  let fn: unknown;
  let skip: unknown;
  let cEff = 0;
  let cCaps: readonly SecurityCapability[] = NO_CAPS;
  try {
    ({ kind, effects: eff, securityCapabilities: caps, fn, skipOnBodyless: skip } = stage);
    if (!isValidStageKind(kind) || typeof fn !== 'function') failIrInv(1, label);
    if (eff !== undefined && !isValidStageEffectsMask(eff)) failIrInv(8, label);
    if (caps !== undefined && !Array.isArray(caps)) failIrInv(8, label);
    cEff = classifyStageEffects(fn as Middleware);
    cCaps = fastStageCaps(fn as Middleware, cEff);
  } catch (err) {
    if (err instanceof NextRushError) throw err;
    failIrInv(8, label);
  }
  const claimed = eff ?? 0;
  const parity = claimed & SECURITY_PARITY_EFFECTS_MASK;
  if ((parity !== 0 && (cEff & parity) !== parity) || (cEff !== 0 && (claimed & cEff) !== cEff)) {
    failIrInv(8, label);
  }
  if (caps !== undefined) {
    for (const c of caps) if (!isSecurityCapability(c) || !cCaps.includes(c)) failIrInv(8, label);
    for (const c of cCaps) if (!caps.includes(c)) failIrInv(8, label);
  }
  if (
    skip === true &&
    (kind === StageKind.GUARD ||
      kind === StageKind.HANDLER ||
      ((claimed | cEff) & SKIP_BODYLESS_FORBIDDEN_EFFECTS_MASK) !== 0 ||
      cCaps.some((c) => c !== 'body-limit'))
  ) {
    failIrInv(8, label);
  }
  if (isFb && (kind === StageKind.HANDLER || kind === StageKind.FILTER)) failIrInv(1, label);
  return { effects: claimed | cEff, caps: cCaps };
}

export function verifyStageList(
  list: readonly StageIR[],
  label: string,
  isFb: boolean,
  seenStages: Set<object>,
  capsSet?: Set<SecurityCapability>,
  onStageMeta?: (meta: unknown, stageLabel: string) => void
): { hCount: number; hFn: unknown; onion: boolean } {
  const useSet = isFb || list.length > 2;
  if (useSet) seenStages.clear();
  else if (list.length === 2 && list[0] === list[1]) failIrInv(1, label);
  let hCount = 0;
  let hFn: unknown;
  let seenH = false;
  let onion = false;
  let seenAn = false;
  let seenAz = false;
  let maxKind = -1;
  for (const s of list) {
    if (useSet) {
      if (seenStages.has(s)) failIrInv(1, label);
      seenStages.add(s);
    }
    const { effects, caps } = checkStageInvariant(s, label, isFb);
    if (capsSet) for (const c of caps) capsSet.add(c);
    if (s.kind !== StageKind.ONION && s.kind !== StageKind.AFTER) {
      if (maxKind > s.kind) failIrInv(1, label);
      maxKind = s.kind;
    }
    if (
      (seenH && ((effects & EFFECTS_FORBIDDEN_AFTER_HANDLER) !== 0 || caps.length > 0)) ||
      (seenAz && !seenAn && isAn(effects, caps))
    ) {
      failIrInv(8, label);
    }
    if (isAn(effects, caps)) seenAn = true;
    if (isAz(effects, caps)) seenAz = true;
    if (onStageMeta !== undefined) {
      const sm = readSafeMeta(s, label);
      if (sm !== undefined) onStageMeta(sm, label);
    }
    if (!isFb) {
      if (s.kind === StageKind.HANDLER) {
        hCount++;
        hFn = s.fn;
        seenH = true;
      } else if (s.kind === StageKind.FILTER) {
        if (!seenH) failIrInv(1, label);
      } else if (s.kind !== StageKind.AFTER && seenH) {
        failIrInv(1, label);
      }
      if (s.kind === StageKind.ONION) onion = true;
    }
    F(s);
  }
  return { hCount, hFn, onion };
}

export function verifyRouteSafetyFloor(
  r: CompiledRouteIR,
  label: string,
  seenIds: Set<number> | undefined,
  seenKeys: Set<string> | undefined,
  keyCtx: { readonly caseSensitive: boolean; readonly strict: boolean },
  guards: readonly { readonly assignment?: GlobalStackModel['guardSegments'][number]['assignment']; readonly preStages: StageIR[]; readonly mountSeq?: number }[] | undefined,
  routeMountSeq?: MountSeqTable
): void {
  if (seenIds !== undefined && r.id !== 0 && r.id !== 1) {
    if (seenIds.has(r.id)) failIrInv(1, label);
    seenIds.add(r.id);
  }
  if (seenKeys !== undefined) {
    const rk = routeIdentityKey(r.method, r.pattern, keyCtx);
    if (seenKeys.has(rk)) failIrInv(1, label);
    seenKeys.add(rk);
  }
  if (!isValidRouteCapsMask(r.caps) || !isValidExecutionTier(r.executionTier)) failIrInv(3, label);
  for (const p of r.params) {
    if (
      p.segmentIndex < 0 ||
      p.segmentIndex >= r.staticSegments.length ||
      (!r.isWildcard && r.staticSegments[p.segmentIndex] !== null)
    ) {
      failIrInv(2, label);
    }
    if (p.constraint !== undefined) {
      if (p.constraint.kind === 'enum') F(p.constraint.values);
      F(p.constraint);
    }
    F(p);
  }
  if (r.isAnyMethod === true && r.allowHeader.length === 0) failIrInv(4, label);
  if (r.mountPrefix !== undefined && r.mountPrefix !== '/') {
    let w = keyCtx.caseSensitive ? r.mountPrefix : r.mountPrefix.toLowerCase();
    while (w.length > 1 && w.endsWith('/')) w = w.slice(0, -1);
    const pat = keyCtx.caseSensitive ? r.pattern : r.pattern.toLowerCase();
    if (pat !== w && !pat.startsWith(`${w}/`)) failIrInv(9, label);
  }
  if (guards !== undefined && guards.length >= 2) {
    if (resolveRouteOwner(r, guards, routeMountSeq, true) === -2) failIrInv(7, label);
  }
}

export function verifyRouteHandlerParity(
  r: CompiledRouteIR,
  hCount: number,
  hFn: unknown,
  onion: boolean,
  label: string
): void {
  if (hCount !== 1) failIrInv(1, label);
  if (
    typeof r.handler === 'function' &&
    hFn !== r.handler &&
    !stageWrapsOrigin(hFn, r.handler) &&
    !stageWrapsOrigin(r.handler, hFn)
  ) {
    failIrInv(8, label);
  }
  const onionCap = (r.caps & RouteCaps.HAS_ONION_WRAPPER) !== 0;
  if (
    (onionCap && r.executionTier !== 'tier1-onion') ||
    (r.executionTier === 'route-first-lean' && (onionCap || onion))
  ) {
    failIrInv(3, label);
  }
}

export function readRoutePolicySafe(m: unknown, rejectAccessor: boolean): RouteAuthPolicy | undefined {
  if (m === undefined) return undefined;
  let r: ReturnType<typeof readCanonicalAuthPolicy>;
  try {
    r = readCanonicalAuthPolicy(m);
  } catch {
    failIrInv(8);
  }
  if (r.status === 'absent') return undefined;
  if (r.status === 'valid') return r.value;
  if (r.status === 'accessor' && !rejectAccessor) return undefined;
  failIrInv(8, r.reason);
}

export function verifyAndFreezeRouteMeta(
  r: CompiledRouteIR,
  label: string,
  checkMetaCycle: (m: unknown, l: string) => void,
  verifyPolicy?: (policy: RouteAuthPolicy) => void
): RouteMetadata | undefined {
  const rm = readSafeMeta(r, label);
  if (rm === undefined) return undefined;
  const pol = readRoutePolicySafe(rm, false);
  if (pol !== undefined && pol !== 'public' && verifyPolicy !== undefined) {
    verifyPolicy(pol);
  }
  if (readOwnProp(rm as object, 'trace') === false && (r.caps & RouteCaps.HAS_TELEMETRY) !== 0) {
    failIrInv(10, label);
  }
  checkMetaCycle(rm, label);
  return clonePlainMeta(rm, label, undefined, true);
}

export function freezeRouteArrays(r: CompiledRouteIR, st: readonly StageIR[]): void {
  F(st);
  F(r.params);
  F(r.staticSegments);
  if (r.acceptQuery !== undefined) F(r.acceptQuery);
}

export function verifyCompiledAppFast(
  routes: CompiledRouteIR[],
  fallbackStages: readonly StageIR[],
  stackModel: Pick<GlobalStackModel, 'guardSegments' | 'routeMountSeq'>,
  keyCtx: { readonly caseSensitive: boolean; readonly strict: boolean }
): void {
  const seenIds = routes.length > 1 ? new Set<number>() : undefined;
  const seenKeys = routes.length > 1 ? new Set<string>() : undefined;
  const seenStages = new Set<object>();
  const checkMetaCycle = createMetaCycleChecker();
  const guards = stackModel.guardSegments;
  const routeMountSeq = stackModel.routeMountSeq;
  for (let i = 0; i < routes.length; i++) {
    const r = routes[i]!;
    const label = `${r.method} ${r.pattern}`;
    verifyRouteSafetyFloor(r, label, seenIds, seenKeys, keyCtx, guards, routeMountSeq);
    const { hCount, hFn, onion } = verifyStageList(
      r.stages,
      label,
      false,
      seenStages,
      undefined,
      checkMetaCycle
    );
    verifyRouteHandlerParity(r, hCount, hFn, onion, label);
    const frozenMeta = verifyAndFreezeRouteMeta(r, label, checkMetaCycle);
    freezeRouteArrays(r, r.stages);
    routes[i] = F(frozenMeta !== undefined ? { ...r, metadata: frozenMeta } : r);
  }
  if (fallbackStages.length > 0) {
    verifyStageList(fallbackStages, 'fallback', true, seenStages, undefined, checkMetaCycle);
  }
  F(routes);
  F(fallbackStages);
}
