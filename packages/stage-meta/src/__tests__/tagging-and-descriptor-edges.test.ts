import { describe, expect, it } from 'vitest';
import type { Context, Middleware, Next } from '@nextrush/types';
import { readCanonicalAuthPolicy } from '../auth-policy.js';
import {
  MIDDLEWARE_META,
  MIDDLEWARE_NAME_KEY,
  SECURITY_AUDIT,
  SKIP_ON_BODYLESS,
  STAGE_DESCRIPTOR_VERSION_KEY,
  STAGE_EFFECTS,
  STAGE_KIND,
  STAGE_SECURITY_CAPABILITIES,
  StageEffects,
  StageKind,
  classifySecurityCapabilities,
  markSkipOnBodyless,
  readClassLoweredPreStages,
  recordWrappedStageOrigins,
  registerClassLoweredPreStages,
  stageWrapsOrigin,
  tagSecurityCapabilities,
  tagStage,
  tagStageEffects,
  toStageIR,
} from '../index.js';
import {
  STAGE_DESCRIPTOR_SCHEMA,
  defineMiddleware,
  readStageDescriptor,
} from '../define-middleware.js';

function noop(): Middleware {
  return (_ctx: Context, next: Next) => next();
}

describe('stage tagging, wrapped origins, and IR conversion', () => {
  it('marks middleware to skip on bodyless methods', () => {
    const fn = noop();
    expect(markSkipOnBodyless(fn)).toBe(fn);
    expect((fn as unknown as Record<symbol, unknown>)[SKIP_ON_BODYLESS]).toBe(true);
  });

  it('returns empty capabilities for untagged middleware and ignores corrupt stored entries', () => {
    const untagged = noop();
    expect(classifySecurityCapabilities(untagged)).toEqual([]);

    const corrupt = noop();
    (corrupt as unknown as Record<symbol, unknown>)[STAGE_SECURITY_CAPABILITIES] = [
      'cors',
      42,
      'not-a-cap',
      'csrf',
    ];
    expect(classifySecurityCapabilities(corrupt)).toEqual(['cors', 'csrf']);

    const empty = noop();
    tagSecurityCapabilities(empty, []);
    expect(classifySecurityCapabilities(empty)).toEqual([]);
    expect((empty as unknown as Record<symbol, unknown>)[STAGE_SECURITY_CAPABILITIES]).toBeUndefined();
  });

  it('derives authn, authz, and rate-limit capabilities from stage effects', () => {
    const fn = tagStageEffects(
      noop(),
      StageEffects.ENFORCES_AUTHN | StageEffects.ENFORCES_AUTHZ | StageEffects.RATE_LIMITS
    );
    expect(classifySecurityCapabilities(fn)).toEqual(['authn', 'authz', 'rate-limit']);
  });

  it('merges wrapped stage origins, explicit capabilities, and ignores non-function origins', () => {
    const originA = tagSecurityCapabilities(noop(), ['cors']);
    const originB = tagStageEffects(noop(), StageEffects.ENFORCES_AUTHN);
    const wrapped = noop();

    recordWrappedStageOrigins(wrapped, [originA, 'not-a-fn' as unknown as Middleware], StageEffects.NONE);
    recordWrappedStageOrigins(wrapped, [originB], StageEffects.READS_BODY, ['csrf']);

    expect(stageWrapsOrigin(wrapped, wrapped)).toBe(true);
    expect(stageWrapsOrigin(wrapped, originA)).toBe(true);
    expect(stageWrapsOrigin(wrapped, originB)).toBe(true);
    expect(stageWrapsOrigin(wrapped, noop())).toBe(false);
    expect(stageWrapsOrigin('not-a-fn', originA)).toBe(false);
    expect(classifySecurityCapabilities(wrapped)).toEqual(['authn', 'cors', 'csrf']);

    const bare = noop();
    recordWrappedStageOrigins(bare, []);
    expect(classifySecurityCapabilities(bare)).toEqual([]);
    expect(stageWrapsOrigin(bare, originA)).toBe(false);

    const cyclicA = noop();
    const cyclicB = noop();
    recordWrappedStageOrigins(cyclicA, [cyclicB]);
    recordWrappedStageOrigins(cyclicB, [cyclicA]);
    expect(stageWrapsOrigin(cyclicA, originA)).toBe(false);

    const deepWrap = noop();
    recordWrappedStageOrigins(deepWrap, [wrapped]);
    expect(stageWrapsOrigin(deepWrap, originB)).toBe(true);
  });

  it('builds StageIR entries using custom symbol names, function names, and index fallbacks', () => {
    const anonymous = Object.defineProperty((() => undefined) as unknown as Middleware, 'name', {
      value: '',
    });
    expect(toStageIR(anonymous)).toEqual({
      kind: StageKind.ONION,
      name: 'middleware#0',
      fn: anonymous,
    });

    function namedMw(_ctx: Context, next: Next): Promise<void> {
      return next();
    }
    expect(toStageIR(namedMw, 3)).toEqual({
      kind: StageKind.ONION,
      name: 'namedMw',
      fn: namedMw,
    });

    const custom = noop();
    (custom as unknown as Record<symbol, unknown>)[MIDDLEWARE_NAME_KEY] = 'custom-stage';
    tagStage(custom, StageKind.BEFORE);
    markSkipOnBodyless(custom);
    tagStageEffects(custom, StageEffects.READS_BODY);
    tagSecurityCapabilities(custom, ['body-limit']);
    expect(toStageIR(custom, 7)).toEqual({
      kind: StageKind.BEFORE,
      name: 'custom-stage',
      fn: custom,
      skipOnBodyless: true,
      effects: StageEffects.READS_BODY,
      securityCapabilities: ['body-limit'],
    });
  });
});

