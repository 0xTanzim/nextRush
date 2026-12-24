import { cookies } from '@nextrush/cookies';
import { csrf } from '@nextrush/csrf';
import { helmet } from '@nextrush/helmet';
import { rateLimit } from '@nextrush/rate-limit';
import {
  classifySecurityCapabilities,
  classifyStageEffects,
  toStageIR,
} from '@nextrush/shared/executor';
import { StageEffects } from '@nextrush/types';
import { describe, expect, it } from 'vitest';
import { security } from '../security.js';

describe('security() stage effects propagation', () => {
  const csrfConfig = {
    secret: 'a'.repeat(32),
    sessionBinding: 'none' as const,
    originCheck: false as const,
  };

  it('tags the union of StageEffects and SecurityCapabilities from composed inner middlewares', () => {
    const mw = security({ csrf: csrfConfig });
    const expected =
      classifyStageEffects(helmet()) |
      classifyStageEffects(cookies()) |
      classifyStageEffects(rateLimit()) |
      classifyStageEffects(csrf(csrfConfig));

    expect(expected).not.toBe(0);
    expect(classifyStageEffects(mw)).toBe(expected);
    expect(toStageIR(mw).effects).toBe(expected);
    expect(classifyStageEffects(mw) & StageEffects.HARDENS_HTTP).toBe(StageEffects.HARDENS_HTTP);
    expect(classifyStageEffects(mw) & StageEffects.RATE_LIMITS).toBe(StageEffects.RATE_LIMITS);
    expect(classifySecurityCapabilities(mw)).toEqual(['csrf', 'rate-limit']);
    expect(toStageIR(mw).securityCapabilities).toEqual(['csrf', 'rate-limit']);
  });
});
