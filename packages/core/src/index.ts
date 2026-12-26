export { Application, createApp } from './application';
export type {
  ApplicationMountRecord,
  ApplicationOptions,
  CapabilityRegistry,
  ErrorHandler,
  ListenCallback,
  Routable,
} from './application';

export type { ApplicationPipelineState } from './application-pipeline';

export { compose, flattenMiddleware, isMiddleware } from '@nextrush/stage/exec';
export type { ComposeOptions, ComposedMiddleware } from '@nextrush/stage/exec';

export { compileApp } from './compiler/compile-app';
export type { CompilableApplication } from './compiler/compile-app';
export {
  normalizeRouteParityKey,
  normalizeRoutePattern,
  routeIdentityKey,
  type RouteNormalizeOptions,
} from './compiler/route-path';
export { classifyStageKind, tagStage } from '@nextrush/stage-meta';
export { compileStageExecutor } from '@nextrush/stage/exec';
export type { CompileStageOptions } from '@nextrush/stage/exec';

export { DEFAULT_UNIVERSAL_TIMEOUT_MS } from '@nextrush/runtime';
export type {
  UniversalFetchOptions,
  UniversalWebContext,
} from '@nextrush/runtime';

export {
  BadRequestError,
  ForbiddenError,
  HttpError,
  InternalServerError,
  NextRushError,
  NotFoundError,
  UnauthorizedError,
} from './errors';

export type {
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
} from '@nextrush/types';

export { ContentType, HttpStatus } from '@nextrush/http-codec/http';
