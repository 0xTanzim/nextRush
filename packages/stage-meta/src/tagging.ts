import type {
  ExecutionTier,
  Middleware,
  MiddlewareMeta,
  RouteCapsMask,
  SecurityCapability,
  StageEffectsMask,
  StageIR,
  StageKindValue,
} from '@nextrush/types';
import {
  ROUTE_CAPS_ALL_MASK,
  SECURITY_CAPABILITIES,
  STAGE_EFFECTS_ALL_MASK,
  StageEffects,
  StageKind,
} from './constants.js';
import {
  GUARD_DENY_STATUS_KEY,
  GUARD_SKIP_ON_OPTIONAL_KEY,
  GUARD_SKIP_ON_PUBLIC_KEY,
  MIDDLEWARE_META,
  MIDDLEWARE_NAME_KEY,
  ROUTE_METADATA,
  SKIP_ON_BODYLESS,
  STAGE_EFFECTS,
  STAGE_KIND,
  STAGE_SECURITY_CAPABILITIES,
  TENANCY_STAGE_KEY,
  WRAPPED_STAGE_ORIGINS_KEY,
} from './symbols.js';

export interface StampMiddlewareMetaOptions {
  readonly configurable?: boolean;
}

export function stampMiddlewareMeta<T extends object>(
  fn: T,
  meta: MiddlewareMeta,
  options?: StampMiddlewareMetaOptions
): T {
  Object.defineProperty(fn, MIDDLEWARE_META, {
    value: meta,
    enumerable: false,
    ...(options?.configurable === true ? { configurable: true } : {}),
  });
  return fn;
}

export function isValidStageEffectsMask(value: unknown): value is StageEffectsMask {
  return typeof value === 'number' && (value & STAGE_EFFECTS_ALL_MASK) === value;
}

export function isValidRouteCapsMask(value: unknown): value is RouteCapsMask {
  return typeof value === 'number' && (value & ROUTE_CAPS_ALL_MASK) === value;
}

export function isValidStageKind(value: unknown): value is StageKindValue {
  return typeof value === 'number' && (value & 0x07) === value;
}

export function isValidExecutionTier(value: unknown): value is ExecutionTier {
  return (
    typeof value === 'string' &&
    (value === 'route-first-lean' || value === 'tier1-direct' || value === 'tier1-onion')
  );
}

export function tagStage<T extends Middleware>(fn: T, kind: StageKindValue): T {
  if (!isValidStageKind(kind)) {
    // ax-allow: web-spec
    throw new RangeError(
      `Invalid StageKind ${String(kind)}; expected an integer in [0, 7] (StageKind.ONION..StageKind.FILTER).`
    );
  }
  (fn as unknown as Record<symbol, StageKindValue>)[STAGE_KIND] = (kind | 0) as StageKindValue;
  return fn;
}

export function tagStageEffects<T extends Middleware>(fn: T, effects: StageEffectsMask): T {
  if (!isValidStageEffectsMask(effects)) {
    // ax-allow: web-spec
    throw new RangeError(
      `Invalid StageEffects mask ${String(effects)}; expected a non-negative integer bitmask within 0x${STAGE_EFFECTS_ALL_MASK.toString(16)}.`
    );
  }
  const slot = fn as unknown as Record<symbol, unknown>;
  const stored = slot[STAGE_EFFECTS];
  const base = isValidStageEffectsMask(stored) ? stored : 0;
  slot[STAGE_EFFECTS] = base | effects;
  return fn;
}

export function classifyStageEffects(fn: Middleware): StageEffectsMask {
  const tagged = (fn as unknown as Record<symbol, unknown>)[STAGE_EFFECTS];
  if (!isValidStageEffectsMask(tagged)) return StageEffects.NONE;
  return tagged;
}

const VALID_SECURITY_CAPABILITIES: ReadonlySet<string> = /* @__PURE__ */ new Set<string>(
  SECURITY_CAPABILITIES
);

export function isSecurityCapability(value: unknown): value is SecurityCapability {
  return typeof value === 'string' && VALID_SECURITY_CAPABILITIES.has(value);
}

function addEffectDerivedCapabilities(
  effects: StageEffectsMask,
  target: Set<SecurityCapability>
): void {
  if ((effects & StageEffects.ENFORCES_AUTHN) !== 0) target.add('authn');
  if ((effects & StageEffects.ENFORCES_AUTHZ) !== 0) target.add('authz');
  if ((effects & StageEffects.RATE_LIMITS) !== 0) target.add('rate-limit');
}

