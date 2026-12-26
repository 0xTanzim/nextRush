import { readDataProperty, readDescriptorChain } from '@nextrush/http-codec/metadata';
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
  SKIP_ON_BODYLESS,
  STAGE_DESCRIPTOR_VERSION_KEY,
  STAGE_EFFECTS,
  STAGE_KIND,
  STAGE_SECURITY_CAPABILITIES,
} from './symbols.js';
import {
  isSecurityCapability,
  isValidStageEffectsMask,
  isValidStageKind,
  stampMiddlewareMeta,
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

const DESCRIPTORS = /* @__PURE__ */ new WeakMap<Middleware, StageDescriptor>();

function readValidatedDescriptor(value: unknown): StageDescriptor | undefined {
  if (typeof value !== 'object' || value === null) return undefined;
  let frozen = false;
  try {
    frozen = Object.isFrozen(value);
  } catch {
    return undefined;
  }
  if (!frozen) return undefined;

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
  const caps: SecurityCapability[] = [];
  try {
    if (!Array.isArray(rawCaps) || !Object.isFrozen(rawCaps)) return undefined;
    for (const cap of rawCaps) {
      if (!isSecurityCapability(cap)) return undefined;
      caps.push(cap);
    }
  } catch {
    return undefined;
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

interface SlotPreflight {
  readonly key: symbol;
  readonly own: PropertyDescriptor | undefined;
  readonly value: unknown;
}

function preflightSlot(
  fn: object,
  key: symbol,
  label: string,
  mode: 'assign' | 'define' | 'read-only'
): SlotPreflight {
  const result = readDescriptorChain(fn, key);
  if (result.status === 'error') {
    // ax-allow: web-spec
    throw new TypeError(`defineMiddleware(${label}): cannot inspect slot ${String(key)}.`, {
      cause: result.error,
    });
  }
  if (result.status === 'depth-exceeded') {
    // ax-allow: web-spec
    throw new TypeError(
      `defineMiddleware(${label}): prototype chain too deep to validate slot ${String(key)}.`
    );
  }
  if (result.status === 'absent') {
    return { key, own: undefined, value: undefined };
  }
  const { descriptor, isOwn } = result;
  if (!('value' in descriptor)) {
    // ax-allow: web-spec
    throw new TypeError(`defineMiddleware(${label}): slot ${String(key)} must not be an accessor.`);
  }
  if (mode === 'assign') {
    if (isOwn && descriptor.configurable === false) {
      // ax-allow: web-spec
      throw new TypeError(`defineMiddleware(${label}): cannot redefine non-configurable property.`);
    }
    if (descriptor.writable === false) {
      // ax-allow: web-spec
      throw new TypeError(`defineMiddleware(${label}): cannot write non-writable property.`);
    }
  } else if (mode === 'define') {
    if (isOwn && descriptor.configurable === false) {
      // ax-allow: web-spec
      throw new TypeError(`defineMiddleware(${label}): cannot redefine non-configurable property.`);
    }
    if (!isOwn && descriptor.writable === false) {
      // ax-allow: web-spec
      throw new TypeError(`defineMiddleware(${label}): cannot write non-writable property.`);
    }
  }
  return {
    key,
    own: isOwn ? descriptor : undefined,
    value: descriptor.value,
  };
}

function snapshotCapabilitiesOption(
  rawCapabilities: readonly SecurityCapability[] | undefined,
  label: string
): readonly SecurityCapability[] | undefined {
  if (rawCapabilities === undefined) return undefined;
  const snapshot: SecurityCapability[] = [];
  for (const cap of rawCapabilities) {
    if (!isSecurityCapability(cap)) {
      // ax-allow: web-spec
      throw new RangeError(
        `defineMiddleware(${label}): invalid SecurityCapability "${String(cap)}".`
      );
    }
    snapshot.push(cap);
  }
  return snapshot;
}

function readStoredCapabilitiesFromValue(value: unknown, label: string): SecurityCapability[] {
  if (value === undefined) return [];
  const valid: SecurityCapability[] = [];
  try {
    if (!Array.isArray(value)) return [];
    for (const item of value) {
      if (isSecurityCapability(item)) valid.push(item);
    }
  } catch (error) {
    // ax-allow: web-spec
    throw new TypeError(`defineMiddleware(${label}): cannot read existing capabilities.`, {
      cause: error,
    });
  }
  return valid;
}

function writeDataSlot(
  fn: object,
  slot: SlotPreflight,
  value: unknown,
  written: SlotPreflight[]
): void {
  Object.defineProperty(
    fn,
    slot.key,
    slot.own !== undefined
      ? { value }
      : { value, writable: true, enumerable: true, configurable: true }
  );
  written.push(slot);
}

function rollbackSlots(fn: object, written: readonly SlotPreflight[]): void {
  for (let i = written.length - 1; i >= 0; i--) {
    const slot = written[i];
    if (slot === undefined) continue;
    try {
      if (slot.own !== undefined) {
        Object.defineProperty(fn, slot.key, slot.own);
      } else {
        Reflect.deleteProperty(fn, slot.key);
      }
    } catch {
      // Best-effort rollback preserves the original error while continuing remaining slots.
      continue;
    }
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

  const name = options.name;
  const category = options.category;
  const rawKind = options.kind;
  const rawEffects = options.effects;
  const rawCapabilities = options.capabilities;
  const rawSkipOnBodyless = options.skipOnBodyless;
  const audit = options.audit;

  if (typeof name !== 'string' || name.trim().length === 0) {
    // ax-allow: web-spec
    throw new RangeError('defineMiddleware(): name must be a non-empty string.');
  }
  if (audit !== undefined && typeof audit !== 'function') {
    // ax-allow: web-spec
    throw new TypeError(`defineMiddleware(${name}): audit must be a function.`);
  }

  const kind = rawKind ?? StageKind.ONION;
  const effects = rawEffects ?? StageEffects.NONE;
  const skipOnBodyless = rawSkipOnBodyless === true;

  if (!isValidStageKind(kind)) {
    // ax-allow: web-spec
    throw new RangeError(`defineMiddleware(${name}): invalid StageKind ${String(kind)}.`);
  }
  if (!isValidStageEffectsMask(effects)) {
    // ax-allow: web-spec
    throw new RangeError(`defineMiddleware(${name}): invalid StageEffects mask ${String(effects)}.`);
  }

  const capabilitySnapshot = snapshotCapabilitiesOption(rawCapabilities, name);

  if (!Object.isExtensible(fn)) {
    // ax-allow: web-spec
    throw new TypeError(`defineMiddleware(${name}): middleware function must be extensible.`);
  }

  const willWriteEffects = effects !== StageEffects.NONE;
  const willWriteCaps = capabilitySnapshot !== undefined && capabilitySnapshot.length > 0;

  const kindSlot = preflightSlot(fn, STAGE_KIND, name, 'assign');
  const effectsSlot = preflightSlot(
    fn,
    STAGE_EFFECTS,
    name,
    willWriteEffects ? 'assign' : 'read-only'
  );
  const capsSlot = preflightSlot(
    fn,
    STAGE_SECURITY_CAPABILITIES,
    name,
    willWriteCaps ? 'assign' : 'read-only'
  );
  const skipSlot = skipOnBodyless
    ? preflightSlot(fn, SKIP_ON_BODYLESS, name, 'assign')
    : undefined;
  const metaSlot = preflightSlot(fn, MIDDLEWARE_META, name, 'define');
  const auditSlot = audit !== undefined ? preflightSlot(fn, SECURITY_AUDIT, name, 'define') : undefined;
  const descSlot = preflightSlot(fn, STAGE_DESCRIPTOR_VERSION_KEY, name, 'define');

  const existingEffects = isValidStageEffectsMask(effectsSlot.value)
    ? effectsSlot.value
    : StageEffects.NONE;
  const effectiveEffects = existingEffects | effects;
  if (skipOnBodyless && (effectiveEffects & SKIP_BODYLESS_FORBIDDEN_EFFECTS_MASK) !== 0) {
    // ax-allow: web-spec
    throw new RangeError(
      `defineMiddleware(${name}): skipOnBodyless cannot be combined with authn, authz, identity-parsing, or rate-limit effects.`
    );
  }

  const existingCaps = readStoredCapabilitiesFromValue(capsSlot.value, name);
  const storedCapsMerged = new Set<SecurityCapability>(existingCaps);
  if (willWriteCaps) {
    for (const cap of capabilitySnapshot) {
      storedCapsMerged.add(cap);
    }
  }

  const descriptorCapsMerged = new Set<SecurityCapability>(storedCapsMerged);
  if ((effectiveEffects & StageEffects.ENFORCES_AUTHN) !== 0) descriptorCapsMerged.add('authn');
  if ((effectiveEffects & StageEffects.ENFORCES_AUTHZ) !== 0) descriptorCapsMerged.add('authz');
  if ((effectiveEffects & StageEffects.RATE_LIMITS) !== 0) descriptorCapsMerged.add('rate-limit');

  const descriptor: StageDescriptor = Object.freeze({
    schema: STAGE_DESCRIPTOR_SCHEMA,
    name,
    ...(category !== undefined ? { category } : {}),
    kind: (kind | 0) as StageKindValue,
    effects: effectiveEffects,
    capabilities: Object.freeze(Array.from(descriptorCapsMerged).sort()),
    skipOnBodyless,
  });

  const meta: MiddlewareMeta = category !== undefined ? { name, category } : { name };
  const written: SlotPreflight[] = [];

  try {
    writeDataSlot(fn, kindSlot, kind | 0, written);
    if (willWriteEffects) {
      writeDataSlot(fn, effectsSlot, effectiveEffects, written);
    }
    if (willWriteCaps) {
      writeDataSlot(fn, capsSlot, Object.freeze(Array.from(storedCapsMerged).sort()), written);
    }
    if (skipSlot !== undefined) {
      writeDataSlot(fn, skipSlot, true, written);
    }
    stampMiddlewareMeta(fn, meta, { configurable: true });
    written.push(metaSlot);
    if (auditSlot !== undefined) {
      Object.defineProperty(fn, SECURITY_AUDIT, {
        value: audit,
        enumerable: false,
        configurable: true,
      });
      written.push(auditSlot);
    }
    Object.defineProperty(fn, STAGE_DESCRIPTOR_VERSION_KEY, {
      value: descriptor,
      enumerable: false,
      configurable: true,
    });
    written.push(descSlot);
    Object.defineProperty(fn, MIDDLEWARE_META, {
      value: meta,
      writable: false,
      enumerable: false,
      configurable: false,
    });
    if (auditSlot !== undefined) {
      Object.defineProperty(fn, SECURITY_AUDIT, {
        value: audit,
        writable: false,
        enumerable: false,
        configurable: false,
      });
    }
    Object.defineProperty(fn, STAGE_DESCRIPTOR_VERSION_KEY, {
      value: descriptor,
      writable: false,
      enumerable: false,
      configurable: false,
    });
  } catch (error) {
    rollbackSlots(fn, written);
    throw error;
  }

  DESCRIPTORS.set(fn, descriptor);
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
