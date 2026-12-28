import { describeThrown, NextRushError } from '@nextrush/errors';
import { isMutatingMethod } from '@nextrush/http-codec/http';
import { isForbiddenProtoKey, isPlainMetadataContainer } from '@nextrush/http-codec/metadata';
import { freezeStandardSchemaWrapper, isStandardSchema } from '@nextrush/schema';
import {
  CLASS_OBSERVED_KEY,
  classifySecurityCapabilities,
  classifyStageEffects,
  EFFECTS_FORBIDDEN_AFTER_HANDLER,
  isAuthPolicyPreserved,
  isRouteAuthPolicy,
  isSecurityCapability,
  isValidExecutionTier,
  isValidRouteCapsMask,
  isValidStageEffectsMask,
  isValidStageKind,
  readCanonicalAuthPolicy,
  readClassLoweredPreStages,
  recordWrappedStageOrigins,
  RouteCaps,
  SECURITY_CORE_EFFECTS_MASK,
  SECURITY_PARITY_EFFECTS_MASK,
  SKIP_BODYLESS_FORBIDDEN_EFFECTS_MASK,
  STAGE_SECURITY_CAPABILITIES,
  StageEffects,
  StageKind,
  stageWrapsOrigin,
} from '@nextrush/stage-meta';
import { verifyRouteSecurityPolicy } from '@nextrush/stage/policy';
import type {
  CompiledAppIR,
  CompiledRouteIR,
  GlobalStackStages,
  IrDiagnostic,
  Middleware,
  RouteAuthPolicy,
  RouteCapsMask,
  RouteMetadata,
  SecurityCapability,
  StageEffectsMask,
  StageIR,
  StandardSchemaV1,
  TelemetryEnvelopeHooks,
} from '@nextrush/types';
import { guardOwnsRoute } from './dispatch-guard-cache';
import type { GlobalStackModel } from './dispatch-plan';
import { assertIrSchema } from './ir-schema';
import { resolveRoutePreStages } from './pipeline-segments';
import { routeIdentityKey } from './route-path';

export interface ClosedRouteMetaSchemas {
  readonly request?: RouteMetadata['request'];
  readonly responses?: RouteMetadata['responses'];
  readonly responseDescriptions?: RouteMetadata['responseDescriptions'];
  readonly responseHeaders?: RouteMetadata['responseHeaders'];
}

export interface ClosedRouteMeta {
  readonly authPolicy?: RouteAuthPolicy;
  readonly summary?: string;
  readonly description?: string;
  readonly tags?: readonly string[];
  readonly bodyLimit?: number;
  readonly deprecated?: boolean;
  readonly visibility?: 'public' | 'internal';
  readonly trace?: false | string;
  readonly acceptQuery?: readonly string[];
  readonly schemas?: ClosedRouteMetaSchemas;
}

export type StageTarget =
  | number
  | 'rootPre'
  | 'post'
  | 'fallback'
  | { readonly guardSegment: number };

export type StageWrapperFn = (
  fn: Middleware,
  stage: StageIR,
  originStageId: number,
  route: CompiledRouteIR | undefined
) => Middleware;

export interface WrapHandlerOptions {
  readonly name?: string;
  readonly subsumedPreStages?: readonly Middleware[];
}

export interface PlanObserverContext {
  readonly app: unknown;
  readonly stackStages: GlobalStackStages;
  readonly routeCount: number;
}

export interface PlanObserver {
  readonly name: string;
  readonly order: number;
  readonly phase?: 'observe' | 'analyze';
  observe(builder: PlanBuilder, context: PlanObserverContext): void;
}

export interface SealedPlan {
  readonly ir: CompiledAppIR;
  readonly stackStages: GlobalStackStages;
  readonly envelopeHooks?: TelemetryEnvelopeHooks;
  readonly diagnostics: readonly IrDiagnostic[];
}

export interface PlanBuilderOptions {
  readonly stackModel?: GlobalStackModel;
  readonly hasGlobalFallback?: boolean;
  readonly syncDispatchSafe?: boolean;
}

export interface PlanBuilder {
  readonly irSchemaVersion: CompiledAppIR['irSchemaVersion'];
  readonly routes: readonly CompiledRouteIR[];
  readonly stackStages: GlobalStackStages;
  readonly hasTelemetry: boolean;
  readonly isProduction: boolean;
  readonly strict: boolean;
  readonly caseSensitive: boolean;
  getRouteMeta(routeIdx: number): ClosedRouteMeta | undefined;
  getOriginStageId(target: StageTarget, stageIdx: number): number;
  getRoutePreStageCount(routeIdx: number): number;
  observeStage(routeIdxOrGlobal: StageTarget, stageIdx: number, wrapperFn: StageWrapperFn): this;
  observeAllStages(wrapperFn: StageWrapperFn): this;
  wrapHandler(routeIdx: number, wrapperFn: StageWrapperFn, options?: WrapHandlerOptions): this;
  addStage(routeIdx: number, stage: StageIR, insertIndex?: number): this;
  addGlobalStage(target: Exclude<StageTarget, number>, stage: StageIR): this;
  strengthenAuthPolicy(routeIdx: number, nextPolicy: RouteAuthPolicy): this;
  setRouteTraceDisabled(routeIdx: number): this;
  setRouteCaps(routeIdx: number, caps: RouteCapsMask): this;
  setRouteExecutionTier(routeIdx: number, tier: CompiledRouteIR['executionTier']): this;
  setHasTelemetry(value: boolean): this;
  setEnvelopeHooks(hooks: TelemetryEnvelopeHooks): this;
  addDiagnostic(diag: IrDiagnostic): this;
  seal(): SealedPlan;
}

const PROT_CAPS = new Set<string>(['authn', 'authz', 'webhook-hmac', 'csrf', 'cors', 'rate-limit']);
const EFF_CAP_MASK = StageEffects.ENFORCES_AUTHN | StageEffects.ENFORCES_AUTHZ | StageEffects.RATE_LIMITS;
const NO_CAPS: readonly SecurityCapability[] = [];
const REQ_KEYS = ['body', 'query', 'params', 'headers'] as const;
const F = Object.freeze, gopd = Object.getOwnPropertyDescriptor, isF = Object.isFrozen;
const freezeArr = <T>(a: readonly T[]) => (isF(a) ? a : F(a.slice()));

export function failIrInv(id: number, d?: string): never {
  const invariant = `IR-INV-${id < 10 ? '0' : ''}${String(id)}`;
  throw new NextRushError(d ? `${invariant}: ${d}` : invariant, {
    status: 500,
    code: 'NR_IR_INVARIANT_VIOLATION',
    details: { invariant },
    fix: 'Preserve IR invariants.',
  });
}

