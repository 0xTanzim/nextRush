import { describe, expect, it } from 'vitest';
import { StageEffects } from '@nextrush/types';
import {
  classifySecurityCapabilities,
  classifyStageEffects,
  toStageIR,
} from '@nextrush/shared/executor';

import { csrf } from '../index';
import type { CsrfOptions } from '../index';

const defaultEffects = StageEffects.HARDENS_HTTP | StageEffects.READS_BODY;
const hardens = StageEffects.HARDENS_HTTP;
const SECRET = 'stage-effects-secret-value-at-least-32-chars';
const OPTIONS: CsrfOptions = { secret: SECRET, sessionBinding: 'none', originCheck: false };

describe('stage effects tagging', () => {
  it('tags csrf() as HARDENS_HTTP | READS_BODY with csrf security capability', () => {
    const mw = csrf(OPTIONS);
    expect(classifyStageEffects(mw)).toBe(defaultEffects);
    expect(classifySecurityCapabilities(mw)).toEqual(['csrf']);
    expect(toStageIR(mw).effects).toBe(defaultEffects);
    expect(toStageIR(mw).securityCapabilities).toEqual(['csrf']);
  });

  it('tags the tokenProvider helper middleware as HARDENS_HTTP only with no csrf capability', () => {
    const mw = csrf(OPTIONS);
    expect(classifyStageEffects(mw.tokenProvider)).toBe(hardens);
    expect(classifySecurityCapabilities(mw.tokenProvider)).toEqual([]);
    expect(toStageIR(mw.tokenProvider).effects).toBe(hardens);
    expect(toStageIR(mw.tokenProvider).securityCapabilities).toBeUndefined();
  });

  it('omits READS_BODY when a custom header-only getTokenFromRequest is provided', () => {
    const mw = csrf({
      ...OPTIONS,
      getTokenFromRequest: (ctx) => ctx.get('x-csrf-token'),
    });
    expect(classifyStageEffects(mw)).toBe(hardens);
    expect(classifySecurityCapabilities(mw)).toEqual(['csrf']);
    expect(toStageIR(mw).effects).toBe(hardens);
    expect(toStageIR(mw).securityCapabilities).toEqual(['csrf']);
  });
});
