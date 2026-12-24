import { describe, expect, it } from 'vitest';
import * as fc from 'fast-check';
import { STAGE_EFFECTS, StageEffects, type Middleware } from '@nextrush/types';
import {
  STAGE_KIND,
  StageKind,
} from '@nextrush/types';
import { SKIP_ON_BODYLESS } from '@nextrush/types';
import {
  classifySecurityCapabilities,
  classifyStageEffects,
  classifyStageKind,
  isValidExecutionTier,
  isValidRouteCapsMask,
  isValidStageEffectsMask,
  isValidStageKind,
  recordWrappedStageOrigins,
  tagSecurityCapabilities,
  tagStage,
  tagStageEffects,
  toStageIR,
  verifyRouteSecurityPolicy,
} from '../executor';

const middleware = (() => undefined) as unknown as Middleware;

function tag(fn: Middleware, value: unknown): void {
  (fn as unknown as Record<symbol, unknown>)[STAGE_EFFECTS] = value;
}

describe('tagStageEffects', () => {
  it('stamps the bitmask on the function and returns the same identity', () => {
    const fn = (() => undefined) as unknown as Middleware;
    const tagged = tagStageEffects(fn, StageEffects.ENFORCES_AUTHN | StageEffects.PARSES_IDENTITY);
    expect(tagged).toBe(fn);
    expect((fn as unknown as Record<symbol, unknown>)[STAGE_EFFECTS]).toBe(
      StageEffects.ENFORCES_AUTHN | StageEffects.PARSES_IDENTITY
    );
    expect(classifyStageEffects(fn)).toBe(
      StageEffects.ENFORCES_AUTHN | StageEffects.PARSES_IDENTITY
    );
  });

  it('combines with an existing valid mask instead of replacing it', () => {
    const fn = (() => undefined) as unknown as Middleware;
    tagStageEffects(fn, StageEffects.READS_BODY);
    tagStageEffects(fn, StageEffects.VALIDATES_INPUT);
    expect(classifyStageEffects(fn)).toBe(StageEffects.READS_BODY | StageEffects.VALIDATES_INPUT);
    tagStageEffects(fn, StageEffects.VALIDATES_INPUT);
    expect(classifyStageEffects(fn)).toBe(StageEffects.READS_BODY | StageEffects.VALIDATES_INPUT);
  });

  it('replaces a corrupt stored mask with a clean non-negative integer', () => {
    const negative = (() => undefined) as unknown as Middleware;
    tag(negative, -1);
    tagStageEffects(negative, StageEffects.HARDENS_HTTP);
    expect(classifyStageEffects(negative)).toBe(StageEffects.HARDENS_HTTP);

    const fractional = (() => undefined) as unknown as Middleware;
    tag(fractional, Number.NaN);
    tagStageEffects(fractional, StageEffects.RATE_LIMITS);
    expect(classifyStageEffects(fractional)).toBe(StageEffects.RATE_LIMITS);

    const nonFinite = (() => undefined) as unknown as Middleware;
    tag(nonFinite, Number.POSITIVE_INFINITY);
    tagStageEffects(nonFinite, StageEffects.ENFORCES_AUTHZ);
    expect(classifyStageEffects(nonFinite)).toBe(StageEffects.ENFORCES_AUTHZ);

    const stringly = (() => undefined) as unknown as Middleware;
    tag(stringly, 'ENFORCES_AUTHN');
    tagStageEffects(stringly, StageEffects.ENFORCES_AUTHN);
    expect(classifyStageEffects(stringly)).toBe(StageEffects.ENFORCES_AUTHN);
  });

  it('throws RangeError on invalid incoming masks without mutating the stored mask', () => {
    const fn = (() => undefined) as unknown as Middleware;
    tagStageEffects(fn, StageEffects.PARSES_IDENTITY);
    for (const invalid of [Number.NaN, -2, Number.POSITIVE_INFINITY, Number.NEGATIVE_INFINITY, 1.5, 2 ** 32, 0x80]) {
      expect(() => tagStageEffects(fn, invalid)).toThrow(RangeError);
    }
    expect(classifyStageEffects(fn)).toBe(StageEffects.PARSES_IDENTITY);

    const empty = (() => undefined) as unknown as Middleware;
    expect(() => tagStageEffects(empty, Number.NaN)).toThrow(RangeError);
    expect((empty as unknown as Record<symbol, unknown>)[STAGE_EFFECTS]).toBeUndefined();
    expect(classifyStageEffects(empty)).toBe(StageEffects.NONE);
  });

  it('throws RangeError on invalid stage kinds and normalizes -0 masks to +0', () => {
    const fn = (() => undefined) as unknown as Middleware;
    for (const invalid of [2.5, -1, 8, Number.NaN, Number.POSITIVE_INFINITY, 2 ** 32]) {
      expect(() => tagStage(fn, invalid as unknown as typeof StageKind.ONION)).toThrow(RangeError);
    }
    expect((fn as unknown as Record<symbol, unknown>)[STAGE_KIND]).toBeUndefined();

    const negZeroFn = (() => undefined) as unknown as Middleware;
    tagStageEffects(negZeroFn, -0);
    expect(Object.is((negZeroFn as unknown as Record<symbol, unknown>)[STAGE_EFFECTS], 0)).toBe(true);
    tagStage(negZeroFn, -0 as typeof StageKind.ONION);
    expect(Object.is((negZeroFn as unknown as Record<symbol, unknown>)[STAGE_KIND], 0)).toBe(true);
  });

  it('rejects non-integer raw stage kinds and out-of-mask raw effects in classifiers', () => {
    const floatKind = (() => undefined) as unknown as Middleware;
    (floatKind as unknown as Record<symbol, unknown>)[STAGE_KIND] = 2.5;
    expect(classifyStageKind(floatKind)).toBe(StageKind.ONION);

    const overflowEffects = (() => undefined) as unknown as Middleware;
    tag(overflowEffects, 2 ** 32);
    expect(classifyStageEffects(overflowEffects)).toBe(StageEffects.NONE);

    const extraBit = (() => undefined) as unknown as Middleware;
    tag(extraBit, 0x80);
    expect(classifyStageEffects(extraBit)).toBe(StageEffects.NONE);
  });

  it('validates numeric bitmasks and string execution tiers strictly', () => {
    expect(isValidStageEffectsMask(0)).toBe(true);
    expect(isValidStageEffectsMask(0x7f)).toBe(true);
    expect(isValidStageEffectsMask(0x80)).toBe(false);
    expect(isValidStageEffectsMask(2 ** 32)).toBe(false);
    expect(isValidStageEffectsMask(1.5)).toBe(false);
    expect(isValidStageEffectsMask(-1)).toBe(false);
    expect(isValidStageEffectsMask(Number.NaN)).toBe(false);
    expect(isValidStageEffectsMask('2')).toBe(false);

    expect(isValidRouteCapsMask(0)).toBe(true);
    expect(isValidRouteCapsMask(0x07)).toBe(true);
    expect(isValidRouteCapsMask(0x08)).toBe(false);
    expect(isValidRouteCapsMask(2 ** 32)).toBe(false);
    expect(isValidRouteCapsMask(1.25)).toBe(false);

    expect(isValidStageKind(0)).toBe(true);
    expect(isValidStageKind(7)).toBe(true);
    expect(isValidStageKind(2.5)).toBe(false);
    expect(isValidStageKind(8)).toBe(false);
    expect(isValidStageKind(-1)).toBe(false);

    expect(isValidExecutionTier('route-first-lean')).toBe(true);
    expect(isValidExecutionTier('tier1-direct')).toBe(true);
    expect(isValidExecutionTier('tier1-onion')).toBe(true);
    expect(isValidExecutionTier('bun-native')).toBe(false);
    expect(isValidExecutionTier('static-template')).toBe(false);
    expect(isValidExecutionTier('tier2-aot')).toBe(false);
    expect(isValidExecutionTier('bogus-tier')).toBe(false);
    expect(isValidExecutionTier(0)).toBe(false);
  });

  it('matches the integer range oracle across arbitrary numeric inputs (seeded fast-check)', () => {
    const oracle = (v: unknown, max: number): boolean =>
      typeof v === 'number' && Number.isInteger(v) && v >= 0 && v <= max;

    fc.assert(
      fc.property(
        fc.oneof(
          fc.integer({ min: -1024, max: 2 ** 33 }),
          fc.double({ noNaN: false, noDefaultInfinity: false }),
          fc.string(),
          fc.constant(undefined),
          fc.constant(null)
        ),
        (v) => {
          expect(isValidStageEffectsMask(v)).toBe(oracle(v, 0x7f));
          expect(isValidRouteCapsMask(v)).toBe(oracle(v, 0x07));
          expect(isValidStageKind(v)).toBe(oracle(v, 0x07));
        }
      ),
      { seed: 20261222, numRuns: 500 }
    );
  });

  it('keeps the mask a 31-bit Smi after combining full sets', () => {
    const fn = (() => undefined) as unknown as Middleware;
    const all = Object.values(StageEffects).reduce((acc, bit) => acc | bit, 0);
    tagStageEffects(fn, all);
    tagStageEffects(fn, all);
    const mask = classifyStageEffects(fn);
    expect(mask).toBe(all);
    expect(mask).toBeLessThan(2 ** 30);
    expect(mask).toBe(Math.trunc(mask));
  });
});