function failPass(msg: string, cause?: unknown): never {
  throw new NextRushError(msg, { status: 500, code: 'NR_IR_PASS_FAILED', fix: 'Fix plan observer.', ...(cause !== undefined ? { cause } : {}) });
}

const isSec = (k: StageIR['kind'], e: number, c: readonly SecurityCapability[]) =>
  k === StageKind.GUARD || (e & SECURITY_CORE_EFFECTS_MASK) !== 0 || c.some((x) => PROT_CAPS.has(x));
const isAn = (e: number, c: readonly SecurityCapability[]) => (e & StageEffects.ENFORCES_AUTHN) !== 0 || c.includes('authn');
const isAz = (e: number, c: readonly SecurityCapability[]) => (e & StageEffects.ENFORCES_AUTHZ) !== 0 || c.includes('authz');

function isClassObs(fn: unknown): boolean {
  try {
    const d = typeof fn === 'function' ? gopd(fn, CLASS_OBSERVED_KEY) : undefined;
    return d !== undefined && !d.get && !d.set && d.value === true;
  } catch {
    return false;
  }
}

const MAX_META_CLONE_DEPTH = 64;

const DATE_MUTATORS: readonly string[] = [
  'setTime',
  'setYear',
  ...['Milliseconds', 'Seconds', 'Minutes', 'Hours', 'Date', 'Month', 'FullYear'].flatMap((u) => [
    `set${u}`,
    `setUTC${u}`,
  ]),
];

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
  depth = 0
): unknown {
  if (v === null || typeof v !== 'object' || isStandardSchema(v)) return v;
  if (depth > MAX_META_CLONE_DEPTH) failIrInv(8, label);
  if (visiting.has(v)) failIrInv(11, label);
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

export function clonePlainMeta(meta: unknown, label: string, patch?: Record<string, unknown>, freeze = false): RouteMetadata {
  let out: Record<string, unknown> = {};
  if (meta !== undefined) {
    try {
      if (!isPlainMetadataContainer(meta)) failIrInv(8, label);
      out = clonePlainValue(meta, label, new Set(), freeze && patch === undefined) as Record<string, unknown>;
    } catch (err) {
      if (err instanceof NextRushError) throw err;
      failIrInv(8, label);
    }
  }
  if (patch !== undefined) Object.assign(out, patch);
  return freeze && !isF(out) ? F(out) : out;
}

export function readOwnProp(obj: object, key: string): unknown {
  try { const d = gopd(obj, key); return d && !d.get && !d.set ? d.value : undefined; } catch { failIrInv(8); }
}

export function readSafeMeta(c: { readonly metadata?: unknown }, label?: string): unknown {
  let m: unknown;
  try { m = c.metadata; } catch { failIrInv(8, label); }
  if (m === null) failIrInv(8, label);
  return m;
}

function freezeStrings(v: unknown): readonly string[] | undefined {
  if (!Array.isArray(v)) return undefined;
  const out: string[] = [];
  try {
    for (let i = 0; i < v.length; i++) {
      const d = gopd(v, i);
      if (d && !d.get && typeof d.value === 'string') out.push(d.value);
    }
  } catch { failIrInv(8); }
  return F(out);
}

function freezeSchema(v: unknown): StandardSchemaV1 | undefined {
  if (!v || (typeof v !== 'object' && typeof v !== 'function')) return undefined;
  try { return freezeStandardSchemaWrapper(v); } catch { failIrInv(8); }
}

function freezeMap<T>(v: unknown, map: (x: unknown) => T | undefined, keys?: readonly string[]): Readonly<Record<string, T>> | undefined {
  if (!isPlainMetadataContainer(v)) return undefined;
  let ks: readonly string[];
  try { ks = keys ?? Object.keys(v); } catch { failIrInv(8); }
  const out: Record<string, T> = {};
  let n = 0;
  for (const k of ks) {
    if (isForbiddenProtoKey(k)) continue;
    const val = map(readOwnProp(v, k));
    if (val !== undefined) { out[k] = val; n++; }
  }
  return n > 0 ? F(out) : undefined;
}

const asStr = (x: unknown) => (typeof x === 'string' ? x : undefined);

function fastCaps(fn: Middleware, eff: StageEffectsMask): readonly SecurityCapability[] {
  return (fn as unknown as Partial<Record<symbol, unknown>>)[STAGE_SECURITY_CAPABILITIES] === undefined && (eff & EFF_CAP_MASK) === 0
    ? NO_CAPS
    : classifySecurityCapabilities(fn);
}

function mergeCaps(...lists: (readonly SecurityCapability[] | undefined)[]): readonly SecurityCapability[] | undefined {
  let set: Set<SecurityCapability> | undefined;
  for (const l of lists) {
    if (!l || l.length === 0) continue;
    set ??= new Set();
    for (const c of l) {
      if (!isSecurityCapability(c)) failIrInv(8);
      set.add(c);
    }
  }
  return set && set.size > 0 ? F(Array.from(set).sort()) : undefined;
}

export function extractClosedRouteMeta(metadata: RouteMetadata | undefined): ClosedRouteMeta | undefined {
  if (metadata === undefined) return undefined;
  if (!isPlainMetadataContainer(metadata)) failIrInv(8);
  const auth = readCanonicalAuthPolicy(metadata);
  if (auth.status === 'invalid' || auth.status === 'hostile' || auth.status === 'accessor') failIrInv(8, auth.reason);
  const out: Record<string, unknown> = {};
  if (auth.status === 'valid') out.authPolicy = auth.value;
  for (const k of ['summary', 'description'] as const) { const v = asStr(readOwnProp(metadata, k)); if (v !== undefined) out[k] = v; }
  for (const k of ['tags', 'acceptQuery'] as const) { const v = freezeStrings(readOwnProp(metadata, k)); if (v !== undefined) out[k] = v; }
  const lim = readOwnProp(metadata, 'bodyLimit');
  if (typeof lim === 'number' && Number.isFinite(lim) && lim >= 0) out.bodyLimit = lim;
  const dep = readOwnProp(metadata, 'deprecated');
  if (typeof dep === 'boolean') out.deprecated = dep;
  const vis = readOwnProp(metadata, 'visibility');
  if (vis === 'public' || vis === 'internal') out.visibility = vis;
  const tr = readOwnProp(metadata, 'trace');
  if (tr === false || typeof tr === 'string') out.trace = tr;
  const req = freezeMap(readOwnProp(metadata, 'request'), freezeSchema, REQ_KEYS);
  const res = freezeMap(readOwnProp(metadata, 'responses'), freezeSchema);
  const rd = freezeMap(readOwnProp(metadata, 'responseDescriptions'), asStr);
  const rh = freezeMap(readOwnProp(metadata, 'responseHeaders'), (h) =>
    freezeMap(h, (e) => {
      if (!isPlainMetadataContainer(e)) return undefined;
      const d = asStr(readOwnProp(e, 'description')), s = freezeSchema(readOwnProp(e, 'schema'));
      if (d === undefined && s === undefined) return undefined;
      const entry: { description?: string; schema?: StandardSchemaV1 } = {};
      if (d !== undefined) entry.description = d;
      if (s !== undefined) entry.schema = s;
      return F(entry);
    })
  );
  if (req || res || rd || rh) {
    const sc: Record<string, unknown> = {};
    if (req) sc.request = req;
    if (res) sc.responses = res;
    if (rd) sc.responseDescriptions = rd;
    if (rh) sc.responseHeaders = rh;
    out.schemas = F(sc);
  }
  return Object.keys(out).length === 0 ? undefined : F(out as ClosedRouteMeta);
}

function readPolicy(m: unknown, rejectAcc: boolean): RouteAuthPolicy | undefined {
  if (m === undefined) return undefined;
  let r: ReturnType<typeof readCanonicalAuthPolicy>;
  try { r = readCanonicalAuthPolicy(m); } catch { failIrInv(8); }
  if (r.status === 'absent') return undefined;
  if (r.status === 'valid') return r.value;
  if (r.status === 'accessor' && !rejectAcc) return undefined;
  failIrInv(8, r.reason);
}

function hasCycle(v: unknown, visiting: Set<object>, visited: Set<object>, root: boolean): boolean {
  if (typeof v !== 'object' || v === null) return false;
  if (visiting.has(v)) return true;
  if ((!root && isStandardSchema(v)) || visited.has(v)) return false;
  visiting.add(v);
  const isArr = Array.isArray(v);
  if (isArr) {
    for (const x of v) if (hasCycle(x, visiting, visited, false)) return true;
  } else if (v instanceof Map) {
    for (const [k, val] of Map.prototype.entries.call(v)) if (hasCycle(k, visiting, visited, false) || hasCycle(val, visiting, visited, false)) return true;
  } else if (v instanceof Set) {
    for (const x of Set.prototype.values.call(v)) if (hasCycle(x, visiting, visited, false)) return true;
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

function checkCycle(m: unknown, visiting: Set<object>, visited: Set<object>, label: string): void {
  let c = false;
  try { c = hasCycle(m, visiting, visited, true); } catch { failIrInv(8, label); }
  if (c) failIrInv(11, label);
}

function matchPrefix(st: readonly StageIR[], off: number, p: readonly StageIR[]): boolean {
  if (off + p.length > st.length) return false;
  for (let k = 0; k < p.length; k++) if (st[off + k]!.fn !== p[k]!.fn || st[off + k]!.kind !== p[k]!.kind) return false;
  return true;
}

function makeStage(
  kind: StageIR['kind'],
  name: string,
  fn: Middleware,
  eff: number,
  caps: readonly SecurityCapability[] | undefined,
  skip?: boolean,
  meta?: StageIR['metadata']
): StageIR {
  const o: { -readonly [K in keyof StageIR]: StageIR[K] } = { kind, name, fn };
  if (eff !== 0) o.effects = eff;
  if (caps !== undefined) o.securityCapabilities = caps;
  if (skip !== undefined) o.skipOnBodyless = skip;
  if (meta !== undefined) o.metadata = meta;
  return o;
}

function freezeStage(s: StageIR): StageIR {
  const caps = s.securityCapabilities !== undefined ? freezeArr(s.securityCapabilities) : undefined;
  let meta: StageIR['metadata'];
  if (s.metadata !== undefined) {
    try { meta = extractClosedRouteMeta(s.metadata) as unknown as StageIR['metadata']; } catch { failIrInv(8); }
  }
  if (isF(s) && caps === s.securityCapabilities && s.metadata === undefined) return s;
  return F(makeStage(s.kind, s.name, s.fn, s.effects ?? 0, caps, s.skipOnBodyless, meta));
}

function checkStage(stage: StageIR, label: string, isFb: boolean): { effects: number; caps: readonly SecurityCapability[] } {
  let kind: StageIR['kind'], eff: StageIR['effects'], caps: StageIR['securityCapabilities'], fn: unknown, skip: unknown, cEff = 0;
  let cCaps: readonly SecurityCapability[] = NO_CAPS;
  try {
    ({ kind, effects: eff, securityCapabilities: caps, fn, skipOnBodyless: skip } = stage);
    if (!isValidStageKind(kind) || typeof fn !== 'function') failIrInv(1, label);
    if (eff !== undefined && !isValidStageEffectsMask(eff)) failIrInv(8, label);
    if (caps !== undefined && !Array.isArray(caps)) failIrInv(8, label);
    cEff = classifyStageEffects(fn as Middleware);
    cCaps = fastCaps(fn as Middleware, cEff);
  } catch (err) {
    if (err instanceof NextRushError) throw err;
    failIrInv(8, label);
  }
  const claimed = eff ?? 0, parity = claimed & SECURITY_PARITY_EFFECTS_MASK;
  if ((parity !== 0 && (cEff & parity) !== parity) || (cEff !== 0 && (claimed & cEff) !== cEff)) failIrInv(8, label);
  if (caps !== undefined) {
    for (const c of caps) if (!isSecurityCapability(c) || !cCaps.includes(c)) failIrInv(8, label);
    for (const c of cCaps) if (!caps.includes(c)) failIrInv(8, label);
  }
  if (skip === true && (kind === StageKind.GUARD || kind === StageKind.HANDLER || ((claimed | cEff) & SKIP_BODYLESS_FORBIDDEN_EFFECTS_MASK) !== 0 || cCaps.some((c) => c !== 'body-limit'))) {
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
  let hCount = 0, hFn: unknown, seenH = false, onion = false, seenAz = false, maxKind = -1;
  for (const s of list) {
    if (useSet) { if (seenStages.has(s)) failIrInv(1, label); seenStages.add(s); }
    const { effects, caps } = checkStage(s, label, isFb);
    if (capsSet) for (const c of caps) capsSet.add(c);
    if (s.kind !== StageKind.ONION && s.kind !== StageKind.AFTER) {
      if (maxKind > s.kind) failIrInv(1, label);
      maxKind = s.kind;
    }
    if (
      (seenH && ((effects & EFFECTS_FORBIDDEN_AFTER_HANDLER) !== 0 || caps.length > 0)) ||
      (seenAz && isAn(effects, caps))
    ) failIrInv(8, label);
    if (isAz(effects, caps)) seenAz = true;
    if (onStageMeta !== undefined) {
      const sm = readSafeMeta(s, label);
      if (sm !== undefined) onStageMeta(sm, label);
    }
    if (!isFb) {
      if (s.kind === StageKind.HANDLER) { hCount++; hFn = s.fn; seenH = true; }
      else if (s.kind === StageKind.FILTER) { if (!seenH) failIrInv(1, label); }
      else if (s.kind !== StageKind.AFTER && seenH) failIrInv(1, label);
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
  guards: GlobalStackModel['guardSegments'] | undefined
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
    let owners = 0;
    for (const g of guards) if (guardOwnsRoute(g.assignment, r) && ++owners > 1) failIrInv(7, label);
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

export function verifyAndFreezeRouteMeta(
  r: CompiledRouteIR,
  label: string,
  checkMetaCycle: (m: unknown, l: string) => void,
  capsSet?: Set<SecurityCapability>
): RouteMetadata | undefined {
  const rm = readSafeMeta(r, label);
  if (rm === undefined) return undefined;
  const pol = readPolicy(rm, false);
  if (
    capsSet !== undefined &&
    pol !== undefined &&
    pol !== 'public' &&
    !verifyRouteSecurityPolicy({
      policy: pol,
      capabilities: capsSet,
      isMutation: isMutatingMethod(r.method),
    }).ok
  ) {
    failIrInv(8, label);
  }
  if (readOwnProp(rm as object, 'trace') === false && (r.caps & RouteCaps.HAS_TELEMETRY) !== 0) {
    failIrInv(10, label);
  }
  checkMetaCycle(rm, label);
  return clonePlainMeta(rm, label, undefined, true);
}

export function createMetaCycleChecker(): (m: unknown, l: string) => void {
  let visiting: Set<object> | undefined;
  let visited: Set<object> | undefined;
  return (m: unknown, l: string) => {
    visiting ??= new Set();
    visited ??= new Set();
    checkCycle(m, visiting, visited, l);
  };
}

export function freezeRouteArrays(r: CompiledRouteIR, st: readonly StageIR[]): void {
  F(st);
  F(r.params);
  F(r.staticSegments);
  if (r.acceptQuery !== undefined) F(r.acceptQuery);
}

function wrapStage(s: StageIR, oid: number, route: CompiledRouteIR | undefined, fn: StageWrapperFn): StageIR {
  const w = fn(s.fn, s, oid, route);
  if (typeof w !== 'function') failIrInv(1);
  if (w === s.fn) return s;
  const eff = (s.effects ?? 0) | classifyStageEffects(s.fn) | classifyStageEffects(w);
  const caps = mergeCaps(s.securityCapabilities, fastCaps(s.fn, eff), fastCaps(w, eff));
  recordWrappedStageOrigins(w, [s.fn], eff, caps);
  return makeStage(s.kind, s.name, w, eff, caps, s.skipOnBodyless, s.metadata);
}

function checkOrder(st: readonly StageIR[], s: StageIR, eff: number, caps: readonly SecurityCapability[], idx: number, label: string): void {
  let anB = false, azB = false, bodyB = false, secA = false, anA = false;
  for (let i = 0; i < st.length; i++) {
    const x = st[i]!, se = x.effects ?? 0, sc = x.securityCapabilities ?? NO_CAPS;
    if (i < idx) {
      if ((x.kind !== StageKind.ONION && s.kind !== StageKind.ONION && x.kind > s.kind) || (s.kind === StageKind.ONION && x.kind === StageKind.HANDLER)) failIrInv(1, label);
      if (isAn(se, sc)) anB = true;
      if (isAz(se, sc)) azB = true;
      if ((se & StageEffects.READS_BODY) !== 0) bodyB = true;
    } else {
      if ((x.kind !== StageKind.ONION && s.kind !== StageKind.ONION && x.kind < s.kind) || (s.kind === StageKind.FILTER && x.kind === StageKind.HANDLER)) failIrInv(1, label);
      if (isSec(x.kind, se, sc)) secA = true;
      if (isAn(se, sc)) anA = true;
    }
  }
  if (
    ((s.kind === StageKind.AFTER || s.kind === StageKind.FILTER) && ((eff & EFFECTS_FORBIDDEN_AFTER_HANDLER) !== 0 || caps.length > 0)) ||
    (isAz(eff, caps) && !anB && anA) ||
    (isAn(eff, caps) && azB) ||
    (bodyB && isSec(s.kind, eff, caps)) ||
    ((eff & StageEffects.READS_BODY) !== 0 && secA)
  ) failIrInv(8, label);
}

function createPlanBuilderInternal(initialIr: CompiledAppIR, initialStack: GlobalStackStages, options?: PlanBuilderOptions) {
  assertIrSchema(initialIr);

  const routes = initialIr.routes.slice();
  const routeStages = new Array<StageIR[] | undefined>(routes.length);
  const routeViews = new Array<CompiledRouteIR | undefined>(routes.length);
  let routesView: readonly CompiledRouteIR[] | undefined;
  const routeMetas = new Array<ClosedRouteMeta | undefined>(routes.length);
  const metaDone = new Uint8Array(routes.length);
  const policyChanged = new Uint8Array(routes.length);
  const preCounts = new Int32Array(routes.length);
  const routeOwner = new Int32Array(routes.length).fill(-1);
  const guardPre = initialStack.guardPreStages.map((s) => s.slice());
  const rootPre = initialStack.rootPreStages.slice();
  const post = initialStack.postStages.slice();
  const fallback = initialStack.fallbackStages.slice();
  let stackView: GlobalStackStages | undefined;
  let hasTelemetry = initialIr.hasTelemetry;
  const { irSchemaVersion, isProduction, strict, caseSensitive } = initialIr;
  let stackDirty = false, sealed = false;
  let envelopeHooks: TelemetryEnvelopeHooks | undefined;
  let result: SealedPlan | undefined;
  const diagnostics: IrDiagnostic[] = [];

  let nextOid = 0;
  const gOrigin = new WeakMap<StageIR, number>();
  const assignG = (s: StageIR) => {
    let id = gOrigin.get(s);
    if (id === undefined) gOrigin.set(s, (id = nextOid++));
    return id;
  };
  const guardIds = guardPre.map((l) => l.map(assignG));
  const rootPreIds = rootPre.map(assignG);
  const postIds = post.map(assignG);
  const fallbackIds = fallback.map(assignG);
  const routeIds = new Array<number[] | undefined>(routes.length);
  const routeAddedIds = new Array<Set<number> | undefined>(routes.length);
  const classLoweredPre: (readonly Middleware[] | undefined)[] = routes.map((r) =>
    readClassLoweredPreStages(r.handler)
  );

  const model = options?.stackModel;
  const hasAnyGuardPre = guardPre.some((g) => g.length > 0);
  if (model !== undefined) {
    const guards = model.guardSegments, hasPre = rootPre.length > 0 || hasAnyGuardPre;
    if (guards.length > 0 || hasPre) {
      for (let i = 0; i < routes.length; i++) {
        const r = routes[i]!;
        let owner = -1;
        for (let g = 0; g < guards.length; g++) if (guardOwnsRoute(guards[g]!.assignment, r)) { owner = g; break; }
        routeOwner[i] = owner;
        if (hasPre) preCounts[i] = resolveRoutePreStages(r, model).length;
      }
    }
  } else if (rootPre.length > 0 || hasAnyGuardPre) {
    for (let i = 0; i < routes.length; i++) {
      const st = routes[i]!.stages;
      let pos = 0, owner = -1;
      for (let g = 0; g < guardPre.length; g++) {
        const seg = guardPre[g]!;
        if (seg.length === 0) continue;
        if (matchPrefix(st, pos, seg)) pos += seg.length;
        else { owner = g > 0 ? g - 1 : -2; break; }
      }
      if (owner === -1 && rootPre.length > 0) {
        if (matchPrefix(st, pos, rootPre)) pos += rootPre.length;
        else if (hasAnyGuardPre) owner = guardPre.length - 1;
        else while (pos < rootPre.length && pos < st.length && st[pos]!.fn === rootPre[pos]!.fn && st[pos]!.kind === rootPre[pos]!.kind) pos++;
      }
      preCounts[i] = pos;
      routeOwner[i] = owner;
    }
  }

  const assertMut = () => { if (sealed) failIrInv(8); };
  const rAt = (i: number) => {
    if (!Number.isInteger(i) || i < 0 || i >= routes.length) failIrInv(1);
    return routes[i]!;
  };
  const mutS = (i: number) => (routeStages[i] ??= routes[i]!.stages.slice());
  const idsOf = (i: number) => (routeIds[i] ??= (routeStages[i] ?? routes[i]!.stages).map((s) => gOrigin.get(s) ?? nextOid++));
  const invR = (i: number) => { routeViews[i] = undefined; routesView = undefined; };
  const promoteR = (ri: number, st: StageIR[], r: CompiledRouteIR, addOnion: boolean) => {
    const onion = addOnion || (r.caps & RouteCaps.HAS_ONION_WRAPPER) !== 0;
    routes[ri] = {
      ...r,
      caps: onion ? r.caps | RouteCaps.HAS_ONION_WRAPPER : r.caps,
      executionTier: onion ? 'tier1-onion' : r.executionTier === 'route-first-lean' ? 'tier1-direct' : r.executionTier,
      stages: st,
    };
    invR(ri);
  };
  const setG = (st: StageIR[], ids: number[], i: number, next: StageIR) => {
    if (next === st[i]) return;
    st[i] = next;
    gOrigin.set(next, ids[i]!);
    stackDirty = true;
    stackView = undefined;
  };
  const composeWithGlobalOrigin = (
    cur: StageIR,
    oid: number,
    route: CompiledRouteIR,
    fn: StageWrapperFn,
    globalNext: StageIR
  ): StageIR => {
    const composed = wrapStage(cur, oid, route, fn);
    if (composed.fn === cur.fn) return composed;
    const eff = (composed.effects ?? 0) | (globalNext.effects ?? 0);
    const caps = mergeCaps(composed.securityCapabilities, globalNext.securityCapabilities);
    recordWrappedStageOrigins(composed.fn, [globalNext.fn], eff, caps);
    return makeStage(composed.kind, composed.name, composed.fn, eff, caps, composed.skipOnBodyless, composed.metadata);
  };
  const getRouteMeta = (i: number) => {
    const r = rAt(i);
    if (metaDone[i] === 0) {
      routeMetas[i] = extractClosedRouteMeta(readSafeMeta(r, `${r.method} ${r.pattern}`) as RouteMetadata | undefined);
      metaDone[i] = 1;
    }
    return routeMetas[i];
  };
  const getRouteView = (i: number): CompiledRouteIR => {
    const v = routeViews[i];
    if (v !== undefined) return v;
    const r = routes[i]!;
    return (routeViews[i] = F({
      ...r,
      stages: F((routeStages[i] ?? r.stages).map(freezeStage)),
      params: freezeArr(r.params),
      staticSegments: freezeArr(r.staticSegments),
      acceptQuery: r.acceptQuery !== undefined ? freezeArr(r.acceptQuery) : undefined,
      metadata: getRouteMeta(i),
    }));
  };
  const gList = (t: Exclude<StageTarget, number>) => {
    if (t === 'rootPre') return { s: rootPre, ids: rootPreIds, pre: true };
    if (t === 'post') return { s: post, ids: postIds, pre: false };
    if (t === 'fallback') return { s: fallback, ids: fallbackIds, pre: false };
    const seg = guardPre[t.guardSegment];
    if (!seg) failIrInv(1);
    return { s: seg, ids: guardIds[t.guardSegment]!, pre: true };
  };

  const setMeta = (ri: number, r: CompiledRouteIR, meta: unknown, patch: Record<string, unknown>, caps: RouteCapsMask) => {
    const nextMeta = clonePlainMeta(meta, `${r.method} ${r.pattern}`, patch);
    metaDone[ri] = 0;
    routes[ri] = { ...r, caps, metadata: nextMeta };
    invR(ri);
  };
  const b: PlanBuilder = {
    get irSchemaVersion() { return irSchemaVersion; },
    get routes() { return (routesView ??= F(routes.map((_, i) => getRouteView(i)))); },
    get stackStages() {
      return (stackView ??= F({
        guardPreStages: F(guardPre.map((l) => F(l.map(freezeStage)))),
        rootPreStages: F(rootPre.map(freezeStage)),
        postStages: F(post.map(freezeStage)),
        fallbackStages: F(fallback.map(freezeStage)),
      }));
    },
    get hasTelemetry() { return hasTelemetry; },
    get isProduction() { return isProduction; },
    get strict() { return strict; },
    get caseSensitive() { return caseSensitive; },
    getRouteMeta,
    getOriginStageId(t, si) {
      const list = typeof t === 'number' ? (routeStages[t] ?? rAt(t).stages) : gList(t).s;
      if (!Number.isInteger(si) || si < 0 || si >= list.length) failIrInv(1);
      return (typeof t === 'number' ? idsOf(t) : gList(t).ids)[si]!;
    },
    getRoutePreStageCount(i) { rAt(i); return preCounts[i]!; },
    observeStage(t, si, fn) {
      assertMut();
      if (typeof t === 'number') {
        const r = rAt(t), st = mutS(t);
        if (!Number.isInteger(si) || si < 0 || si >= st.length) failIrInv(1);
        const cur = st[si]!, next = wrapStage(cur, idsOf(t)[si]!, getRouteView(t), fn);
        if (next !== cur) {
          st[si] = next;
          routes[t] = cur.kind === StageKind.HANDLER ? { ...r, handler: next.fn, stages: st } : { ...r, stages: st };
          invR(t);
        }
        return b;
      }
      const g = gList(t);
      if (!Number.isInteger(si) || si < 0 || si >= g.s.length) failIrInv(1);
      const prev = g.s[si]!, oid = g.ids[si]!;
      const next = wrapStage(prev, oid, undefined, fn);
      setG(g.s, g.ids, si, next);
      if (g.pre && next !== prev) {
        const isRoot = t === 'rootPre', segIdx = typeof t === 'object' ? t.guardSegment : -1;
        let baseSlot = si;
        const limitSeg = isRoot ? guardPre.length : segIdx;
        for (let gi = 0; gi < limitSeg; gi++) baseSlot += guardPre[gi]!.length;
        for (let ri = 0; ri < routes.length; ri++) {
          const preLen = preCounts[ri]!;
          if (preLen === 0) continue;
          const owner = routeOwner[ri]!;
          if (!(isRoot ? owner === -1 : owner === -1 || segIdx <= owner)) continue;
          const st = routeStages[ri] ?? routes[ri]!.stages;
          const ids = routeIds[ri];
          const applyAt = (rsi: number): boolean => {
            const cur = st[rsi]!;
            if (cur === prev) {
              mutS(ri)[rsi] = next;
              routes[ri] = { ...routes[ri]!, stages: routeStages[ri]! };
              invR(ri);
              return true;
            }
            const curId = ids !== undefined ? ids[rsi] : gOrigin.get(cur);
            if (curId === oid) {
              const composed = composeWithGlobalOrigin(cur, oid, getRouteView(ri), fn, next);
              gOrigin.set(composed, oid);
              mutS(ri)[rsi] = composed;
              routes[ri] = { ...routes[ri]!, stages: routeStages[ri]! };
              invR(ri);
              return true;
            }
            return false;
          };
          if (baseSlot < preLen && baseSlot < st.length && applyAt(baseSlot)) continue;
          for (let rsi = 0; rsi < preLen && rsi < st.length; rsi++) {
            if (rsi !== baseSlot && applyAt(rsi)) break;
          }
        }
      }
      return b;
    },
    observeAllStages(fn) {
      assertMut();
      const seen = new Map<StageIR, StageIR>();
      const preSeenByOid = new Map<number, StageIR>();
      const wrapG = (st: StageIR[], ids: number[], isPre: boolean) => {
        for (let i = 0; i < st.length; i++) {
          const cur = st[i]!, oid = ids[i]!;
          let next = seen.get(cur);
          if (next === undefined) seen.set(cur, (next = wrapStage(cur, oid, undefined, fn)));
          setG(st, ids, i, next);
          if (isPre) preSeenByOid.set(oid, next);
        }
      };
      for (let g = 0; g < guardPre.length; g++) wrapG(guardPre[g]!, guardIds[g]!, true);
      wrapG(rootPre, rootPreIds, true);
      wrapG(post, postIds, false);
      wrapG(fallback, fallbackIds, false);
      for (let ri = 0; ri < routes.length; ri++) {
        const r = routes[ri]!, st = routeStages[ri] ?? r.stages, preLen = preCounts[ri]!;
        let ids: number[] | undefined, changed = false, handler = r.handler;
        for (let si = 0; si < st.length; si++) {
          const s = st[si]!;
          if (si < preLen) {
            const rep = seen.get(s);
            if (rep !== undefined) {
              if (rep !== s) { mutS(ri)[si] = rep; changed = true; }
              continue;
            }
            ids ??= idsOf(ri);
            const oid = ids[si]!, gRep = preSeenByOid.get(oid);
            const next = gRep !== undefined
              ? composeWithGlobalOrigin(s, oid, getRouteView(ri), fn, gRep)
              : wrapStage(s, oid, getRouteView(ri), fn);
            if (next !== s) { mutS(ri)[si] = next; changed = true; }
            continue;
          }
          ids ??= idsOf(ri);
          const next = wrapStage(s, ids[si]!, getRouteView(ri), fn);
          if (next !== s) { mutS(ri)[si] = next; changed = true; if (s.kind === StageKind.HANDLER) handler = next.fn; }
        }
        if (changed) { routes[ri] = { ...r, handler, stages: routeStages[ri]! }; invR(ri); }
      }
      return b;
    },
    wrapHandler(ri, fn, opts) {
      assertMut();
      const r = rAt(ri), st = mutS(ri), ids = idsOf(ri);
      const hIdx = st.findLastIndex((s) => s.kind === StageKind.HANDLER);
      if (hIdx === -1) failIrInv(1);
      const subStages = opts?.subsumedPreStages;
      const sub = subStages === undefined ? 0 : Array.isArray(subStages) ? subStages.length : failIrInv(8);
      const start = hIdx - sub;
      if (start < preCounts[ri]!) failIrInv(8);
      const h = st[hIdx]!, hOid = ids[hIdx]!;
      const wrapped = fn(h.fn, freezeStage(h), hOid, getRouteView(ri));
      if (typeof wrapped !== 'function') failIrInv(1);
      if (sub > 0) {
        const reg = classLoweredPre[ri], added = routeAddedIds[ri];
        if (!isClassObs(wrapped) || wrapped === h.fn || reg?.length !== sub) failIrInv(8);
        for (let i = start; i < hIdx; i++) {
          const s = st[i]!, sk = s.kind, exp = reg[i - start]!;
          if (sk === StageKind.BODY || sk >= StageKind.HANDLER || ((s.effects ?? 0) & StageEffects.READS_BODY) !== 0 || added?.has(ids[i]!) || subStages![i - start] !== exp || s.fn !== exp) failIrInv(8);
        }
        classLoweredPre[ri] = undefined;
      } else if (wrapped === h.fn) {
        if (opts?.name !== undefined && opts.name !== h.name) {
          st[hIdx] = { ...h, name: opts.name };
          routes[ri] = { ...r, stages: st };
          invR(ri);
        }
        return b;
      }
      const fns: Middleware[] = [];
      let eff = 0;
      const capsLists: (readonly SecurityCapability[] | undefined)[] = [];
      for (let i = start; i <= hIdx; i++) {
        const s = st[i]!;
        fns.push(s.fn);
        eff |= (s.effects ?? 0) | classifyStageEffects(s.fn);
        capsLists.push(s.securityCapabilities, fastCaps(s.fn, s.effects ?? 0));
      }
      eff |= classifyStageEffects(wrapped);
      capsLists.push(fastCaps(wrapped, eff));
      const caps = mergeCaps(...capsLists);
      recordWrappedStageOrigins(wrapped, fns, eff, caps);
      st.splice(start, sub + 1, makeStage(StageKind.HANDLER, opts?.name ?? h.name, wrapped, eff, caps));
      ids.splice(start, sub + 1, hOid);
      const onion = st.some((s) => s.kind === StageKind.ONION);
      routes[ri] = {
        ...r,
        caps: onion ? r.caps | RouteCaps.HAS_ONION_WRAPPER : r.caps & ~RouteCaps.HAS_ONION_WRAPPER,
        stages: st,
        handler: wrapped,
        executionTier: onion ? 'tier1-onion' : r.executionTier === 'route-first-lean' ? 'route-first-lean' : 'tier1-direct',
      };
      invR(ri);
      return b;
    },
    addStage(ri, stage, insertIndex) {
      assertMut();
      const r = rAt(ri), label = `${r.method} ${r.pattern}`;
      const { effects, caps } = checkStage(stage, label, false);
      if (stage.kind === StageKind.HANDLER) failIrInv(1, label);
      const st = mutS(ri), ids = idsOf(ri), preLen = preCounts[ri]!;
      let idx = insertIndex;
      if (idx === undefined) {
        idx = st.length;
        for (let i = preLen; i < st.length; i++) if (st[i]!.kind > stage.kind) { idx = i; break; }
      } else if (!Number.isInteger(idx) || idx < preLen || idx > st.length) failIrInv(1, label);
      checkOrder(st, stage, effects, caps, idx, label);
      const newOid = nextOid++;
      st.splice(idx, 0, stage);
      ids.splice(idx, 0, newOid);
      (routeAddedIds[ri] ??= new Set()).add(newOid);
      promoteR(ri, st, r, stage.kind === StageKind.ONION);
      return b;
    },
    addGlobalStage(t, stage) {
      assertMut();
      const g = gList(t);
      const { effects, caps } = checkStage(stage, 'global', true);
      checkOrder(g.s, stage, effects, caps, g.s.length, 'global');
      let guardAt = 0;
      if (typeof t === 'object') for (let i = 0; i <= t.guardSegment; i++) guardAt += guardPre[i]!.length;
      const isRoot = t === 'rootPre', segIdx = typeof t === 'object' ? t.guardSegment : -1;
      let matching: number[] | undefined;
      if (g.pre) {
        matching = [];
        for (let ri = 0; ri < routes.length; ri++) {
          const owner = routeOwner[ri]!;
          if (!(isRoot ? owner === -1 : owner === -1 || segIdx <= owner)) continue;
          const r = routes[ri]!, st = routeStages[ri] ?? r.stages, at = isRoot ? preCounts[ri]! : guardAt;
          checkOrder(st, stage, effects, caps, at, `${r.method} ${r.pattern}`);
          matching.push(ri);
        }
      }
      const oid = assignG(stage);
      g.s.push(stage);
      g.ids.push(oid);
      stackDirty = true;
      stackView = undefined;
      if (matching !== undefined) {
        for (const ri of matching) {
          const st = mutS(ri), at = isRoot ? preCounts[ri]! : guardAt;
          st.splice(at, 0, stage);
          idsOf(ri).splice(at, 0, oid);
          preCounts[ri] = preCounts[ri]! + 1;
          promoteR(ri, st, routes[ri]!, stage.kind === StageKind.ONION);
        }
      }
      return b;
    },
    strengthenAuthPolicy(ri, next) {
      assertMut();
      const r = rAt(ri);
      if (!isRouteAuthPolicy(next)) failIrInv(8);
      const meta = readSafeMeta(r, `${r.method} ${r.pattern}`), cur = readPolicy(meta, true);
      if ((cur !== undefined && !isAuthPolicyPreserved(cur, next)) || (cur === undefined && next === 'public' && isMutatingMethod(r.method))) failIrInv(8);
      if (cur !== next) {
        policyChanged[ri] = 1;
        setMeta(ri, r, meta, { authPolicy: next }, r.caps);
      }
      return b;
    },
    setRouteTraceDisabled(ri) {
      assertMut();
      const r = rAt(ri);
      setMeta(ri, r, readSafeMeta(r, `${r.method} ${r.pattern}`), { trace: false }, r.caps & ~RouteCaps.HAS_TELEMETRY);
      return b;
    },
    setRouteCaps(ri, caps) {
      assertMut();
      const r = rAt(ri);
      if (!isValidRouteCapsMask(caps) || ((r.caps & RouteCaps.HAS_ONION_WRAPPER) !== 0 && (caps & RouteCaps.HAS_ONION_WRAPPER) === 0)) failIrInv(3);
      const meta = readSafeMeta(r, `${r.method} ${r.pattern}`);
      if (meta !== undefined && readOwnProp(meta as object, 'trace') === false && (caps & RouteCaps.HAS_TELEMETRY) !== 0) failIrInv(10);
      routes[ri] = { ...r, caps, executionTier: (caps & RouteCaps.HAS_TELEMETRY) !== 0 && r.executionTier === 'route-first-lean' ? 'tier1-direct' : r.executionTier };
      invR(ri);
      return b;
    },
    setRouteExecutionTier(ri, tier) {
      assertMut();
      const r = rAt(ri);
      if (!isValidExecutionTier(tier) || ((r.caps & RouteCaps.HAS_ONION_WRAPPER) !== 0 && tier !== 'tier1-onion')) failIrInv(3);
      routes[ri] = { ...r, executionTier: tier };
      invR(ri);
      return b;
    },
    setHasTelemetry(v) {
      assertMut();
      if (hasTelemetry && !v) failIrInv(8);
      hasTelemetry = hasTelemetry || v;
      return b;
    },
    setEnvelopeHooks(h) {
      assertMut();
      if (envelopeHooks !== undefined) failPass('Duplicate envelopeHooks.');
      envelopeHooks = h;
      return b;
    },
    addDiagnostic(d) { diagnostics.push(F({ ...d })); return b; },
    seal() {
      if (sealed && result !== undefined) return result;
      sealed = true;
      const hasFb = fallback.length > 0;
      if (options?.hasGlobalFallback !== undefined && options.hasGlobalFallback !== hasFb && !stackDirty) failIrInv(12);
      if (options?.syncDispatchSafe === true && (hasTelemetry || hasFb)) failIrInv(5);

      const seenIds = new Set<number>(), seenKeys = new Set<string>(), seenStages = new Set<object>();
      const checkMetaCycle = createMetaCycleChecker();
      const guards = model?.guardSegments, keyCtx = { caseSensitive, strict };
      const effModel = model !== undefined && stackDirty
        ? { ...model, guardSegments: model.guardSegments.map((seg, i) => ({ ...seg, preStages: guardPre[i] ?? seg.preStages })), rootPreStages: rootPre, postStages: post, fallbackStages: fallback, hasGlobalFallback: hasFb }
        : model;

      const verifyList = (list: readonly StageIR[], label: string, isFb: boolean, capsSet?: Set<SecurityCapability>) =>
        verifyStageList(list, label, isFb, seenStages, capsSet, checkMetaCycle);

      for (let ri = 0; ri < routes.length; ri++) {
        const r = routes[ri]!, label = `${r.method} ${r.pattern}`;
        verifyRouteSafetyFloor(r, label, seenIds, seenKeys, keyCtx, guards);
        const st = routeStages[ri] ?? r.stages;
        const capsSet = policyChanged[ri] === 1 ? new Set<SecurityCapability>() : undefined;
        const { hCount, hFn, onion } = verifyList(st, label, false, capsSet);
        verifyRouteHandlerParity(r, hCount, hFn, onion, label);
        if (effModel !== undefined) {
          const exp = resolveRoutePreStages(r, effModel);
          if (st.length < exp.length + 1 || !exp.every((es, idx) => {
            const a = st[idx];
            return a !== undefined && a.kind === es.kind && stageWrapsOrigin(a.fn, es.fn) && (a.effects ?? 0) === (es.effects ?? 0) && Boolean(a.skipOnBodyless) === Boolean(es.skipOnBodyless);
          })) failIrInv(12, label);
        }
        const frozenMeta = verifyAndFreezeRouteMeta(r, label, checkMetaCycle, capsSet);
        freezeRouteArrays(r, st);
        routes[ri] = F(
          routeStages[ri] !== undefined
            ? (frozenMeta !== undefined ? { ...r, stages: st, metadata: frozenMeta } : { ...r, stages: st })
            : (frozenMeta !== undefined ? { ...r, metadata: frozenMeta } : r)
        );
      }

      const verifyG = (list: StageIR[], label: string) => {
        if (list.length > 0) verifyList(list, label, true);
        return F(list);
      };
      const frozenGuardPre = F(guardPre.map((seg, g) => verifyG(seg, `guard[${String(g)}]`)));
      const frozenRootPre = verifyG(rootPre, 'rootPre');
      const frozenPost = verifyG(post, 'post');
      const frozenFallback = verifyG(fallback, 'fallback');
      F(routes);
      const sealedObj: { ir: CompiledAppIR; stackStages: GlobalStackStages; diagnostics: readonly IrDiagnostic[]; envelopeHooks?: TelemetryEnvelopeHooks } = {
        ir: F({ irSchemaVersion, routes, fallbackStages: frozenFallback, hasTelemetry, isProduction, strict, caseSensitive }),
        stackStages: F({ guardPreStages: frozenGuardPre, rootPreStages: frozenRootPre, postStages: frozenPost, fallbackStages: frozenFallback }),
        diagnostics: F(diagnostics.slice()),
      };
      if (envelopeHooks !== undefined) sealedObj.envelopeHooks = envelopeHooks;
      return (result = F(sealedObj));
    },
  };
  return { builder: b, routeCount: routes.length };
}

export function createPlanBuilder(initialIr: CompiledAppIR, initialStack: GlobalStackStages, options?: PlanBuilderOptions): PlanBuilder {
  return createPlanBuilderInternal(initialIr, initialStack, options).builder;
}

export function runPlanObservers(
  initialIr: CompiledAppIR,
  observers: readonly PlanObserver[],
  context: {
    readonly app: unknown;
    readonly stackStages: GlobalStackStages;
    readonly stackModel?: GlobalStackModel;
    readonly hasGlobalFallback?: boolean;
    readonly syncDispatchSafe?: boolean;
  }
): SealedPlan {
  if (observers.length >= 2) {
    const seen = new Set<string>();
    for (const o of observers) {
      if (seen.has(o.name)) failPass(`Duplicate "${o.name}".`);
      seen.add(o.name);
    }
  }
  const internal = createPlanBuilderInternal(initialIr, context.stackStages, context);
  const b = internal.builder;
  const obsList: PlanObserver[] = [], analyzeList: PlanObserver[] = [];
  for (const o of observers) (o.phase === 'analyze' ? analyzeList : obsList).push(o);
  const sort = (l: PlanObserver[]) => (l.length < 2 ? l : l.sort((a, b) => a.order - b.order));
  const run = (o: PlanObserver, target: PlanBuilder) => {
    try {
      o.observe(target, { app: context.app, stackStages: target.stackStages, routeCount: internal.routeCount });
    } catch (err: unknown) {
      if (err instanceof NextRushError && (err.code === 'NR_IR_SCHEMA_MISMATCH' || err.code === 'NR_IR_INVARIANT_VIOLATION' || err.code === 'NR_IR_PASS_FAILED')) throw err;
      failPass(`Observer "${o.name}": ${err instanceof Error ? err.message : describeThrown(err)}`, err);
    }
  };
  for (const o of sort(obsList)) run(o, b);
  if (analyzeList.length > 0) {
    const reject = (): never => failIrInv(8, 'Analyze-phase PlanObserver cannot mutate the plan.');
    const facade: Record<string, unknown> = {};
    const view = facade as unknown as PlanBuilder;
    for (const k of Object.keys(b)) {
      const d = gopd(b, k);
      if (k === 'addDiagnostic') facade[k] = (d2: IrDiagnostic) => { b.addDiagnostic(d2); return view; };
      else if (d?.get) Object.defineProperty(facade, k, { enumerable: true, get: () => (b as unknown as Record<string, unknown>)[k] });
      else facade[k] = k.startsWith('get') && typeof d?.value === 'function' ? d.value : reject;
    }
    F(facade);
    for (const o of sort(analyzeList)) run(o, view);
  }
  return b.seal();
}
