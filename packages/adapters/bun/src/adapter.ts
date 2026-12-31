import type { Application, Logger } from '@nextrush/core';
import {
  assertValidMaxBodySize,
  DeadlineScheduler,
  DEFAULT_SHUTDOWN_TIMEOUT_MS,
  DEFAULT_TIMEOUT_MS,
  getActiveAxCapture,
  resolveBodyLimit,
} from '@nextrush/runtime/core';
import {
  createLoadShedder,
  createServerErrorHandler,
  createServiceUnavailableResponse,
  drainAndCloseServer,
  extractLoadShedPath,
  normalizeStartupError,
  ServerStartError,
  wireGracefulShutdown,
  wrapWithLoadShedder,
  type GracefulShutdownOptions,
  type LoadSheddingOptions,
} from '@nextrush/runtime/server';
import {
  buildNativeRouteTable,
  createWebRunner,
} from '@nextrush/runtime/web';
import { LoweringFlags } from '@nextrush/stage-meta';
import type {
  AdapterContextFactory,
  CompiledApp,
  HandlerOptions,
  ProxyTrust,
  ServerAdapter,
} from '@nextrush/types';
import { createBunContext } from './context';
import type { BunContext, BunIpState } from './context';

export interface ServeOptions {
  port?: number;
  host?: string;
  onListen?: (info: { port: number; host: string; hostname: string }) => void;
  onError?: (error: Error) => void;
  tls?: {
    cert: string | Buffer;
    key: string | Buffer;
    ca?: string | Buffer;
  };
  maxRequestBodySize?: number;
  timeout?: number;
  idleTimeout?: number;
  reusePort?: boolean;
  loadShedding?: boolean | LoadSheddingOptions;
  development?: boolean;
  shutdownTimeout?: number;
  logger?: Logger;
  gracefulShutdown?: boolean | GracefulShutdownOptions;
  excludePaths?: ReadonlySet<string> | readonly string[];
  websocket?: unknown;
}

export type { GracefulShutdownOptions, LoadSheddingOptions };

export interface ServerInstance {
  server: ReturnType<typeof Bun.serve>;
  port: number;
  host: string;
  close(): Promise<void>;
  address(): { port: number; host: string; hostname: string };
  reload(options?: Partial<ServeOptions>): void;
}

export type BunFetchHandler = (
  request: Request,
  server?: ReturnType<typeof Bun.serve>
) => Response | Promise<Response>;



interface BodyLimitView {
  value: number | undefined;
}

function resolveEffectiveBodyLimit(
  caller: string,
  requested: number | undefined,
  optionName: string,
  ceiling: number | undefined
): number | undefined {
  const validated = assertValidMaxBodySize(requested, caller, optionName);
  return validated === undefined ? ceiling : resolveBodyLimit(ceiling, validated);
}

function createBunHandler(
  app: Application,
  options: HandlerOptions,
  limitView: BodyLimitView | undefined,
  trustedContentLength: boolean,
  scheduler?: DeadlineScheduler
): BunFetchHandler {
  const proxy = app.options.proxy ?? false;
  const resolved = resolveEffectiveBodyLimit(
    'createHandler',
    options.maxBodySize,
    'maxBodySize',
    app.options.maxBodySize
  );
  if (limitView !== undefined) limitView.value = resolved;
  const readLimit =
    limitView === undefined ? () => resolved : () => limitView.value;
  let cachedServer: ReturnType<typeof Bun.serve> | undefined;
  let cachedIpState: BunIpState | undefined;

  return createWebRunner<BunContext, ReturnType<typeof Bun.serve> | undefined>(app, {
    label: 'bun',
    timeout: options.timeout ?? DEFAULT_TIMEOUT_MS,
    logger: options.logger,
    scheduler,
    makeContext: (request, server) => {
      const maxBodySize = readLimit();
      if (server === undefined) {
        return createBunContext(
          request,
          undefined,
          proxy,
          undefined,
          undefined,
          maxBodySize,
          undefined,
          undefined,
          trustedContentLength
        );
      }
      if (server !== cachedServer) {
        cachedServer = server;
        cachedIpState = [proxy, server];
      }
      return createBunContext(
        request,
        undefined,
        proxy,
        server,
        cachedIpState,
        maxBodySize,
        undefined,
        undefined,
        trustedContentLength
      );
    },
  });
}

export function createHandler(
  app: Application,
  options: HandlerOptions = {},
  limitView?: BodyLimitView
): BunFetchHandler {
  return createBunHandler(app, options, limitView, false);
}

