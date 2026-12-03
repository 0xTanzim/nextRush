/**
 * @nextrush/adapter-node - Node.js HTTP Adapter
 *
 * Connects NextRush Application to Node.js HTTP server.
 *
 * @packageDocumentation
 */

import type { Application, Logger } from '@nextrush/core';
import {
  createBootGate,
  DeadlineScheduler,
  DEFAULT_BODY_LIMIT,
  DEFAULT_KEEP_ALIVE_TIMEOUT_MS,
  DEFAULT_SHUTDOWN_TIMEOUT_MS,
  DEFAULT_TIMEOUT_MS,
  normalizeStartupError,
  SETTLE_TURNS,
} from '@nextrush/runtime';
import {
  DISPATCH_SETTLED_SYNC,
  RESOLVED_PROMISE,
  type AdapterContextFactory,
  type DispatchMarkerCarrier,
  type HandlerOptions,
  type ServerAdapter,
} from '@nextrush/types';
import {
  type IncomingMessage,
  type Server,
  type ServerResponse,
} from 'node:http';
import type { Http2SecureServer } from 'node:http2';
import { totalmem } from 'node:os';
import { createNodeContext, DRAIN_STATE_KEY } from './context';
import type { DrainStateRef, NodeContext, NodeContextOptions } from './context';
import {
  createNodeServer,
  isHttp2Server,
  safeCloseConnections,
} from './tls-server';

/**
 * TCP accept-queue depth for `server.listen()`.
 *
 * Node's own default is 511, which `report/router-highload-saturation-findings.md`
 * identified as a plausible bottleneck under a connection burst: at high client
 * concurrency (`wrk -c256` in that investigation), throughput collapsed and server idle
 * time INCREASED — the signature of connections queueing at the OS accept queue, not
 * the server running out of CPU. 1024 is a fixed, portable default (not read from this
 * host's live `net.core.somaxconn`, which varies across deployment environments and
 * would silently change behavior per-host if used) — comfortably above Node's default,
 * comfortably below typical OS/container ceilings (see design.md D1 for the full
 * tradeoff: a deeper queue absorbs bursts but can mask real overload by queueing longer
 * instead of failing fast, so this is a deliberate, bounded increase, not "maximize the
 * queue").
 */
const DEFAULT_LISTEN_BACKLOG = 1024;

/**
 * Headroom the socket-level slow-client guard keeps behind the handler deadline.
 *
 * @remarks
 * `serve()` feeds one `timeout` to two independent guards. The handler race owns
 * the response — a clean `504`, or a committed response that outlives the timeout
 * (§3.1.1 of RFC-041) — while the socket guard only closes a socket nobody is
 * going to write to. When both expire on the same tick the socket guard can
 * destroy the socket first, turning a response that was ready to send into a
 * client-side reset; that is what the conformance drivers had to work around by
 * raising `httpServer.timeout` locally. Buffering a response until the chain
 * unwinds makes that tie a real loss for every slow handler rather than a CI
 * artifact, so the guard is kept strictly later instead of racing. The headroom
 * is far longer than any tie (many event-loop turns on a loaded machine) and
 * short enough to leave the slow-client guard meaningfully prompt.
 *
 * @internal Exported for the adapter's own timeout tests; not part of the
 * package entry point.
 */
export const SOCKET_GUARD_HEADROOM_MS = 1_000;

/**
 * Server options
 */
export interface ServeOptions {
  /**
   * TLS certificate and key for HTTPS + HTTP/2 (ALPN).
   *
   * When provided, the server uses `node:http2`'s `createSecureServer` with
   * ALPN negotiation — clients that negotiate `h2` get HTTP/2; clients that
   * don't fall back to HTTP/1.1 over TLS. When omitted, the server uses
   * plain `node:http` as before.
   *
   * Shape matches `@nextrush/adapter-bun`'s existing `tls` option (the
   * canonical shape for all server adapters — see RFC-028).
   */
  tls?: {
    cert: string | Buffer;
    key: string | Buffer;
    ca?: string | Buffer;
  };

  /**
   * Port to listen on
   * @default 8080
   */
  port?: number;

  /**
   * Host to bind to
   * @default '0.0.0.0'
   */
  host?: string;

  /**
   * Callback when server starts listening
   */
  onListen?: (info: { port: number; host: string; hostname: string }) => void;

  /**
   * Custom error handler for uncaught errors
   */
  onError?: (error: Error) => void;

