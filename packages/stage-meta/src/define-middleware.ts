import { readDataProperty } from '@nextrush/http-codec/metadata';
import type {
  Middleware,
  MiddlewareMeta,
  SecurityAuditCheck,
  SecurityCapability,
  StageEffectsMask,
  StageKindValue,
} from '@nextrush/types';
import {
  SKIP_BODYLESS_FORBIDDEN_EFFECTS_MASK,
  StageEffects,
  StageKind,
} from './constants.js';
import {
  MIDDLEWARE_META,
  SECURITY_AUDIT,
  STAGE_DESCRIPTOR_VERSION_KEY,
} from './symbols.js';
import {
  classifySecurityCapabilities,
  classifyStageEffects,
  classifyStageKind,
  isSecurityCapability,
  isValidStageEffectsMask,
  isValidStageKind,
  markSkipOnBodyless,
  stampMiddlewareMeta,
  tagSecurityCapabilities,
  tagStage,
  tagStageEffects,
} from './tagging.js';

export const STAGE_DESCRIPTOR_SCHEMA = 'nextrush.stage.descriptor.v1' as const;

export interface StageDescriptor {
  readonly schema: typeof STAGE_DESCRIPTOR_SCHEMA;
  readonly name: string;
  readonly category?: MiddlewareMeta['category'];
  readonly kind: StageKindValue;
  readonly effects: StageEffectsMask;
  readonly capabilities: readonly SecurityCapability[];
  readonly skipOnBodyless: boolean;
}

export interface DefineMiddlewareOptions {
  readonly name: string;
  readonly category?: MiddlewareMeta['category'];
  readonly kind?: StageKindValue;
  readonly effects?: StageEffectsMask;
  readonly capabilities?: readonly SecurityCapability[];
  readonly skipOnBodyless?: boolean;
  readonly audit?: SecurityAuditCheck;
}

const DESCRIPTORS = new WeakMap<Middleware, StageDescriptor>();

function readValidatedDescriptor(value: unknown): StageDescriptor | undefined {
  if (typeof value !== 'object' || value === null) return undefined;
  if (!Object.isFrozen(value)) return undefined;

  const schema = readDataProperty(value, 'schema', 1);
  if (schema !== STAGE_DESCRIPTOR_SCHEMA) return undefined;

  const name = readDataProperty(value, 'name', 1);
  if (typeof name !== 'string' || name.trim().length === 0) return undefined;

  const kind = readDataProperty(value, 'kind', 1);
  if (!isValidStageKind(kind)) return undefined;

  const effects = readDataProperty(value, 'effects', 1);
  if (!isValidStageEffectsMask(effects)) return undefined;

  const skipOnBodyless = readDataProperty(value, 'skipOnBodyless', 1);
  if (typeof skipOnBodyless !== 'boolean') return undefined;
  if (skipOnBodyless && (effects & SKIP_BODYLESS_FORBIDDEN_EFFECTS_MASK) !== 0) {
    return undefined;
  }

  const rawCaps = readDataProperty(value, 'capabilities', 1);
  if (!Array.isArray(rawCaps) || !Object.isFrozen(rawCaps)) return undefined;
  const caps: SecurityCapability[] = [];
  for (const cap of rawCaps) {
    if (!isSecurityCapability(cap)) return undefined;
    caps.push(cap);
  }

  const category = readDataProperty(value, 'category', 1);
  return Object.freeze({
    schema: STAGE_DESCRIPTOR_SCHEMA,
    name,
    ...(typeof category === 'string' ? { category } : {}),
    kind,
    effects,
    capabilities: Object.freeze(caps),
    skipOnBodyless,
  });
}

function assertConfigurableSlot(fn: object, key: symbol, label: string): void {
  const existing = Object.getOwnPropertyDescriptor(fn, key);
  if (existing?.configurable === false) {
    // ax-allow: web-spec
    throw new TypeError(`defineMiddleware(${label}): cannot redefine non-configurable property.`);
  }
}

