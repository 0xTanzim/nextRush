import { MissingDependencyMetadataError } from './errors.js';
import { DI_TOKEN } from '@nextrush/stage-meta';
import { unwrapToken } from './token.js';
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
  lazy?: boolean;
  configPrefix?: string;
  injectable: boolean;
}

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
  lazy?: boolean,
): void {
  const rec = getOrCreateServiceMeta(target);
  rec.type = type;
  rec.scope = scope;
  rec.injectable = true;
  if (configPrefix !== undefined) {
    rec.configPrefix = configPrefix;
  }
  if (lazy !== undefined) {
    rec.lazy = lazy;
  }
}

export function hasServiceMetadata(target: object): boolean {
  return serviceMetaStore.get(target)?.type !== undefined;
}

export function getServiceType(target: object): ServiceKind | undefined {
  return serviceMetaStore.get(target)?.type;
}

export function getServiceScope(target: object): Scope | undefined {
  return serviceMetaStore.get(target)?.scope;
}

export function isServiceLazy(target: object): boolean {
  return Boolean(serviceMetaStore.get(target)?.lazy);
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
  if (typeof spec === 'object') {
    // Check DI_TOKEN before 'token' in spec so config objects with a `token` field do not collide.
    if (DI_TOKEN in spec) {
      return {
        token: unwrapToken(spec),
        optional: false,
      };
    }
    if ('token' in spec && !isDelayedToken(spec)) {
      return {
        token: spec.token,
        optional: Boolean(spec.optional),
      };
    }
  }
  return {
    token: spec,
    optional: false,
  };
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

  let maxIndex = -1;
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
    const token = explicitTokens?.get(i);
    const optional = Boolean(optionalSet?.has(i));

    if (token !== undefined) {
      descriptors.push({ token, optional });
    } else if (optional) {
      descriptors.push({ token: UNRESOLVED_OPTIONAL_TOKEN, optional: true });
    } else {
      descriptors.push({
        token: Symbol(`UnresolvableParam[${target.name}#${String(i)}]`),
        optional: false,
      });
    }
  }

  return descriptors;
}

export function readDependencies(target: Constructor): readonly InjectionDescriptor[] {
  const own = readOwnExplicitDependencies(target);
  if (own !== undefined) {
    return own;
  }

  if (target.length > 0) {
    throw new MissingDependencyMetadataError(
      target.name || '<AnonymousClass>',
      target.length,
    );
  }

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