  /**
   * Request timeout in milliseconds
   * @default 30000 (30 seconds)
   */
  timeout?: number;

  /**
   * Keep-alive timeout in milliseconds
   * @default 5000 (5 seconds)
   */
  keepAliveTimeout?: number;

  /**
   * Logger for adapter diagnostics. Defaults to app.logger.
   */
  logger?: Logger;

  /**
   * Graceful shutdown timeout in milliseconds.
   * Forces closure if open connections don't drain within this time.
   * @default 30000 (30 seconds)
   */
  shutdownTimeout?: number;

  /**
   * Opt-in: wire OS termination signals to the server's existing connection-drain
   * `close()` logic. When omitted (the default), NO signal handler is installed and
   * process behavior is unchanged — this is a deliberate opt-in, not an auto-installed
   * global side effect (see `docs/RFC`'s graceful-shutdown design notes, decision D3).
   *
   * - `true` — install handlers for the default signal set (`SIGTERM`, `SIGINT`),
   *   using {@link ServeOptions.shutdownTimeout} as the drain timeout.
   * - `{ signals, timeout }` — override the signal set and/or the drain timeout for the
   *   signal-triggered path specifically. `timeout` falls back to `shutdownTimeout` when
   *   omitted; there is one timeout concept, not two competing ones.
   *
   * The handler simply invokes the same `close()` this function already returns — it
   * does not duplicate the drain logic. It is removed once that `close()` completes, so
   * repeated `serve()`/`close()` cycles in one process (e.g. in tests) never accumulate
   * duplicate listeners.
   *
   * @remarks
   * Registering a signal handler changes Node's default behavior for that signal
   * (default: immediate process exit). If your own code also listens for the same
   * signal, coordinate directly rather than enabling this option — do not rely on both.
   * `SIGKILL` is deliberately not supported: it cannot be caught, so listing it would be
   * misleading.
   *
   * @default undefined (no signal handler installed)
   */
  /**
   * Maximum Content-Length allowed before rejecting `Expect: 100-continue` with 413.
   * @default 1048576 (1 MB)
   */
  maxBodySize?: number;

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

  gracefulShutdown?: boolean | GracefulShutdownOptions;
}

export interface LoadSheddingOptions {
  /** Event-loop delay threshold in milliseconds before shedding with 503. @default 50 */
  maxEventLoopDelayMs?: number;
  /** Fraction of total host RAM (`rss / os.totalmem()`) above which to shed. @default undefined */
  maxRssRatio?: number;
  /** Request paths always allowed through during overload. @default ['/livez', '/readyz'] */
  bypassPaths?: readonly string[];
}

/**
 * Explicit override shape for {@link ServeOptions.gracefulShutdown}.
 */
export interface GracefulShutdownOptions {
  /**
   * Signals that trigger the drain-and-exit sequence.
   * @default ['SIGTERM', 'SIGINT']
   */
  signals?: readonly NodeJS.Signals[];

  /**
   * Drain timeout in milliseconds for the signal-triggered path. Falls back to
   * {@link ServeOptions.shutdownTimeout} when omitted.
   */
  timeout?: number;
}

/** Default signal set for {@link ServeOptions.gracefulShutdown} when `true`. */
const DEFAULT_GRACEFUL_SHUTDOWN_SIGNALS: readonly NodeJS.Signals[] = ['SIGTERM', 'SIGINT'];

/**
 * Server instance returned by serve()
 */
export interface ServerInstance {
  /** Node.js HTTP server (plain `http.Server` or `http2.Http2SecureServer`) */
  server: Server | Http2SecureServer;

  /** Port the server is listening on */
  port: number;

  /** Host the server is bound to */
  host: string;

  /** Close the server */
  close(): Promise<void>;

  /** Address info (canonical `{ port, host }`, with `hostname` alias for compat). */
  address(): { port: number; host: string; hostname: string };
}

/**
 * Settle an async dispatch against its handler deadline on Node.js.
 *
 * Extracted out of `createHandler` so hot synchronous requests execute zero
 * timeout/error closure setup and use the shared O(1) hashed timing wheel.
 */
interface NodeSettleState {
  settled: boolean;
  deadlineId: number;
  readonly ctx: NodeContext;
  readonly res: ServerResponse;
  readonly deadlines: DeadlineScheduler;
}