describe('classifyStageEffects', () => {
  it('returns NONE for untagged middleware and never guesses from the function name', () => {
    function authenticate() {}
    function authorize() {}
    function parseIdentity() {}
    const anonymous = (() => undefined) as unknown as Middleware;

    expect(classifyStageEffects(anonymous)).toBe(0);
    expect(classifyStageEffects(anonymous)).toBe(StageEffects.NONE);
    expect(classifyStageEffects(authenticate as unknown as Middleware)).toBe(StageEffects.NONE);
    expect(classifyStageEffects(authorize as unknown as Middleware)).toBe(StageEffects.NONE);
    expect(classifyStageEffects(parseIdentity as unknown as Middleware)).toBe(StageEffects.NONE);
  });

  it('returns NONE for structurally different untagged middleware shapes', () => {
    const oneArg: Middleware = (ctx) => ctx.next();
    const defaultArg: Middleware = (_ctx, next = () => Promise.resolve()) => next();
    const restArg: Middleware = (...args) => args[1]!();
    const bound = ((_ctx: unknown, next?: () => Promise<void>) => next?.()).bind(null) as Middleware;

    for (const fn of [oneArg, defaultArg, restArg, bound]) {
      expect(classifyStageEffects(fn)).toBe(StageEffects.NONE);
    }
  });

  it('returns NONE for invalid tagged values and reads back a valid tag', () => {
    const zero = (() => undefined) as unknown as Middleware;
    tag(zero, 0);
    expect(classifyStageEffects(zero)).toBe(StageEffects.NONE);

    const negative = (() => undefined) as unknown as Middleware;
    tag(negative, -1);
    expect(classifyStageEffects(negative)).toBe(StageEffects.NONE);

    const fractional = (() => undefined) as unknown as Middleware;
    tag(fractional, 3.5);
    expect(classifyStageEffects(fractional)).toBe(StageEffects.NONE);

    const notFinite = (() => undefined) as unknown as Middleware;
    tag(notFinite, Number.NaN);
    expect(classifyStageEffects(notFinite)).toBe(StageEffects.NONE);

    const nonsense = (() => undefined) as unknown as Middleware;
    tag(nonsense, 'auth');
    expect(classifyStageEffects(nonsense)).toBe(StageEffects.NONE);

    const valid = (() => undefined) as unknown as Middleware;
    tag(valid, StageEffects.ENFORCES_AUTHN);
    expect(classifyStageEffects(valid)).toBe(StageEffects.ENFORCES_AUTHN);
  });

  it('keeps stage kind and effects independent of each other', () => {
    const fn = tagStageEffects(
      ((() => undefined) as unknown as Middleware),
      StageEffects.VALIDATES_INPUT
    );
    expect(
      (fn as unknown as Record<symbol, unknown>)[STAGE_KIND]
    ).toBeUndefined();
    expect(classifyStageEffects(fn)).toBe(StageEffects.VALIDATES_INPUT);
    expect(toStageIR(fn).kind).toBe(StageKind.ONION);
  });
});

