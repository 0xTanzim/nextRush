import { describe, expect, it } from 'vitest';
import { StageEffects } from '@nextrush/types';
import {
  classifySecurityCapabilities,
  classifyStageEffects,
  toStageIR,
} from '@nextrush/shared/executor';

import * as corsApi from '../index';
import { cors } from '../index';

const hardens = StageEffects.HARDENS_HTTP;

describe('stage effects tagging', () => {
  it('tags cors() as HARDENS_HTTP with cors security capability', () => {
    const mw = cors();
    expect(classifyStageEffects(mw)).toBe(hardens);
    expect(classifySecurityCapabilities(mw)).toEqual(['cors']);
    expect(toStageIR(mw).effects).toBe(hardens);
    expect(toStageIR(mw).securityCapabilities).toEqual(['cors']);
  });

  it('tags cors() with explicit options as HARDENS_HTTP with cors security capability', () => {
    const mw = cors({ origin: 'https://example.com', credentials: true });
    expect(classifyStageEffects(mw)).toBe(hardens);
    expect(classifySecurityCapabilities(mw)).toEqual(['cors']);
    expect(toStageIR(mw).effects).toBe(hardens);
    expect(toStageIR(mw).securityCapabilities).toEqual(['cors']);
  });

  it.each([
    'devCors',
    'simpleCors',
  ] as const)('tags %s() as HARDENS_HTTP with cors security capability', (name) => {
    const factory = corsApi[name] as () => unknown;
    const mw = factory() as Parameters<typeof classifyStageEffects>[0];
    expect(classifyStageEffects(mw)).toBe(hardens);
    expect(classifySecurityCapabilities(mw)).toEqual(['cors']);
    expect(toStageIR(mw).effects).toBe(hardens);
    expect(toStageIR(mw).securityCapabilities).toEqual(['cors']);
  });

  it('tags presets that take origin arguments as HARDENS_HTTP with cors security capability', () => {
    for (const mw of [
      corsApi.strictCors('https://example.com'),
      corsApi.internalCors(['https://svc.internal']),
      corsApi.staticAssetsCors('https://cdn.example.com'),
      corsApi.devCors(['https://staging.example.com']),
    ]) {
      expect(classifyStageEffects(mw)).toBe(hardens);
      expect(classifySecurityCapabilities(mw)).toEqual(['cors']);
    }
  });
});
