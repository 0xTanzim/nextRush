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

function isExecutionContext(value: unknown): value is EdgeExecutionContext {
  return (
    typeof value === 'object' &&
    value !== null &&
    typeof (value as EdgeExecutionContext).waitUntil === 'function'
  );
}

type EdgeRun = ((request: Request, arg2?: unknown, arg3?: unknown) => Response | Promise<Response>) & {
  dispose: () => void;
  retire: () => boolean;
};

type EdgeArgMode = 'polymorphic' | 'cloudflare';

function createEdgeRunnerResolver(
  appSource: AppSource<Application>,
  options: FetchHandlerOptions,
  argMode: EdgeArgMode = 'polymorphic'
) {
  const syncApp = resolveAppSourceSync(appSource);
  let cachedRun: EdgeRun | undefined =
    syncApp !== undefined ? createEdgeRunner(syncApp, options, argMode) : undefined;
  const getApp = syncApp === undefined ? memoizeAppSource(appSource) : undefined;
  let runnerPromise: Promise<EdgeRun> | undefined;
  return {
    syncRun: (): EdgeRun | undefined => cachedRun,
    runAsync: (request: Request, arg2?: unknown, arg3?: unknown): Promise<Response> => {
      runnerPromise ??= (getApp ?? memoizeAppSource(appSource))()
        .then((app) => {
          cachedRun = createEdgeRunner(app, options, argMode);
          return cachedRun;
        })
        .catch((err: unknown) => {
          runnerPromise = undefined;
          throw err;
        });
      return runnerPromise.then((run) => run(request, arg2, arg3));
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
    const cachedRun = resolver.syncRun();
    if (cachedRun !== undefined) {
      return cachedRun(request, arg2, arg3);
    }
    return resolver.runAsync(request, arg2, arg3);
  };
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
  options: FetchHandlerOptions,
  argMode: EdgeArgMode
): EdgeRun {
  const proxy = app.options.proxy ?? false;
  assertEdgeProxySupported(proxy);
  const timeout = options.timeout ?? DEFAULT_EDGE_TIMEOUT_MS;
  const timeoutSource = options.timeout === undefined ? 'default' : 'explicit options.timeout';
  const isCloudflarePositional = argMode === 'cloudflare';

  const runner = createWebRunner<EdgeContext, unknown>(app, {
    label: 'edge',
    timeout,
    timeoutWarningSource: timeoutSource,
    markRunning: true,
    makeContext: (request, arg2, arg3) => {
      let execCtx: EdgeExecutionContext | undefined;
      let env: unknown;
      let platformPeerIp: string | undefined;
      if (isCloudflarePositional || isExecutionContext(arg3)) {
        env = arg2;
        execCtx = arg3 as EdgeExecutionContext | undefined;
      } else if (typeof arg3 === 'string') {
        execCtx = isExecutionContext(arg2) ? arg2 : undefined;
        platformPeerIp = arg3;
      } else if (arg2 !== undefined) {
        if (isExecutionContext(arg2)) {
          execCtx = arg2;
        } else {
          env = arg2;
        }
      }
      return createEdgeContext(
        request,
        execCtx,
        proxy,
        env,
        app.isProduction,
        options.platform,
        platformPeerIp,
        app.options.maxBodySize,
        options.cloudflare,
        options.requirePlatformPeerIp,
        true
      );
    },
    onError: options.onError,
  });

  const run = (request: Request, arg2?: unknown, arg3?: unknown): Response | Promise<Response> => {
    const obs = app.telemetryObserver;
    if (typeof obs?.flush !== 'function') {
      return runner(request, arg2, arg3);
    }
    const execCtx = isCloudflarePositional
      ? isExecutionContext(arg3)
        ? arg3
        : undefined
      : isExecutionContext(arg3)
        ? arg3
        : isExecutionContext(arg2)
          ? arg2
          : undefined;
    if (execCtx === undefined) {
      return runner(request, arg2, arg3);
    }
    const flushFn = (): void | Promise<void> => obs.flush!();
    try {
      const res = runner(request, arg2, arg3);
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
  const resolver = createEdgeRunnerResolver(
    appSource,
    {
      platform: 'cloudflare-workers',
      cloudflare: true,
      ...options,
    },
    'cloudflare'
  );

  return {
    fetch: (request: Request, env: Env, ctx: EdgeExecutionContext): Response | Promise<Response> => {
      const cachedRun = resolver.syncRun();
      if (cachedRun !== undefined) {
        return cachedRun(request, env, ctx);
      }
      return resolver.runAsync(request, env, ctx);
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
