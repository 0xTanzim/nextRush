import { describe, expect, it } from 'vitest';
import { StageEffects, classifyStageEffects, toStageIR } from '@nextrush/stage-meta';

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

  it('fails fast synchronously on invalid reportingEndpoints instead of returning a deferred error middleware', () => {
    expect(() =>
      helmet({ reportingEndpoints: { default: 'https://reports.example.com/"' } })
    ).toThrow(/Reporting endpoint/i);
  });
});
