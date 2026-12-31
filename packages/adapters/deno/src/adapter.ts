import type { Application, Logger } from '@nextrush/core';
import {
  assertValidMaxBodySize,
  DEFAULT_BODY_LIMIT,
  DEFAULT_SHUTDOWN_TIMEOUT_MS,
  DEFAULT_TIMEOUT_MS,
  getActiveAxCapture,
  resolveBodyLimit,
} from '@nextrush/runtime/core';
import {
  createLoadShedder,
  createServerErrorHandler,
  drainAndCloseServer,
  normalizeStartupError,
  ServerStartError,
  wireGracefulShutdown,
  wrapWithLoadShedder,
  type GracefulShutdownOptions,
  type LoadSheddingOptions,
} from '@nextrush/runtime/server';
import { createWebRunner } from '@nextrush/runtime/web';
import type {
  AdapterContextFactory,
  HandlerOptions,
  ProxyTrust,
  ServerAdapter,
} from '@nextrush/types';
import { createDenoContext } from './context';
import type { DenoContext } from './context';
import type {} from './deno';

export interface ServeOptions {
  port?: number;
  host?: string;
  onListen?: (info: { port: number; host: string; hostname: string }) => void;
  onError?: (error: Error) => void;
  tls?: {
    cert: string;
    key: string;
    ca?: string;
  };
  shutdownTimeout?: number;
  timeout?: number;
  maxBodySize?: number;
  logger?: Logger;
  reusePort?: boolean;
  loadShedding?: boolean | LoadSheddingOptions;
  gracefulShutdown?: boolean | GracefulShutdownOptions;
}

export type { GracefulShutdownOptions, LoadSheddingOptions };

export interface ServerInstance {
  server: DenoServer;
  port: number;
  host: string;
  close(): Promise<void>;
  address(): { port: number; host: string; hostname: string };
  finished: Promise<void>;
}



function resolveEffectiveDenoBodyLimit(
  caller: string,
  requested: number | undefined,
  appCeiling: number | undefined
): number {
  const validated = assertValidMaxBodySize(requested, caller);
  return validated !== undefined
    ? resolveBodyLimit(appCeiling, validated)
    : (appCeiling ?? DEFAULT_BODY_LIMIT);
}

function createDenoHandler(
  app: Application,
  options: HandlerOptions,
  trustedContentLength: boolean,
  caller = 'createHandler',
  disposeOnClose?: boolean
): (request: Request, info?: DenoServeHandlerInfo) => Response | Promise<Response> {
  const proxy = app.options.proxy ?? false;
  const maxBodySize = resolveEffectiveDenoBodyLimit(
    caller,
    options.maxBodySize,
    app.options.maxBodySize
  );

  return createWebRunner(app, {
    label: 'deno',
    timeout: options.timeout ?? DEFAULT_TIMEOUT_MS,
    logger: options.logger,
    disposeOnClose,
    makeContext: (request, info) =>
      createDenoContext(request, info, proxy, maxBodySize, trustedContentLength),
  });
}

