import { MissingDependencyMetadataError } from './errors.js';
import type {
  Constructor,
  DelayedToken,
  DependencySpec,
  InjectionDescriptor,
  Scope,
  ServiceKind,
  StaticInjectableConstructor,
  Token,
} from './types.js';

/**
 * Canonical metadata key symbols exported for introspection and compatibility.
 */
export const METADATA_KEYS = Object.freeze({
  SERVICE_TYPE: Symbol.for('nextrush:di:serviceType'),
  SERVICE_SCOPE: Symbol.for('nextrush:di:serviceScope'),
  CONFIG_PREFIX: Symbol.for('nextrush:di:configPrefix'),
  INJECTABLE: Symbol.for('nextrush:di:injectable'),
  INJECT_TOKENS: Symbol.for('nextrush:di:injectTokens'),
  OPTIONAL_PARAMS: Symbol.for('nextrush:di:optionalParams'),
});

interface ServiceMetaRecord {
  type?: ServiceKind;
  scope?: Scope;
  configPrefix?: string;
  injectable: boolean;
}

/**
 * Single isolated metadata & optional reflection boundary (ADR-0004).
 *
 * Uses WeakMaps so `@nextrush/di` works natively with ZERO `reflect-metadata`
 * in Node native TS stripping, tsx, esbuild, Bun, Deno, and Edge Workers.
 * If legacy `Reflect.getMetadata('design:paramtypes', target)` IS available in
 * the host runtime, it is read strictly here as a fallback.
 */
const serviceMetaStore = new WeakMap<object, ServiceMetaRecord>();
const explicitInjectStore = new WeakMap<object, Map<number, Token | DelayedToken>>();
const optionalParamStore = new WeakMap<object, Set<number>>();

function getOrCreateServiceMeta(target: object): ServiceMetaRecord {
  let rec = serviceMetaStore.get(target);
  if (!rec) {
    rec = { injectable: false };
    serviceMetaStore.set(target, rec);
  }
  return rec;
}

export function setServiceMetadata(
  target: object,
  type: ServiceKind,
  scope: Scope = 'singleton',
  configPrefix?: string,
): void {
  const rec = getOrCreateServiceMeta(target);
  rec.type = type;
  rec.scope = scope;
  rec.injectable = true;
  if (configPrefix !== undefined) {
    rec.configPrefix = configPrefix;
  }
}

export function hasServiceMetadata(target: object): boolean {
  const rec = serviceMetaStore.get(target);
  return Boolean(rec && rec.type !== undefined);
}

export function getServiceType(target: object): ServiceKind | undefined {
  return serviceMetaStore.get(target)?.type;
}

export function getServiceScope(target: object): Scope | undefined {
  return serviceMetaStore.get(target)?.scope;
}

export function getConfigPrefix(target: object): string | undefined {
  return serviceMetaStore.get(target)?.configPrefix;
}

export function markInjectable(target: object): void {
  const rec = getOrCreateServiceMeta(target);
  rec.injectable = true;
}

export function isMarkedInjectable(target: object): boolean {
  return Boolean(serviceMetaStore.get(target)?.injectable);
}

export function setInjectToken(
  target: object,
  parameterIndex: number,
  token: Token | DelayedToken,
): void {
  let map = explicitInjectStore.get(target);
  if (!map) {
    map = new Map();
    explicitInjectStore.set(target, map);
  }
  map.set(parameterIndex, token);
}

export function markParameterOptional(target: object, parameterIndex: number): void {
  let set = optionalParamStore.get(target);
  if (!set) {
    set = new Set();
    optionalParamStore.set(target, set);
  }
  set.add(parameterIndex);
}

export function isParameterOptional(target: object, parameterIndex: number): boolean {
  return Boolean(optionalParamStore.get(target)?.has(parameterIndex));
}

export function getOptionalParams(target: object): number[] {
  const set = optionalParamStore.get(target);
  return set ? Array.from(set).sort((a, b) => a - b) : [];
}

export function isDelayedToken(value: unknown): value is DelayedToken {
  return (
    typeof value === 'object' &&
    value !== null &&
    '__nextrushDelay' in value &&
    (value as { __nextrushDelay?: unknown }).__nextrushDelay === true
  );
}

export function unwrapDelayedToken<T>(delayed: DelayedToken<T>): Constructor<T> {
  return delayed.forwardRef();
}

export function normalizeDependencySpec(spec: DependencySpec): InjectionDescriptor {
  if (
    typeof spec === 'object' &&
    spec !== null &&
    'token' in spec &&
    !isDelayedToken(spec)
  ) {
    return {
      token: spec.token,
      optional: Boolean(spec.optional),
    };
  }
  return {
    token: spec as Token | DelayedToken,
    optional: false,
  };
}

/**
 * Isolated optional Reflect metadata probe (never throws if reflect-metadata
 * is absent; never called on the request hot path).
 * Uses `getOwnMetadata` when available to avoid inheriting a parent class's
 * constructor parameter types onto a subclass that defines its own constructor.
 */