function claimNodeSettle(s: NodeSettleState): boolean {
  if (s.settled) return false;
  s.settled = true;
  if (s.deadlineId !== 0) s.deadlines.cancelId(s.deadlineId);
  return true;
}

function answerNodeFallback(s: NodeSettleState, status: number, error: string): void {
  if (!s.ctx.responded && !s.res.headersSent) {
    s.ctx.status = status;
    s.ctx.json({ error });
  }
  s.ctx.flushResponse();
}

function onNodeTimeout(s: NodeSettleState): void {
  if (!claimNodeSettle(s)) return;
  s.ctx.triggerTimeout();
  answerNodeFallback(s, 504, 'Gateway Timeout');
}

function settleNodeAsyncResponse(
  ctx: NodeContext,
  res: ServerResponse,
  handlerPromise: Promise<void>,
  logger: Logger,
  timeout: number,
  disableHandlerTimeoutRace: boolean,
  deadlines: DeadlineScheduler
): void {
  const s: NodeSettleState = { settled: false, deadlineId: 0, ctx, res, deadlines };

  if (timeout > 0 && !disableHandlerTimeoutRace) {
    if (
      ctx.responded ||
      res.headersSent ||
      (ctx as unknown as DispatchMarkerCarrier)[DISPATCH_SETTLED_SYNC] === true
    ) {
      let turn = SETTLE_TURNS;
      const step = (): void => {
        if (s.settled) return;
        if (turn-- > 0) queueMicrotask(step);
        else s.deadlineId = deadlines.registerArg(timeout, onNodeTimeout, s);
      };
      queueMicrotask(step);
    } else {
      s.deadlineId = deadlines.registerArg(timeout, onNodeTimeout, s);
    }
  }

  handlerPromise.then(
    () => {
      if (claimNodeSettle(s)) ctx.flushResponse();
    },
    (error: unknown) => {
      if (!claimNodeSettle(s)) return;
      logger.error('Request error:', error);
      answerNodeFallback(s, 500, 'Internal Server Error');
    }
  );
}

/**
 * Create HTTP request handler for Application
 *
 * @remarks
 * Accepts the shared {@link HandlerOptions} for cross-adapter consistency
 * (audit F-06). Node retains `server.timeout` at the socket level in
 * {@link serve} as an independent slow-client/slow-loris guard, AND (F-04, ADR-
 * 0010) races the handler against `options.timeout` here, returning a clean
 * `504 Gateway Timeout` and cancelling the handler via `ctx.signal` — the same
 * observable contract as Bun/Deno/Edge/Serverless. Passing `timeout: 0`
 * disables the handler-level race (pre-F-04 behavior); `server.timeout` is
 * unaffected either way.
 */
function createNodeHandler(
  app: Application,
  options: HandlerOptions = {},
  diagnostics?: { disableHandlerTimeoutRace?: boolean },
  drainState?: DrainState
): (req: IncomingMessage, res: ServerResponse) => void {
  // The boot barrier for a hand-rolled server: `createHandler(app)` is the
  // documented seam for `createServer(createHandler(app))`, which has no
  // startup phase. `serve()` still boots eagerly, so a caller who waits for
  // `serve()` never reaches the cold path below.
  const boot = createBootGate(app, { label: 'node' });
  const deadlines = new DeadlineScheduler();
  const proxy = app.options.proxy ?? false;
  const logger = options.logger ?? app.logger;
  const timeout = options.timeout ?? DEFAULT_TIMEOUT_MS;
  const disableHandlerTimeoutRace = diagnostics?.disableHandlerTimeoutRace ?? false;

  // Hoist the constant context-options object out of the per-request path
  // (hot-path review HP-4): `proxy` and optional `drainState` ref are fixed for
  // the server's lifetime, built once, and frozen so no mutation leaks across requests.
  const rawOptions: NodeContextOptions = { proxy };
  if (drainState !== undefined) {
    (rawOptions as unknown as Record<symbol, DrainStateRef>)[DRAIN_STATE_KEY] = drainState;
  }
  const contextOptions: NodeContextOptions = Object.freeze(rawOptions);

  /**
   * The booted handler, assigned once and read synchronously on every later
   * request — the steady-state path adds one `undefined` check, nothing more.
   */
  let handler = boot.handler;
  let syncDispatchSafe = app.syncDispatchSafe;

  /**
   * Answer a request that never reached the handler (boot failure) the same way
   * a handler rejection is answered. Factory-scoped so the one-off cold path
   * allocates no closure of its own.
   */
  const failRequest = (res: ServerResponse, error: unknown): void => {
    logger.error('Request error:', error);
    endJson(res, 500, 'Internal Server Error');
  };

  const bootAndDispatch = (req: IncomingMessage, res: ServerResponse): void => {
    boot.ensure().then(
      (booted) => {
        handler = booted;
        syncDispatchSafe = app.syncDispatchSafe;
        listener(req, res);
      },
      (error: unknown) => {
        failRequest(res, error);
      }
    );
  };

  const finishOrSettleAsync = (
    ctx: NodeContext,
    res: ServerResponse,
    handlerPromise: Promise<void>
  ): void => {
    if (
      handlerPromise === RESOLVED_PROMISE &&
      (ctx.responded ||
        (ctx as unknown as DispatchMarkerCarrier)[DISPATCH_SETTLED_SYNC] === true)
    ) {
      ctx.flushResponse();
      return;
    }
    settleNodeAsyncResponse(
      ctx,
      res,
      handlerPromise,
      logger,
      timeout,
      disableHandlerTimeoutRace,
      deadlines
    );
  };

  const listener = (req: IncomingMessage, res: ServerResponse): void => {
    if (handler === undefined) {
      bootAndDispatch(req, res);
      return;
    }

    const ctx = createNodeContext(req, res, contextOptions);
    const handlerPromise = handler(ctx);
    if (handlerPromise === RESOLVED_PROMISE && syncDispatchSafe) {
      ctx.flushResponse();
      return;
    }
    finishOrSettleAsync(ctx, res, handlerPromise);
  };

  return listener;
}

