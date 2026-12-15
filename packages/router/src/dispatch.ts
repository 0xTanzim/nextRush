import {
  DISPATCH_SETTLED_SYNC,
  RESOLVED_PROMISE as RESOLVED,
  type Context,
  type DispatchMarkerCarrier,
  type Middleware,
} from '@nextrush/types';
import { EMPTY_PARAMS } from './constants';
import {
  rejectMultipleNext,
  type StaticRouteMap,
  type TrieNode,
} from './segment-trie';
import { dispatchParamRoute, lookupStaticEntry, type MatchState } from './match-route';
import { findAllowedRouteInfo } from './find-node';
import { canonicalizePath, classifyAndSplit, splitCanonicalSegments } from './canonicalize';
import { dispatchMatchedRoute } from './route-id';

const ROUTER_DIRECT_DISPATCH = Symbol.for('nextrush.directRouterDispatch');

function rejectDotSegment(ctx: Context, originalPath: string): Promise<void> {
  ctx.status = 400;
  (ctx as { originalPath: string }).originalPath = originalPath;
  (ctx as Context & DispatchMarkerCarrier)[DISPATCH_SETTLED_SYNC] = true;
  return RESOLVED;
}

function finishRouteMiss(ctx: Context, next?: () => Promise<void>): Promise<void> {
  if (ctx.status === 200) {
    (ctx as { _routeMiss404?: boolean })._routeMiss404 = true;
  }
  ctx.status = 404;
  if (!next) {
    if (ctx.setNext) ctx.setNext(rejectMultipleNext);
    (ctx as Context & DispatchMarkerCarrier)[DISPATCH_SETTLED_SYNC] = true;
    return RESOLVED;
  }
  const res = next() as unknown;
  if (res === undefined || res === RESOLVED) {
    (ctx as Context & DispatchMarkerCarrier)[DISPATCH_SETTLED_SYNC] = true;
  }
  return (res === undefined ? RESOLVED : res) as Promise<void>;
}

function dispatchSlowCanonical(
  ctx: Context,
  next: (() => Promise<void>) | undefined,
  originalPath: string,
  caseSensitive: boolean,
  strict: boolean,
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
  const staticKey =
    !strict && cPath.length > 1 && cPath.charCodeAt(cPath.length - 1) === 0x2f
      ? cPath.slice(0, -1)
      : cPath;
  const staticEntry = lookupStaticEntry(matchState, method, staticKey);
  if (staticEntry !== undefined) {
    ctx.params = EMPTY_PARAMS;
    return dispatchMatchedRoute(ctx, staticEntry, method, next !== undefined);
  }
  if (matchState.hasParamRoutes) {
    const segCount = cPath.length === valuePath.length ? splitCanonicalSegments(cPath) : -1;
    const flags =
      (valuePath !== cPath ? 1 : 0) |
      (valuePath.includes('%') ? 2 : 0) |
      (next !== undefined ? 4 : 0);
    const dispatched = dispatchParamRoute(
      matchState,
      method,
      cPath,
      valuePath,
      segCount,
      flags,
      ctx
    );
    if (dispatched !== null) return dispatched;
  }
  return finishRouteMiss(ctx, next);
}

function dispatchNonStatic(
  ctx: Context,
  next: (() => Promise<void>) | undefined,
  originalPath: string,
  matchState: MatchState
): Promise<void> {
  const packed = classifyAndSplit(originalPath, matchState.caseSensitive);
  const cls = packed & 3;
  if (cls === 0) {
    return dispatchSlowCanonical(
      ctx,
      next,
      originalPath,
      matchState.caseSensitive,
      matchState.strict,
      matchState
    );
  }

  const segCount = packed >>> 2;
  const canonicalPath = cls === 2 ? originalPath.toLowerCase() : originalPath;
  if (cls === 2) {
    (ctx as { path: string }).path = canonicalPath;
  }
  if (ctx.originalPath !== originalPath) {
    (ctx as { originalPath: string }).originalPath = originalPath;
  }

  const method = ctx.method;
  if (matchState.hasUnsafeStaticKey || cls !== 1) {
    const entry = lookupStaticEntry(matchState, method, canonicalPath);
    if (entry !== undefined) {
      ctx.params = EMPTY_PARAMS;
      return dispatchMatchedRoute(ctx, entry, method, next !== undefined);
    }
  }
  if (matchState.hasParamRoutes) {
    const flags = (cls === 2 ? 1 : 0) | (next !== undefined ? 4 : 0);
    const dispatched = dispatchParamRoute(
      matchState,
      method,
      canonicalPath,
      originalPath,
      segCount,
      flags,
      ctx
    );
    if (dispatched !== null) return dispatched;
  }
  return finishRouteMiss(ctx, next);
}

export function createRoutesMiddleware(
  _caseSensitive: boolean,
  _strict: boolean,
  _staticRoutes: StaticRouteMap,
  matchState: MatchState
): Middleware {
  const routesMiddleware: Middleware = (
    ctx: Context,
    next?: () => Promise<void>
  ): Promise<void> => {
    const originalPath = ctx.path;
    if (!matchState.hasUnsafeStaticKey) {
      const m = ctx.method;
      const entry = lookupStaticEntry(matchState, m, originalPath);
      if (entry !== undefined) {
        if (ctx.originalPath !== originalPath) {
          (ctx as { originalPath: string }).originalPath = originalPath;
        }
        ctx.params = EMPTY_PARAMS;
        return dispatchMatchedRoute(ctx, entry, m, next !== undefined);
      }
    }
    return dispatchNonStatic(ctx, next, originalPath, matchState);
  };

  (routesMiddleware as unknown as Record<symbol, boolean>)[ROUTER_DIRECT_DISPATCH] = true;
  return routesMiddleware;
}

export function createAllowedMethodsMiddleware(
  root: TrieNode,
  caseSensitive: boolean,
  strict: boolean,
  decode = true
): Middleware {
  return async (ctx: Context, next?: () => Promise<void>): Promise<void> => {
    if (next) {
      await next();
    }

    if (ctx.status !== 404) return;

    const { allowed, acceptQuery } = findAllowedRouteInfo(ctx.path, root, caseSensitive, strict, decode);

    if (allowed.length === 0) return;

    if (allowed.includes(ctx.method)) return;

    ctx.set('Allow', allowed.join(', '));
    if (acceptQuery !== undefined && acceptQuery.length > 0) {
      ctx.set('Accept-Query', acceptQuery.join(', '));
    }
    if (ctx.method === 'OPTIONS') {
      ctx.status = 200;
      ctx.body = '';
      return;
    }
    ctx.status = 405;
  };
}
