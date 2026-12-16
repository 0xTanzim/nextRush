import type { UniversalFetchOptions } from '@nextrush/runtime';
import type {
  CompiledMatcher,
  CompiledRouteIR,
  Container,
  Context,
  Logger,
  Middleware,
  ProxyTrust,
  Router,
  TelemetryObserver,
} from '@nextrush/types';

export type ErrorHandler = (error: Error, ctx: Context) => void | Promise<void>;

export type TelemetryAttachment =
  | TelemetryObserver
  | {
      readonly observer: TelemetryObserver;
      readonly shutdown?: () => Promise<void>;
    };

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

  telemetry?: TelemetryAttachment;
}

export type ListenCallback = () => void;

/**
 * Routable interface - a router that can dispatch standalone and compile
 * into the application IR. The compile methods are required: objects
 * lacking either are rejected fail-closed (NR_CORE_UNCOMPILABLE_ROUTER).
 */
export interface Routable {
  routes(): Middleware;
  compileRoutes(): readonly CompiledRouteIR[];
  compileMatcher(routes?: readonly CompiledRouteIR[]): CompiledMatcher;
  /**
   * Test whether `path` falls under this router's mount prefix, using the
   * SAME normalization the router itself matches with (case folding per its
   * `caseSensitive` option, structural normalization) — never a raw
   * `startsWith` comparison, which would apply a different rule than the
   * router's own dispatch (RFC-029, SEC-02/SEC-15). Optional;
   * `createPrefixMount` falls back to a literal prefix test when absent.
   */
  matchesMountPrefix?(path: string, prefix: string): string | undefined;
  getRoutes?(): readonly { readonly path?: string; readonly pattern?: string }[];
}
