import type { Application, Context } from '@nextrush/core';
import { createFetchHandler, type EdgeExecutionContext } from '@nextrush/adapter-edge';
import { parseTargetInto, TARGET_SLOT } from '@nextrush/runtime';
import { HTTP_METHODS, type HttpMethod } from '@nextrush/types';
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

const sharedSets = new WeakMap<object, SharedEntry[]>();

export function handle(app: AppSource<Application>, options: NextHandlerOptions = {}): NextRouteHandlerSet {
  const timeout = options.timeout;
  const onError = options.onError;

  let entries = sharedSets.get(app);
  if (entries === undefined) {
    entries = [];
    sharedSets.set(app, entries);
  }

  const shared = entries.find((entry) => entry.timeout === timeout && entry.onError === onError);
  if (shared !== undefined) return shared.handlerSet;

  const handlerSet = createHandlerSet(app, { timeout, onError });
  entries.push({ timeout, onError, handlerSet });
  return handlerSet;
}

function extractPathname(rawUrl: string): string {
  parseTargetInto(rawUrl);
  return TARGET_SLOT.path;
}

function createHandlerSet(app: AppSource<Application>, options: NextHandlerOptions): NextRouteHandlerSet {
  const resolveApp = memoizeAppSource(app);
  let resolvedEngine: ReturnType<typeof createFetchHandler> | undefined;
  let resolvedApp: Application | undefined;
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
        resolvedEngine = engine;
        resolvedApp = appInstance;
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
      routeExists: (candidate) => matched && candidate === split.stripped,
    });
    if (hint) resolvedApp.logger.warn(hint);
  };

  const finishWarmResponse = (
    appInstance: Application,
    request: Request,
    context: NextRouteContext | undefined,
    res: Response | Promise<Response>
  ): Promise<Response> => {
    if (appInstance.isProduction) {
      return res instanceof Response ? Promise.resolve(res) : res;
    }
    if (res instanceof Response) {
      if (res.status !== 404) return Promise.resolve(res);
      return diagnoseIfMismatched(appInstance, request.method, extractPathname(request.url), context).then(() => res);
    }
    return res.then((r) => {
      if (r.status !== 404) return r;
      return diagnoseIfMismatched(appInstance, request.method, extractPathname(request.url), context).then(() => r);
    });
  };

  const dispatch = (request: Request, context?: NextRouteContext): Promise<Response> => {
    if (resolvedEngine !== undefined && resolvedApp !== undefined && afterResolved) {
      return finishWarmResponse(
        resolvedApp,
        request,
        context,
        resolvedEngine(request, warmExecCtx)
      );
    }
    return dispatchCold(request, context);
  };

  const dispatchCold = async (
    request: Request,
    context?: NextRouteContext
  ): Promise<Response> => {
    const { engine, resolvedApp: appInstance } = await ensureEngine();
    const after = await resolveAfter();
    if (!afterResolved) {
      warmExecCtx = after
        ? {
            waitUntil: (p: Promise<unknown>) => {
              try {
                after(() => p.then(() => undefined));
              } catch (err) {
                void err;
              }
            },
          }
        : undefined;
      afterResolved = true;
    }

    const response = await engine(request, warmExecCtx);
    if (response.status === 404) {
      await diagnoseIfMismatched(appInstance, request.method, extractPathname(request.url), context);
    }
    return response;
  };

  const handler: NextRouteHandler = (request, context) => dispatch(request, context);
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
