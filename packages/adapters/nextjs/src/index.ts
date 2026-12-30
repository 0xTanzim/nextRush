import type { Application, Context } from '@nextrush/core';
import { createFetchHandler, type EdgeExecutionContext } from '@nextrush/adapter-edge';
import { parseTargetInto, TARGET_SLOT } from '@nextrush/runtime/core';
import { HTTP_METHODS } from '@nextrush/http-codec/http';
import type { HttpMethod } from '@nextrush/types';
import { type AppSource, memoizeAppSource, resolveAfter } from './boot';
import { explainMountMismatch, resolveMountSplit } from './diagnose';

const ROUTABLE_METHODS: ReadonlySet<string> = new Set(HTTP_METHODS);

export type { AppSource };

export type NextRouteParams = Record<string, string | string[] | undefined>;

export interface NextRouteContext {
  params: Promise<NextRouteParams>;
}

export type NextRouteHandler = (request: Request, context: NextRouteContext) => Promise<Response>;

export interface NextRouteHandlers {
  GET: NextRouteHandler;
  POST: NextRouteHandler;
  PUT: NextRouteHandler;
  PATCH: NextRouteHandler;
  DELETE: NextRouteHandler;
  HEAD: NextRouteHandler;
  OPTIONS: NextRouteHandler;
}

export interface NextHandlerOptions {
  timeout?: number;
  onError?: (error: Error, ctx: Context) => Response | Promise<Response>;
}

export type NextRouteHandlerSet = NextRouteHandler & NextRouteHandlers;

interface SharedEntry {
  readonly timeout: number | undefined;
  readonly onError: NextHandlerOptions['onError'];
  readonly handlerSet: NextRouteHandlerSet;
}

const MAX_SHARED_SETS_PER_APP = 16;

const sharedSets = new WeakMap<object, SharedEntry[]>();

export function handle(app: AppSource<Application>, options: NextHandlerOptions = {}): NextRouteHandlerSet {
  const timeout = options.timeout;
  const onError = options.onError;

  let entries = sharedSets.get(app);
  if (entries === undefined) {
    entries = [];
    sharedSets.set(app, entries);
  }

  const sharedIndex = entries.findIndex(
    (entry) => entry.timeout === timeout && entry.onError === onError
  );
  if (sharedIndex !== -1) {
    const shared = entries[sharedIndex]!;
    if (sharedIndex < entries.length - 1) {
      entries.splice(sharedIndex, 1);
      entries.push(shared);
    }
    return shared.handlerSet;
  }

  const handlerSet = createHandlerSet(app, { timeout, onError });
  if (entries.length >= MAX_SHARED_SETS_PER_APP) {
    entries.shift();
  }
  entries.push({ timeout, onError, handlerSet });
  return handlerSet;
}

function extractPathname(rawUrl: string): string {
  parseTargetInto(rawUrl);
  return TARGET_SLOT.path;
}

function createHandlerSet(app: AppSource<Application>, options: NextHandlerOptions): NextRouteHandlerSet {
  const resolveApp = memoizeAppSource(app);
  let afterResolved = false;
  let warmExecCtx: EdgeExecutionContext | undefined;

  let enginePromise:
    | Promise<{ engine: ReturnType<typeof createFetchHandler>; resolvedApp: Application }>
    | undefined;
  const ensureEngine = (): Promise<{
    engine: ReturnType<typeof createFetchHandler>;
    resolvedApp: Application;
  }> => {
    enginePromise ??= resolveApp()
      .then((appInstance) => {
        const engine = createFetchHandler(appInstance, options);
        return { engine, resolvedApp: appInstance };
      })
      .catch((err: unknown) => {
        enginePromise = undefined;
        throw err;
      });
    return enginePromise;
  };

  const diagnoseIfMismatched = async (
    resolvedApp: Application,
    method: string,
    pathname: string,
    context: NextRouteContext | undefined
  ): Promise<void> => {
    if (resolvedApp.isProduction || !resolvedApp.isReady) return;

    const params = (await context?.params) ?? {};
    const split = resolveMountSplit(pathname, params);
    if (split === undefined) return;

    const matcher = resolvedApp.compile().matcher;
    const upperMethod = method.toUpperCase();
    const matched =
      matcher !== null &&
      ROUTABLE_METHODS.has(upperMethod) &&
      matcher.match(upperMethod as HttpMethod, split.stripped) !== null;

    const hint = explainMountMismatch({
      pathname,
      params,
      split,
      routeExists: (candidate) => matched && candidate === split.stripped,
    });
    if (hint) resolvedApp.logger.warn(hint);
  };

  let afterInitPromise: Promise<EdgeExecutionContext | undefined> | undefined;
  const ensureAfter = (): Promise<EdgeExecutionContext | undefined> => {
    if (afterResolved) return Promise.resolve(warmExecCtx);
    afterInitPromise ??= (async () => {
      try {
        const after = await resolveAfter();
        warmExecCtx = after
          ? {
              waitUntil: (p: Promise<unknown>) => {
                const safeTask = Promise.resolve(p).then(
                  () => undefined,
                  () => undefined
                );
                try {
                  const afterFn = after as (task: () => unknown) => unknown;
                  const result = afterFn(() => safeTask);
                  if (
                    result !== null &&
                    (typeof result === 'object' || typeof result === 'function') &&
                    typeof (result as PromiseLike<unknown>).then === 'function'
                  ) {
                    void Promise.resolve(result).then(undefined, () => undefined);
                  }
                } catch {
                  void 0;
                }
              },
            }
          : undefined;
      } catch {
        warmExecCtx = undefined;
      } finally {
        afterResolved = true;
      }
      return warmExecCtx;
    })();
    return afterInitPromise;
  };

  let activeDispatch: (request: Request, context?: NextRouteContext) => Promise<Response>;

  const installWarmDispatch = (
    appInstance: Application,
    engine: ReturnType<typeof createFetchHandler>,
    execCtx: EdgeExecutionContext | undefined
  ): void => {
    if (appInstance.isProduction) {
      activeDispatch = (request: Request): Promise<Response> => {
        const res = engine(request, execCtx);
        return res instanceof Response ? Promise.resolve(res) : res;
      };
    } else {
      activeDispatch = (request: Request, context?: NextRouteContext): Promise<Response> => {
        const res = engine(request, execCtx);
        if (res instanceof Response) {
          if (res.status !== 404) return Promise.resolve(res);
          return diagnoseIfMismatched(
            appInstance,
            request.method,
            extractPathname(request.url),
            context
          ).then(() => res);
        }
        return res.then((r) => {
          if (r.status !== 404) return r;
          return diagnoseIfMismatched(
            appInstance,
            request.method,
            extractPathname(request.url),
            context
          ).then(() => r);
        });
      };
    }
  };

  const dispatchCold = async (
    request: Request,
    context?: NextRouteContext
  ): Promise<Response> => {
    const [{ engine, resolvedApp: appInstance }, execCtx] = await Promise.all([
      ensureEngine(),
      ensureAfter(),
    ]);
    installWarmDispatch(appInstance, engine, execCtx);

    const response = await engine(request, execCtx);
    if (response.status === 404) {
      await diagnoseIfMismatched(appInstance, request.method, extractPathname(request.url), context);
    }
    return response;
  };

  activeDispatch = dispatchCold;

  const handler: NextRouteHandler = (request, context) => activeDispatch(request, context);
  return Object.assign(handler, {
    GET: handler,
    POST: handler,
    PUT: handler,
    PATCH: handler,
    DELETE: handler,
    HEAD: handler,
    OPTIONS: handler,
  } satisfies NextRouteHandlers);
}
