/**
 * @nextrush/router - Dispatch Middleware Generation
 *
 * The two app-facing `Middleware` factories extracted from the `Router` class
 * (design.md D2 — finishing T014's split along the same seam: the composition,
 * matching-engine, and sealing clusters were already extracted; this is the
 * dispatch/allowed-methods generation cluster).
 *
 * Both closures are structurally pure — every value they read (the `match`
 * function, the trie root, the case-sensitivity/strict flags) is passed in
 * explicitly rather than captured off `this`, so they carry no hidden
 * dependency on `Router` beyond their parameters (same principle as the
 * matching-engine extraction, design.md D1). `Router.routes()` and
 * `Router.allowedMethods()` stay as thin public methods that supply that
 * state and return these closures.
 *
 * @packageDocumentation
 * @internal
 */

import {
  DISPATCH_SETTLED_SYNC,
  RESOLVED_PROMISE as RESOLVED,
  type Context,
  type DispatchMarkerCarrier,
  type HttpMethod,
  type Middleware,
  type RouteMatch,
} from '@nextrush/types';
import { EMPTY_PARAMS } from './constants';
import { NOOP_NEXT, type HandlerEntry, type StaticRouteMap, type TrieNode } from './segment-trie';
import { dispatchParamRoute, type MatchState } from './match-route';
import { findAllowedMethods } from './find-node';
import { canonicalizePath, isFastCanonicalPath, type CanonicalPaths } from './canonicalize';

const ROUTER_DIRECT_DISPATCH = Symbol.for('nextrush.directRouterDispatch');

function rejectDotSegment(ctx: Context, originalPath: string): Promise<void> {
  // A dot segment is a request-shape violation, not a 404 — it stops the
  // chain outright rather than falling through to a 404/allowedMethods
  // handler, which would still leak information about the un-normalized
  // target via ctx.path.
  ctx.status = 400;
  (ctx as { originalPath: string }).originalPath = originalPath;
  (ctx as Context & DispatchMarkerCarrier)[DISPATCH_SETTLED_SYNC] = true;
  return RESOLVED;
}

function finishRouteMiss(ctx: Context, next?: () => Promise<void>): Promise<void> {
  ctx.status = 404;
  if (!next) {
    if (ctx.setNext) ctx.setNext(NOOP_NEXT);
    (ctx as Context & DispatchMarkerCarrier)[DISPATCH_SETTLED_SYNC] = true;
    return RESOLVED;
  }
  const res = next() as unknown;
  if (res === undefined || res === RESOLVED) {
    (ctx as Context & DispatchMarkerCarrier)[DISPATCH_SETTLED_SYNC] = true;
  }
  return (res === undefined ? RESOLVED : res) as Promise<void>;
}

/**
 * Build the router's primary dispatch middleware.
 *
 * On each request it canonicalizes the path (RFC-029): a dot segment
 * (`.`/`..`) is rejected with 400 before any route match or path-based
 * middleware runs — resolving it locally would diverge from how a front-end
 * proxy already handled the same segment, so it is never resolved, only
 * rejected. Otherwise it resolves the route via the injected `match`
 * function, hands that function BOTH canonical strings (the folded path it must
 * match on, and the case-preserved one parameter values come from), publishes
 * the folded path onto `ctx.path` (preserving the raw target as
 * `ctx.originalPath`), sets `ctx.params`, and runs the pre-compiled executor
 * (which already bakes in any router-level middleware). A miss sets
 * `ctx.status = 404` and yields to the next middleware so
 * `allowedMethods()`/a 404 handler can act.
 *
 * @param match - Route resolver, supplied by `Router.match` so this factory
 *   never touches `Router` internals directly. It receives the canonical pair
 *   rather than a bare path, so the matcher can never be handed a lookup string
 *   without the value string that belongs to it.
 * @param caseSensitive - Router case-sensitivity option, forwarded to
 *   canonicalization so the published `ctx.path` matches what `match` used.
 * @param strict - Router strict-trailing-slash option, forwarded likewise.
 */