export function createHandler(
  app: Application,
  options: HandlerOptions = {},
  /**
   * Diagnostic-only, benchmark/test-scoped controls. Never part of the public
   * `HandlerOptions`/`ServeOptions` contract (D4).
   */
  diagnostics?: { disableHandlerTimeoutRace?: boolean }
): (req: IncomingMessage, res: ServerResponse) => void {
  return createNodeHandler(app, options, diagnostics);
}

/**
 * Mutable drain-state flag shared between `NodeContext` and {@link drainAndClose}.
 */
type DrainState = DrainStateRef;

/**
 * The ONE connection-drain implementation: stop accepting new connections, force-close
 * if they don't drain within `shutdownTimeout`, then destroy app extensions. Both the
 * manually-called `close()` and the signal-triggered path (via
 * {@link buildCloseWithGracefulShutdown}) invoke this exact function — there is
 * deliberately no second drain implementation for the signal path (T010 1.8).
 *
 * F-05: releases idle keep-alive connections at the START of the drain via the
 * explicit `server.closeIdleConnections()` call below, rather than relying on
 * `server.close()`'s own (Node-version-dependent) idle-connection handling. Flips
 * {@link DrainState.draining} first so any response that completes for a request
 * already in flight advertises `Connection: close` (set in the wrapped handler
 * installed by {@link serve}) — the idle-connections call only releases sockets with
 * NO in-flight request, so an active connection finishing its response during the
 * drain needs this separate signal to tell the client not to reuse the socket.
 */
function endJson(
  res: ServerResponse,
  status: number,
  error: string,
  extra?: Record<string, string>
): void {
  if (!res.headersSent) {
    res.writeHead(status, { 'Content-Type': 'application/json', ...extra }).end(`{"error":"${error}"}`);
  }
}

function createLoadShedder(cfg: boolean | LoadSheddingOptions | undefined) {
  if (!cfg) return undefined;
  const opts = cfg === true ? {} : cfg;
  const maxDelay = opts.maxEventLoopDelayMs ?? 50;
  const maxRss = opts.maxRssRatio;
  const bypass = new Set(opts.bypassPaths ?? ['/livez', '/readyz']);
  const memCap = maxRss !== undefined ? totalmem() * maxRss : 0;
  let expectedAt = performance.now() + 25;
  let overloaded = false;
  const timer = setInterval(() => {
    const now = performance.now();
    overloaded = now - expectedAt > maxDelay;
    expectedAt = now + 25;
  }, 25);
  (timer as unknown as { unref?: () => void }).unref?.();
  return {
    stop: (): void => {
      clearInterval(timer);
    },
    sheds: (rawUrl: string): boolean => {
      const q = rawUrl.indexOf('?');
      if (bypass.has(q === -1 ? rawUrl : rawUrl.slice(0, q))) return false;
      if (overloaded || performance.now() - expectedAt > maxDelay) return true;
      return memCap > 0 && process.memoryUsage().rss > memCap;
    },
  };
}

