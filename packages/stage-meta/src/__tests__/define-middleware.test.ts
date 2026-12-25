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

  it('defines STAGE_DESCRIPTOR_VERSION_KEY as non-configurable', () => {
    const mw = defineMiddleware(noopMiddleware(), {
      name: 'immutableGuard',
      kind: StageKind.GUARD,
    });
    const prop = Object.getOwnPropertyDescriptor(mw, STAGE_DESCRIPTOR_VERSION_KEY);
    expect(prop?.configurable).toBe(false);
    expect(prop?.enumerable).toBe(false);
    expect(prop?.writable).toBe(false);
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
