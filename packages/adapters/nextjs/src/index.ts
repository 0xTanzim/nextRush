/**
 * @nextrush/adapter-nextjs - Mount a NextRush app in a Next.js App Router
 * route handler
 *
 * ```typescript
 * import { createApp, createRouter } from 'nextrush';
 * import { handle } from 'nextrush/nextjs';
 *
 * const app = createApp();
 * const api = createRouter();
 * api.get('/hello', (ctx) => ctx.json({ message: 'Hello Next.js!' }));
 * app.route('/api', api);
 *
 * export const { GET, POST, PUT, PATCH, DELETE, HEAD, OPTIONS } = handle(app);
 * ```
 *
 * The request is never modified: mount prefixes are the application's own
 * (`app.route(prefix, router)`), not this bridge's — see RFC-024 §7.4/§9.3/§9.4.
 * This package is fully Web-standard: no `node:*`, `process`, or runtime
 * global, so one entry point runs on every host Next.js runs on (RFC-024 §13).
 *
 * @packageDocumentation
 * @module @nextrush/adapter-nextjs
 */

import type { Application, Context } from '@nextrush/core';
import { createFetchHandler, type EdgeExecutionContext } from '@nextrush/adapter-edge';
import { type AppSource, memoizeAppSource, resolveAfter } from './boot';
import { explainMountMismatch, resolveMountSplit } from './diagnose';

export type { AppSource };

/** Route params as Next supplies them: a Promise since 15.0.0-RC, a plain object in 14. */
export type NextRouteParams = Record<string, string | string[] | undefined>;

/**
 * The structural minimum of Next's second handler argument. Typed structurally
 * rather than imported from `next`, so this package compiles without `next`
 * installed and does not break when Next renames the concrete type (it
 * already added `RouteContext<'…'>`).
 *
 * @remarks
 * Both the interface and `params` are intentionally non-optional: Next's own
 * generated `RouteContext<Route>` (`.next/types/routes.d.ts`) declares
 * `params: Promise<...>` as required, and its route-handler type check
 * rejects an exported handler whose second parameter is narrower (optional,
 * or a plain object) than that — proven by the Next 15/16 `next build`
 * fixtures under `packages/adapters/conformance/deploy-verification/`.
 */
export interface NextRouteContext {
  params: Promise<NextRouteParams>;
}

/** One Next.js route-handler export. */
export type NextRouteHandler = (request: Request, context: NextRouteContext) => Promise<Response>;

/** The seven methods Next.js supports, ready to destructure. */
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
  /** Per-request timeout in ms, raced to a 504. Default: the edge engine's default. */
  timeout?: number;
  /** Custom error → Response mapping. Same contract as the edge adapter's `onError`. */
  onError?: (error: Error, ctx: Context) => Response | Promise<Response>;
}

/**
 * The value returned by {@link handle}: a Next.js route handler that also
 * exposes the seven method handlers as properties, so both
 * `export const GET = handle(app)` and `export const { GET } = handle(app)`
 * are valid. All eight slots are the same function — dispatch is
 * method-agnostic and the engine routes on `request.method` (RFC-049).
 */
export type NextRouteHandlerSet = NextRouteHandler & NextRouteHandlers;

interface SharedEntry {
  readonly timeout: number | undefined;
  readonly onError: NextHandlerOptions['onError'];
  readonly handlerSet: NextRouteHandlerSet;
}

/**
 * One handler set per (app source, effective options), so a route module that
 * exports each method directly initializes one engine, not seven (RFC-049).
 * Weak keys keep HMR and discarded apps collectable; values that reference
 * the key are handled by WeakMap ephemeron semantics.
 */
const sharedSets = new WeakMap<object, SharedEntry[]>();

/**
 * Mount a NextRush application in a Next.js App Router route handler.
 *
 * @param app - An {@link Application}, or a (possibly async) factory producing
 *   one. The factory is memoized once (RFC-024 §8.7) — it is retried on the
 *   next request after a failed boot, never permanently poisoned.
 * @param options - Timeout and error-handling pass-throughs to the underlying
 *   fetch engine. See {@link NextHandlerOptions}.
 * @returns A callable handler set: one route handler that also exposes the
 *   seven method handlers as properties. Repeated calls with the same app
 *   source and equivalent options return the same set and share one engine
 *   (RFC-049), so exporting each method directly does not multiply engines.
 */
export function handle(app: AppSource<Application>, options: NextHandlerOptions = {}): NextRouteHandlerSet {
  // Snapshot the values the cache matches on. The engine is built lazily on the
  // first dispatch, so handing it the caller's live options object would let a
  // later mutation retarget a set whose cache key still describes the old
  // values — the same key would then mean two different engines.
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
  const scheme = rawUrl.indexOf('://');
  const start = scheme === -1 ? 0 : rawUrl.indexOf('/', scheme + 3);
  if (start === -1) return '/';
  const q = rawUrl.indexOf('?', start);
  const h = rawUrl.indexOf('#', start);
  const end = q === -1 ? h : h === -1 ? q : Math.min(q, h);
  return end === -1 ? rawUrl.slice(start) : rawUrl.slice(start, end);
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

  /**
   * Diagnose a 404, in development only, by re-dispatching the mount-prefix-
   * stripped path through the same engine (RFC-024 §8.4). Never serves the
   * alternate response — only logs, if a mismatch is proven.
   */
  const diagnoseIfMismatched = async (
    engine: ReturnType<typeof createFetchHandler>,
    resolvedApp: Application,
    pathname: string,
    context: NextRouteContext | undefined
  ): Promise<void> => {
    if (resolvedApp.isProduction) return;

    const params = (await context?.params) ?? {};
    const split = resolveMountSplit(pathname, params);
    if (split === undefined) return;

    const probeRequest = new Request(new URL(split.stripped, 'http://localhost'));
    const probeResponse = await engine(probeRequest);
    const matched = probeResponse.status !== 404;

    const hint = explainMountMismatch({
      pathname,
      params,
      routeExists: (candidate) => matched && candidate === split.stripped,
    });
    if (hint) resolvedApp.logger.warn(hint);
  };

  const finishWarmResponse = (
    engine: ReturnType<typeof createFetchHandler>,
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
      return diagnoseIfMismatched(engine, appInstance, extractPathname(request.url), context).then(
        () => res
      );
    }
    return res.then((r) => {
      if (r.status !== 404) return r;
      return diagnoseIfMismatched(engine, appInstance, extractPathname(request.url), context).then(
        () => r
      );
    });
  };

  const dispatch = (request: Request, context?: NextRouteContext): Promise<Response> => {
    if (resolvedEngine !== undefined && resolvedApp !== undefined && afterResolved) {
      return finishWarmResponse(
        resolvedEngine,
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
              } catch {
                // Preserved silent no-op outside Next request scope
              }
            },
          }
        : undefined;
      afterResolved = true;
    }

    const response = await engine(request, warmExecCtx);
    if (response.status === 404) {
      await diagnoseIfMismatched(engine, appInstance, extractPathname(request.url), context);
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
