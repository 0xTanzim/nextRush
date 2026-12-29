import { describe, expect, it } from 'vitest';
import {
  MIDDLEWARE_META,
  MIDDLEWARE_NAME_KEY,
  ROUTE_METADATA,
  StageEffects,
  StageKind,
  classifySecurityCapabilities,
  classifyStageEffects,
  classifyStageKind,
  forwardStageMeta,
  markSkipOnBodyless,
  SKIP_ON_BODYLESS,
  stageWrapsOrigin,
  stampMiddlewareMeta,
  tagSecurityCapabilities,
  tagStage,
  tagStageEffects,
} from '../index.js';
import type { Middleware } from '@nextrush/types';

describe('forwardStageMeta', () => {
  it('copies all stage metadata symbols and records wrapped origin onto target', () => {
    const source: Middleware = async (_ctx, next) => next();
    tagStage(source, StageKind.BEFORE);
    tagStageEffects(source, StageEffects.ENFORCES_AUTHN | StageEffects.VALIDATES_INPUT);
    tagSecurityCapabilities(source, ['rate-limit']);
    markSkipOnBodyless(source);
    stampMiddlewareMeta(source, { name: 'requireSession', category: 'auth' });
    Object.defineProperty(source, MIDDLEWARE_NAME_KEY, { value: 'requireSession', enumerable: false });
    Object.defineProperty(source, ROUTE_METADATA, {
      value: { request: { body: { '~standard': { version: 1 } } } },
      enumerable: false,
    });

    const target: Middleware = async (_ctx, next) => next();
    const returned = forwardStageMeta(source, target);

    expect(returned).toBe(target);
    expect(classifyStageKind(target)).toBe(StageKind.BEFORE);
    expect(classifyStageEffects(target)).toBe(
      StageEffects.ENFORCES_AUTHN | StageEffects.VALIDATES_INPUT
    );
    expect(classifySecurityCapabilities(target)).toEqual(['authn', 'rate-limit']);
    expect((target as unknown as Record<symbol, unknown>)[SKIP_ON_BODYLESS]).toBe(true);
    expect((target as unknown as Record<symbol, unknown>)[MIDDLEWARE_META]).toEqual({
      name: 'requireSession',
      category: 'auth',
    });
    expect((target as unknown as Record<symbol, unknown>)[MIDDLEWARE_NAME_KEY]).toBe(
      'requireSession'
    );
    expect((target as unknown as Record<symbol, unknown>)[ROUTE_METADATA]).toBe(
      (source as unknown as Record<symbol, unknown>)[ROUTE_METADATA]
    );
    expect(stageWrapsOrigin(target, source)).toBe(true);
  });

  it('does not overwrite metadata already defined on target and handles untagged source', () => {
    const source: Middleware = async (_ctx, next) => next();
    const target: Middleware = async (_ctx, next) => next();
    stampMiddlewareMeta(target, { name: 'outer', category: 'custom' });

    forwardStageMeta(source, target);

    expect((target as unknown as Record<symbol, unknown>)[MIDDLEWARE_META]).toEqual({
      name: 'outer',
      category: 'custom',
    });
    expect(classifyStageEffects(target)).toBe(StageEffects.NONE);
    expect(stageWrapsOrigin(target, source)).toBe(true);
  });
});
