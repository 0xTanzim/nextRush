/**
 * @nextrush/adapter-bun - Bun HTTP Adapter
 *
 * This package provides the Bun HTTP adapter for NextRush.
 * It connects the Application to Bun.serve() for blazing fast performance.
 *
 * @packageDocumentation
 * @module @nextrush/adapter-bun
 */

export { createHandler, listen, serve } from './adapter';
export type { GracefulShutdownOptions, ServeOptions, ServerInstance } from './adapter';

export { HttpError } from '@nextrush/errors';
export { BunContext, createBunContext } from './context';

export { EmptyBodySource, createEmptyBodySource } from './body-source';

export { BodyConsumedError, BodyTooLargeError, isBun, isBun as isBunRuntime, ServerStartError } from '@nextrush/runtime';

export type { Application } from '@nextrush/core';
export type { BodySource, Context, HttpMethod, Middleware, Runtime } from '@nextrush/types';