describe('readCanonicalAuthPolicy undefined value', () => {
  it('treats an own authPolicy property set to undefined as absent', () => {
    expect(readCanonicalAuthPolicy({ authPolicy: undefined })).toEqual({ status: 'absent' });
  });
});

describe('defineMiddleware validation, descriptor guards, and rollback', () => {
  it('rejects non-functions, blank names, invalid kinds, invalid effects, and invalid capabilities', () => {
    expect(() =>
      defineMiddleware('not-a-fn' as unknown as Middleware, { name: 'x' })
    ).toThrow(TypeError);
    expect(() => defineMiddleware(noop(), { name: '   ' })).toThrow(RangeError);
    expect(() =>
      defineMiddleware(noop(), { name: 'badKind', kind: 99 as unknown as typeof StageKind.ONION })
    ).toThrow(RangeError);
    expect(() =>
      defineMiddleware(noop(), { name: 'badEffects', effects: 0x100 })
    ).toThrow(RangeError);
    expect(() =>
      defineMiddleware(noop(), {
        name: 'badCap',
        capabilities: ['invalid-cap' as never],
      })
    ).toThrow(RangeError);
  });

  it('rejects hostile, too-deep, non-configurable, and non-writable slots during preflight', () => {
    const throwingProxy = new Proxy(noop(), {
      getOwnPropertyDescriptor() {
        throw new Error('preflight trap');
      },
    });
    expect(() => defineMiddleware(throwingProxy, { name: 'proxyMw' })).toThrow(TypeError);

    let deepProto: object = { marker: true };
    for (let i = 0; i < 18; i++) {
      deepProto = Object.create(deepProto) as object;
    }
    const deepFn = noop();
    Object.setPrototypeOf(deepFn, deepProto);
    expect(() => defineMiddleware(deepFn, { name: 'deepMw' })).toThrow(TypeError);

    const nonConfigKind = noop();
    Object.defineProperty(nonConfigKind, STAGE_KIND, {
      value: StageKind.ONION,
      writable: true,
      configurable: false,
    });
    expect(() => defineMiddleware(nonConfigKind, { name: 'lockedKind' })).toThrow(TypeError);

    const nonWritableKind = noop();
    Object.defineProperty(nonWritableKind, STAGE_KIND, {
      value: StageKind.ONION,
      writable: false,
      configurable: true,
    });
    expect(() => defineMiddleware(nonWritableKind, { name: 'roKind' })).toThrow(TypeError);
  });

  it('handles inherited slots, non-array stored capabilities, and throwing capability arrays', () => {
    const inheritedProto = Object.create(Function.prototype) as Record<symbol, unknown>;
    inheritedProto[STAGE_KIND] = StageKind.BEFORE;
    const fnWithInherited = noop();
    Object.setPrototypeOf(fnWithInherited, inheritedProto);
    (fnWithInherited as unknown as Record<symbol, unknown>)[STAGE_SECURITY_CAPABILITIES] =
      'not-an-array';
    defineMiddleware(fnWithInherited, {
      name: 'overInherited',
      kind: StageKind.AFTER,
      capabilities: ['cors'],
    });
    expect(readStageDescriptor(fnWithInherited)).toEqual({
      schema: STAGE_DESCRIPTOR_SCHEMA,
      name: 'overInherited',
      kind: StageKind.AFTER,
      effects: StageEffects.NONE,
      capabilities: ['cors'],
      skipOnBodyless: false,
    });

    const fnWithMixedCaps = noop();
    (fnWithMixedCaps as unknown as Record<symbol, unknown>)[STAGE_SECURITY_CAPABILITIES] = [
      'csrf',
      123,
      'cors',
    ];
    defineMiddleware(fnWithMixedCaps, { name: 'mixedCaps', capabilities: ['rate-limit'] });
    expect(readStageDescriptor(fnWithMixedCaps)?.capabilities).toEqual([
      'cors',
      'csrf',
      'rate-limit',
    ]);

    const hostileCaps = new Proxy([] as string[], {
      get(_target, prop) {
        if (prop === Symbol.iterator) {
          throw new Error('caps trap');
        }
        return undefined;
      },
    });
    const fnWithHostileCaps = noop();
    (fnWithHostileCaps as unknown as Record<symbol, unknown>)[STAGE_SECURITY_CAPABILITIES] =
      hostileCaps;
    expect(() => defineMiddleware(fnWithHostileCaps, { name: 'hostileCaps' })).toThrow(TypeError);
  });

  it('rolls back already-written own and fresh slots if a subsequent defineProperty throws', () => {
    const base = noop();
    (base as unknown as Record<symbol, unknown>)[STAGE_KIND] = StageKind.BEFORE;
    let triggerThrow = false;
    const proxy = new Proxy(base, {
      defineProperty(target, prop, descriptor) {
        if (prop === STAGE_DESCRIPTOR_VERSION_KEY && descriptor.configurable === false && triggerThrow) {
          throw new Error('commit failure');
        }
        if (prop === MIDDLEWARE_META && descriptor.value !== undefined && descriptor.configurable === false) {
          triggerThrow = true;
        }
        return Reflect.defineProperty(target, prop, descriptor);
      },
      deleteProperty(target, prop) {
        if (prop === SECURITY_AUDIT) {
          throw new Error('rollback delete trap');
        }
        return Reflect.deleteProperty(target, prop);
      },
    });

    expect(() =>
      defineMiddleware(proxy, {
        name: 'rollbackTest',
        kind: StageKind.GUARD,
        effects: StageEffects.ENFORCES_AUTHN,
        capabilities: ['authn'],
        audit: () => ({ level: 'ok' }),
      })
    ).toThrow('commit failure');

    expect((base as unknown as Record<symbol, unknown>)[STAGE_KIND]).toBe(StageKind.BEFORE);
    expect((base as unknown as Record<symbol, unknown>)[STAGE_EFFECTS]).toBeUndefined();
    expect((base as unknown as Record<symbol, unknown>)[STAGE_SECURITY_CAPABILITIES]).toBeUndefined();
    expect(Object.getOwnPropertyDescriptor(base, MIDDLEWARE_META)?.configurable).toBe(false);
    expect(typeof (base as unknown as Record<symbol, unknown>)[SECURITY_AUDIT]).toBe('function');

    const leaf = noop();
    const s1 = noop();
    const s2 = noop();
    expect(readClassLoweredPreStages(leaf)).toBeUndefined();
    expect(readClassLoweredPreStages(null)).toBeUndefined();
    registerClassLoweredPreStages(leaf, []);
    expect(readClassLoweredPreStages(leaf)).toBeUndefined();
    registerClassLoweredPreStages(leaf, [s1]);
    registerClassLoweredPreStages(leaf, [s2]);
    const lowered = readClassLoweredPreStages(leaf);
    expect(lowered).toEqual([s1]);
    expect(Object.isFrozen(lowered)).toBe(true);
  });

  it('rejects malformed frozen descriptors in readStageDescriptor across every validation guard', () => {
    const cases: unknown[] = [
      null,
      'not-an-object',
      Object.freeze({ schema: STAGE_DESCRIPTOR_SCHEMA, name: 'x', kind: 99, effects: 0, capabilities: Object.freeze([]), skipOnBodyless: false }),
      Object.freeze({ schema: STAGE_DESCRIPTOR_SCHEMA, name: 'x', kind: 0, effects: 0x100, capabilities: Object.freeze([]), skipOnBodyless: false }),
      Object.freeze({ schema: STAGE_DESCRIPTOR_SCHEMA, name: 'x', kind: 0, effects: 0, capabilities: Object.freeze([]), skipOnBodyless: 'yes' }),
      Object.freeze({ schema: STAGE_DESCRIPTOR_SCHEMA, name: 'x', kind: 0, effects: StageEffects.ENFORCES_AUTHN, capabilities: Object.freeze([]), skipOnBodyless: true }),
      Object.freeze({ schema: STAGE_DESCRIPTOR_SCHEMA, name: 'x', kind: 0, effects: 0, capabilities: Object.freeze(['invalid']), skipOnBodyless: false }),
      Object.freeze({ schema: STAGE_DESCRIPTOR_SCHEMA, name: 'x', kind: 0, effects: 0, capabilities: ['cors'], skipOnBodyless: false }),
    ];

    for (const payload of cases) {
      const fn = noop();
      Object.defineProperty(fn, STAGE_DESCRIPTOR_VERSION_KEY, {
        value: payload,
        enumerable: false,
      });
      expect(readStageDescriptor(fn)).toBeUndefined();
    }
  });
});
