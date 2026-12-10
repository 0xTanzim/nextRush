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
  type AdapterContextFactory,
  type HandlerOptions,
  type ProxyTrust,
  type ServerAdapter,
} from '@nextrush/types';
import { createDenoContext } from './context';
import type { DenoContext } from './context';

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
  /** @deprecated Use `tls: { cert, key }` instead. */
  cert?: string;
  /** @deprecated Use `tls: { cert, key }` instead. */
  key?: string;
  shutdownTimeout?: number;
  timeout?: number;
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

const INGRESS_TIME_KEY = Symbol.for('nr.ingressMs');

export function createHandler(
  app: Application,
  options: HandlerOptions = {}
): (request: Request, info?: DenoServeHandlerInfo) => Response | Promise<Response> {
  const proxy = app.options.proxy ?? false;

  return createWebRunner(app, {
    label: 'deno',
    timeout: options.timeout ?? DEFAULT_TIMEOUT_MS,
    logger: options.logger,
    makeContext: (request, info) => {
      const t0 =
        app.telemetryObserver !== undefined
          ? typeof performance !== 'undefined' && typeof performance.now === 'function'
            ? performance.now()
            : Date.now()
          : -1;
      const ctx = createDenoContext(request, info, proxy);
      if (t0 >= 0) {
        (ctx as unknown as Record<symbol, number>)[INGRESS_TIME_KEY] = t0;
      }
      return ctx;
    },
  });
}

async function drainAndClose(
  abortController: AbortController,
  server: DenoServer,
  app: Application,
  shutdownTimeout: number,
  stopShedder?: () => void
): Promise<void> {
  stopShedder?.();

  const timeoutState = { fired: false };
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    await Promise.race([
      server.shutdown(),
      new Promise<void>((resolve) => {
        timer = setTimeout(() => {
          timeoutState.fired = true;
          resolve();
        }, shutdownTimeout);
      }),
    ]);
  } finally {
    if (timer !== undefined) clearTimeout(timer);
  }
  if (timeoutState.fired) {
    abortController.abort();
  }
  await app.close({ timeout: shutdownTimeout });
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
    // eslint-disable-next-line @typescript-eslint/no-deprecated -- still functional during deprecation window
    cert,
    // eslint-disable-next-line @typescript-eslint/no-deprecated -- still functional during deprecation window
    key,
    shutdownTimeout = DEFAULT_SHUTDOWN_TIMEOUT_MS,
    timeout = DEFAULT_TIMEOUT_MS,
    gracefulShutdown,
  } = options;

  const effectiveCert = tls?.cert ?? cert;
  const effectiveKey = tls?.key ?? key;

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

  const baseHandler = createHandler(app, { timeout, logger: options.logger });
  const shedder = options.loadShedding
    ? createLoadShedder(options.loadShedding, (await import('node:os')).totalmem())
    : undefined;
  const handler = shedder
    ? (req: Request, info?: DenoServeHandlerInfo) => {
        const u = req.url;
        const slash = u.indexOf('/', u.indexOf('://') + 3);
        if (shedder.sheds(slash === -1 ? '/' : u.slice(slash))) {
          return createServiceUnavailableResponse();
        }
        return baseHandler(req, info);
      }
    : baseHandler;

  const abortController = new AbortController();

  const denoOptions: DenoServeInit = {
    port,
    hostname: host,
    signal: abortController.signal,
    handler,
    ...(options.reusePort !== undefined ? { reusePort: options.reusePort } : {}),
    onListen: (params) => {
      app.start();

      if (onListen) {
        onListen({ port: params.port, host: params.hostname, hostname: params.hostname });
      }
    },
    onError: (error) => {
      if (onError) {
        onError(error as Error);
      } else {
        app.logger.error('Server error:', error);
      }

      return jsonErrorResponse(500, 'Internal Server Error');
    },
  };

  if (effectiveCert && effectiveKey) {
    denoOptions.cert = effectiveCert;
    denoOptions.key = effectiveKey;
  }

  let server: DenoServer;
  try {
    server = Deno.serve(denoOptions);
  } catch (error: unknown) {
    throw normalizeStartupError(error, { port, host });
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
    close: wireGracefulShutdown(gracefulShutdown, shutdownTimeout, (effectiveTimeout) =>
      drainAndClose(abortController, server, app, effectiveTimeout, shedder ? () => { shedder.stop(); } : undefined)
    ),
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
void _denoConformance;

const _denoContextFactory: AdapterContextFactory<
  [Request, { remoteAddr?: { hostname: string } }?, ProxyTrust?],
  DenoContext
> = createDenoContext;
void _denoContextFactory;
