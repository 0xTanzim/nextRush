import type { Application } from '@nextrush/core';
import { memoizeAppSource, resolveAppSourceSync } from '@nextrush/runtime/core';
import { createWebRunner } from '@nextrush/runtime/web';
import type { AdapterContextFactory, AppSource, FetchAdapter, PlatformId, ProxyTrust } from '@nextrush/types';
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

export interface FetchHandler {
  (
    request: Request,
    ctx?: EdgeExecutionContext,
    platformPeerIp?: string
  ): Response | Promise<Response>;
  (
    request: Request,
    env: unknown,
    ctx?: EdgeExecutionContext
  ): Response | Promise<Response>;
}

const EMPTY_EDGE_EXTRAS: EdgeExtras = Object.freeze({});

function isExecutionContext(value: unknown): value is EdgeExecutionContext {
  return (
    typeof value === 'object' &&
    value !== null &&
    typeof (value as EdgeExecutionContext).waitUntil === 'function'
  );
}

function resolveEdgeExtras(arg2: unknown, arg3: unknown): EdgeExtras {
  if (isExecutionContext(arg3)) {
    return { env: arg2, executionContext: arg3 };
  }
  if (typeof arg3 === 'string') {
    return {
      executionContext: isExecutionContext(arg2) ? arg2 : undefined,
      platformPeerIp: arg3,
    };
  }
  if (arg2 === undefined) {
    return EMPTY_EDGE_EXTRAS;
  }
  if (isExecutionContext(arg2)) {
    return { executionContext: arg2 };
  }
  return { env: arg2 };
}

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
    arg2?: unknown,
    arg3?: unknown
  ): Response | Promise<Response> => {
    const extras = resolveEdgeExtras(arg2, arg3);
    const cachedRun = resolver.syncRun();
    if (cachedRun !== undefined) {
      return cachedRun(request, extras);
    }
    return resolver.runAsync(request, extras);
  };
}

interface EdgeExtras {
  readonly executionContext?: EdgeExecutionContext;
  readonly env?: unknown;
  readonly platformPeerIp?: string;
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
        options.requirePlatformPeerIp,
        true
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
        return cachedRun(request, { executionContext: ctx, env });
      }
      return resolver.runAsync(request, { executionContext: ctx, env });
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