function readStoredSecurityCapabilities(fn: Middleware): readonly SecurityCapability[] {
  const stored = (fn as unknown as Record<symbol, unknown>)[STAGE_SECURITY_CAPABILITIES];
  if (!Array.isArray(stored)) return [];
  const valid: SecurityCapability[] = [];
  for (const item of stored) {
    if (isSecurityCapability(item)) valid.push(item);
  }
  return valid;
}

export function tagSecurityCapabilities<T extends Middleware>(
  fn: T,
  capabilities: readonly SecurityCapability[]
): T {
  const merged = new Set<SecurityCapability>(readStoredSecurityCapabilities(fn));
  for (const cap of capabilities) {
    if (!isSecurityCapability(cap)) {
      // ax-allow: web-spec
      throw new RangeError(
        `Invalid SecurityCapability "${String(cap)}"; expected one of: ${SECURITY_CAPABILITIES.join(', ')}.`
      );
    }
    merged.add(cap);
  }
  if (merged.size > 0) {
    (fn as unknown as Record<symbol, readonly SecurityCapability[]>)[STAGE_SECURITY_CAPABILITIES] =
      Object.freeze(Array.from(merged).sort());
  }
  return fn;
}

export function classifySecurityCapabilities(fn: Middleware): readonly SecurityCapability[] {
  const merged = new Set<SecurityCapability>(readStoredSecurityCapabilities(fn));
  addEffectDerivedCapabilities(classifyStageEffects(fn), merged);
  if (merged.size === 0) return [];
  return Array.from(merged).sort();
}

export function classifyStageKind(fn: Middleware): StageKindValue {
  const tagged = (fn as unknown as Record<symbol, unknown>)[STAGE_KIND];
  if (isValidStageKind(tagged)) {
    return tagged;
  }
  return StageKind.ONION;
}

export function markSkipOnBodyless<T extends Middleware>(fn: T): T {
  (fn as unknown as Record<symbol, boolean>)[SKIP_ON_BODYLESS] = true;
  return fn;
}

export function recordWrappedStageOrigins<T extends Middleware>(
  wrapped: T,
  origins: readonly Middleware[],
  effects?: StageEffectsMask,
  capabilities?: readonly SecurityCapability[]
): T {
  const slot = wrapped as unknown as Record<symbol, unknown>;
  const existing = slot[WRAPPED_STAGE_ORIGINS_KEY];
  const merged: unknown[] = Array.isArray(existing)
    ? [...(existing as unknown[]), ...origins]
    : [...origins];
  slot[WRAPPED_STAGE_ORIGINS_KEY] = merged;
  if (effects !== undefined && effects !== StageEffects.NONE) {
    tagStageEffects(wrapped, effects);
  }
  const inheritedCaps = new Set<SecurityCapability>();
  if (capabilities !== undefined) {
    for (const cap of capabilities) inheritedCaps.add(cap);
  }
  for (const origin of origins) {
    if (typeof origin !== 'function') continue;
    for (const cap of classifySecurityCapabilities(origin)) inheritedCaps.add(cap);
  }
  if (inheritedCaps.size > 0) {
    tagSecurityCapabilities(wrapped, Array.from(inheritedCaps));
  }
  return wrapped;
}

