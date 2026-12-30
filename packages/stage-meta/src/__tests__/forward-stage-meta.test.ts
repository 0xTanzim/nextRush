import { describe, expect, it } from 'vitest';
import {
  GUARD_DENY_STATUS_KEY,
  MIDDLEWARE_META,
  MIDDLEWARE_NAME_KEY,
  ROUTE_METADATA,
  STAGE_SECURITY_CAPABILITIES,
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

  it('forwards GUARD_DENY_STATUS_KEY (401/404) and non-effect STAGE_SECURITY_CAPABILITIES (webhook-hmac)', () => {
    const authnSource: Middleware = async (_ctx, next) => next();
    Object.defineProperty(authnSource, GUARD_DENY_STATUS_KEY, { value: 401, enumerable: false });
    tagSecurityCapabilities(authnSource, ['webhook-hmac']);

    const authnTarget: Middleware = async (_ctx, next) => next();
    forwardStageMeta(authnSource, authnTarget);

    expect((authnTarget as unknown as Record<symbol, unknown>)[GUARD_DENY_STATUS_KEY]).toBe(401);
    expect(classifySecurityCapabilities(authnTarget)).toEqual(['webhook-hmac']);

    const maskedSource: Middleware = async (_ctx, next) => next();
    Object.defineProperty(maskedSource, GUARD_DENY_STATUS_KEY, { value: 404, enumerable: false });
    const maskedTarget: Middleware = async (_ctx, next) => next();
    Object.defineProperty(maskedTarget, GUARD_DENY_STATUS_KEY, { value: 403, enumerable: false });

    forwardStageMeta(maskedSource, maskedTarget);
    expect((maskedTarget as unknown as Record<symbol, unknown>)[GUARD_DENY_STATUS_KEY]).toBe(403);

    const dirtySource: Middleware = async (_ctx, next) => next();
    (dirtySource as unknown as Record<symbol, unknown>)[STAGE_SECURITY_CAPABILITIES] = [
      'webhook-hmac',
      'invalid-capability',
    ];
    const cleanTarget: Middleware = async (_ctx, next) => next();
    expect(() => forwardStageMeta(dirtySource, cleanTarget)).not.toThrow();
    expect(classifySecurityCapabilities(cleanTarget)).toEqual(['webhook-hmac']);
  });
});