export function defineMiddleware<T extends Middleware>(
  fn: T,
  options: DefineMiddlewareOptions
): T {
  if (typeof fn !== 'function') {
    // ax-allow: web-spec
    throw new TypeError(`defineMiddleware(): expected middleware function, got ${typeof fn}.`);
  }
  const rawOptions: unknown = options;
  if (rawOptions === null || typeof rawOptions !== 'object') {
    // ax-allow: web-spec
    throw new TypeError('defineMiddleware(): options must be an object.');
  }
  if (typeof options.name !== 'string' || options.name.trim().length === 0) {
    // ax-allow: web-spec
    throw new RangeError('defineMiddleware(): name must be a non-empty string.');
  }
  if (options.audit !== undefined && typeof options.audit !== 'function') {
    // ax-allow: web-spec
    throw new TypeError(`defineMiddleware(${options.name}): audit must be a function.`);
  }

  const kind = options.kind ?? StageKind.ONION;
  const effects = options.effects ?? StageEffects.NONE;
  const skipOnBodyless = options.skipOnBodyless === true;

  if (!isValidStageKind(kind)) {
    // ax-allow: web-spec
    throw new RangeError(
      `defineMiddleware(${options.name}): invalid StageKind ${String(kind)}.`
    );
  }
  if (!isValidStageEffectsMask(effects)) {
    // ax-allow: web-spec
    throw new RangeError(
      `defineMiddleware(${options.name}): invalid StageEffects mask ${String(effects)}.`
    );
  }
  if (options.capabilities !== undefined) {
    for (const cap of options.capabilities) {
      if (!isSecurityCapability(cap)) {
        // ax-allow: web-spec
        throw new RangeError(
          `defineMiddleware(${options.name}): invalid SecurityCapability "${String(cap)}".`
        );
      }
    }
  }
  const mergedEffects = classifyStageEffects(fn) | effects;
  if (skipOnBodyless && (mergedEffects & SKIP_BODYLESS_FORBIDDEN_EFFECTS_MASK) !== 0) {
    // ax-allow: web-spec
    throw new RangeError(
      `defineMiddleware(${options.name}): skipOnBodyless cannot be combined with authn, authz, identity-parsing, or rate-limit effects.`
    );
  }
  if (!Object.isExtensible(fn)) {
    // ax-allow: web-spec
    throw new TypeError(
      `defineMiddleware(${options.name}): middleware function must be extensible.`
    );
  }

  assertConfigurableSlot(fn, MIDDLEWARE_META, options.name);
  if (options.audit !== undefined) {
    assertConfigurableSlot(fn, SECURITY_AUDIT, options.name);
  }
  assertConfigurableSlot(fn, STAGE_DESCRIPTOR_VERSION_KEY, options.name);

  tagStage(fn, kind);
  if (effects !== StageEffects.NONE) {
    tagStageEffects(fn, effects);
  }
  if (options.capabilities !== undefined && options.capabilities.length > 0) {
    tagSecurityCapabilities(fn, options.capabilities);
  }
  if (skipOnBodyless) {
    markSkipOnBodyless(fn);
  }
  stampMiddlewareMeta(
    fn,
    options.category !== undefined
      ? { name: options.name, category: options.category }
      : { name: options.name }
  );
  if (options.audit !== undefined) {
    Object.defineProperty(fn, SECURITY_AUDIT, {
      value: options.audit,
      enumerable: false,
    });
  }

  const capabilities = Object.freeze(classifySecurityCapabilities(fn));
  const descriptor: StageDescriptor = Object.freeze({
    schema: STAGE_DESCRIPTOR_SCHEMA,
    name: options.name,
    ...(options.category !== undefined ? { category: options.category } : {}),
    kind: classifyStageKind(fn),
    effects: classifyStageEffects(fn),
    capabilities,
    skipOnBodyless,
  });

  DESCRIPTORS.set(fn, descriptor);
  // Single versioned symbol guard preserves descriptor lookup across dual-loaded ESM graphs.
  Object.defineProperty(fn, STAGE_DESCRIPTOR_VERSION_KEY, {
    value: descriptor,
    enumerable: false,
  });

  return fn;
}

export function readStageDescriptor(fn: Middleware): StageDescriptor | undefined {
  if (typeof fn !== 'function') return undefined;
  const cached = DESCRIPTORS.get(fn);
  if (cached !== undefined) return cached;
  let own: PropertyDescriptor | undefined;
  try {
    own = Object.getOwnPropertyDescriptor(fn, STAGE_DESCRIPTOR_VERSION_KEY);
  } catch {
    return undefined;
  }
  if (own === undefined || !('value' in own)) return undefined;
  return readValidatedDescriptor(own.value);
}
