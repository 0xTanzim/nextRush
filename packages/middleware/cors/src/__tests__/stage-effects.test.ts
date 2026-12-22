import { describe, expect, it } from 'vitest';
import { StageEffects } from '@nextrush/types';
import { classifyStageEffects, toStageIR } from '@nextrush/shared/executor';

import * as corsApi from '../index';
import { cors } from '../index';

const requestSecurity = StageEffects.ENFORCES_REQUEST_SECURITY | StageEffects.HARDENS_HTTP;

describe('stage effects tagging', () => {
  it('tags cors() as ENFORCES_REQUEST_SECURITY | HARDENS_HTTP', () => {
    expect(classifyStageEffects(cors())).toBe(requestSecurity);
    expect(toStageIR(cors()).effects).toBe(requestSecurity);
  });

  it('tags cors() with explicit options as ENFORCES_REQUEST_SECURITY | HARDENS_HTTP', () => {
    const mw = cors({ origin: 'https://example.com', credentials: true });
    expect(classifyStageEffects(mw)).toBe(requestSecurity);
    expect(toStageIR(mw).effects).toBe(requestSecurity);
  });

  it.each([
    'devCors',
    'simpleCors',
  ] as const)('tags %s() as ENFORCES_REQUEST_SECURITY | HARDENS_HTTP', (name) => {
    const factory = corsApi[name] as () => unknown;
    const mw = factory() as Parameters<typeof classifyStageEffects>[0];
    expect(classifyStageEffects(mw)).toBe(requestSecurity);
    expect(toStageIR(mw).effects).toBe(requestSecurity);
  });

  it('tags presets that take origin arguments as ENFORCES_REQUEST_SECURITY | HARDENS_HTTP', () => {
    expect(classifyStageEffects(corsApi.strictCors('https://example.com'))).toBe(requestSecurity);
    expect(classifyStageEffects(corsApi.internalCors(['https://svc.internal']))).toBe(
      requestSecurity
    );
    expect(classifyStageEffects(corsApi.staticAssetsCors('https://cdn.example.com'))).toBe(
      requestSecurity
    );
    expect(classifyStageEffects(corsApi.devCors(['https://staging.example.com']))).toBe(
      requestSecurity
    );
  });
});
