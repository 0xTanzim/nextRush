import { describe, expect, expectTypeOf, it } from 'vitest';
import * as coreApi from '../index';
import { ContentType, HttpStatus, DEFAULT_UNIVERSAL_TIMEOUT_MS } from '../index';
import type {
  ApplicationOptions,
  CapabilityRegistry,
  ComposedMiddleware,
  ComposeOptions,
  Context,
  ContextState,
  Extension,
  ExtensionContext,
  ExtensionHost,
  TeardownContext,
  ErrorHandler,
  HttpMethod,
  HttpStatusCode,
  ListenCallback,
  Logger,
  Middleware,
  Next,
  QueryParams,
  Routable,
  RouteEntry,
  RouteHandler,
  RouteParams,
  Router,
  UniversalFetchHandler,
  UniversalFetchOptions,
  UniversalWebContext,
} from '../index';

describe('Public API surface (runtime exports)', () => {
  it('exports exactly the intended runtime symbols', () => {
    const actualExports = Object.keys(coreApi).sort();

    const expectedRuntime = [
      'Application',
      'createApp',

      'compose',
      'flattenMiddleware',
      'isMiddleware',
      'classifyStageKind',
      'compileApp',
      'compileStageExecutor',
      'normalizeRouteParityKey',
      'normalizeRoutePattern',
      'routeIdentityKey',
      'tagStage',

      'BadRequestError',
      'ForbiddenError',
      'HttpError',
      'InternalServerError',
      'NextRushError',
      'NotFoundError',
      'UnauthorizedError',

      'ContentType',
      'HttpStatus',

      'DEFAULT_UNIVERSAL_TIMEOUT_MS',
    ].sort();

    expect(actualExports).toEqual(expectedRuntime);
    expect('PipelineSegment' in coreApi).toBe(false);
    expect('syncDispatchSafe' in coreApi.createApp()).toBe(false);
    expectTypeOf<coreApi.Application>().not.toHaveProperty('syncDispatchSafe');
    expect(typeof ContentType).toBe('object');
    expect(typeof HttpStatus).toBe('object');
    expect(typeof DEFAULT_UNIVERSAL_TIMEOUT_MS).toBe('number');
  });
});

describe('Public API surface (type-only exports)', () => {
  it('the type-only surface stays importable from the barrel', () => {
    type Surface = [
      ApplicationOptions,
      CapabilityRegistry,
      ErrorHandler,
      ListenCallback,
      Routable,
      ComposeOptions,
      ComposedMiddleware,
      Context,
      ContextState,
      Extension,
      ExtensionContext,
      ExtensionHost,
      TeardownContext,
      HttpMethod,
      HttpStatusCode,
      Logger,
      Middleware,
      Next,
      QueryParams,
      RouteEntry,
      RouteHandler,
      RouteParams,
      Router,
      UniversalFetchHandler,
      UniversalFetchOptions,
      UniversalWebContext,
    ];
    expectTypeOf<Surface>().not.toBeNever();
  });
});
