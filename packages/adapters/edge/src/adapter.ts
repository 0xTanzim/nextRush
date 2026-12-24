import type { Application } from '@nextrush/core';
import { createWebRunner, memoizeAppSource, resolveAppSourceSync } from '@nextrush/runtime';
import { type AdapterContextFactory, type AppSource, type FetchAdapter, type PlatformId, type ProxyTrust } from '@nextrush/types';
import {
  assertEdgeProxySupported,
  createEdgeContext,
  EdgeContext,
  type EdgeExecutionContext,
} from './context';

export const DEFAULT_EDGE_TIMEOUT_MS = 24_000;

export interface FetchHandlerOptions {
  onError?: (error: Error, ctx: EdgeContext) => Response | Promise<Response>;
  onFlushError?: (error: unknown) => void;
  timeout?: number;
  platform?: PlatformId;
  cloudflare?: boolean;
  requirePlatformPeerIp?: boolean;
}

export type FetchHandler = (
  request: Request,
  ctx?: EdgeExecutionContext,
  platformPeerIp?: string
) => Response | Promise<Response>;

const EMPTY_EDGE_EXTRAS: EdgeExtras = Object.freeze({});
const REUSABLE_EDGE_EXTRAS: EdgeExtras = {
  executionContext: undefined,
  env: undefined,
  platformPeerIp: undefined,
};

type EdgeRun = ((request: Request, extras: EdgeExtras) => Response | Promise<Response>) & {
  dispose: () => void;
  retire: () => boolean;
};

function createEdgeRunnerResolver(appSource: AppSource<Application>, options: FetchHandlerOptions) {
  const syncApp = resolveAppSourceSync(appSource);
  let cachedRun: EdgeRun | undefined =
    syncApp !== undefined ? createEdgeRunner(syncApp, options) : undefined;
  const getApp = syncApp === undefined ? memoizeAppSource(appSource) : undefined;
  let runnerPromise: Promise<EdgeRun> | undefined;
  return {
    syncRun: (): EdgeRun | undefined => cachedRun,
    runAsync: (request: Request, extras: EdgeExtras): Promise<Response> => {
      runnerPromise ??= (getApp ?? memoizeAppSource(appSource))()
        .then((app) => {
          cachedRun = createEdgeRunner(app, options);
          return cachedRun;
        })
        .catch((err: unknown) => {
          runnerPromise = undefined;
          throw err;
        });
      return runnerPromise.then((run) => run(request, extras));
    },
  };
}

export function createFetchHandler(
  appSource: AppSource<Application>,
  options: FetchHandlerOptions = {}
): FetchHandler {
  const resolver = createEdgeRunnerResolver(appSource, options);

  return (
    request: Request,
    executionContext?: EdgeExecutionContext,
    platformPeerIp?: string
  ): Response | Promise<Response> => {
    const cachedRun = resolver.syncRun();
    if (cachedRun !== undefined) {
      if (executionContext === undefined && platformPeerIp === undefined) {
        return cachedRun(request, EMPTY_EDGE_EXTRAS);
      }
      REUSABLE_EDGE_EXTRAS.executionContext = executionContext;
      REUSABLE_EDGE_EXTRAS.platformPeerIp = platformPeerIp;
      try {
        return cachedRun(request, REUSABLE_EDGE_EXTRAS);
      } finally {
        REUSABLE_EDGE_EXTRAS.executionContext = undefined;
        REUSABLE_EDGE_EXTRAS.platformPeerIp = undefined;
      }
    }
    const extras: EdgeExtras =
      executionContext === undefined && platformPeerIp === undefined
        ? EMPTY_EDGE_EXTRAS
        : { executionContext, platformPeerIp };
    return resolver.runAsync(request, extras);
  };
}

interface EdgeExtras {
  executionContext?: EdgeExecutionContext;
  env?: unknown;
  platformPeerIp?: string;
}



function reportFlushError(err: unknown, onFlushError?: (error: unknown) => void): void {
  if (onFlushError !== undefined) {
    onFlushError(err);
    return;
  }
  console.error('[nextrush/edge] Telemetry flush failed:', err);
}

