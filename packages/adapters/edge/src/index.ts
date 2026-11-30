/**
 * @nextrush/adapter-edge - Edge Runtime Adapter for NextRush
 *
 * Provides universal Edge runtime support for:
 * - Cloudflare Workers
 * - Vercel Edge Functions
 * - Netlify Edge Functions
 * - Any runtime supporting the Fetch API
 *
 * @packageDocumentation
 * @module @nextrush/adapter-edge
 */

// Main adapter functions
export {
  createCloudflareHandler,
  createFetchHandler,
  // eslint-disable-next-line @typescript-eslint/no-deprecated -- barrel re-export of a deprecated alias is not a usage site; kept for backward compatibility until the next major (P3-1).
  createHandler,
  createNetlifyHandler,
  createVercelHandler,
  DEFAULT_EDGE_TIMEOUT_MS,
  type CloudflareFetchHandler, // Alias
  type FetchHandler,
  type FetchHandlerOptions,
} from './adapter';

// Context exports
export { EdgeContext, createEdgeContext, type EdgeExecutionContext } from './context';

// HttpError re-export (uniform across all adapters — audit F-10)
export { HttpError } from '@nextrush/errors';

// Body source exports (F-10: previously only `EdgeBodySource` was exported;
// the rest were dead. Now the full shared surface is wired up.)
export {
  createEmptyBodySource,
  createWebBodySource,
  EmptyBodySource,
  WebBodySource,
} from './body-source';

// Shared error classes & runtime helpers (parity with node/bun/deno — audit F-10)
export { BodyConsumedError, BodyTooLargeError, detectEdgeRuntime, type EdgeRuntimeInfo } from '@nextrush/runtime';

// Re-export types for convenience (parity with node/bun/deno — audit F-10)
export type {
  BodySource,
  Context,
  HttpMethod,
  Middleware,
  Runtime,
  RuntimeCapabilities,
} from '@nextrush/types';
