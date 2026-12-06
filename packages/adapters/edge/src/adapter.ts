import type { Application } from '@nextrush/core';
import { createWebRunner, memoizeAppSource, resolveAppSourceSync } from '@nextrush/runtime';
import type { AdapterContextFactory, AppSource, FetchAdapter, PlatformId, ProxyTrust } from '@nextrush/types';
import { createEdgeContext, EdgeContext, type EdgeExecutionContext } from './context';

export const DEFAULT_EDGE_TIMEOUT_MS = 24_000;

export interface FetchHandlerOptions {
  onError?: (error: Error, ctx: EdgeContext) => Response | Promise<Response>;
  timeout?: number;
  platform?: PlatformId;
}

export type FetchHandler = (
  request: Request,
  ctx?: EdgeExecutionContext
) => Response | Promise<Response>;

const EMPTY_EDGE_EXTRAS: EdgeExtras = Object.freeze({});
const REUSABLE_EDGE_EXTRAS: { executionContext?: EdgeExecutionContext; env?: unknown } = {
  executionContext: undefined,
  env: undefined,
};

export function createFetchHandler(
  appSource: AppSource<Application>,
  options: FetchHandlerOptions = {}
): FetchHandler {
  const syncApp = resolveAppSourceSync(appSource);
  let cachedRun: ((request: Request, extras: EdgeExtras) => Response | Promise<Response>) | undefined =
    syncApp !== undefined ? createEdgeRunner(syncApp, options) : undefined;
  const getApp = syncApp === undefined ? memoizeAppSource(appSource) : undefined;
  let runnerPromise: Promise<((request: Request, extras: EdgeExtras) => Response | Promise<Response>)> | undefined;

  return (request: Request, executionContext?: EdgeExecutionContext): Response | Promise<Response> => {
    if (cachedRun !== undefined) {
      if (executionContext === undefined) {
        return cachedRun(request, EMPTY_EDGE_EXTRAS);
      }
      REUSABLE_EDGE_EXTRAS.executionContext = executionContext;
      try {
        return cachedRun(request, REUSABLE_EDGE_EXTRAS);
      } finally {
        REUSABLE_EDGE_EXTRAS.executionContext = undefined;
      }
    }
    const extras = executionContext !== undefined ? { executionContext } : EMPTY_EDGE_EXTRAS;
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
  };
}

interface EdgeExtras {
  executionContext?: EdgeExecutionContext;
  env?: unknown;
}

function createEdgeRunner(
  app: Application,
  options: FetchHandlerOptions
): (request: Request, extras: EdgeExtras) => Response | Promise<Response> {
  const proxy = app.options.proxy ?? false;
  const timeout = options.timeout ?? DEFAULT_EDGE_TIMEOUT_MS;
  const timeoutSource = options.timeout === undefined ? 'default' : 'explicit options.timeout';

  return createWebRunner(app, {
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
        options.platform
      ),
    onError: options.onError,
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
  const syncApp = resolveAppSourceSync(appSource);
  let cachedRun: ((request: Request, extras: EdgeExtras) => Response | Promise<Response>) | undefined =
    syncApp !== undefined ? createEdgeRunner(syncApp, options) : undefined;
  const getApp = syncApp === undefined ? memoizeAppSource(appSource) : undefined;
  let runnerPromise: Promise<((request: Request, extras: EdgeExtras) => Response | Promise<Response>)> | undefined;

  return {
    fetch: (request: Request, env: Env, ctx: EdgeExecutionContext): Response | Promise<Response> => {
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

export function createVercelHandler(
  appSource: AppSource<Application>,
  options: FetchHandlerOptions = {}
): FetchHandler {
  return createFetchHandler(appSource, options);
}

export function createNetlifyHandler(
  appSource: AppSource<Application>,
  options: FetchHandlerOptions = {}
): FetchHandler {
  return createFetchHandler(appSource, options);
}

/** @deprecated Use {@link createFetchHandler} directly. */
export const createHandler = createFetchHandler;

const _edgeConformance: FetchAdapter<Application, EdgeExecutionContext> = { createFetchHandler };
void _edgeConformance;

const _edgeContextFactory: AdapterContextFactory<
  [Request, EdgeExecutionContext?, ProxyTrust?, unknown?, boolean?, PlatformId?],
  EdgeContext
> = createEdgeContext;
void _edgeContextFactory;