export function forwardStageMeta<T extends Middleware>(source: Middleware, target: T): T {
  const src = source as unknown as Record<symbol, unknown>;
  const dst = target as unknown as Record<symbol, unknown>;
  if (isValidStageKind(src[STAGE_KIND]) && !isValidStageKind(dst[STAGE_KIND])) {
    dst[STAGE_KIND] = src[STAGE_KIND];
  }
  const srcEffects = src[STAGE_EFFECTS];
  if (isValidStageEffectsMask(srcEffects) && srcEffects !== StageEffects.NONE) {
    tagStageEffects(target, srcEffects);
  }
  const srcCaps = readStoredSecurityCapabilities(source);
  if (srcCaps.length > 0) {
    tagSecurityCapabilities(target, srcCaps);
  }
  if (
    typeof src[GUARD_DENY_STATUS_KEY] === 'number' &&
    dst[GUARD_DENY_STATUS_KEY] === undefined
  ) {
    Object.defineProperty(target, GUARD_DENY_STATUS_KEY, {
      value: src[GUARD_DENY_STATUS_KEY],
      enumerable: false,
      configurable: true,
    });
  }
  if (src[GUARD_SKIP_ON_PUBLIC_KEY] === true && dst[GUARD_SKIP_ON_PUBLIC_KEY] === undefined) {
    Object.defineProperty(target, GUARD_SKIP_ON_PUBLIC_KEY, {
      value: true,
      enumerable: false,
      configurable: true,
    });
  }
  if (src[GUARD_SKIP_ON_OPTIONAL_KEY] === true && dst[GUARD_SKIP_ON_OPTIONAL_KEY] === undefined) {
    Object.defineProperty(target, GUARD_SKIP_ON_OPTIONAL_KEY, {
      value: true,
      enumerable: false,
      configurable: true,
    });
  }
  if (src[SKIP_ON_BODYLESS] === true && dst[SKIP_ON_BODYLESS] === undefined) {
    dst[SKIP_ON_BODYLESS] = true;
  }
  if (src[ROUTE_METADATA] !== undefined && dst[ROUTE_METADATA] === undefined) {
    Object.defineProperty(target, ROUTE_METADATA, {
      value: src[ROUTE_METADATA],
      enumerable: false,
      configurable: true,
    });
  }
  if (src[MIDDLEWARE_META] !== undefined && dst[MIDDLEWARE_META] === undefined) {
    Object.defineProperty(target, MIDDLEWARE_META, {
      value: src[MIDDLEWARE_META],
      enumerable: false,
      configurable: true,
    });
  }
  if (typeof src[MIDDLEWARE_NAME_KEY] === 'string' && dst[MIDDLEWARE_NAME_KEY] === undefined) {
    Object.defineProperty(target, MIDDLEWARE_NAME_KEY, {
      value: src[MIDDLEWARE_NAME_KEY],
      enumerable: false,
      configurable: true,
    });
  }
  if (src[TENANCY_STAGE_KEY] === true && dst[TENANCY_STAGE_KEY] === undefined) {
    Object.defineProperty(target, TENANCY_STAGE_KEY, {
      value: true,
      enumerable: false,
      configurable: true,
    });
  }
  return recordWrappedStageOrigins(target, [source]);
}

export function isTenancyStage(
  stageFn: unknown,
  visited = new Set<unknown>()
): boolean {
  if (typeof stageFn !== 'function' || visited.has(stageFn)) return false;
  visited.add(stageFn);
  const slot = stageFn as unknown as Record<symbol, unknown>;
  if (slot[TENANCY_STAGE_KEY] === true) return true;
  const origins = slot[WRAPPED_STAGE_ORIGINS_KEY];
  if (!Array.isArray(origins)) return false;
  for (const origin of origins) {
    if (isTenancyStage(origin, visited)) return true;
  }
  return false;
}

export function stageWrapsOrigin(
  stageFn: unknown,
  target: unknown,
  visited = new Set<unknown>()
): boolean {
  if (stageFn === target) return true;
  if (typeof stageFn !== 'function' || visited.has(stageFn)) return false;
  visited.add(stageFn);
  const origins = (stageFn as unknown as Record<symbol, unknown>)[WRAPPED_STAGE_ORIGINS_KEY];
  if (!Array.isArray(origins)) return false;
  for (const origin of origins) {
    if (stageWrapsOrigin(origin, target, visited)) return true;
  }
  return false;
}

function middlewareName(fn: Middleware, index: number): string {
  const customName = (fn as unknown as Record<symbol, unknown>)[MIDDLEWARE_NAME_KEY];
  if (typeof customName === 'string' && customName.length > 0) return customName;
  if (typeof fn.name === 'string' && fn.name.length > 0) return fn.name;
  return `middleware#${String(index)}`;
}

export function toStageIR(fn: Middleware, index = 0): StageIR {
  const stage: StageIR = { kind: classifyStageKind(fn), name: middlewareName(fn, index), fn };
  const skipOnBodyless = (fn as unknown as Record<symbol, unknown>)[SKIP_ON_BODYLESS] === true;
  const effects = classifyStageEffects(fn);
  const securityCapabilities = classifySecurityCapabilities(fn);
  const hasEffects = effects !== StageEffects.NONE;
  const hasCaps = securityCapabilities.length > 0;
  if (!skipOnBodyless && !hasEffects && !hasCaps) return stage;
  return {
    ...stage,
    ...(skipOnBodyless ? { skipOnBodyless: true } : {}),
    ...(hasEffects ? { effects } : {}),
    ...(hasCaps ? { securityCapabilities } : {}),
  };
}

const CLASS_PRE = /* @__PURE__ */ new WeakMap<
  (...args: never[]) => unknown,
  readonly Middleware[]
>();

export function registerClassLoweredPreStages(
  handler: Middleware,
  preStages: readonly Middleware[]
): void {
  if (typeof handler === 'function' && preStages.length > 0 && !CLASS_PRE.has(handler)) {
    CLASS_PRE.set(handler, Object.freeze(preStages.slice()));
  }
}

export function readClassLoweredPreStages(handler: unknown): readonly Middleware[] | undefined {
  return typeof handler === 'function' ? CLASS_PRE.get(handler as (...args: never[]) => unknown) : undefined;
}
