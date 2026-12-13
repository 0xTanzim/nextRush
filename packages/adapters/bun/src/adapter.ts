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
import {
  AX_CAPTURE,
  RESOLVED_PROMISE,
  RouteCaps,
  type AdapterContextFactory,
  type CompiledApp,
  type CompiledRouteIR,
  type HandlerOptions,
  type ProxyTrust,
  type ServerAdapter,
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

const INGRESS_TIME_KEY = Symbol.for('nr.ingressMs');

function createBunRequestRunner(app: Application, options: HandlerOptions): BunFetchHandler {
  const proxy = app.options.proxy ?? false;
  let cachedServer: ReturnType<typeof Bun.serve> | undefined;
  let cachedIpState: BunIpState | undefined;

  return createWebRunner<BunContext, ReturnType<typeof Bun.serve> | undefined>(app, {
    label: 'bun',
    timeout: options.timeout ?? DEFAULT_TIMEOUT_MS,
    logger: options.logger,
    makeContext: (request, server) => {
      const t0 =
        app.telemetryObserver !== undefined
          ? typeof performance !== 'undefined' && typeof performance.now === 'function'
            ? performance.now()
            : Date.now()
          : -1;
      let ctx: BunContext;
      if (server === undefined) {
        ctx = createBunContext(request, undefined, proxy);
      } else {
        if (server !== cachedServer) {
          cachedServer = server;
          cachedIpState = [proxy, server];
        }
        ctx = createBunContext(request, undefined, proxy, server, cachedIpState);
      }
      if (t0 >= 0) {
        (ctx as unknown as Record<symbol, number>)[INGRESS_TIME_KEY] = t0;
      }
      return ctx;
    },
  });
}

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

function buildBunNativeRoutes(
  app: Application,
  compiled: CompiledApp,
  options: ServeOptions,
  logger: Logger
): Record<string, Record<string, BunFetchHandler>> | undefined {
  if (
    options.loadShedding ||
    compiled.hasTelemetry ||
    compiled.hasGlobalFallback ||
    app.options.fetch?.onError !== undefined
  ) {
    return undefined;
  }

  const proxy = app.options.proxy ?? false;
  const routesTable: Record<string, Record<string, BunFetchHandler>> = {};
  let loweredCount = 0;

  for (let i = 0; i < compiled.ir.routes.length; i++) {
    const route: CompiledRouteIR = compiled.ir.routes[i]!;
    if (
      route.autoHead ||
      route.isWildcard ||
      route.params.length > 0 ||
      (route.caps & RouteCaps.HAS_ONION_WRAPPER) !== 0 ||
      route.stages.length !== 1 ||
      route.pattern.includes('..') ||
      route.pattern.includes('%') ||
      route.pattern.includes('//')
    ) {
      continue;
    }

    const methodMap = (routesTable[route.pattern] ??= {});
    let cachedServer: ReturnType<typeof Bun.serve> | undefined;
    let cachedIpState: BunIpState | undefined;

    const routeHandler = route.handler;
    methodMap[route.method] = (req: Request, srv?: ReturnType<typeof Bun.serve>): Response | Promise<Response> => {
      let ctx: BunContext;
      if (srv === undefined) {
        ctx = createBunContext(req, undefined, proxy);
      } else {
        if (srv !== cachedServer) {
          cachedServer = srv;
          cachedIpState = [proxy, srv];
        }
        ctx = createBunContext(req, undefined, proxy, srv, cachedIpState);
      }
      try {
        const res = routeHandler(ctx, () => RESOLVED_PROMISE) as unknown;
        if (res === undefined || res === RESOLVED_PROMISE) {
          return ctx.getResponse();
        }
        if (typeof res === 'object' && res !== null && typeof (res as PromiseLike<unknown>).then === 'function') {
          return Promise.resolve(res as PromiseLike<unknown>).then(
            (val) => {
              if (!ctx.responded && val !== undefined) {
                if (val instanceof Response) return val;
                if (typeof val === 'string') ctx.send(val);
                else ctx.json(val);
              }
              return ctx.getResponse();
            },
            (err: unknown) =>
              compiled.handleError(err, ctx).then(
                () => ctx.getResponse(),
                () => {
                  logger.error('Request error:', err);
                  return jsonErrorResponse(500, 'Internal Server Error');
                }
              )
          );
        }
        if (!ctx.responded) {
          if (res instanceof Response) return res;
          if (typeof res === 'string') ctx.send(res);
          else ctx.json(res);
        }
        return ctx.getResponse();
      } catch (err: unknown) {
        return compiled.handleError(err, ctx).then(
          () => ctx.getResponse(),
          () => {
            logger.error('Request error:', err);
            return jsonErrorResponse(500, 'Internal Server Error');
          }
        );
      }
    };
    loweredCount++;
  }

  return loweredCount > 0 ? routesTable : undefined;
}

export async function serve(
  app: Application,
  options: ServeOptions = {}
): Promise<ServerInstance> {
  const axCapture = (globalThis as Record<symbol, unknown>)[AX_CAPTURE] as
    | ((target: Application) => ServerInstance | Promise<ServerInstance>)
    | undefined;
  if (typeof axCapture === 'function') {
    return axCapture(app);
  }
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

  if (typeof app.compile === 'function') {
    const nativeRoutes = buildBunNativeRoutes(app, app.compile(), options, logger);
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
    throw normalizeStartupError(error, { port, host });
  }

  app.start();
  if (options.loadShedding) {
    shedder = createLoadShedder(options.loadShedding, (await import('node:os')).totalmem());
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
void _bunConformance;

const _bunContextFactory: AdapterContextFactory<[Request, string?, ProxyTrust?], BunContext> =
  createBunContext;
void _bunContextFactory;
