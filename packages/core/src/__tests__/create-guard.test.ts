import { describe, expect, it } from 'vitest';
import {
  MIDDLEWARE_META,
  StageEffects,
  classifyStageEffects,
} from '@nextrush/stage-meta';
import type { Context } from '@nextrush/types';
import { createGuard, ForbiddenError, UnauthorizedError } from '../index.js';

function createCtx(): Context {
  return { state: {} } as unknown as Context;
}

describe('createGuard', () => {
  it('defaults to ENFORCES_AUTHN | ENFORCES_AUTHZ and stamps MIDDLEWARE_META', () => {
    const mw = createGuard(() => true);
    expect(classifyStageEffects(mw)).toBe(
      StageEffects.ENFORCES_AUTHN | StageEffects.ENFORCES_AUTHZ
    );
    expect((mw as unknown as Record<symbol, unknown>)[MIDDLEWARE_META]).toEqual({
      name: 'guard',
      category: 'auth',
    });

    const named = createGuard(() => true, {
      name: 'requireAdmin',
      effects: StageEffects.ENFORCES_AUTHN,
    });
    expect(classifyStageEffects(named)).toBe(StageEffects.ENFORCES_AUTHN);
    expect((named as unknown as Record<symbol, unknown>)[MIDDLEWARE_META]).toEqual({
      name: 'requireAdmin',
      category: 'auth',
    });
  });

  it('calls next() synchronously when check returns true or void', async () => {
    let called = 0;
    const syncNext = () => {
      called++;
      return Promise.resolve();
    };

    const mwTrue = createGuard(() => true);
    await mwTrue(createCtx(), syncNext);
    expect(called).toBe(1);

    const mwVoid = createGuard(() => {});
    await mwVoid(createCtx(), syncNext);
    expect(called).toBe(2);
  });

  it('throws ForbiddenError (or custom onDeny) and never calls next() on false', () => {
    let nextCalled = 0;
    const next = async () => {
      nextCalled++;
    };

    const mw = createGuard(() => false);
    expect(() => mw(createCtx(), next)).toThrow(ForbiddenError);
    expect(nextCalled).toBe(0);

    const custom = createGuard(() => false, {
      onDeny: () => new UnauthorizedError('Login required'),
    });
    expect(() => custom(createCtx(), next)).toThrow(UnauthorizedError);
    expect(nextCalled).toBe(0);
  });

  it('handles async checks returning true, false, or rejecting', async () => {
    let nextCalled = 0;
    const next = async () => {
      nextCalled++;
    };

    await createGuard(async () => true)(createCtx(), next);
    expect(nextCalled).toBe(1);

    await expect(createGuard(async () => false)(createCtx(), next)).rejects.toBeInstanceOf(
      ForbiddenError
    );
    expect(nextCalled).toBe(1);

    await expect(
      createGuard(async () => {
        throw new UnauthorizedError('expired');
      })(createCtx(), next)
    ).rejects.toBeInstanceOf(UnauthorizedError);
    expect(nextCalled).toBe(1);
  });
});