function lookupMethodStaticMap(
  method: HttpMethod,
  staticGet: Map<string, HandlerEntry> | undefined,
  staticPost: Map<string, HandlerEntry> | undefined,
  staticRoutes: StaticRouteMap
): Map<string, HandlerEntry> | undefined {
  if (method === 'GET' && staticGet !== undefined) return staticGet;
  if (method === 'POST' && staticPost !== undefined) return staticPost;
  return staticRoutes.get(method);
}

function invokeStaticEntry(ctx: Context, entry: HandlerEntry): Promise<void> {
  ctx.params = EMPTY_PARAMS;
  return entry.executor ? entry.executor(ctx) : Promise.resolve(entry.handler(ctx, NOOP_NEXT));
}

function dispatchParamOrMiss(
  ctx: Context,
  next: (() => Promise<void>) | undefined,
  method: HttpMethod,
  valuePath: string,
  foldSegments: boolean,
  hasPercent: boolean,
  matchState: MatchState
): Promise<void> {
  if (matchState.hasParamRoutes) {
    const dispatched = dispatchParamRoute(
      matchState,
      method,
      valuePath,
      foldSegments,
      hasPercent,
      ctx
    );
    if (dispatched !== null) {
      return dispatched;
    }
  }

  return finishRouteMiss(ctx, next);
}

function dispatchStaticOrParamOrMiss(
  ctx: Context,
  next: (() => Promise<void>) | undefined,
  method: HttpMethod,
  staticKey: string,
  valuePath: string,
  foldSegments: boolean,
  hasPercent: boolean,
  methodMap: Map<string, HandlerEntry> | undefined,
  matchState: MatchState
): Promise<void> {
  if (methodMap !== undefined && methodMap.size > 0) {
    const staticEntry = methodMap.get(staticKey);
    if (staticEntry !== undefined) {
      return invokeStaticEntry(ctx, staticEntry);
    }
  }

  return dispatchParamOrMiss(ctx, next, method, valuePath, foldSegments, hasPercent, matchState);
}

function dispatchSlowCanonical(
  ctx: Context,
  next: (() => Promise<void>) | undefined,
  originalPath: string,
  caseSensitive: boolean,
  strict: boolean,
  staticRoutes: StaticRouteMap,
  matchState: MatchState
): Promise<void> {
  const canonical = canonicalizePath(originalPath, caseSensitive, strict);
  if (canonical.rejected) {
    return rejectDotSegment(ctx, originalPath);
  }
  const cPath = canonical.path;
  const valuePath = canonical.valuePath;
  (ctx as { path: string }).path = cPath;
  (ctx as { originalPath: string }).originalPath = originalPath;

  const method = ctx.method;
  const methodMap = lookupMethodStaticMap(
    method,
    matchState.staticGet,
    matchState.staticPost,
    staticRoutes
  );
  const staticKey =
    cPath.length > 1 && cPath.charCodeAt(cPath.length - 1) === 0x2f ? cPath.slice(0, -1) : cPath;
  return dispatchStaticOrParamOrMiss(
    ctx,
    next,
    method,
    staticKey,
    valuePath,
    valuePath !== cPath,
    true,
    methodMap,
    matchState
  );
}

