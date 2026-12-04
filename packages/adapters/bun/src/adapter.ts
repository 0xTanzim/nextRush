/**
 * @nextrush/adapter-bun - Bun HTTP Adapter
 *
 * Connects NextRush Application to Bun.serve().
 *
 * @packageDocumentation
 */

import type { Application, Logger } from '@nextrush/core';
import {
  createLoadShedder,
  createServiceUnavailableResponse,
  createWebRunner,
  DEFAULT_SHUTDOWN_TIMEOUT_MS,
  DEFAULT_TIMEOUT_MS,
  jsonErrorResponse,
  normalizeStartupError,
  ServerStartError,
  wireGracefulShutdown,
  type GracefulShutdownOptions,
  type LoadSheddingOptions,
} from '@nextrush/runtime';
import type { AdapterContextFactory, HandlerOptions, ProxyTrust, ServerAdapter } from '@nextrush/types';
import { totalmem } from 'node:os';
import { createBunContext } from './context';
import type { BunContext, BunIpState } from './context';

/**
 * Server options for Bun adapter
 *
 * @remarks
 * Maintains DX consistency with @nextrush/adapter-node while
 * supporting Bun-specific features.
 */
export interface ServeOptions {
  /**
   * Port to listen on
   * @default 8080
   */
  port?: number;

  /**
   * Host to bind to (canonical option — audit F-05).
   *
   * @remarks
   * Defaults to `0.0.0.0`. Prefer `host` over `hostname` for portability across
   * NextRush adapters; when both are given, `host` wins.
   *
   * @default '0.0.0.0'
   */
  host?: string;

  onListen?: (info: { port: number; host: string; hostname: string }) => void;

  onError?: (error: Error) => void;

  tls?: {
    cert: string | Buffer;
    key: string | Buffer;
    ca?: string | Buffer;
  };

  /**
   * Maximum request body size in bytes.
   *
   * @remarks
   * Bun.serve reads the full body before the framework sees it, so this
   * limit must be set at the server level to prevent memory exhaustion.
   * Matches @nextrush/adapter-node default of 1 MB.
   *
   * @default 1048576 (1 MB)
   */
  maxRequestBodySize?: number;

  /**
   * Request timeout in milliseconds.
   *
   * @remarks
   * Unlike Node.js, Bun.serve has no built-in request timeout.
   * This option adds an AbortController-based timeout at the handler
   * level, returning 504 Gateway Timeout on expiry.
   * Matches @nextrush/adapter-node default of 30 s.
   *
   * @default 30000 (30 seconds)
   */
  timeout?: number;

  /**
   * Connection idle timeout in seconds forwarded to `Bun.serve`.
   * When omitted, Bun's own default applies.
   */
  idleTimeout?: number;

  /**
   * Enable OS `SO_REUSEPORT` for multi-worker port sharing when supported.
   * @default undefined
   */
  reusePort?: boolean;

  /**
   * Opt-in adaptive CoDel-style load shedding under event-loop delay or RSS pressure.
   * @default undefined
   */
  loadShedding?: boolean | LoadSheddingOptions;

  /**
   * Development mode (enables additional logging)
   * @default false
   */
  development?: boolean;

  /**
   * Grace period in milliseconds to drain in-flight requests during
   * shutdown before force-closing connections.
   * @default 30000 (30 seconds)
   */
  shutdownTimeout?: number;

  /**
   * Logger for adapter diagnostics. Defaults to app.logger.
   */
  logger?: Logger;

  /**
   * Opt-in: wire OS termination signals to the server's existing connection-drain
   * `close()` logic (F-06/ADR-0010). Same shape and semantics as the Node adapter's
   * `gracefulShutdown` option — when omitted (the default), NO signal handler is
   * installed and process behavior is unchanged.
   *
   * - `true` — install handlers for the default signal set (`SIGTERM`, `SIGINT`),
   *   using {@link ServeOptions.shutdownTimeout} as the drain timeout.
   * - `{ signals, timeout }` — override the signal set and/or the drain timeout.
   *   `timeout` falls back to `shutdownTimeout` when omitted.
   *
   * The handler invokes the same `close()` this function already returns and is
   * removed once that `close()` completes, so repeated `serve()`/`close()` cycles
   * in one process never accumulate duplicate listeners.
   *
   * @default undefined (no signal handler installed)
   */
  gracefulShutdown?: boolean | GracefulShutdownOptions;
}

export type { GracefulShutdownOptions, LoadSheddingOptions };

/**
 * Server instance returned by serve()
 *
 * @remarks
 * Provides consistent interface with adapter-node while
 * wrapping Bun.Server internals.
 */
export interface ServerInstance {
  server: ReturnType<typeof Bun.serve>;