export function createHandler(
  app: Application,
  options: HandlerOptions = {}
): (request: Request, info?: DenoServeHandlerInfo) => Response | Promise<Response> {
  return createDenoHandler(app, options, false);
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
  const explicitMaxBodySize = assertValidMaxBodySize(options.maxBodySize, 'serve');
  const {
    port = 8080,
    onListen,
    onError,
    tls,
    shutdownTimeout = DEFAULT_SHUTDOWN_TIMEOUT_MS,
    timeout = DEFAULT_TIMEOUT_MS,
    gracefulShutdown,
  } = options;

  const effectiveCert = tls?.cert;
  const effectiveKey = tls?.key;

  const host = options.host ?? '0.0.0.0';

  await app.ready();

  const denoGlobal = (globalThis as unknown as { Deno?: { serve?: unknown } }).Deno;
  if (!denoGlobal || typeof denoGlobal.serve !== 'function') {
    throw new ServerStartError(
      `[@nextrush/adapter-deno] Deno runtime not detected (global 'Deno.serve' is undefined). ` +
      `If you are running on Node.js or Vercel Serverless, please use '@nextrush/adapter-node' or '@nextrush/adapter-serverless'.`,
      { code: 'ERR_RUNTIME_NOT_DETECTED', port, host }
    );
  }

  const baseHandler = createDenoHandler(
    app,
    {
      timeout,
      logger: options.logger,
      maxBodySize: explicitMaxBodySize,
    },
    true,
    'serve',
    false
  );
  const disposeBaseHandler = (): void => {
    (baseHandler as typeof baseHandler & { dispose?: () => void }).dispose?.();
  };
  const shedder = options.loadShedding
    ? createLoadShedder(options.loadShedding, (await import('node:os')).totalmem())
    : undefined;
  const handler = wrapWithLoadShedder(baseHandler, shedder);

  const abortController = new AbortController();
  const runsServeHooks = app.extensionCount > 0 && typeof app.notifyServed === 'function';
  let deferredListen: { port: number; host: string; hostname: string } | undefined;

  const denoOptions: DenoServeInit = {
    port,
    hostname: host,
    signal: abortController.signal,
    handler,
    ...(options.reusePort !== undefined ? { reusePort: options.reusePort } : {}),
    onListen: (params) => {
      try {
        app.start();
        const info = { port: params.port, host: params.hostname, hostname: params.hostname };
        if (runsServeHooks) deferredListen = info;
        else onListen?.(info);
      } catch (error: unknown) {
        shedder?.stop();
        disposeBaseHandler();
        abortController.abort();
        throw error;
      }
    },
    onError: createServerErrorHandler(app.logger, onError),
  };

  if (effectiveCert && effectiveKey) {
    denoOptions.cert = effectiveCert;
    denoOptions.key = effectiveKey;
  }

  let server: DenoServer;
  try {
    server = Deno.serve(denoOptions);
  } catch (error: unknown) {
    shedder?.stop();
    disposeBaseHandler();
    abortController.abort();
    throw normalizeStartupError(error, { port, host });
  }

  const shutdown = async (effectiveTimeout: number): Promise<void> => {
    try {
      await drainAndCloseServer(
        (force) => {
          if (force) {
            abortController.abort();
            return Promise.resolve();
          }
          return server.shutdown();
        },
        () => app.close({ timeout: effectiveTimeout }),
        effectiveTimeout,
        shedder ? () => { shedder.stop(); } : undefined
      );
    } finally {
      disposeBaseHandler();
    }
  };

  if (runsServeHooks) {
    try {
      await app.notifyServed();
      if (deferredListen !== undefined) onListen?.(deferredListen);
    } catch (error: unknown) {
      await shutdown(shutdownTimeout).catch((cleanupError: unknown) => {
        (options.logger ?? app.logger).error('Startup cleanup failed:', cleanupError);
      });
      throw error;
    }
  }

  return {
    server,
    port: server.addr.port,
    host: server.addr.hostname,
    address: () => ({
      port: server.addr.port,
      host: server.addr.hostname,
      hostname: server.addr.hostname,
    }),
    close: wireGracefulShutdown(gracefulShutdown, shutdownTimeout, shutdown),
    finished: server.finished,
  };
}

export async function listen(app: Application, port = 8080): Promise<ServerInstance> {
  return serve(app, {
    port,
    onListen: ({ port: p }) => {
      app.logger.info(`🚀 NextRush listening on http://localhost:${String(p)} (Deno)`);
    },
  });
}

const _denoConformance: ServerAdapter<Application, ServeOptions, ServerInstance> = {
  serve,
  createHandler,
};
void Object(_denoConformance);

const _denoContextFactory: AdapterContextFactory<
  [Request, { remoteAddr?: { hostname: string } }?, ProxyTrust?],
  DenoContext
> = createDenoContext;
void Object(_denoContextFactory);
