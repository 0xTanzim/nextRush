/**
 * @nextrush/adapter-node - Node.js HTTP Adapter
 *
 * This package provides the Node.js HTTP adapter for NextRush.
 * It connects the Application to Node.js's http.createServer.
 *
 * @packageDocumentation
 * @module @nextrush/adapter-node
 */

export { createHandler, listen, serve } from './adapter';
export type { GracefulShutdownOptions, ServeOptions, ServerInstance } from './adapter';

export { HttpError } from '@nextrush/errors';
export { createNodeContext, NodeContext } from './context';
export type { NodeContextOptions } from './context';

export { BodyConsumedError, BodyTooLargeError } from '@nextrush/runtime';
export {
  createEmptyBodySource,
  createNodeBodySource,
  EmptyBodySource,
  NodeBodySource,
} from './body-source';

export type { Application } from '@nextrush/core';
export type { BodySource, Context, HttpMethod, Middleware, Runtime } from '@nextrush/types';