export function createRoutesMiddleware(
  match: (method: HttpMethod, path: string, canonical?: CanonicalPaths) => RouteMatch | null,
  caseSensitive: boolean,
  strict: boolean,
  staticRoutes?: StaticRouteMap,
  matchState?: MatchState
): Middleware {
  if (staticRoutes === undefined || matchState === undefined) {
    const legacyMiddleware: Middleware = (
      ctx: Context,
      next?: () => Promise<void>
    ): Promise<void> => {
      const originalPath = ctx.path;
      const canonical = canonicalizePath(originalPath, caseSensitive, strict);
      if (canonical.rejected) {
        return rejectDotSegment(ctx, originalPath);
      }
      (ctx as { path: string }).path = canonical.path;
      (ctx as { originalPath: string }).originalPath = originalPath;
      const routeMatch = match(ctx.method, canonical.path, canonical);
      if (routeMatch) {
        ctx.params = routeMatch.params;
        return routeMatch.executor
          ? routeMatch.executor(ctx)
          : Promise.resolve(routeMatch.handler(ctx, NOOP_NEXT));
      }
      return finishRouteMiss(ctx, next);
    };
    (legacyMiddleware as unknown as Record<symbol, boolean>)[ROUTER_DIRECT_DISPATCH] = true;
    return legacyMiddleware;
  }

  const staticGet = matchState.staticGet;
  const staticPost = matchState.staticPost;
  const routesMiddleware: Middleware = (
    ctx: Context,
    next?: () => Promise<void>
  ): Promise<void> => {
    const originalPath = ctx.path;
    if (!isFastCanonicalPath(originalPath, caseSensitive, strict)) {
      return dispatchSlowCanonical(
        ctx,
        next,
        originalPath,
        caseSensitive,
        strict,
        staticRoutes,
        matchState
      );
    }

    (ctx as { originalPath: string }).originalPath = originalPath;

    const method = ctx.method;
    const methodMap = lookupMethodStaticMap(method, staticGet, staticPost, staticRoutes);
    if (methodMap !== undefined && methodMap.size > 0) {
      const staticKey =
        !strict || originalPath.length <= 1 || originalPath.charCodeAt(originalPath.length - 1) !== 0x2f
          ? originalPath
          : originalPath.slice(0, -1);
      const staticEntry = methodMap.get(staticKey);
      if (staticEntry !== undefined) {
        return invokeStaticEntry(ctx, staticEntry);
      }
    }

    return dispatchParamOrMiss(ctx, next, method, originalPath, false, false, matchState);
  };

  (routesMiddleware as unknown as Record<symbol, boolean>)[ROUTER_DIRECT_DISPATCH] = true;
  return routesMiddleware;
}

/**
 * Build the allowed-methods middleware.
 *
 * Runs after the dispatch middleware: if the request was a 404, it does a
 * single tree walk to collect every method registered for the path. A method
 * the path does not register gets a `405` with `Allow`; an `OPTIONS` request
 * gets a `200` with `Allow`. A 404 produced by the matched handler for the
 * requested method (an unknown resource id, for example) is left untouched —
 * the method is registered, so answering 405 would contradict `Allow`. If no
 * method is registered for the path the 404 is left untouched too.
 *
 * @param root - Trie root to walk for allowed methods.
 * @param caseSensitive - Router case-sensitivity option.
 * @param strict - Router strict-trailing-slash option.
 */
export function createAllowedMethodsMiddleware(
  root: TrieNode,
  caseSensitive: boolean,
  strict: boolean
): Middleware {
  return async (ctx: Context, next?: () => Promise<void>): Promise<void> => {
    if (next) {
      await next();
    }

    if (ctx.status !== 404) return;

    // Single tree walk to find all allowed methods instead of N×match()
    const allowed = findAllowedMethods(ctx.path, root, caseSensitive, strict);

    if (allowed.length === 0) return;

    // The request method is in the path's Allow set: the 404 came from the
    // matched handler (or a registered OPTIONS handler), not from a method
    // miss. Leave that answer in place.
    if (allowed.includes(ctx.method)) return;

    const allowHeader = allowed.join(', ');

    // If OPTIONS request, respond with allowed methods
    if (ctx.method === 'OPTIONS') {
      ctx.status = 200;
      ctx.set('Allow', allowHeader);
      ctx.body = '';
      return;
    }

    // Otherwise, return 405 Method Not Allowed
    ctx.status = 405;
    ctx.set('Allow', allowHeader);
  };
}