  port: number;

  /** Host the server is bound to (canonical — audit F-05). */
  host: string;

  close(): Promise<void>;

  /** Address info (canonical `{ port, host }`, with `hostname` alias for compat). */
  address(): { port: number; host: string; hostname: string };

  reload(options?: Partial<ServeOptions>): void;
}

/**
 * A Bun fetch handler `(request, server) => Response | Promise<Response>`.
 *
 * @remarks
 * The union is the synchronous dispatch fast path: `Bun.serve` accepts either, so
 * a route that finishes without a pending promise is answered without a hop.
 */
export type BunFetchHandler = (
  request: Request,
  server?: ReturnType<typeof Bun.serve>
) => Response | Promise<Response>;

/**
 * Build the shared per-request runner for the Bun adapter.
 *
 * @remarks
 * The single source of truth used by both `createHandler` and `serve` (audit
 * F-07: `serve` previously forked its own `trackedHandler` and the exported
 * `createHandler` silently lacked the timeout). The flow itself — boot barrier,
 * dispatch, timeout race with cooperative cancellation, not-found finalize, and
 * error handling — is the shared Web runner; this function supplies only what is
 * Bun-specific: the context, with the platform address resolved on first read.
 */
function createBunRequestRunner(app: Application, options: HandlerOptions): BunFetchHandler {
  const proxy = app.options.proxy ?? false;
  let cachedServer: ReturnType<typeof Bun.serve> | undefined;
  let cachedIpState: BunIpState | undefined;

  return createWebRunner<BunContext, ReturnType<typeof Bun.serve> | undefined>(app, {
    label: 'bun',
    timeout: options.timeout ?? DEFAULT_TIMEOUT_MS,
    logger: options.logger,
    makeContext: (request, server) => {
      // WHY: Hoist the `[proxy, server]` tuple per `Bun.serve` instance so `ctx.ip`
      // resolves lazily with zero per-request array or closure allocation.
      if (server === undefined) return createBunContext(request, undefined, proxy);
      if (server !== cachedServer) {
        cachedServer = server;
        cachedIpState = [proxy, server];
      }
      return createBunContext(request, undefined, proxy, server, cachedIpState);
    },
  });
}

/**
 * Create HTTP request handler for Application
 *
 * @param app - NextRush Application instance
 * @param options - Handler options (`timeout`, `logger`) — audit F-06/F-07
 * @returns Bun-compatible fetch handler
 *
 * @remarks
 * Now honors `timeout` (default 30 s) so `Bun.serve({ fetch: createHandler(app) })`
 * behaves identically to `serve(app, { timeout })` (audit F-07). Pass
 * `{ timeout: 0 }` to disable.
 *
 * @example
 * ```typescript
 * import { createApp } from '@nextrush/core';
 * import { createHandler } from '@nextrush/adapter-bun';
 *
 * const app = createApp();
 * const handler = createHandler(app);
 *
 * // Use with Bun.serve
 * Bun.serve({ fetch: handler, port: 8080 });
 * ```
 */
export function createHandler(app: Application, options: HandlerOptions = {}): BunFetchHandler {
  return createBunRequestRunner(app, options);
}

async function drainAndClose(
  server: ReturnType<typeof Bun.serve>,
  app: Application,
  shutdownTimeout: number,
  stopShedder?: () => void
): Promise<void> {
  stopShedder?.();
  const stopped = server.stop().catch(() => 'drained' as const);

  let timeoutId: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<'timeout'>((resolve) => {
    timeoutId = setTimeout(() => {
      resolve('timeout');
    }, shutdownTimeout);
  });
  const outcome = await Promise.race([stopped, timeout]);
  clearTimeout(timeoutId);
  if (outcome === 'timeout') {
    await server.stop(true);
  }

  await app.close({ timeout: shutdownTimeout });
}

/**
 * Start HTTP server for Application
 *
 * @param app - NextRush Application instance
 * @param options - Server options
 * @returns Server instance with control methods
 *
 * @example
 * ```typescript
 * import { createApp } from '@nextrush/core';
 * import { serve } from '@nextrush/adapter-bun';
 *
 * const app = createApp();
 *
 * app.use(async (ctx) => {
 *   ctx.json({ message: 'Hello from Bun!' });
 * });
 *
 * const server = serve(app, {
 *   port: 8080,
 *   onListen: ({ port }) => console.log(`Server running on port ${port}`)
 * });
 * ```
 */
