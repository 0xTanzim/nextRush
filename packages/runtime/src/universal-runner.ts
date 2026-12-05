/**
 * @nextrush/runtime - Universal Fetch Runner (RFC-052)
 *
 * Request dispatch engine powering instance-bound `app.fetch` across Web Platform runtimes
 * (Cloudflare Workers, Vercel Edge, Bun, Deno, and standard 1-arg fetch).
 *
 * @remarks
 * Architectural guarantees:
 * 1. Zero per-request wrapper allocations: consumes 3 explicit arguments directly.
 * 2. Deferred boot barrier: invokes `app.ready()` on first call, steady-state calls read `handler` synchronously.
 * 3. Synchronous bypass: returns bare `Response` synchronously when `syncDispatchSafe === true`
 *    and `[DISPATCH_SETTLED_SYNC] === true`.
 * 4. Microtask settle turns: bodyless requests settle within 4 microtasks without arming any timer.
 * 5. Robust error boundary: returns RFC 7807/JSON 500 on uncaught exceptions, 504 on uncommitted timeouts,
 *    and preserves committed responses.
 *
 * @packageDocumentation
 */

import type {
  PlatformId,
  ProxyTrust,
  UniversalFetchHandler,
} from '@nextrush/types';
import { UniversalWebContext } from './universal-context';
import { createWebRunner, type WebRunnerApp } from './web-runner';
import type { WebStreamRunnersOrLoader } from './web-context-base';

/**
 * Default timeout for standalone universal fetch dispatches (24 seconds).
 *
 * @remarks
 * Chosen to safely intercept in-flight timeouts and return an RFC-compliant 504
 * Gateway Timeout response before host serverless isolates (Cloudflare Workers,
 * Vercel Edge, AWS Lambda) reach their hard execution limits (typically 25s–30s).
 */
export const DEFAULT_UNIVERSAL_TIMEOUT_MS = 24_000;

/**
 * Options for {@link createUniversalFetchHandler}.
 */
export interface UniversalFetchOptions {
  /**
   * Handler timeout in milliseconds.
   *
   * @defaultValue 24_000 (24 seconds)
   *
   * Set to `0` or a negative value to disable the timeout barrier completely.
   */
  timeout?: number;

  /**
   * Custom unhandled error handler. Receives the error and the universal context,
   * returning a custom Web `Response` or `Promise<Response>`.
   */
  onError?: (error: Error, ctx: UniversalWebContext) => Response | Promise<Response>;

  /**
   * Target deployment platform override (e.g. `'cloudflare-workers'`, `'vercel-edge'`).
   * When omitted, the platform is inferred from the runtime environment.
   */
  platform?: PlatformId;

  /**
   * Proxy trust configuration for client IP resolution.
   * When omitted, defaults to the application's configured proxy trust or `false`.
   */
  proxy?: ProxyTrust;

  /**
   * Whether the application runs in production mode.
   * When omitted, defaults to the application's `isProduction` flag.
   */
  isProduction?: boolean;

  /**
   * Optional custom stream runners or lazy loader.
   */
  streamRunners?: WebStreamRunnersOrLoader;
}

/**
 * Create a universal fetch handler backing `app.fetch` across all Web Platform runtimes.
 *
 * @param app - The structural Web application instance.
 * @param options - Configuration for timeout, custom error handler, and platform.
 * @returns A universal 3-signature fetch handler returning `Response | Promise<Response>`.
 */
export function createUniversalFetchHandler(
  app: WebRunnerApp<(ctx: UniversalWebContext) => Promise<void>>,
  options: UniversalFetchOptions = {}
): UniversalFetchHandler {
  const proxy =
    options.proxy ??
    (app as { options?: { proxy?: ProxyTrust } }).options?.proxy ??
    false;
  const contextOpts = {
    proxy,
    isProduction: options.isProduction ?? (app as { isProduction?: boolean }).isProduction,
    platform: options.platform,
    streamRunners: options.streamRunners,
  };

  return createWebRunner<UniversalWebContext, unknown>(app, {
    label: 'universal',
    timeout: options.timeout ?? DEFAULT_UNIVERSAL_TIMEOUT_MS,
    markRunning: true,
    warnTimeout: true,
    onError: options.onError,
    makeContext: (request, envOrServerOrInfoOrCtx, executionCtx) =>
      new UniversalWebContext(request, envOrServerOrInfoOrCtx, executionCtx, contextOpts),
  });
}
