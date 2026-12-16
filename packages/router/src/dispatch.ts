import {
  DISPATCH_SETTLED_SYNC,
  RESOLVED_PROMISE as RESOLVED,
  ROUTER_DIRECT_DISPATCH,
  isBodylessMethod,
  type CompiledMatcher,
  type CompiledRouteIR,
  type Context,
  type DispatchMarkerCarrier,
  type Middleware,
} from '@nextrush/types';
import { compileStageExecutor, rejectMultipleNext, resetRouteMiss404 } from '@nextrush/types/executor';
import { hasDotSegment } from './canonicalize';
import { buildCompiledRoutes, createCompiledMatcher } from './compiled-matcher';
import { findAllowedRouteInfo } from './find-node';
import { mayHaveDotSegment } from './matching';
import { notifyRouteMatched } from './route-id';
import type { CompiledRoutesCache, CompiledSlot, MatchState } from './match-route';
import type { TrieNode } from './segment-trie';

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

function buildSlots(routes: readonly CompiledRouteIR[]): {
  slotsById: (CompiledSlot | undefined)[];
  overflowByKey?: Map<string, CompiledSlot>;
} {
  const slotsById: (CompiledSlot | undefined)[] = [];
  let overflowByKey: Map<string, CompiledSlot> | undefined;
  for (const route of routes) {
    const slot: CompiledSlot = { route };
    if (route.id >= 2) {
      slotsById[route.id] = slot;
    } else {
      (overflowByKey ??= new Map()).set(`${route.method}\0${route.pattern}`, slot);
    }
  }
  return { slotsById, overflowByKey };
}

function ensureCompiledCache(state: MatchState, matcherOverride?: CompiledMatcher): CompiledRoutesCache {
  if (matcherOverride === undefined) {
    const cached = state.compiledRoutesCache;
    if (cached !== undefined && cached.version === state.version) return cached;
  }
  const routes = buildCompiledRoutes(state.root, state.routerMiddleware);
  const { slotsById, overflowByKey } = buildSlots(routes);
  const cache: CompiledRoutesCache = {
    version: state.version,
    matcher: matcherOverride ?? createCompiledMatcher(state, routes),
    slotsById,
    ...(overflowByKey !== undefined ? { overflowByKey } : {}),
  };
  if (matcherOverride === undefined) state.compiledRoutesCache = cache;
  return cache;
}

function slotForRoute(cache: CompiledRoutesCache, method: string, route: CompiledRouteIR): CompiledSlot | undefined {
  if (route.id >= 2) return cache.slotsById[route.id];
  const overflow = cache.overflowByKey;
  if (overflow === undefined) return undefined;
  const pattern = route.pattern;
  return (
    overflow.get(`${method}\0${pattern}`) ??
    (method === 'HEAD' ? overflow.get(`GET\0${pattern}`) : undefined) ??
    overflow.get(`ALL\0${pattern}`)
  );
}

function dispatchSlot(ctx: Context, slot: CompiledSlot, method: string): Promise<void> {
  resetRouteMiss404(ctx);
  notifyRouteMatched(ctx, { routeId: slot.route.id, routePattern: slot.route.pattern }, method as never);
  const exec = (slot.exec ??= compileStageExecutor(slot.route.stages, {
    warnDoubleResponse: false,
    isBodyless: isBodylessMethod(slot.route.method),
    mountPrefix: slot.route.mountPrefix,
  }));
  return exec(ctx);
}

function createDispatchMiddleware(state: MatchState, matcherOverride?: CompiledMatcher): Middleware {
  const routesMiddleware: Middleware = (ctx: Context, next?: () => Promise<void>): Promise<void> => {
    const cache = ensureCompiledCache(state, matcherOverride);
    const matcher = cache.matcher;
    const method = ctx.method;
    const originalPath = ctx.path;
    const queryIdx = originalPath.indexOf('?');
    const cleanPath = queryIdx === -1 ? originalPath : originalPath.slice(0, queryIdx);

    if (matcher.matchRouteId !== undefined) {
      const id = matcher.matchRouteId(method, cleanPath, ctx, false);
      if (id === -2) return rejectDotSegment(ctx, originalPath);
      if (id === -1) {
        if (ctx.path !== originalPath) (ctx as { path: string }).path = originalPath;
        return finishRouteMiss(ctx, next);
      }
      if (id >= 2) {
        const slot = cache.slotsById[id];
        if (slot !== undefined) return dispatchSlot(ctx, slot, method);
        if (ctx.path !== originalPath) (ctx as { path: string }).path = originalPath;
        return finishRouteMiss(ctx, next);
      }
    }

    const hit = matcher.match(method, cleanPath);
    if (hit === null) {
      if (matcher.matchRouteId === undefined && mayHaveDotSegment(cleanPath) && hasDotSegment(cleanPath)) {
        return rejectDotSegment(ctx, originalPath);
      }
      if (ctx.path !== originalPath) (ctx as { path: string }).path = originalPath;
      return finishRouteMiss(ctx, next);
    }
    ctx.params = hit.params;
    const origRec = ctx as { originalPath?: string };
    if (origRec.originalPath === undefined || origRec.originalPath === originalPath) {
      origRec.originalPath = cleanPath;
    }
    const slot = slotForRoute(cache, method, hit.route);
    return slot !== undefined ? dispatchSlot(ctx, slot, method) : finishRouteMiss(ctx, next);
  };

  (routesMiddleware as unknown as Record<symbol, boolean>)[ROUTER_DIRECT_DISPATCH] = true;
  return routesMiddleware;
}

export function createCompiledRoutesMiddleware(state: MatchState): Middleware {
  return createDispatchMiddleware(state);
}

export function createCompiledRoutesMiddlewareForMatcher(
  state: MatchState,
  matcher: CompiledMatcher
): Middleware {
  return createDispatchMiddleware(state, matcher);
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
