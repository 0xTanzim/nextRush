import {
  DISPATCH_SETTLED_SYNC,
  RESOLVED_PROMISE as RESOLVED,
  type Context,
  type DispatchMarkerCarrier,
  type HttpMethod,
  type Middleware,
} from '@nextrush/types';
import { EMPTY_PARAMS } from './constants';
import {
  invokeRouteEntry,
  rejectMultipleNext,
  type HandlerEntry,
  type StaticRouteMap,
  type TrieNode,
} from './segment-trie';
import { dispatchParamRoute, type MatchState } from './match-route';
import { findAllowedRouteInfo } from './find-node';
import { canonicalizePath, classifyAndSplit, splitCanonicalSegments } from './canonicalize';
import { dispatchObservedFunctionalRoute, notifyRouteMatched } from './route-id';

const ROUTER_DIRECT_DISPATCH = Symbol.for('nextrush.directRouterDispatch');

function rejectDotSegment(ctx: Context, originalPath: string): Promise<void> {
  ctx.status = 400;
  (ctx as { originalPath: string }).originalPath = originalPath;
  (ctx as Context & DispatchMarkerCarrier)[DISPATCH_SETTLED_SYNC] = true;
  return RESOLVED;
}

function finishRouteMiss(ctx: Context, next?: () => Promise<void>): Promise<void> {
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

function lookupStaticOrParam(
  ctx: Context,
  next: (() => Promise<void>) | undefined,
  method: HttpMethod,
  methodMap: Map<string, HandlerEntry> | undefined,
  staticKey: string,
  lookupPath: string,
  valuePath: string,
  segCount: number,
  foldSegments: boolean,
  hasPercent: boolean,
  matchState: MatchState
): Promise<void> {
  if (methodMap !== undefined && methodMap.size > 0) {
    const staticEntry = methodMap.get(staticKey);
    if (staticEntry !== undefined) {
      ctx.params = EMPTY_PARAMS;
      notifyRouteMatched(ctx, staticEntry, method);
      return dispatchObservedFunctionalRoute(ctx, staticEntry, () =>
        invokeRouteEntry(ctx, staticEntry, next !== undefined)
      );
    }
  }
  if (matchState.hasParamRoutes) {
    const flags = (foldSegments ? 1 : 0) | (hasPercent ? 2 : 0) | (next !== undefined ? 4 : 0);
    const dispatched = dispatchParamRoute(
      matchState,
      method,
      lookupPath,
      valuePath,
      segCount,
      flags,
      ctx
    );
    if (dispatched !== null) return dispatched;
  }
  return finishRouteMiss(ctx, next);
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
  const staticKey =
    cPath.length > 1 && cPath.charCodeAt(cPath.length - 1) === 0x2f ? cPath.slice(0, -1) : cPath;
  const segCount =
    matchState.hasParamRoutes && cPath.length === valuePath.length
      ? splitCanonicalSegments(cPath)
      : -1;
  return lookupStaticOrParam(
    ctx,
    next,
    method,
    staticRoutes.get(method),
    staticKey,
    cPath,
    valuePath,
    segCount,
    valuePath !== cPath,
    valuePath.includes('%'),
    matchState
  );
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
      matchState.staticRoutes,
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
  const staticTested = !matchState.hasUnsafeStaticKey && cls === 1;
  if (staticTested) {
    if (matchState.hasParamRoutes) {
      const dispatched = dispatchParamRoute(
        matchState,
        method,
        canonicalPath,
        originalPath,
        segCount,
        next !== undefined ? 4 : 0,
        ctx
      );
      if (dispatched !== null) return dispatched;
    }
    return finishRouteMiss(ctx, next);
  }
  const methodMap =
    method === 'GET'
      ? matchState.staticGet
      : method === 'POST'
        ? matchState.staticPost
        : matchState.staticRoutes.get(method);
  return lookupStaticOrParam(
    ctx,
    next,
    method,
    methodMap,
    canonicalPath,
    canonicalPath,
    originalPath,
    segCount,
    false,
    false,
    matchState
  );
}

export function createRoutesMiddleware(
  _caseSensitive: boolean,
  _strict: boolean,
  _staticRoutes: StaticRouteMap,
  matchState: MatchState
): Middleware {
  const staticGet = matchState.staticGet;
  const staticPost = matchState.staticPost;
  const staticRoutes = matchState.staticRoutes;
  const routesMiddleware: Middleware = (
    ctx: Context,
    next?: () => Promise<void>
  ): Promise<void> => {
    const originalPath = ctx.path;
    if (!matchState.hasUnsafeStaticKey) {
      const m = ctx.method;
      const entry = (m === 'GET' ? staticGet : m === 'POST' ? staticPost : staticRoutes.get(m))?.get(originalPath);
      if (entry !== undefined) {
        if (ctx.originalPath !== originalPath) {
          (ctx as { originalPath: string }).originalPath = originalPath;
        }
        ctx.params = EMPTY_PARAMS;
        notifyRouteMatched(ctx, entry, m);
        return invokeRouteEntry(ctx, entry, next !== undefined);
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
  strict: boolean
): Middleware {
  return async (ctx: Context, next?: () => Promise<void>): Promise<void> => {
    if (next) {
      await next();
    }

    if (ctx.status !== 404) return;

    const { allowed, acceptQuery } = findAllowedRouteInfo(ctx.path, root, caseSensitive, strict);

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
