import type { Application } from '@nextrush/core';
import { memoizeAppSource, resolveAppSourceSync } from '@nextrush/runtime/core';
import { createWebRunner } from '@nextrush/runtime/web';
import type { AdapterContextFactory, AppSource, FetchAdapter, PlatformId, ProxyTrust } from '@nextrush/types';
import {
  assertEdgeProxySupported,
  CACHED_EDGE_PLATFORM,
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
): (request: Request, arg2?: unknown, arg3?: unknown) => Response | Promise<Response> {
  const syncApp = resolveAppSourceSync(appSource);
  if (syncApp !== undefined) {
    return createEdgeRunner(syncApp, options, argMode);
  }
  let cachedRun: EdgeRun | undefined;
  const getApp = memoizeAppSource(appSource);
  let runnerPromise: Promise<EdgeRun> | undefined;
  return (request: Request, arg2?: unknown, arg3?: unknown): Response | Promise<Response> => {
    if (cachedRun !== undefined) {
      return cachedRun(request, arg2, arg3);
    }
    runnerPromise ??= getApp()
      .then((app) => {
        cachedRun = createEdgeRunner(app, options, argMode);
        return cachedRun;
      })
      .catch((err: unknown) => {
        runnerPromise = undefined;
        throw err;
      });
    return runnerPromise.then((run) => run(request, arg2, arg3));
  };
}

export function createFetchHandler(
  appSource: AppSource<Application>,
  options: FetchHandlerOptions = {}
): FetchHandler {
  return createEdgeRunnerResolver(appSource, options);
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
  const isProduction = app.isProduction;
  const maxBodySize = app.options.maxBodySize;
  const resolvedPlatform = options.platform ?? CACHED_EDGE_PLATFORM;
  const resolvedCloudflare =
    // capability-exempt: cf-connecting-ip header is authoritative only on Cloudflare Workers
    options.cloudflare ?? resolvedPlatform === 'cloudflare-workers';
  const resolvedRequirePlatformPeerIp = options.requirePlatformPeerIp === true;

  const makeContext = isCloudflarePositional
    ? (request: Request, arg2: unknown, arg3?: unknown): EdgeContext =>
        new EdgeContext(
          request,
          arg3 as EdgeExecutionContext | undefined,
          proxy,
          arg2,
          isProduction,
          resolvedPlatform,
          undefined,
          maxBodySize,
          resolvedCloudflare,
          resolvedRequirePlatformPeerIp,
          true
        )
    : (request: Request, arg2: unknown, arg3?: unknown): EdgeContext => {
        if (arg2 === undefined && arg3 === undefined) {
          return new EdgeContext(
            request,
            undefined,
            proxy,
            undefined,
            isProduction,
            resolvedPlatform,
            undefined,
            maxBodySize,
            resolvedCloudflare,
            resolvedRequirePlatformPeerIp,
            true
          );
        }
        let execCtx: EdgeExecutionContext | undefined;
        let env: unknown;
        let platformPeerIp: string | undefined;
        if (isExecutionContext(arg3)) {
          env = arg2;
          execCtx = arg3;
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
        return new EdgeContext(
          request,
          execCtx,
          proxy,
          env,
          isProduction,
          resolvedPlatform,
          platformPeerIp,
          maxBodySize,
          resolvedCloudflare,
          resolvedRequirePlatformPeerIp,
          true
        );
      };

  const runner = createWebRunner<EdgeContext, unknown>(app, {
    label: 'edge',
    timeout,
    timeoutWarningSource: timeoutSource,
    markRunning: true,
    makeContext,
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
  const run = createEdgeRunnerResolver(
    appSource,
    {
      platform: 'cloudflare-workers',
      cloudflare: true,
      ...options,
    },
    'cloudflare'
  );

  return {
    fetch: run,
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
