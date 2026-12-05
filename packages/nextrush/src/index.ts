/**
 * NextRush - Minimal, Modular, Blazing Fast Node.js Framework
 *
 * This meta package provides the **functional** API for building Node.js APIs:
 * - Application creation (createApp)
 * - Routing (createRouter)
 * - Server start (listen)
 * - HTTP errors
 * - Essential types
 *
 * For the class-based paradigm (DI, decorators, controllers),
 * import from `nextrush/class` instead.
 *
 * For middleware, install separately:
 * - @nextrush/cors
 * - @nextrush/helmet
 * - @nextrush/body-parser
 * - @nextrush/rate-limit
 * - @nextrush/logger
 *
 * For other runtimes, install the appropriate adapter:
 * - @nextrush/adapter-bun
 * - @nextrush/adapter-deno
 * - @nextrush/adapter-edge
 *
 * @packageDocumentation
 * @module nextrush
 *
 * @example Quick Start (Functional)
 * ```typescript
 * import { createApp, createRouter, listen } from 'nextrush';
 *
 * const app = createApp();
 * const router = createRouter();
 *
 * router.get('/', (ctx) => {
 *   ctx.json({ message: 'Hello NextRush!' });
 * });
 *
 * app.route('/', router);
 * listen(app, 8080);
 * ```
 *
 * @example With Middleware (install separately)
 * ```typescript
 * import { createApp, listen } from 'nextrush';
 * import { cors } from '@nextrush/cors';
 * import { json } from '@nextrush/body-parser';
 *
 * const app = createApp();
 * app.use(cors());
 * app.use(json());
 *
 * listen(app, 8080);
 * ```
 *
 * @example Class-Based (import from nextrush/class)
 * ```typescript
 * import { createApp, listen } from 'nextrush';
 * import { Controller, Get, Service, registerControllers } from 'nextrush/class';
 *
 * @controller
 * @Service()
 * class UserService {
 *   findAll() { return [{ id: 1, name: 'Alice' }]; }
 * }
 *
 * @Controller('/users')
 * class UserController {
 *   static readonly inject = [UserService] as const;
 *   constructor(private users: UserService) {}
 *
 *   @Get()
 *   findAll() { return this.users.findAll(); }
 * }
 *
 * const app = createApp();
 * registerControllers(app, [UserController]);
 * await listen(app, 8080);
 * ```
 */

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

export { Router, createRouter, endpoint } from '@nextrush/router';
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

// NOTE: VERSION is not exported from the core package to maintain
// Edge runtime compatibility (no node:fs). Use @nextrush/dev or
// check package.json directly if you need the version.