async function drainAndClose(
  server: Server,
  app: Application,
  shutdownTimeout: number,
  drainState: DrainState,
  stopShedder?: () => void
): Promise<void> {
  stopShedder?.();
  drainState.draining = true;
  safeCloseConnections(server, false);

  // 1. Stop accepting new connections with drain timeout
  await new Promise<void>((res) => {
    const forceTimer = setTimeout(() => {
      // Force-close if connections don't drain in time.
      safeCloseConnections(server, true);
      res();
    }, shutdownTimeout);

    server.close(() => {
      clearTimeout(forceTimer);
      res();
    });
  });
  // 2. Destroy extensions after server is fully drained. Bound teardown by the
  // same shutdownTimeout budget so a hung extension destroy() cannot outlast
  // the drain (F-02, D1, RFC-022/ADR-0012).
  await app.close({ timeout: shutdownTimeout });
}

/**
 * Build the `close()` returned by {@link serve}, optionally wiring OS signals to invoke
 * it per {@link ServeOptions.gracefulShutdown} (design.md D1-D3).
 *
 * When `gracefulShutdown` is omitted/falsy, this is a no-op wrapper: no signal handler
 * is installed, and `close()` behaves exactly as it did before this option existed.
 *
 * When truthy, a signal handler is registered for each configured signal; each handler
 * calls this SAME `drainAndClose`, then all of this call's handlers are removed —
 * whether shutdown was triggered by a signal or by the caller invoking `close()`
 * directly — so repeated `serve()`/`close()` cycles in one process never accumulate
 * duplicate listeners (T010 1.3).
 */