function readLegacyDesignParamTypes(target: object): readonly unknown[] | undefined {
  const reflectWithMetadata = Reflect as unknown as {
    getOwnMetadata?: (key: string, target: object) => unknown;
    getMetadata?: (key: string, target: object) => unknown;
  };
  if (typeof reflectWithMetadata.getOwnMetadata === 'function') {
    const own = reflectWithMetadata.getOwnMetadata('design:paramtypes', target);
    return Array.isArray(own) ? own : undefined;
  }
  if (typeof reflectWithMetadata.getMetadata === 'function') {
    const paramTypes = reflectWithMetadata.getMetadata('design:paramtypes', target);
    return Array.isArray(paramTypes) ? paramTypes : undefined;
  }
  return undefined;
}

function normalizeStaticInject(
  target: object,
  staticInject: readonly DependencySpec[],
): readonly InjectionDescriptor[] {
  const optionalSet = optionalParamStore.get(target);
  return staticInject.map((spec, index) => {
    const normalized = normalizeDependencySpec(spec);
    if (optionalSet?.has(index) && !normalized.optional) {
      return { token: normalized.token, optional: true };
    }
    return normalized;
  });
}

function readOwnExplicitDependencies(target: Constructor): readonly InjectionDescriptor[] | undefined {
  if (Object.hasOwn(target, 'inject')) {
    const ownStatic = (target as StaticInjectableConstructor).inject;
    if (Array.isArray(ownStatic)) {
      return normalizeStaticInject(target, ownStatic);
    }
  }

  const explicitTokens = explicitInjectStore.get(target);
  const optionalSet = optionalParamStore.get(target);
  const designParamTypes = readLegacyDesignParamTypes(target);

  let maxIndex = -1;
  if (designParamTypes && designParamTypes.length > 0) {
    maxIndex = Math.max(maxIndex, designParamTypes.length - 1);
  }
  if (explicitTokens) {
    for (const idx of explicitTokens.keys()) {
      if (idx > maxIndex) maxIndex = idx;
    }
  }
  if (optionalSet) {
    for (const idx of optionalSet.values()) {
      if (idx > maxIndex) maxIndex = idx;
    }
  }

  if (maxIndex < 0) {
    return undefined;
  }

  const descriptors: InjectionDescriptor[] = [];
  for (let i = 0; i <= maxIndex; i++) {
    const explicit = explicitTokens?.get(i);
    const reflected = designParamTypes?.[i];
    const token = explicit ?? (isValidReflectedToken(reflected) ? reflected : undefined);
    const optional = Boolean(optionalSet?.has(i));

    if (token !== undefined) {
      descriptors.push({ token, optional });
    } else if (optional) {
      // Optional parameter with no resolvable token resolves cleanly to undefined.
      descriptors.push({ token: UNRESOLVED_OPTIONAL_TOKEN, optional: true });
    } else {
      descriptors.push({
        token: Symbol(`UnresolvableParam[${target.name}#${i}]`),
        optional: false,
      });
    }
  }

  return descriptors;
}

/**
 * Resolves constructor dependencies for a class in deterministic priority order:
 *  1. Own `static readonly inject = [...]` (zero-reflection, fastest, bundler-safe)
 *  2. Own `@inject(Token)` + `@Optional()` WeakMap parameter metadata
 *  3. Own `Reflect.getOwnMetadata('design:paramtypes', target)` fallback
 *  4. Inherited base-class metadata ONLY when subclass declares no own metadata
 *     and has `target.length === 0` (implicit `constructor(...args) { super(...args) }`).
 */
export function readDependencies(target: Constructor): readonly InjectionDescriptor[] {
  const own = readOwnExplicitDependencies(target);
  if (own !== undefined) {
    return own;
  }

  // If subclass has own constructor params (> 0) with no metadata, fail fast immediately
  // rather than silently inheriting a mismatched base class's dependency list!
  if (target.length > 0) {
    throw new MissingDependencyMetadataError(
      target.name || '<AnonymousClass>',
      target.length,
    );
  }

  // Walk prototype chain for implicit inherited constructors (`class Child extends Base {}`).
  let parent: unknown = Object.getPrototypeOf(target);
  while (typeof parent === 'function' && parent !== Function.prototype && parent !== Object) {
    const inherited = readOwnExplicitDependencies(parent as Constructor);
    if (inherited !== undefined) {
      return inherited;
    }
    if ((parent as Constructor).length > 0) {
      throw new MissingDependencyMetadataError(
        target.name || '<AnonymousClass>',
        (parent as Constructor).length,
      );
    }
    parent = Object.getPrototypeOf(parent);
  }

  return [];
}

const UNRESOLVED_OPTIONAL_TOKEN = Symbol('nextrush:di:unresolvedOptional');

function isValidReflectedToken(value: unknown): value is Token {
  if (typeof value !== 'function') return false;
  // Built-in JS primitives emitted by emitDecoratorMetadata cannot be auto-injected.
  if (
    value === Object ||
    value === String ||
    value === Number ||
    value === Boolean ||
    value === Array ||
    value === Function ||
    value === Symbol
  ) {
    return false;
  }
  return true;
}
