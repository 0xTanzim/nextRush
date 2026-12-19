import { describe, expect, it } from 'vitest';
import { STAGE_EFFECTS, StageEffects, type Middleware } from '@nextrush/types';
import {
  STAGE_KIND,
  StageKind,
} from '@nextrush/types';
import { SKIP_ON_BODYLESS } from '@nextrush/types';
import { classifyStageEffects, tagStageEffects, toStageIR } from '../executor';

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

  it('ignores a non-finite or negative incoming mask and keeps the stored valid mask', () => {
    const fn = (() => undefined) as unknown as Middleware;
    tagStageEffects(fn, StageEffects.PARSES_IDENTITY);
    tagStageEffects(fn, Number.NaN);
    tagStageEffects(fn, -2);
    tagStageEffects(fn, Number.POSITIVE_INFINITY);
    tagStageEffects(fn, 1.5);
    expect(classifyStageEffects(fn)).toBe(StageEffects.PARSES_IDENTITY);

    const empty = (() => undefined) as unknown as Middleware;
    tagStageEffects(empty, Number.NaN);
    expect((empty as unknown as Record<symbol, unknown>)[STAGE_EFFECTS]).toBe(0);
    expect(classifyStageEffects(empty)).toBe(StageEffects.NONE);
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
    });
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