function scheduleFlush(
  execCtx: EdgeExecutionContext,
  flushFn: () => unknown,
  onFlushError?: (error: unknown) => void
): void {
  let pending: Promise<unknown>;
  try {
    pending = Promise.resolve(flushFn());
  } catch (err: unknown) {
    reportFlushError(err, onFlushError);
    return;
  }
  execCtx.waitUntil(
    pending.catch((err: unknown) => {
      reportFlushError(err, onFlushError);
    })
  );
}

function createEdgeRunner(
  app: Application,
  options: FetchHandlerOptions
): EdgeRun {
  const proxy = app.options.proxy ?? false;
  assertEdgeProxySupported(proxy);
  const timeout = options.timeout ?? DEFAULT_EDGE_TIMEOUT_MS;
  const timeoutSource = options.timeout === undefined ? 'default' : 'explicit options.timeout';

  const runner = createWebRunner<EdgeContext, EdgeExtras>(app, {
    label: 'edge',
    timeout,
    timeoutWarningSource: timeoutSource,
    markRunning: true,
    makeContext: (request, extras) =>
      createEdgeContext(
        request,
        extras.executionContext,
        proxy,
        extras.env,
        app.isProduction,
        options.platform,
        extras.platformPeerIp,
        app.options.maxBodySize,
        options.cloudflare,
        options.requirePlatformPeerIp
      ),
    onError: options.onError,
  });

  const run = (request: Request, extras: EdgeExtras): Response | Promise<Response> => {
    const execCtx = extras.executionContext;
    const obs = app.telemetryObserver;
    if (!execCtx || typeof execCtx.waitUntil !== 'function' || typeof obs?.flush !== 'function') {
      return runner(request, extras);
    }
    const flushFn = (): void | Promise<void> => obs.flush!();
    try {
      const res = runner(request, extras);
      if (res instanceof Promise) {
        return res.finally(() => {
          scheduleFlush(execCtx, flushFn, options.onFlushError);
        });
      }
      scheduleFlush(execCtx, flushFn, options.onFlushError);
      return res;
    } catch (err: unknown) {
      scheduleFlush(execCtx, flushFn, options.onFlushError);
      throw err;
    }
  };

  return Object.assign(run, {
    dispose: (): void => {
      runner.dispose();
    },
    retire: (): boolean => runner.retire(),
  });
}

export type CloudflareFetchHandler<Env = Record<string, unknown>> = (
  request: Request,
  env: Env,
  ctx: EdgeExecutionContext
) => Response | Promise<Response>;

export function createCloudflareHandler<Env = Record<string, unknown>>(
  appSource: AppSource<Application>,
  options: FetchHandlerOptions = {}
): { fetch: CloudflareFetchHandler<Env> } {
  const resolver = createEdgeRunnerResolver(appSource, {
    platform: 'cloudflare-workers',
    cloudflare: true,
    ...options,
  });

  return {
    fetch: (request: Request, env: Env, ctx: EdgeExecutionContext): Response | Promise<Response> => {
      const cachedRun = resolver.syncRun();
      if (cachedRun !== undefined) {
        REUSABLE_EDGE_EXTRAS.executionContext = ctx;
        REUSABLE_EDGE_EXTRAS.env = env;
        try {
          return cachedRun(request, REUSABLE_EDGE_EXTRAS);
        } finally {
          REUSABLE_EDGE_EXTRAS.executionContext = undefined;
          REUSABLE_EDGE_EXTRAS.env = undefined;
        }
      }
      const extras: EdgeExtras = { executionContext: ctx, env };
      return resolver.runAsync(request, extras);
    },
  };
}

export function createVercelHandler(
  appSource: AppSource<Application>,
  options: FetchHandlerOptions = {}
): FetchHandler {
  return createFetchHandler(appSource, {
    platform: 'vercel-edge',
    cloudflare: false,
    ...options,
  });
}

export function createNetlifyHandler(
  appSource: AppSource<Application>,
  options: FetchHandlerOptions = {}
): FetchHandler {
  return createFetchHandler(appSource, {
    platform: 'netlify-edge',
    cloudflare: false,
    ...options,
  });
}

const _edgeConformance: FetchAdapter<Application, EdgeExecutionContext> = { createFetchHandler };
void Object(_edgeConformance);

const _edgeContextFactory: AdapterContextFactory<
  [Request, EdgeExecutionContext?, ProxyTrust?, unknown?, boolean?, PlatformId?],
  EdgeContext
> = createEdgeContext;
void Object(_edgeContextFactory);
