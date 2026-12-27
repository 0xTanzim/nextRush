import * as fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import type { Context, Middleware, Next, SecurityCapability } from '@nextrush/types';
import {
  MIDDLEWARE_META,
  SECURITY_AUDIT,
  SECURITY_CAPABILITIES,
  SKIP_ON_BODYLESS,
  STAGE_DESCRIPTOR_VERSION_KEY,
  STAGE_EFFECTS,
  STAGE_KIND,
  STAGE_SECURITY_CAPABILITIES,
  StageEffects,
  StageKind,
  classifySecurityCapabilities,
  classifyStageEffects,
  classifyStageKind,
  tagStageEffects,
} from '../index.js';
import { defineMiddleware, readStageDescriptor, STAGE_DESCRIPTOR_SCHEMA } from '../define-middleware.js';

function noopMiddleware(): Middleware {
  return (_ctx: Context, next: Next) => next();
}

describe('defineMiddleware descriptor contract', () => {
  it('registers a frozen descriptor in WeakMap and stamps canonical stage metadata', () => {
    const audit = () => ({ level: 'ok' as const });
    const mw = defineMiddleware(noopMiddleware(), {
      name: 'rateLimit',
      category: 'security',
      kind: StageKind.BEFORE,
      effects: StageEffects.RATE_LIMITS,
      capabilities: ['rate-limit'],
      audit,
    });

    const desc = readStageDescriptor(mw);
    expect(desc).toEqual({
      schema: STAGE_DESCRIPTOR_SCHEMA,
      name: 'rateLimit',
      category: 'security',
      kind: StageKind.BEFORE,
      effects: StageEffects.RATE_LIMITS,
      capabilities: ['rate-limit'],
      skipOnBodyless: false,
    });
    expect(Object.isFrozen(desc)).toBe(true);
    expect(Object.isFrozen(desc?.capabilities)).toBe(true);
    expect(classifyStageKind(mw)).toBe(StageKind.BEFORE);
    expect(classifyStageEffects(mw)).toBe(StageEffects.RATE_LIMITS);
    expect(classifySecurityCapabilities(mw)).toEqual(['rate-limit']);
    expect((mw as unknown as Record<symbol, unknown>)[MIDDLEWARE_META]).toEqual({
      name: 'rateLimit',
      category: 'security',
    });
    expect((mw as unknown as Record<symbol, unknown>)[SECURITY_AUDIT]).toBe(audit);
  });

  it('rejects skipOnBodyless when combined with security-critical effects', () => {
    expect(() =>
      defineMiddleware(noopMiddleware(), {
        name: 'badAuth',
        effects: StageEffects.ENFORCES_AUTHN,
        skipOnBodyless: true,
      })
    ).toThrow(RangeError);
  });

  it('allows skipOnBodyless for body-reading middleware without forbidden effects', () => {
    const mw = defineMiddleware(noopMiddleware(), {
      name: 'bodyParser',
      category: 'parsing',
      kind: StageKind.BODY,
      effects: StageEffects.READS_BODY,
      capabilities: ['body-limit'],
      skipOnBodyless: true,
    });

    expect((mw as unknown as Record<symbol, unknown>)[SKIP_ON_BODYLESS]).toBe(true);
    expect(readStageDescriptor(mw)?.skipOnBodyless).toBe(true);
  });

  it('falls back to the versioned symbol guard when a descriptor crosses bundle boundaries', () => {
    const foreign = noopMiddleware();
    const stamped = Object.freeze({
      schema: STAGE_DESCRIPTOR_SCHEMA,
      name: 'foreignAuth',
      category: 'security' as const,
      kind: StageKind.GUARD,
      effects: StageEffects.ENFORCES_AUTHN,
      capabilities: Object.freeze(['authn'] as const),
      skipOnBodyless: false,
    });
    Object.defineProperty(foreign, STAGE_DESCRIPTOR_VERSION_KEY, {
      value: stamped,
      enumerable: false,
    });

    const resolved = readStageDescriptor(foreign);
    expect(resolved).toEqual(stamped);
    expect(Object.isFrozen(resolved)).toBe(true);
    expect(Object.isFrozen(resolved?.capabilities)).toBe(true);
  });

  it('ignores spoofed or wrong-version descriptor payloads on the versioned symbol', () => {
    const spoofed = noopMiddleware();
    Object.defineProperty(spoofed, STAGE_DESCRIPTOR_VERSION_KEY, {
      value: { schema: 'nextrush.stage.descriptor.v999', name: 'evil' },
      enumerable: false,
    });

    expect(readStageDescriptor(spoofed)).toBeUndefined();
  });

  it('rejects two-step skipOnBodyless bypass when forbidden effects were tagged beforehand', () => {
    const fn = noopMiddleware();
    tagStageEffects(fn, StageEffects.ENFORCES_AUTHN);

    expect(() =>
      defineMiddleware(fn, {
        name: 'lateSkipAuth',
        kind: StageKind.GUARD,
        skipOnBodyless: true,
      })
    ).toThrow(RangeError);

    const slots = fn as unknown as Record<symbol, unknown>;
    expect(slots[SKIP_ON_BODYLESS]).toBeUndefined();
    expect(slots[MIDDLEWARE_META]).toBeUndefined();
    expect(slots[STAGE_KIND]).toBeUndefined();
    expect(slots[STAGE_DESCRIPTOR_VERSION_KEY]).toBeUndefined();
    expect(readStageDescriptor(fn)).toBeUndefined();
  });

  it('validates options, audit callback, extensibility, and non-configurable slots before mutating fn', () => {
    expect(() =>
      defineMiddleware(noopMiddleware(), null as unknown as Parameters<typeof defineMiddleware>[1])
    ).toThrow(TypeError);
    expect(() =>
      defineMiddleware(
        noopMiddleware(),
        'bad' as unknown as Parameters<typeof defineMiddleware>[1]
      )
    ).toThrow(TypeError);
    expect(() =>
      defineMiddleware(noopMiddleware(), {
        name: 'badAudit',
        audit: 'not-a-fn' as unknown as () => { level: 'ok' },
      })
    ).toThrow(TypeError);

    const nonExt = Object.preventExtensions(noopMiddleware());
    expect(() =>
      defineMiddleware(nonExt, {
        name: 'frozenMw',
        kind: StageKind.GUARD,
        effects: StageEffects.ENFORCES_AUTHN,
      })
    ).toThrow(TypeError);
    expect(readStageDescriptor(nonExt)).toBeUndefined();

    const lockedMeta = noopMiddleware();
    Object.defineProperty(lockedMeta, MIDDLEWARE_META, {
      value: { name: 'existing' },
      configurable: false,
      enumerable: false,
    });
    expect(() =>
      defineMiddleware(lockedMeta, {
        name: 'overwriteMeta',
        kind: StageKind.GUARD,
        effects: StageEffects.ENFORCES_AUTHN,
        capabilities: ['authn'],
        skipOnBodyless: false,
      })
    ).toThrow(TypeError);
    expect((lockedMeta as unknown as Record<symbol, unknown>)[STAGE_KIND]).toBeUndefined();
    expect((lockedMeta as unknown as Record<symbol, unknown>)[STAGE_EFFECTS]).toBeUndefined();

    const lockedAudit = noopMiddleware();
    Object.defineProperty(lockedAudit, SECURITY_AUDIT, {
      value: () => ({ level: 'ok' as const }),
      configurable: false,
      enumerable: false,
    });
    expect(() =>
      defineMiddleware(lockedAudit, {
        name: 'overwriteAudit',
        kind: StageKind.BEFORE,
        effects: StageEffects.RATE_LIMITS,
        audit: () => ({ level: 'ok' as const }),
      })
    ).toThrow(TypeError);
    expect((lockedAudit as unknown as Record<symbol, unknown>)[STAGE_KIND]).toBeUndefined();
    expect((lockedAudit as unknown as Record<symbol, unknown>)[STAGE_EFFECTS]).toBeUndefined();
    expect((lockedAudit as unknown as Record<symbol, unknown>)[MIDDLEWARE_META]).toBeUndefined();

    const lockedDesc = noopMiddleware();
    Object.defineProperty(lockedDesc, STAGE_DESCRIPTOR_VERSION_KEY, {
      value: Object.freeze({
        schema: STAGE_DESCRIPTOR_SCHEMA,
        name: 'locked',
        kind: StageKind.ONION,
        effects: StageEffects.NONE,
        capabilities: Object.freeze([]),
        skipOnBodyless: false,
      }),
      configurable: false,
      enumerable: false,
    });
    expect(() =>
      defineMiddleware(lockedDesc, {
        name: 'overwriteDesc',
        kind: StageKind.GUARD,
        effects: StageEffects.ENFORCES_AUTHZ,
      })
    ).toThrow(TypeError);
    expect((lockedDesc as unknown as Record<symbol, unknown>)[STAGE_KIND]).toBeUndefined();
    expect((lockedDesc as unknown as Record<symbol, unknown>)[STAGE_EFFECTS]).toBeUndefined();
    expect((lockedDesc as unknown as Record<symbol, unknown>)[MIDDLEWARE_META]).toBeUndefined();
  });

  it('defines STAGE_DESCRIPTOR_VERSION_KEY, MIDDLEWARE_META, and SECURITY_AUDIT as non-configurable and non-writable even over pre-existing writable slots', () => {
    const preWritable = noopMiddleware();
    for (const sym of [MIDDLEWARE_META, SECURITY_AUDIT, STAGE_DESCRIPTOR_VERSION_KEY]) {
      Object.defineProperty(preWritable, sym, {
        value: {},
        writable: true,
        enumerable: true,
        configurable: true,
      });
    }
    const mw = defineMiddleware(preWritable, {
      name: 'immutableGuard',
      kind: StageKind.GUARD,
      audit: () => ({ level: 'ok' as const }),
    });
    for (const sym of [MIDDLEWARE_META, SECURITY_AUDIT, STAGE_DESCRIPTOR_VERSION_KEY]) {
      const prop = Object.getOwnPropertyDescriptor(mw, sym);
      expect(prop?.configurable).toBe(false);
      expect(prop?.enumerable).toBe(false);
      expect(prop?.writable).toBe(false);
    }
  });

  it('hardens readStageDescriptor against non-functions, accessors, prototypes, proxies, spoofed payloads, and mutable descriptors', () => {
    expect(readStageDescriptor(null as unknown as Middleware)).toBeUndefined();
    expect(readStageDescriptor(undefined as unknown as Middleware)).toBeUndefined();
    expect(readStageDescriptor({} as unknown as Middleware)).toBeUndefined();

    let getterCalls = 0;
    const withAccessor = noopMiddleware();
    Object.defineProperty(withAccessor, STAGE_DESCRIPTOR_VERSION_KEY, {
      get() {
        getterCalls += 1;
        return Object.freeze({
          schema: STAGE_DESCRIPTOR_SCHEMA,
          name: 'accessorMw',
          kind: StageKind.ONION,
          effects: StageEffects.NONE,
          capabilities: Object.freeze([]),
          skipOnBodyless: false,
        });
      },
      enumerable: false,
    });
    expect(readStageDescriptor(withAccessor)).toBeUndefined();
    expect(getterCalls).toBe(0);

    const inheritedProto = Object.create(Function.prototype) as object;
    Object.defineProperty(inheritedProto, STAGE_DESCRIPTOR_VERSION_KEY, {
      value: Object.freeze({
        schema: STAGE_DESCRIPTOR_SCHEMA,
        name: 'protoMw',
        kind: StageKind.ONION,
        effects: StageEffects.NONE,
        capabilities: Object.freeze([]),
        skipOnBodyless: false,
      }),
      enumerable: false,
    });
    const withProto = noopMiddleware();
    Object.setPrototypeOf(withProto, inheritedProto);
    expect(readStageDescriptor(withProto)).toBeUndefined();

    const hostileProxy = new Proxy(noopMiddleware(), {
      getOwnPropertyDescriptor() {
        throw new Error('proxy boom');
      },
    });
    expect(readStageDescriptor(hostileProxy)).toBeUndefined();

    let payloadGetterCalls = 0;
    const spoofedGetters = noopMiddleware();
    const evilPayload = Object.freeze(
      Object.defineProperty({}, 'schema', {
        get() {
          payloadGetterCalls += 1;
          return STAGE_DESCRIPTOR_SCHEMA;
        },
      })
    );
    Object.defineProperty(spoofedGetters, STAGE_DESCRIPTOR_VERSION_KEY, {
      value: evilPayload,
      enumerable: false,
    });
    expect(readStageDescriptor(spoofedGetters)).toBeUndefined();
    expect(payloadGetterCalls).toBe(0);

    const whitespaceName = noopMiddleware();
    Object.defineProperty(whitespaceName, STAGE_DESCRIPTOR_VERSION_KEY, {
      value: Object.freeze({
        schema: STAGE_DESCRIPTOR_SCHEMA,
        name: '   ',
        kind: StageKind.ONION,
        effects: StageEffects.NONE,
        capabilities: Object.freeze([]),
        skipOnBodyless: false,
      }),
      enumerable: false,
    });
    expect(readStageDescriptor(whitespaceName)).toBeUndefined();

    const forbiddenSkip = noopMiddleware();
    Object.defineProperty(forbiddenSkip, STAGE_DESCRIPTOR_VERSION_KEY, {
      value: Object.freeze({
        schema: STAGE_DESCRIPTOR_SCHEMA,
        name: 'badSkip',
        kind: StageKind.GUARD,
        effects: StageEffects.ENFORCES_AUTHN,
        capabilities: Object.freeze(['authn']),
        skipOnBodyless: true,
      }),
      enumerable: false,
    });
    expect(readStageDescriptor(forbiddenSkip)).toBeUndefined();

    const mutablePayload = noopMiddleware();
    Object.defineProperty(mutablePayload, STAGE_DESCRIPTOR_VERSION_KEY, {
      value: {
        schema: STAGE_DESCRIPTOR_SCHEMA,
        name: 'mutable',
        kind: StageKind.ONION,
        effects: StageEffects.NONE,
        capabilities: Object.freeze([]),
        skipOnBodyless: false,
      },
      enumerable: false,
    });
    expect(readStageDescriptor(mutablePayload)).toBeUndefined();

    const mutableCaps = noopMiddleware();
    Object.defineProperty(mutableCaps, STAGE_DESCRIPTOR_VERSION_KEY, {
      value: Object.freeze({
        schema: STAGE_DESCRIPTOR_SCHEMA,
        name: 'mutableCaps',
        kind: StageKind.ONION,
        effects: StageEffects.NONE,
        capabilities: ['authn'],
        skipOnBodyless: false,
      }),
      enumerable: false,
    });
    expect(readStageDescriptor(mutableCaps)).toBeUndefined();

    const hostilePayloadProxy = new Proxy(
      Object.freeze({
        schema: STAGE_DESCRIPTOR_SCHEMA,
        name: 'proxyPayload',
        kind: StageKind.ONION,
        effects: StageEffects.NONE,
        capabilities: Object.freeze([]),
        skipOnBodyless: false,
      }),
      {
        isExtensible() {
          throw new Error('isExtensible trap boom');
        },
      }
    );
    const withHostilePayload = noopMiddleware();
    Object.defineProperty(withHostilePayload, STAGE_DESCRIPTOR_VERSION_KEY, {
      value: hostilePayloadProxy,
      enumerable: false,
    });
    expect(readStageDescriptor(withHostilePayload)).toBeUndefined();
  });

  it('rejects non-writable pre-existing stage symbol slots before mutating fn', () => {
    const cases: {
      slot: symbol;
      label: string;
      options: Parameters<typeof defineMiddleware>[1];
    }[] = [
      {
        slot: STAGE_KIND,
        label: 'STAGE_KIND',
        options: {
          name: 'lockedKind',
          kind: StageKind.GUARD,
          effects: StageEffects.ENFORCES_AUTHN,
          capabilities: ['authn'],
        },
      },
      {
        slot: STAGE_EFFECTS,
        label: 'STAGE_EFFECTS',
        options: {
          name: 'lockedEffects',
          kind: StageKind.GUARD,
          effects: StageEffects.ENFORCES_AUTHN,
          capabilities: ['authn'],
        },
      },
      {
        slot: SKIP_ON_BODYLESS,
        label: 'SKIP_ON_BODYLESS',
        options: {
          name: 'lockedSkip',
          kind: StageKind.BODY,
          effects: StageEffects.READS_BODY,
          capabilities: ['body-limit'],
          skipOnBodyless: true,
        },
      },
    ];

    for (const testCase of cases) {
      const fn = noopMiddleware();
      Object.defineProperty(fn, testCase.slot, {
        value: testCase.slot === SKIP_ON_BODYLESS ? false : 0,
        writable: false,
        configurable: true,
        enumerable: false,
      });

      expect(() => defineMiddleware(fn, testCase.options), testCase.label).toThrow(TypeError);
      const slots = fn as unknown as Record<symbol, unknown>;
      expect(slots[MIDDLEWARE_META], `${testCase.label} meta`).toBeUndefined();
      expect(slots[STAGE_DESCRIPTOR_VERSION_KEY], `${testCase.label} desc`).toBeUndefined();
      expect(readStageDescriptor(fn), `${testCase.label} cached`).toBeUndefined();
      if (testCase.slot !== STAGE_KIND) {
        expect(slots[STAGE_KIND], `${testCase.label} kind`).toBeUndefined();
      }
      if (testCase.slot !== STAGE_EFFECTS) {
        expect(slots[STAGE_EFFECTS], `${testCase.label} effects`).toBeUndefined();
      }
      if (testCase.slot !== SKIP_ON_BODYLESS) {
        expect(slots[SKIP_ON_BODYLESS], `${testCase.label} skip`).toBeUndefined();
      }
    }

    const capsKey = STAGE_SECURITY_CAPABILITIES;
    const lockedCaps = noopMiddleware();
    Object.defineProperty(lockedCaps, capsKey, {
      value: Object.freeze([]),
      writable: false,
      configurable: true,
      enumerable: false,
    });
    expect(() =>
      defineMiddleware(lockedCaps, {
        name: 'lockedCaps',
        kind: StageKind.GUARD,
        effects: StageEffects.ENFORCES_AUTHN,
        capabilities: ['authn'],
      })
    ).toThrow(TypeError);
    const capSlots = lockedCaps as unknown as Record<symbol, unknown>;
    expect(capSlots[STAGE_KIND]).toBeUndefined();
    expect(capSlots[STAGE_EFFECTS]).toBeUndefined();
    expect(capSlots[MIDDLEWARE_META]).toBeUndefined();
    expect(capSlots[STAGE_DESCRIPTOR_VERSION_KEY]).toBeUndefined();
    expect(readStageDescriptor(lockedCaps)).toBeUndefined();
  });

  it('returns undefined instead of throwing when descriptor capabilities is a hostile Proxy', () => {
    const isExtensibleProxy = new Proxy(Object.freeze([] as string[]), {
      isExtensible() {
        throw new Error('capabilities isExtensible boom');
      },
    });
    const withIsExtensibleProxy = noopMiddleware();
    Object.defineProperty(withIsExtensibleProxy, STAGE_DESCRIPTOR_VERSION_KEY, {
      value: Object.freeze({
        schema: STAGE_DESCRIPTOR_SCHEMA,
        name: 'hostileExtensible',
        kind: StageKind.ONION,
        effects: StageEffects.NONE,
        capabilities: isExtensibleProxy,
        skipOnBodyless: false,
      }),
      enumerable: false,
    });
    expect(readStageDescriptor(withIsExtensibleProxy)).toBeUndefined();

    const iteratorProxy = new Proxy(Object.freeze([] as string[]), {
      get(target, prop, receiver) {
        if (prop === Symbol.iterator) {
          throw new Error('capabilities iterator boom');
        }
        return Reflect.get(target, prop, receiver);
      },
    });
    const withIteratorProxy = noopMiddleware();
    Object.defineProperty(withIteratorProxy, STAGE_DESCRIPTOR_VERSION_KEY, {
      value: Object.freeze({
        schema: STAGE_DESCRIPTOR_SCHEMA,
        name: 'hostileIterator',
        kind: StageKind.ONION,
        effects: StageEffects.NONE,
        capabilities: iteratorProxy,
        skipOnBodyless: false,
      }),
      enumerable: false,
    });
    expect(readStageDescriptor(withIteratorProxy)).toBeUndefined();

    const revoked = Proxy.revocable(Object.freeze([] as string[]), {});
    revoked.revoke();
    const withRevokedCaps = noopMiddleware();
    Object.defineProperty(withRevokedCaps, STAGE_DESCRIPTOR_VERSION_KEY, {
      value: Object.freeze({
        schema: STAGE_DESCRIPTOR_SCHEMA,
        name: 'revokedCaps',
        kind: StageKind.ONION,
        effects: StageEffects.NONE,
        capabilities: revoked.proxy,
        skipOnBodyless: false,
      }),
      enumerable: false,
    });
    expect(readStageDescriptor(withRevokedCaps)).toBeUndefined();
  });

  it('rejects inherited read-only slots, inherited accessors, and throwing setters without mutating fn', () => {
    const readOnlySlots: { slot: symbol; label: string; value: unknown }[] = [
      { slot: STAGE_KIND, label: 'STAGE_KIND', value: StageKind.ONION },
      { slot: STAGE_EFFECTS, label: 'STAGE_EFFECTS', value: StageEffects.NONE },
      { slot: STAGE_SECURITY_CAPABILITIES, label: 'STAGE_SECURITY_CAPABILITIES', value: Object.freeze([]) },
      { slot: SKIP_ON_BODYLESS, label: 'SKIP_ON_BODYLESS', value: false },
      { slot: MIDDLEWARE_META, label: 'MIDDLEWARE_META', value: { name: 'proto' } },
    ];

    for (const entry of readOnlySlots) {
      const proto = Object.create(Function.prototype) as object;
      Object.defineProperty(proto, entry.slot, {
        value: entry.value,
        writable: false,
        configurable: true,
        enumerable: false,
      });
      const fn = noopMiddleware();
      Object.setPrototypeOf(fn, proto);

      expect(
        () =>
          defineMiddleware(fn, {
            name: 'inheritedReadOnly',
            kind: StageKind.BODY,
            effects: StageEffects.READS_BODY,
            capabilities: ['body-limit'],
            skipOnBodyless: true,
          }),
        entry.label
      ).toThrow(TypeError);

      for (const checkSlot of [
        STAGE_KIND,
        STAGE_EFFECTS,
        STAGE_SECURITY_CAPABILITIES,
        SKIP_ON_BODYLESS,
        MIDDLEWARE_META,
        STAGE_DESCRIPTOR_VERSION_KEY,
      ]) {
        expect(Object.getOwnPropertyDescriptor(fn, checkSlot), `${entry.label} own slot`).toBeUndefined();
      }
      expect(readStageDescriptor(fn), `${entry.label} desc`).toBeUndefined();
    }

    for (const entry of [
      { slot: SKIP_ON_BODYLESS, label: 'inherited getter SKIP_ON_BODYLESS', value: false },
      { slot: STAGE_KIND, label: 'inherited getter STAGE_KIND', value: StageKind.ONION },
      { slot: STAGE_EFFECTS, label: 'inherited getter STAGE_EFFECTS', value: StageEffects.NONE },
    ]) {
      let getterCalls = 0;
      const proto = Object.create(Function.prototype) as object;
      Object.defineProperty(proto, entry.slot, {
        get() {
          getterCalls += 1;
          return entry.value;
        },
        configurable: true,
        enumerable: false,
      });
      const fn = noopMiddleware();
      Object.setPrototypeOf(fn, proto);

      expect(
        () =>
          defineMiddleware(fn, {
            name: 'inheritedGetter',
            kind: StageKind.BODY,
            effects: StageEffects.READS_BODY,
            capabilities: ['body-limit'],
            skipOnBodyless: true,
          }),
        entry.label
      ).toThrow(TypeError);

      expect(getterCalls, `${entry.label} getter calls`).toBe(0);
      expect(Object.getOwnPropertyDescriptor(fn, STAGE_KIND), `${entry.label} kind`).toBeUndefined();
      expect(Object.getOwnPropertyDescriptor(fn, MIDDLEWARE_META), `${entry.label} meta`).toBeUndefined();
      expect(readStageDescriptor(fn), `${entry.label} desc`).toBeUndefined();
    }

    let ownSetterCalls = 0;
    const ownThrowingSetter = noopMiddleware();
    Object.defineProperty(ownThrowingSetter, STAGE_EFFECTS, {
      get() {
        return StageEffects.NONE;
      },
      set() {
        ownSetterCalls += 1;
        throw new Error('own setter boom');
      },
      configurable: true,
      enumerable: false,
    });
    expect(() =>
      defineMiddleware(ownThrowingSetter, {
        name: 'ownSetter',
        kind: StageKind.GUARD,
        effects: StageEffects.ENFORCES_AUTHN,
        capabilities: ['authn'],
      })
    ).toThrow(TypeError);
    expect(ownSetterCalls).toBe(0);
    expect(Object.getOwnPropertyDescriptor(ownThrowingSetter, STAGE_KIND)).toBeUndefined();
    expect(Object.getOwnPropertyDescriptor(ownThrowingSetter, MIDDLEWARE_META)).toBeUndefined();
    expect(readStageDescriptor(ownThrowingSetter)).toBeUndefined();

    let inheritedSetterCalls = 0;
    const setterProto = Object.create(Function.prototype) as object;
    Object.defineProperty(setterProto, STAGE_EFFECTS, {
      get() {
        return StageEffects.NONE;
      },
      set() {
        inheritedSetterCalls += 1;
        throw new Error('inherited setter boom');
      },
      configurable: true,
      enumerable: false,
    });
    const inheritedThrowingSetter = noopMiddleware();
    Object.setPrototypeOf(inheritedThrowingSetter, setterProto);
    expect(() =>
      defineMiddleware(inheritedThrowingSetter, {
        name: 'inheritedSetter',
        kind: StageKind.GUARD,
        effects: StageEffects.ENFORCES_AUTHN,
        capabilities: ['authn'],
      })
    ).toThrow(TypeError);
    expect(inheritedSetterCalls).toBe(0);
    expect(Object.getOwnPropertyDescriptor(inheritedThrowingSetter, STAGE_KIND)).toBeUndefined();
    expect(Object.getOwnPropertyDescriptor(inheritedThrowingSetter, MIDDLEWARE_META)).toBeUndefined();
    expect(readStageDescriptor(inheritedThrowingSetter)).toBeUndefined();

    const nonExtWithExistingKind = noopMiddleware();
    Object.defineProperty(nonExtWithExistingKind, STAGE_KIND, {
      value: StageKind.ONION,
      writable: true,
      configurable: true,
      enumerable: false,
    });
    Object.preventExtensions(nonExtWithExistingKind);
    expect(() =>
      defineMiddleware(nonExtWithExistingKind, {
        name: 'nonExtPartial',
        kind: StageKind.GUARD,
        effects: StageEffects.ENFORCES_AUTHN,
      })
    ).toThrow(TypeError);
    expect((nonExtWithExistingKind as unknown as Record<symbol, unknown>)[STAGE_KIND]).toBe(
      StageKind.ONION
    );
    expect(readStageDescriptor(nonExtWithExistingKind)).toBeUndefined();
  });

  it('snapshots options.capabilities once to prevent getter TOCTOU during validation', () => {
    let capReads = 0;
    let nameReads = 0;
    const options: Parameters<typeof defineMiddleware>[1] = {
      get name() {
        nameReads += 1;
        return nameReads === 1 ? 'stableCap' : '';
      },
      kind: StageKind.GUARD,
      effects: StageEffects.ENFORCES_AUTHN,
      get capabilities() {
        capReads += 1;
        return capReads <= 4
          ? (['authn'] as const)
          : (['invalid-cap' as SecurityCapability] as const);
      },
    };

    const mw = defineMiddleware(noopMiddleware(), options);
    expect(capReads).toBe(1);
    expect(nameReads).toBe(1);
    expect(readStageDescriptor(mw)).toEqual({
      schema: STAGE_DESCRIPTOR_SCHEMA,
      name: 'stableCap',
      kind: StageKind.GUARD,
      effects: StageEffects.ENFORCES_AUTHN,
      capabilities: ['authn'],
      skipOnBodyless: false,
    });

    let elemReads = 0;
    const capsArray: SecurityCapability[] = [];
    Object.defineProperty(capsArray, 0, {
      get() {
        elemReads += 1;
        return elemReads === 1 ? 'authn' : ('invalid-cap' as SecurityCapability);
      },
      enumerable: true,
    });
    const mw2 = defineMiddleware(noopMiddleware(), {
      name: 'stableElem',
      kind: StageKind.GUARD,
      effects: StageEffects.ENFORCES_AUTHN,
      capabilities: capsArray,
    });
    expect(elemReads).toBe(1);
    expect(readStageDescriptor(mw2)?.capabilities).toEqual(['authn']);
  });

  it('does not poison the descriptor cache or leave partial metadata when defining the versioned symbol fails', () => {
    const audit = () => ({ level: 'ok' as const });
    const target = noopMiddleware();
    const proxy = new Proxy(target, {
      defineProperty(t, prop, descriptor) {
        if (prop === STAGE_DESCRIPTOR_VERSION_KEY) {
          throw new Error('blocked descriptor stamp');
        }
        return Reflect.defineProperty(t, prop, descriptor);
      },
    });

    expect(() =>
      defineMiddleware(proxy, {
        name: 'proxyReject',
        category: 'security',
        kind: StageKind.BODY,
        effects: StageEffects.READS_BODY,
        capabilities: ['body-limit'],
        skipOnBodyless: true,
        audit,
      })
    ).toThrow('blocked descriptor stamp');

    expect(readStageDescriptor(proxy)).toBeUndefined();
    expect(readStageDescriptor(target)).toBeUndefined();
    for (const slot of [
      STAGE_KIND,
      STAGE_EFFECTS,
      STAGE_SECURITY_CAPABILITIES,
      SKIP_ON_BODYLESS,
      MIDDLEWARE_META,
      SECURITY_AUDIT,
      STAGE_DESCRIPTOR_VERSION_KEY,
    ]) {
      expect(Object.getOwnPropertyDescriptor(target, slot)).toBeUndefined();
    }
  });

  it('does not publish a descriptor and rolls back slots when finalizing MIDDLEWARE_META fails', () => {
    const audit = () => ({ level: 'ok' as const });
    const target = noopMiddleware();
    let metaWrites = 0;
    const proxy = new Proxy(target, {
      defineProperty(t, prop, descriptor) {
        if (prop === MIDDLEWARE_META) {
          metaWrites += 1;
          if (metaWrites === 2 || descriptor.configurable === false) {
            throw new Error('blocked meta finalization');
          }
        }
        return Reflect.defineProperty(t, prop, descriptor);
      },
    });

    expect(() =>
      defineMiddleware(proxy, {
        name: 'proxyRejectMetaFinalize',
        category: 'security',
        kind: StageKind.BODY,
        effects: StageEffects.READS_BODY,
        capabilities: ['body-limit'],
        skipOnBodyless: true,
        audit,
      })
    ).toThrow('blocked meta finalization');

    expect(metaWrites).toBe(2);
    expect(readStageDescriptor(proxy)).toBeUndefined();
    expect(readStageDescriptor(target)).toBeUndefined();
    for (const slot of [
      STAGE_KIND,
      STAGE_EFFECTS,
      STAGE_SECURITY_CAPABILITIES,
      SKIP_ON_BODYLESS,
      MIDDLEWARE_META,
      SECURITY_AUDIT,
      STAGE_DESCRIPTOR_VERSION_KEY,
    ]) {
      expect(Object.getOwnPropertyDescriptor(target, slot)).toBeUndefined();
    }
  });

  it('does not stamp the versioned descriptor and rolls back configurable slots when finalizing SECURITY_AUDIT fails', () => {
    const audit = () => ({ level: 'ok' as const });
    const target = noopMiddleware();
    let auditWrites = 0;
    const proxy = new Proxy(target, {
      defineProperty(t, prop, descriptor) {
        if (prop === SECURITY_AUDIT) {
          auditWrites += 1;
          if (auditWrites === 2 || descriptor.configurable === false) {
            throw new Error('blocked audit finalization');
          }
        }
        return Reflect.defineProperty(t, prop, descriptor);
      },
    });

    expect(() =>
      defineMiddleware(proxy, {
        name: 'proxyRejectAuditFinalize',
        category: 'security',
        kind: StageKind.BODY,
        effects: StageEffects.READS_BODY,
        capabilities: ['body-limit'],
        skipOnBodyless: true,
        audit,
      })
    ).toThrow('blocked audit finalization');

    expect(auditWrites).toBe(2);
    expect(readStageDescriptor(proxy)).toBeUndefined();
    expect(readStageDescriptor(target)).toBeUndefined();
    expect(Object.getOwnPropertyDescriptor(target, STAGE_DESCRIPTOR_VERSION_KEY)).toBeUndefined();
    for (const slot of [
      STAGE_KIND,
      STAGE_EFFECTS,
      STAGE_SECURITY_CAPABILITIES,
      SKIP_ON_BODYLESS,
      SECURITY_AUDIT,
    ]) {
      expect(Object.getOwnPropertyDescriptor(target, slot)).toBeUndefined();
    }
  });

  it('rejects accessor descriptors on STAGE_EFFECTS without invoking getters so skipOnBodyless cannot be bypassed', () => {
    let ownGetterCalls = 0;
    const withOwnAccessor = noopMiddleware();
    Object.defineProperty(withOwnAccessor, STAGE_EFFECTS, {
      get() {
        ownGetterCalls += 1;
        return ownGetterCalls === 1 ? 0 : StageEffects.ENFORCES_AUTHN;
      },
      set() {},
      configurable: true,
      enumerable: false,
    });

    expect(() =>
      defineMiddleware(withOwnAccessor, {
        name: 'bypassSkip',
        kind: StageKind.BODY,
        skipOnBodyless: true,
      })
    ).toThrow(TypeError);
    expect(ownGetterCalls).toBe(0);
    expect(Object.getOwnPropertyDescriptor(withOwnAccessor, SKIP_ON_BODYLESS)).toBeUndefined();
    expect(Object.getOwnPropertyDescriptor(withOwnAccessor, STAGE_KIND)).toBeUndefined();
    expect(Object.getOwnPropertyDescriptor(withOwnAccessor, MIDDLEWARE_META)).toBeUndefined();
    expect(Object.getOwnPropertyDescriptor(withOwnAccessor, STAGE_DESCRIPTOR_VERSION_KEY)).toBeUndefined();
    expect(readStageDescriptor(withOwnAccessor)).toBeUndefined();

    let inheritedGetterCalls = 0;
    const proto = Object.create(Function.prototype) as object;
    Object.defineProperty(proto, STAGE_EFFECTS, {
      get() {
        inheritedGetterCalls += 1;
        return inheritedGetterCalls === 1 ? 0 : StageEffects.ENFORCES_AUTHN;
      },
      configurable: true,
      enumerable: false,
    });
    const withInheritedAccessor = noopMiddleware();
    Object.setPrototypeOf(withInheritedAccessor, proto);

    expect(() =>
      defineMiddleware(withInheritedAccessor, {
        name: 'bypassSkipInherited',
        kind: StageKind.BODY,
        skipOnBodyless: true,
      })
    ).toThrow(TypeError);
    expect(inheritedGetterCalls).toBe(0);
    expect(Object.getOwnPropertyDescriptor(withInheritedAccessor, SKIP_ON_BODYLESS)).toBeUndefined();
    expect(readStageDescriptor(withInheritedAccessor)).toBeUndefined();

    let passiveGetterCalls = 0;
    const withPassiveAccessor = noopMiddleware();
    Object.defineProperty(withPassiveAccessor, STAGE_EFFECTS, {
      get() {
        passiveGetterCalls += 1;
        return StageEffects.ENFORCES_AUTHN;
      },
      configurable: true,
      enumerable: false,
    });

    expect(() =>
      defineMiddleware(withPassiveAccessor, {
        name: 'passiveAccessor',
        kind: StageKind.ONION,
      })
    ).toThrow(TypeError);
    expect(passiveGetterCalls).toBe(0);
    expect(readStageDescriptor(withPassiveAccessor)).toBeUndefined();
  });

  it('preserves canonical sorted capabilities and effect-derived capabilities across arbitrary combinations', () => {
    const capArb = fc.uniqueArray(fc.constantFrom<SecurityCapability>(...SECURITY_CAPABILITIES));
    const kindArb = fc.constantFrom(
      StageKind.ONION,
      StageKind.BEFORE,
      StageKind.GUARD,
      StageKind.BODY,
      StageKind.VALIDATE,
      StageKind.AFTER,
      StageKind.FILTER
    );
    const effectsArb = fc.integer({ min: 0, max: 0x7f });

    void fc.assert(
      fc.property(
        fc.string({ minLength: 1, maxLength: 24 }).filter((s) => s.trim().length > 0),
        kindArb,
        effectsArb,
        capArb,
        (name, kind, effects, caps) => {
          const mw = defineMiddleware(noopMiddleware(), {
            name,
            kind,
            effects,
            capabilities: caps,
          });
          const desc = readStageDescriptor(mw);
          expect(desc).toBeDefined();
          expect(desc!.name).toBe(name);
          expect(desc!.kind).toBe(kind);
          expect(desc!.effects).toBe(effects);
          expect(desc!.capabilities).toEqual(classifySecurityCapabilities(mw));
        }
      ),
      { seed: 20261225, numRuns: 60 }
    );
  });
});
