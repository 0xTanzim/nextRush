export {
  createCloudflareHandler,
  createFetchHandler,
  // eslint-disable-next-line @typescript-eslint/no-deprecated -- barrel re-export of a deprecated alias is not a usage site; kept for backward compatibility until the next major (P3-1).
  createHandler,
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
  createEmptyBodySource,
  createWebBodySource,
  EmptyBodySource,
  WebBodySource,
} from '@nextrush/runtime';

export { BodyConsumedError, BodyTooLargeError, detectEdgeRuntime, type EdgeRuntimeInfo } from '@nextrush/runtime';

export type {
  BodySource,
  Context,
  HttpMethod,
  Middleware,
  Runtime,
  RuntimeCapabilities,
} from '@nextrush/types';