describe('toStageIR effects', () => {
  it('omits the effects key entirely for untagged and zero-mask stages', () => {
    const stage = toStageIR(middleware);
    expect('effects' in stage).toBe(false);
    expect(Object.keys(stage).sort()).toEqual(['fn', 'kind', 'name']);

    const zeroMask = (() => undefined) as unknown as Middleware;
    tagStageEffects(zeroMask, StageEffects.NONE);
    const zeroStage = toStageIR(zeroMask);
    expect('effects' in zeroStage).toBe(false);
    expect(zeroStage.effects).toBeUndefined();
  });

  it('sets effects when non-zero and preserves the other stage fields', () => {
    const fn = (() => undefined) as unknown as Middleware;
    Object.defineProperty(fn, 'name', { value: 'guardStage', configurable: true });
    (fn as unknown as Record<symbol, unknown>)[STAGE_KIND] = StageKind.GUARD;
    tagStageEffects(fn, StageEffects.ENFORCES_AUTHN | StageEffects.ENFORCES_AUTHZ);
    expect(toStageIR(fn, 2)).toEqual({
      kind: StageKind.GUARD,
      name: 'guardStage',
      fn,
      effects: StageEffects.ENFORCES_AUTHN | StageEffects.ENFORCES_AUTHZ,
      securityCapabilities: ['authn', 'authz'],
    });
  });

  it('tags orthogonal security capabilities and enforces webhook-hmac exclusivity via verifyRouteSecurityPolicy', () => {
    const fn = (() => undefined) as unknown as Middleware;
    tagSecurityCapabilities(fn, ['cors', 'csrf', 'cors']);
    expect(classifySecurityCapabilities(fn)).toEqual(['cors', 'csrf']);
    expect(() => tagSecurityCapabilities(fn, ['invalid' as never])).toThrow(RangeError);

    fc.assert(
      fc.property(
        fc.subarray(['cors', 'csrf', 'authn', 'authz', 'rate-limit', 'body-limit'] as const),
        (caps) => {
          const verdict = verifyRouteSecurityPolicy({
            policy: 'webhook-hmac',
            capabilities: new Set(caps),
            isMutation: true,
          });
          expect(verdict.ok).toBe(false);
          expect(verdict.violations).toEqual(['missing-webhook-hmac']);
        },
      ),
      { seed: 20261224, numRuns: 100 },
    );

    expect(
      verifyRouteSecurityPolicy({
        policy: 'webhook-hmac',
        capabilities: new Set(['webhook-hmac']),
        isMutation: true,
      }),
    ).toEqual({ ok: true, violations: [] });
  });

  it('recordWrappedStageOrigins inherits STAGE_SECURITY_CAPABILITIES from origins', () => {
    const origin = tagSecurityCapabilities(
      tagStageEffects((() => undefined) as unknown as Middleware, StageEffects.HARDENS_HTTP),
      ['cors'],
    );
    const wrapped = (() => undefined) as unknown as Middleware;
    recordWrappedStageOrigins(wrapped, [origin], StageEffects.HARDENS_HTTP);
    expect(classifySecurityCapabilities(wrapped)).toEqual(['cors']);
  });

  it('carries skipOnBodyless and effects together', () => {
    const fn = (() => undefined) as unknown as Middleware;
    Object.defineProperty(fn, 'name', { value: 'bodyStage', configurable: true });
    (fn as unknown as Record<symbol, unknown>)[SKIP_ON_BODYLESS] = true;
    tagStageEffects(fn, StageEffects.READS_BODY);
    expect(toStageIR(fn, 0)).toEqual({
      kind: StageKind.ONION,
      name: 'bodyStage',
      fn,
      skipOnBodyless: true,
      effects: StageEffects.READS_BODY,
    });
  });
});
