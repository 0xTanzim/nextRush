import { describe, expect, it } from 'vitest';
import type { Context } from '@nextrush/types';
import { StageEffects } from '@nextrush/types';
import { classifyStageEffects, toStageIR } from '@nextrush/shared/executor';

import * as helmetApi from '../index';
import { helmet } from '../index';

const hardens = StageEffects.HARDENS_HTTP;

describe('stage effects tagging', () => {
  it('tags helmet() as HARDENS_HTTP', () => {
    expect(classifyStageEffects(helmet())).toBe(hardens);
    expect(toStageIR(helmet()).effects).toBe(hardens);
  });

  it.each([
    'apiHelmet',
    'contentSecurityPolicy',
    'devHelmet',
    'hidePoweredBy',
    'hsts',
    'logoutHelmet',
    'noSniff',
    'referrerPolicy',
    'staticHelmet',
    'strictHelmet',
  ] as const)('tags %s() as HARDENS_HTTP', (name) => {
    const factory = helmetApi[name] as () => unknown;
    const mw = factory() as Parameters<typeof classifyStageEffects>[0];
    expect(classifyStageEffects(mw)).toBe(hardens);
    expect(toStageIR(mw).effects).toBe(hardens);
  });

  it('tags preset output that also accepts arguments', () => {
    expect(classifyStageEffects(helmetApi.strictHelmet({ noSniff: false }))).toBe(hardens);
    expect(classifyStageEffects(helmetApi.referrerPolicy('origin'))).toBe(hardens);
  });

  it('tags the deferred reporting-endpoint error middleware', async () => {
    const mw = helmet({ reportingEndpoints: { default: 'https://reports.example.com/"' } });
    expect(classifyStageEffects(mw)).toBe(hardens);
    expect(toStageIR(mw).effects).toBe(hardens);
    await expect(mw({} as Context, async () => {})).rejects.toThrow(/Reporting endpoint/i);
  });
});
