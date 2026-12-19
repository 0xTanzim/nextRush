import { describe, expect, it } from 'vitest';
import { StageEffects } from '@nextrush/types';
import { classifyStageEffects, toStageIR } from '@nextrush/shared/executor';

import * as rateLimitApi from '../index';
import { rateLimit } from '../index';

const rateLimits = StageEffects.RATE_LIMITS;

describe('stage effects tagging', () => {
  it('tags rateLimit() as RATE_LIMITS', () => {
    const mw = rateLimit({ disableCleanup: true });
    expect(classifyStageEffects(mw)).toBe(rateLimits);
    expect(toStageIR(mw).effects).toBe(rateLimits);
  });

  it('tags tieredRateLimit() as RATE_LIMITS', () => {
    const mw = rateLimitApi.tieredRateLimit({
      tiers: { free: { max: 10, window: '1m' } },
      tierResolver: () => 'free',
      disableCleanup: true,
    });
    expect(classifyStageEffects(mw)).toBe(rateLimits);
    expect(toStageIR(mw).effects).toBe(rateLimits);
  });
});
