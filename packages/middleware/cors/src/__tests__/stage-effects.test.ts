import { describe, expect, it } from 'vitest';
import { StageEffects } from '@nextrush/types';
import { classifyStageEffects, toStageIR } from '@nextrush/shared/executor';

import * as corsApi from '../index';
import { cors } from '../index';

const hardens = StageEffects.HARDENS_HTTP;

describe('stage effects tagging', () => {
  it('tags cors() as HARDENS_HTTP', () => {
    expect(classifyStageEffects(cors())).toBe(hardens);
    expect(toStageIR(cors()).effects).toBe(hardens);
  });

  it('tags cors() with explicit options as HARDENS_HTTP', () => {
    const mw = cors({ origin: 'https://example.com', credentials: true });
    expect(classifyStageEffects(mw)).toBe(hardens);
    expect(toStageIR(mw).effects).toBe(hardens);
  });

  it.each([
    'devCors',
    'simpleCors',
  ] as const)('tags %s() as HARDENS_HTTP', (name) => {
    const factory = corsApi[name] as () => unknown;
    const mw = factory() as Parameters<typeof classifyStageEffects>[0];
    expect(classifyStageEffects(mw)).toBe(hardens);
    expect(toStageIR(mw).effects).toBe(hardens);
  });

  it('tags presets that take origin arguments as HARDENS_HTTP', () => {
    expect(classifyStageEffects(corsApi.strictCors('https://example.com'))).toBe(hardens);
    expect(classifyStageEffects(corsApi.internalCors(['https://svc.internal']))).toBe(hardens);
    expect(classifyStageEffects(corsApi.staticAssetsCors('https://cdn.example.com'))).toBe(
      hardens
    );
    expect(classifyStageEffects(corsApi.devCors(['https://staging.example.com']))).toBe(hardens);
  });
});
