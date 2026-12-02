/**
 * @nextrush/core - Application Public & Internal Types
 *
 * Extracted from `application.ts` to keep modules modular and agent-friendly
 * while preserving the exact public `@nextrush/core` type surface.
 *
 * @packageDocumentation
 */

import type { UniversalFetchOptions } from '@nextrush/runtime';
import type { Container, Context, Logger, Middleware, ProxyTrust, Router } from '@nextrush/types';

/**
 * Error handler function type
 */
export type ErrorHandler = (error: Error, ctx: Context) => void | Promise<void>;

/**
 * Application options
 */
export interface ApplicationOptions {
  /**
   * Environment mode
   * @default 'development'
   */
  env?: 'development' | 'production' | 'test';

  /**
   * Proxy-trust specification for `ctx.ip` resolution (RFC-030, SEC-01).
   *
   * @remarks
   * `false` trusts nothing (the socket peer is always `ctx.ip`); a `number`
   * trusts exactly that many reverse-proxy hops; a `string[]` of CIDR
   * ranges/IPs trusts only a direct peer inside that set. `true` and `0`
   * throw at construction — see {@link validateProxyTrust}.
   *
   * @default false
   */
  proxy?: ProxyTrust;

  /**
   * Custom logger. Defaults to no-op (silent).
   *
   * @remarks
   * Pass `console` for quick development logging. For production, provide a
   * structured logger (pino, winston, `@nextrush/logger`) implementing {@link Logger}.
   */
  logger?: Logger;

  /**
   * A router the app owns. Route methods (`app.get`, `app.post`, …) delegate to
   * it, and it is mounted last at `ready()`. The `nextrush` meta-package's
   * `createApp` injects one automatically; pass it explicitly when using
   * `@nextrush/core` directly.
   */
  router?: Router;

  /**
   * A per-app DI container. Exposed to extensions via `ExtensionContext.container`
   * and used by class-based registrars (e.g. `registerControllers`). Injected by
   * `nextrush/class`; omitted for functional, DI-free apps.
   */
  container?: Container;

  /**
   * Options for universal fetch dispatches (`app.fetch`).
   * Configures timeout and unhandled error handling across Web Platform runtimes.
   */
  fetch?: UniversalFetchOptions;
}

/**
 * Listener callback type
 */
export type ListenCallback = () => void;

/**
 * Routable interface - any object with routes() method.
 * Allows mounting Router instances without a circular dependency.
 */
export interface Routable {
  routes(): Middleware;
  /**
   * Test whether `path` falls under this router's mount prefix, using the
   * SAME normalization the router itself matches with (case folding per its
   * `caseSensitive` option, structural normalization) — never a raw
   * `startsWith` comparison, which would apply a different rule than the
   * router's own dispatch (RFC-029, SEC-02/SEC-15). Optional so a minimal
   * `Routable` (e.g. a test double) still mounts; `createPrefixMount`
   * falls back to a literal prefix test when this is absent.
   */
  matchesMountPrefix?(path: string, prefix: string): string | undefined;
}
