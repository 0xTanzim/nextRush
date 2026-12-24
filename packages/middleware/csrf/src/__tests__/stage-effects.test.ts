import { describe, expect, it } from 'vitest';
import { StageEffects } from '@nextrush/types';
import { classifyStageEffects, toStageIR } from '@nextrush/shared/executor';

import { csrf } from '../index';
import type { CsrfOptions } from '../index';

const requestSecurity = StageEffects.ENFORCES_REQUEST_SECURITY | StageEffects.HARDENS_HTTP | StageEffects.READS_BODY;
const hardens = StageEffects.HARDENS_HTTP;
const SECRET = 'stage-effects-secret-value-at-least-32-chars';
const OPTIONS: CsrfOptions = { secret: SECRET, sessionBinding: 'none', originCheck: false };

describe('stage effects tagging', () => {
  it('tags csrf() as ENFORCES_REQUEST_SECURITY | HARDENS_HTTP', () => {
    const mw = csrf(OPTIONS);
    expect(classifyStageEffects(mw)).toBe(requestSecurity);
    expect(toStageIR(mw).effects).toBe(requestSecurity);
  });

  it('tags the tokenProvider helper middleware as HARDENS_HTTP only', () => {
    const mw = csrf(OPTIONS);
    expect(classifyStageEffects(mw.tokenProvider)).toBe(hardens);
    expect(toStageIR(mw.tokenProvider).effects).toBe(hardens);
  });

  it('omits READS_BODY when a custom header-only getTokenFromRequest is provided', () => {
    const mw = csrf({
      ...OPTIONS,
      getTokenFromRequest: (ctx) => ctx.get('x-csrf-token'),
    });
    const headerOnly = StageEffects.ENFORCES_REQUEST_SECURITY | StageEffects.HARDENS_HTTP;
    expect(classifyStageEffects(mw)).toBe(headerOnly);
    expect(toStageIR(mw).effects).toBe(headerOnly);
  });
});
