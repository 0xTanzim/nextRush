import {
  Application,
  compose,
  createApp as createBareApp,
  type ApplicationOptions,
} from '@nextrush/core';
import { createRouter as createDefaultRouter } from '@nextrush/router';

/**
 * Create an application with a default router wired in, so `app.get`/`app.post`
 * work out of the box.
 *
 * The functional `nextrush` entry is deliberately DI-free: it does NOT import or
 * attach a `@nextrush/di` container. Functional users do not pay for class/DI
 * abstractions unless they opt into `nextrush/class`.
 *
 * The container is bring-your-own: pass `options.container` to attach one. Class
 * users are unaffected — they import from `nextrush/class`, and
 * `registerControllers` / `registerModule` manage container ownership.
 *
 * Import `createApp` from `@nextrush/core` for a minimal engine where the router
 * is also bring-your-own.
 */
export function createApp(options?: ApplicationOptions): Application {
  const router = options?.router ?? createDefaultRouter();
  return createBareApp({ ...options, router });
}

export { Application, compose };
export type {
  ApplicationOptions,
  ComposedMiddleware,
  UniversalFetchOptions,
  UniversalWebContext,
} from '@nextrush/core';

export { Router, acceptQuery, createRouter, endpoint } from '@nextrush/router';
export type { RouterOptions } from '@nextrush/router';

export { createHandler, listen, serve } from '@nextrush/adapter-node';
export type { ServeOptions, ServerInstance } from '@nextrush/adapter-node';

export {
    BadGatewayError,
    BadRequestError, ConflictError, ForbiddenError,
    GatewayTimeoutError,
    HttpError,
    InternalServerError, MethodNotAllowedError,
    NextRushError,
    NotFoundError, NotImplementedError,
    ServiceUnavailableError,
    TooManyRequestsError,
    UnauthorizedError,
    UnprocessableEntityError,
    createError,
    errorHandler, isHttpError, notFoundHandler,
    ERROR_CODES,
    codeForStatus,
    ValidationError
} from '@nextrush/errors';

export type { ErrorHandlerOptions, HttpErrorOptions, ValidationIssue } from '@nextrush/errors';

export type {
    Context,
    Extension,
    ExtensionContext,
    HttpMethod,
    HttpStatusCode,
    Middleware,
    Next,
    RouteHandler,
    RouteDefinition,
    RouteMetadata,
    Runtime,
    UniversalFetchHandler
} from '@nextrush/types';

export { ContentType, HttpStatus } from '@nextrush/types';