export async function serve(
  app: Application,
  options: ServeOptions = {}
): Promise<ServerInstance> {
  const {
    port = 8080,
    onListen,
    onError,
    tls,
    maxRequestBodySize = 1_048_576,
    timeout = DEFAULT_TIMEOUT_MS,
    development = false,
    shutdownTimeout = DEFAULT_SHUTDOWN_TIMEOUT_MS,
    gracefulShutdown,
  } = options;

  const host = options.host ?? '0.0.0.0';
  const logger = options.logger ?? app.logger;

  // Boot extensions before building the request handler (deferred boot barrier).
  await app.ready();

  const bunGlobal = (globalThis as unknown as { Bun?: { serve?: unknown } }).Bun;
  if (!bunGlobal || typeof bunGlobal.serve !== 'function') {
    throw new ServerStartError(
      `[@nextrush/adapter-bun] Bun runtime not detected (global 'Bun.serve' is undefined). ` +
      `If you are running on Node.js or Vercel Serverless, please use '@nextrush/adapter-node' or '@nextrush/adapter-serverless'.`,
      { code: 'ERR_RUNTIME_NOT_DETECTED', port, host }
    );
  }

  const baseHandler = createHandler(app, { timeout, logger });
  let shedder: ReturnType<typeof createLoadShedder>;
  const fetchHandler: BunFetchHandler = options.loadShedding
    ? (req, srv) => {
        const u = req.url;
        const slash = u.indexOf('/', u.indexOf('://') + 3);
        if (shedder?.sheds(slash === -1 ? '/' : u.slice(slash))) {
          return createServiceUnavailableResponse();
        }
        return baseHandler(req, srv);
      }
    : baseHandler;

  const bunOptions: Parameters<typeof Bun.serve>[0] = {
    port,
    hostname: host,
    fetch: fetchHandler,
    development,
  };

  if (tls) {
    bunOptions.tls = {
      cert: tls.cert,
      key: tls.key,
      ca: tls.ca,
    };
  }

  // Set max body size — prevents Bun's 128MB default
  bunOptions.maxRequestBodySize = maxRequestBodySize;
  if (typeof options.idleTimeout === 'number') {
    (bunOptions as unknown as Record<string, unknown>).idleTimeout = options.idleTimeout;
  }
  if (options.reusePort !== undefined) {
    (bunOptions as unknown as Record<string, unknown>).reusePort = options.reusePort;
  }

  bunOptions.error = (error: Error): Response => {
    if (onError) {
      onError(error);
    } else {
      app.logger.error('Server error:', error);
    }

    return jsonErrorResponse(500, 'Internal Server Error');
  };

  let server: ReturnType<typeof Bun.serve>;
  try {
    server = Bun.serve(bunOptions);
  } catch (error: unknown) {
    // F-15: normalize bind/startup failures into one shared typed error so
    // node/bun/deno surface EADDRINUSE (etc.) identically.
    throw normalizeStartupError(error, { port, host });
  }

  app.start();
  if (options.loadShedding) {
    shedder = createLoadShedder(options.loadShedding, totalmem());
  }

  const actualPort = server.port ?? port;
  const actualHost = server.hostname ?? host;

  if (onListen) {
    onListen({ port: actualPort, host: actualHost, hostname: actualHost });
  }

  return {
    server,
    port: actualPort,
    host: actualHost,
    address: () => ({ port: actualPort, host: actualHost, hostname: actualHost }),
    close: wireGracefulShutdown(gracefulShutdown, shutdownTimeout, (effectiveTimeout) =>
      drainAndClose(server, app, effectiveTimeout, shedder?.stop)
    ),
    reload: (newOptions?: Partial<ServeOptions>) => {
      server.reload({
        ...bunOptions,
        ...newOptions,
      });
    },
  };
}

/**
 * Listen shorthand - starts server and logs
 *
 * @param app - NextRush Application instance
 * @param port - Port to listen on
 * @returns Server instance
 *
 * @example
 * ```typescript
 * import { createApp } from '@nextrush/core';
 * import { listen } from '@nextrush/adapter-bun';
 *
 * const app = createApp();
 * listen(app, 8080);
 * // Output: 🚀 NextRush listening on http://localhost:8080 (Bun)
 * ```
 */
export async function listen(app: Application, port = 8080): Promise<ServerInstance> {
  return serve(app, {
    port,
    onListen: ({ port: p }) => {
      app.logger.info(`🚀 NextRush listening on http://localhost:${String(p)} (Bun)`);
    },
  });
}

// F-01: compile-time conformance guard against the shared server-adapter shape.
const _bunConformance: ServerAdapter<Application, ServeOptions, ServerInstance> = {
  serve,
  createHandler,
};
void _bunConformance;

// RFC-NEXTRUSH-ADAPTER-CONTRACT: prove the context factory produces an
// AdapterContext over the shared Context contract.
const _bunContextFactory: AdapterContextFactory<[Request, string?, ProxyTrust?], BunContext> =
  createBunContext;
void _bunContextFactory;
