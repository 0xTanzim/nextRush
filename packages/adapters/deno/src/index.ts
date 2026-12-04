/**
 * @nextrush/adapter-deno - Deno HTTP Adapter
 *
 * This package provides the Deno HTTP adapter for NextRush.
 * It connects the Application to Deno.serve() for secure, modern runtime.
 *
 * @packageDocumentation
 * @module @nextrush/adapter-deno
 */

export { createHandler, listen, serve } from './adapter';
export type { GracefulShutdownOptions, ServeOptions, ServerInstance } from './adapter';

export { HttpError } from '@nextrush/errors';
export { DenoContext, createDenoContext } from './context';

export { EmptyBodySource, createEmptyBodySource } from './body-source';

export { BodyConsumedError, BodyTooLargeError, isDeno, isDeno as isDenoRuntime, ServerStartError } from '@nextrush/runtime';

export type { Application } from '@nextrush/core';
export type { BodySource, Context, HttpMethod, Middleware, Runtime } from '@nextrush/types';