export function buildBunNativeRoutes(
  app: Application,
  compiled: CompiledApp,
  options: ServeOptions,
  logger: Logger,
  fallbackFetch?: BunFetchHandler,
  limitView?: BodyLimitView,
  scheduler?: DeadlineScheduler,
  trustedContentLength = false,
  beforeRoute?: (req: Request) => Response | undefined
): ReturnType<typeof buildNativeRouteTable> {
  const loweringFlags = compiled.loweringFlags ?? 0;
  const safeRouteFirst = (loweringFlags & LoweringFlags.SAFE_ROUTE_FIRST) !== 0;
  if (!safeRouteFirst && (options.loadShedding || compiled.hasTelemetry || compiled.hasGlobalFallback)) {
    return undefined;
  }
  if (compiled.hasTelemetry && compiled.wrapTelemetry === undefined) {
    return undefined;
  }
  if (options.loadShedding && beforeRoute === undefined) {
    return undefined;
  }

  const proxy = app.options.proxy ?? false;
  const resolved = resolveEffectiveBodyLimit(
    'buildBunNativeRoutes',
    options.maxRequestBodySize,
    'maxRequestBodySize',
    app.options.maxBodySize
  );
  if (limitView !== undefined) limitView.value = resolved;
  const readLimit =
    limitView === undefined ? () => resolved : () => limitView.value;
  let cachedServer: ReturnType<typeof Bun.serve> | undefined;
  let cachedIpState: BunIpState | undefined;

  return buildNativeRouteTable(compiled, {
    beforeRoute,
    fallbackFetch:
      fallbackFetch !== undefined
        ? (req, srv) => fallbackFetch(req, srv as ReturnType<typeof Bun.serve> | undefined)
        : undefined,
    excludePaths: options.excludePaths,
    makeContext: (req, srv, knownMethod, knownPath) => {
      const maxBodySize = readLimit();
      const server = srv as ReturnType<typeof Bun.serve> | undefined;
      if (server === undefined) {
        return createBunContext(
          req,
          undefined,
          proxy,
          undefined,
          undefined,
          maxBodySize,
          knownMethod,
          knownPath,
          trustedContentLength
        );
      }
      if (server !== cachedServer) {
        cachedServer = server;
        cachedIpState = [proxy, server];
      }
      return createBunContext(
        req,
        undefined,
        proxy,
        server,
        cachedIpState,
        maxBodySize,
        knownMethod,
        knownPath,
        trustedContentLength,
        trustedContentLength
      );
    },
    handleErrorSync: (err, ctx) => compiled.handleError(err, ctx),
    onError: (err, ctx) =>
      compiled.handleError(err, ctx).then(() => (ctx as BunContext).getResponse()),
    onFormatterError: (formatterErr, originalErr) => {
      logger.error('Request error formatter failed:', formatterErr, 'Original error:', originalErr);
    },
    timeout: options.timeout,
    scheduler,
  });
}