function buildCloseWithGracefulShutdown(
  server: Server,
  app: Application,
  shutdownTimeout: number,
  gracefulShutdown: ServeOptions['gracefulShutdown'],
  drainState: DrainState,
  stopShedder?: () => void
): () => Promise<void> {
  if (!gracefulShutdown) {
    return () => drainAndClose(server, app, shutdownTimeout, drainState, stopShedder);
  }

  const config = gracefulShutdown === true ? {} : gracefulShutdown;
  const signals = config.signals ?? DEFAULT_GRACEFUL_SHUTDOWN_SIGNALS;
  const effectiveTimeout = config.timeout ?? shutdownTimeout;

  let drainPromise: Promise<void> | undefined;
  const removeSignalHandlers = (): void => {
    for (const signal of signals) {
      process.removeListener(signal, onSignal);
    }
  };

  const onSignal = (): void => {
    void runClose();
  };

  const runClose = (): Promise<void> => {
    drainPromise ??= drainAndClose(server, app, effectiveTimeout, drainState, stopShedder).finally(
      removeSignalHandlers
    );
    return drainPromise;
  };

  for (const signal of signals) {
    process.once(signal, onSignal);
  }

  return runClose;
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
 * import { serve } from '@nextrush/adapter-node';
 *
 * const app = createApp();
 *
 * app.use(async (ctx) => {
 *   ctx.json({ message: 'Hello World' });
 * });
 *
 * const server = await serve(app, {
 *   port: 8080,
 *   onListen: ({ port }) => console.log(`Server running on port ${port}`)
 * });
 * ```
 */
export async function serve(app: Application, options: ServeOptions = {}): Promise<ServerInstance> {
  const {
    port = 8080,
    onListen,
    onError,
    timeout = DEFAULT_TIMEOUT_MS,
    keepAliveTimeout = DEFAULT_KEEP_ALIVE_TIMEOUT_MS,
    shutdownTimeout = DEFAULT_SHUTDOWN_TIMEOUT_MS,
    gracefulShutdown,
    tls,
    maxBodySize = DEFAULT_BODY_LIMIT,
    reusePort,
  } = options;

  const host = options.host ?? '0.0.0.0';

  const logger = options.logger ?? app.logger;

  // Boot extensions before building the request handler (deferred boot barrier).
  await app.ready();

  const drainState: DrainState = { draining: false };
  const handler = createNodeHandler(app, { logger, timeout }, undefined, drainState);
  const shedder = createLoadShedder(options.loadShedding);
  const httpHandler = shedder
    ? (req: IncomingMessage, res: ServerResponse): void => {
        if (shedder.sheds(req.url ?? '/')) {
          endJson(res, 503, 'Service Unavailable', { 'Retry-After': '1' });
          return;
        }
        handler(req, res);
      }
    : handler;

  // D4: when `tls` is present, use `node:http2.createSecureServer` with
  // `allowHTTP1: true` so clients that don't negotiate h2 via ALPN fall
  // back to HTTP/1.1 over TLS transparently.
  const server = await createNodeServer(httpHandler, tls);

  // Configure timeouts. F-04/ADR-0010: server.timeout is the independent
  // socket-level slow-client/slow-loris guard; createHandler's own handler-race
  // (fed the same `timeout`) is what actually produces the clean 504.
  // HTTP/2 servers manage timeouts per-session; skip server-level timeout.
  if (!isHttp2Server(server)) {
    // Buffering moves the response write to the handler race, so the socket
    // guard must never expire on the same tick as it — see
    // SOCKET_GUARD_HEADROOM_MS. `timeout: 0` still disables both together.
    const sockTimeout = timeout > 0 ? timeout + SOCKET_GUARD_HEADROOM_MS : timeout;
    server.timeout = sockTimeout;
    server.keepAliveTimeout = keepAliveTimeout;
    server.headersTimeout = Math.max(keepAliveTimeout + 1_000, 60_000);
    server.requestTimeout = timeout > 0 ? sockTimeout : 0;
    server.on('checkContinue', (req: IncomingMessage, res: ServerResponse) => {
      if (Number(req.headers['content-length']) > maxBodySize) {
        endJson(res, 413, 'Payload Too Large', { Connection: 'close' });
        return;
      }
      res.writeContinue();
      httpHandler(req, res);
    });
  }

  // Start listening
  return new Promise((resolve, reject) => {
    // Use a one-time error listener for startup failures (e.g., EADDRINUSE)
    const onStartupError = (error: Error): void => {
      // F-15: normalize into the shared typed error so all adapters agree.
      reject(normalizeStartupError(error, { port, host }));
    };
    server.once('error', onStartupError);

    const onListening = (): void => {
      // Remove startup-only listener, replace with persistent runtime handler
      server.removeListener('error', onStartupError);
      server.on('error', (error: Error) => {
        if (onError) {
          onError(error);
        } else {
          logger.error('Server error:', error);
        }
      });

      // Mark app as running
      app.start();

      // Use actual address from server (handles port 0 auto-assignment)
      const addr = server.address();
      const addrObj = typeof addr === 'object' && addr !== null ? addr : undefined;
      const actualPort = addrObj ? addrObj.port : port;
      const actualHost = addrObj ? addrObj.address : host;
      const info = { port: actualPort, host: actualHost, hostname: actualHost };

      if (onListen) {
        onListen(info);
      }

      resolve({
        server,
        port: actualPort,
        host: actualHost,
        address: () => info,
        close: buildCloseWithGracefulShutdown(
          server,
          app,
          shutdownTimeout,
          gracefulShutdown,
          drainState,
          shedder?.stop
        ),
      });
    };

    if (reusePort) {
      server.listen({ port, host, backlog: DEFAULT_LISTEN_BACKLOG, reusePort: true }, onListening);
    } else {
      server.listen(port, host, DEFAULT_LISTEN_BACKLOG, onListening);
    }
  });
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
 * await listen(app, 8080);
 * // Output: 🚀 NextRush listening on http://localhost:8080
 * ```
 */
export async function listen(app: Application, port = 8080): Promise<ServerInstance> {
  return serve(app, {
    port,
    onListen: ({ port: p }) => {
      app.logger.info(`🚀 NextRush listening on http://localhost:${String(p)}`);
    },
  });
}

// Re-export context
export { createNodeContext, NodeContext } from './context';

// F-01: compile-time conformance guard against the shared server-adapter shape.
const _nodeConformance: ServerAdapter<Application, ServeOptions, ServerInstance> = {
  serve,
  createHandler,
};
void _nodeConformance;

// RFC-NEXTRUSH-ADAPTER-CONTRACT: prove the context factory produces an
// AdapterContext over the shared Context contract (not just the serve/handler
// shape above). A drift in createNodeContext's return type stops compiling here.
const _nodeContextFactory: AdapterContextFactory<
  [IncomingMessage, ServerResponse, NodeContextOptions?],
  NodeContext
> = createNodeContext;
void _nodeContextFactory;
