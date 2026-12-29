export {
  createCloudflareHandler,
  createFetchHandler,
  createNetlifyHandler,
  createVercelHandler,
  DEFAULT_EDGE_TIMEOUT_MS,
  type CloudflareFetchHandler,
  type FetchHandler,
  type FetchHandlerOptions,
} from './adapter';

export { EdgeContext, createEdgeContext, type EdgeExecutionContext } from './context';

export { HttpError } from '@nextrush/errors';

export {
  BodyConsumedError,
  BodyTooLargeError,
  createEmptyBodySource,
  detectEdgeRuntime,
  EmptyBodySource,
  type EdgeRuntimeInfo,
} from '@nextrush/runtime/core';
export { createWebBodySource, WebBodySource } from '@nextrush/runtime/web';

export type {
  BodySource,
  Context,
  HttpMethod,
  Middleware,
  Runtime,
  RuntimeCapabilities,
} from '@nextrush/types';