export async function serve(
  app: Application,
  options: ServeOptions = {}
): Promise<ServerInstance> {
  const axCapture = getActiveAxCapture() as
    | ((target: Application) => ServerInstance | Promise<ServerInstance>)
    | undefined;
  if (typeof axCapture === 'function') {
    return axCapture(app);
  }
  const explicitRequestBodySize = assertValidMaxBodySize(
    options.maxRequestBodySize,
    'serve',
    'maxRequestBodySize'
  );
  const {
    port = 8080,
    onListen,
    onError,
    tls,
    timeout = DEFAULT_TIMEOUT_MS,
    development = false,
    shutdownTimeout = DEFAULT_SHUTDOWN_TIMEOUT_MS,
    gracefulShutdown,
  } = options;

  const host = options.host ?? '0.0.0.0';
  const logger = options.logger ?? app.logger;
  const requestBodySizeCeiling = app.options.maxBodySize;
  const maxBodySize =
    explicitRequestBodySize !== undefined
      ? resolveBodyLimit(requestBodySizeCeiling, explicitRequestBodySize)
      : (requestBodySizeCeiling ?? 1_048_576);
  const limitView: BodyLimitView = { value: maxBodySize };

  await app.ready();

  const bunGlobal = (globalThis as unknown as { Bun?: { serve?: unknown } }).Bun;
  if (!bunGlobal || typeof bunGlobal.serve !== 'function') {
    throw new ServerStartError(
      `[@nextrush/adapter-bun] Bun runtime not detected (global 'Bun.serve' is undefined). ` +
      `If you are running on Node.js or Vercel Serverless, please use '@nextrush/adapter-node' or '@nextrush/adapter-serverless'.`,
      { code: 'ERR_RUNTIME_NOT_DETECTED', port, host }
    );
  }

  let currentTimeout = timeout;
  let currentLoadShedding = options.loadShedding;
  let serverDeadlines = new DeadlineScheduler();
  let currentBaseHandler = createBunHandler(
    app,
    {
      timeout: currentTimeout,
      logger,
      maxBodySize,
    },
    limitView,
    true,
    serverDeadlines
  );
  let shedder: ReturnType<typeof createLoadShedder> | undefined;
  let totalMemBytes: number | undefined;
  if (currentLoadShedding) {
    totalMemBytes = (await import('node:os')).totalmem();
    shedder = createLoadShedder(currentLoadShedding, totalMemBytes);
  }
  const fetchHandler: BunFetchHandler = wrapWithLoadShedder(currentBaseHandler, shedder);
  let currentFetch: BunFetchHandler = fetchHandler;
  const checkShed = (req: Request): Response | undefined =>
    shedder?.sheds(extractLoadShedPath(req.url))
      ? createServiceUnavailableResponse()
      : undefined;
  const retiredDisposers = new Set<() => void>();

  const bunOptions: Parameters<typeof Bun.serve>[0] = {
    port,
    hostname: host,
    fetch: fetchHandler,
    development,
  };

  if (typeof app.compile === 'function') {
    const nativeRoutes = buildBunNativeRoutes(
      app,
      app.compile(),
      { ...options, maxRequestBodySize: limitView.value },
      logger,
      fetchHandler,
      limitView,
      serverDeadlines,
      true,
      currentLoadShedding ? checkShed : undefined
    );
    if (nativeRoutes !== undefined) {
      (bunOptions as unknown as Record<string, unknown>).routes = nativeRoutes;
    }
  }

  if (tls) {
    bunOptions.tls = {
      cert: tls.cert,
      key: tls.key,
      ca: tls.ca,
    };
  }

  bunOptions.maxRequestBodySize = maxBodySize;
  if (typeof options.idleTimeout === 'number') {
    (bunOptions as unknown as Record<string, unknown>).idleTimeout = options.idleTimeout;
  }
  if (options.reusePort !== undefined) {
    (bunOptions as unknown as Record<string, unknown>).reusePort = options.reusePort;
  }
  if (options.websocket !== undefined) {
    (bunOptions as unknown as Record<string, unknown>).websocket = options.websocket;
  }

  bunOptions.error = createServerErrorHandler(app.logger, onError);

  let server: ReturnType<typeof Bun.serve>;
  try {
    server = Bun.serve(bunOptions);
  } catch (error: unknown) {
    shedder?.stop();
    serverDeadlines.dispose();
    throw normalizeStartupError(error, { port, host });
  }

  app.start();

  const actualPort = server.port ?? port;
  const actualHost = server.hostname ?? host;

  const shutdown = async (effectiveTimeout: number): Promise<void> => {
    try {
      await drainAndCloseServer(
        (force) => server.stop(force),
        () => app.close({ timeout: effectiveTimeout }),
        effectiveTimeout,
        () => shedder?.stop()
      );
    } finally {
      serverDeadlines.dispose();
      for (const disposeRetired of retiredDisposers) disposeRetired();
      retiredDisposers.clear();
    }
  };

  const announce = (): void => {
    if (onListen) {
      onListen({ port: actualPort, host: actualHost, hostname: actualHost });
    }
  };
  if (app.extensionCount > 0 && typeof app.notifyServed === 'function') {
    try {
      await app.notifyServed();
      announce();
    } catch (error: unknown) {
      await shutdown(shutdownTimeout).catch((cleanupError: unknown) => {
        logger.error('Startup cleanup failed:', cleanupError);
      });
      throw error;
    }
  } else {
    announce();
  }

  return {
    server,
    port: actualPort,
    host: actualHost,
    address: () => ({ port: actualPort, host: actualHost, hostname: actualHost }),
    close: wireGracefulShutdown(gracefulShutdown, shutdownTimeout, shutdown),
    reload: (newOptions?: Partial<ServeOptions>) => {
      const reloadBodySize =
        newOptions?.maxRequestBodySize === undefined
          ? undefined
          : resolveEffectiveBodyLimit(
              'reload',
              newOptions.maxRequestBodySize,
              'maxRequestBodySize',
              requestBodySizeCeiling
            );
      const nextTimeout = newOptions?.timeout ?? currentTimeout;
      const nextLoadShedding =
        newOptions !== undefined && 'loadShedding' in newOptions
          ? newOptions.loadShedding
          : currentLoadShedding;
      const loadSheddingChanged =
        newOptions !== undefined && 'loadShedding' in newOptions;
      const schedulerNeedsRebuild = newOptions?.timeout !== undefined || loadSheddingChanged;
      const nextDeadlines = schedulerNeedsRebuild ? new DeadlineScheduler() : serverDeadlines;
      const rebuiltBase = schedulerNeedsRebuild
        ? createBunHandler(
            app,
            {
              timeout: nextTimeout,
              logger,
              maxBodySize: reloadBodySize ?? limitView.value,
            },
            limitView,
            true,
            nextDeadlines
          )
        : currentBaseHandler;
      let nextShedder = shedder;
      if (loadSheddingChanged) {
        if (nextLoadShedding && totalMemBytes === undefined) {
          totalMemBytes = (
            globalThis as {
              process?: { getBuiltinModule?: (id: string) => { totalmem?: () => number } | undefined };
            }
          ).process
            ?.getBuiltinModule?.('node:os')
            ?.totalmem?.();
        }
        nextShedder = nextLoadShedding
          ? createLoadShedder(nextLoadShedding, totalMemBytes)
          : undefined;
      }
      const nextFetch: BunFetchHandler =
        newOptions?.timeout !== undefined || loadSheddingChanged
          ? wrapWithLoadShedder(rebuiltBase, nextShedder)
          : currentFetch;
      const nextCheckShed = nextShedder !== undefined
        ? (req: Request): Response | undefined =>
            nextShedder.sheds(extractLoadShedPath(req.url))
              ? createServiceUnavailableResponse()
              : undefined
        : undefined;
      const reloadOptions: Record<string, unknown> = {
        ...bunOptions,
        fetch: nextFetch,
        ...(newOptions?.host !== undefined ? { hostname: newOptions.host } : {}),
        ...(newOptions?.port !== undefined ? { port: newOptions.port } : {}),
        ...(newOptions?.development !== undefined ? { development: newOptions.development } : {}),
        ...(newOptions?.idleTimeout !== undefined ? { idleTimeout: newOptions.idleTimeout } : {}),
        ...(reloadBodySize !== undefined ? { maxRequestBodySize: reloadBodySize } : {}),
        ...(newOptions?.tls !== undefined ? { tls: newOptions.tls } : {}),
        ...(newOptions?.reusePort !== undefined ? { reusePort: newOptions.reusePort } : {}),
      };
      if (schedulerNeedsRebuild) {
        if (typeof app.compile === 'function') {
          const rebuiltNative = buildBunNativeRoutes(
            app,
            app.compile(),
            {
              ...options,
              timeout: nextTimeout,
              loadShedding: nextLoadShedding,
              maxRequestBodySize: reloadBodySize ?? limitView.value,
            },
            logger,
            nextFetch,
            limitView,
            nextDeadlines,
            true,
            nextCheckShed
          );
          if (rebuiltNative !== undefined) {
            reloadOptions.routes = rebuiltNative;
          } else {
            delete reloadOptions.routes;
          }
        } else {
          delete reloadOptions.routes;
        }
      }
      try {
        server.reload(reloadOptions as unknown as Parameters<typeof server.reload>[0]);
      } catch (error: unknown) {
        if (nextDeadlines !== serverDeadlines) {
          nextDeadlines.dispose();
        }
        if (nextShedder !== shedder) nextShedder?.stop();
        throw error;
      }
      if (schedulerNeedsRebuild) {
        const previousDeadlines = serverDeadlines;
        const disposeRetired = (): void => {
          retiredDisposers.delete(disposeRetired);
          previousDeadlines.dispose();
        };
        if (!previousDeadlines.retire(() => { retiredDisposers.delete(disposeRetired); })) {
          retiredDisposers.add(disposeRetired);
        }
        serverDeadlines = nextDeadlines;
      }
      if (loadSheddingChanged) {
        shedder?.stop();
        shedder = nextShedder;
        currentLoadShedding = nextLoadShedding;
      }
      currentTimeout = nextTimeout;
      currentBaseHandler = rebuiltBase;
      currentFetch = nextFetch;
      bunOptions.fetch = nextFetch;
      if (reloadOptions.routes !== undefined) {
        (bunOptions as unknown as Record<string, unknown>).routes = reloadOptions.routes;
      } else {
        delete (bunOptions as unknown as Record<string, unknown>).routes;
      }
      if (reloadBodySize !== undefined) {
        bunOptions.maxRequestBodySize = reloadBodySize;
        limitView.value = reloadBodySize;
      }
    },
  };
}

export async function listen(app: Application, port = 8080): Promise<ServerInstance> {
  return serve(app, {
    port,
    onListen: ({ port: p }) => {
      app.logger.info(`🚀 NextRush listening on http://localhost:${String(p)} (Bun)`);
    },
  });
}

const _bunConformance: ServerAdapter<Application, ServeOptions, ServerInstance> = {
  serve,
  createHandler,
};
void Object(_bunConformance);

const _bunContextFactory: AdapterContextFactory<[Request, string?, ProxyTrust?], BunContext> =
  createBunContext;
void Object(_bunContextFactory);
