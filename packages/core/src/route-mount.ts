import {
  RESOLVED_PROMISE,
  TELEMETRY_CONTEXT_KEY,
  type Context,
  type Middleware,
  type TelemetryObserver,
} from '@nextrush/types';
import type { Routable } from './application-types';
import { rejectSyncError } from './middleware-fastpaths';

const SLASH_CHAR_CODE = 0x2f;

const ORIGINAL_PATH = Symbol.for('nextrush.originalPath');
const ROUTE_PREFIX = Symbol.for('nextrush.routePrefix');
const MOUNT_OFFSET_STRIDE = 32;
const stackMountOffsets = new WeakMap<Middleware[], number>();

interface TelemetryCarrier {
  observer?: TelemetryObserver;
  readonly token?: unknown;
}

function nextRouteIdOffset(stack: Middleware[], router: Routable): number {
  const prev = stackMountOffsets.get(stack) ?? MOUNT_OFFSET_STRIDE;
  const routes = router.getRoutes?.();
  const stride = Math.max(16, (routes?.length ?? 0) + 8);
  stackMountOffsets.set(stack, prev + stride);
  return prev;
}

function buildPrefixedPatternMap(normalizedPrefix: string, router?: Routable): Map<string, string> {
  const map = new Map<string, string>();
  const routes = router?.getRoutes?.();
  if (routes === undefined) return map;
  for (const r of routes) {
    const raw = r.pattern ?? r.path;
    if (typeof raw === 'string' && raw.length > 0) {
      map.set(raw, raw === '/' ? normalizedPrefix : `${normalizedPrefix}${raw}`);
    }
  }
  return map;
}

function restoreMountedPath(
  ctx: Context,
  currentPath: string,
  state: Record<symbol, unknown>,
  carrier?: TelemetryCarrier,
  origObserver?: TelemetryObserver
): void {
  (ctx as { path: string }).path = currentPath;
  state[ORIGINAL_PATH] = undefined;
  state[ROUTE_PREFIX] = undefined;
  if (carrier !== undefined) {
    carrier.observer = origObserver;
  }
}

async function awaitMountedRouter(
  pending: PromiseLike<void>,
  ctx: Context,
  currentPath: string,
  state: Record<symbol, unknown>,
  carrier?: TelemetryCarrier,
  origObserver?: TelemetryObserver
): Promise<void> {
  try {
    await pending;
  } finally {
    restoreMountedPath(ctx, currentPath, state, carrier, origObserver);
  }
}

async function awaitAndRestorePath(
  pending: PromiseLike<void>,
  ctx: Context,
  adjustedPath: string
): Promise<void> {
  await pending;
  (ctx as { path: string }).path = adjustedPath;
}

function resolveMountedPath(
  currentPath: string,
  normalizedPrefix: string,
  routableOrMatcher?: Routable | ((path: string, prefix: string) => string | undefined)
): string | undefined {
  if (typeof routableOrMatcher === 'function') {
    return routableOrMatcher(currentPath, normalizedPrefix);
  }
  if (routableOrMatcher?.matchesMountPrefix !== undefined) {
    return routableOrMatcher.matchesMountPrefix(currentPath, normalizedPrefix);
  }

  const prefixLen = normalizedPrefix.length;
  if (!currentPath.startsWith(normalizedPrefix)) return undefined;

  const hasCharAfterPrefix = prefixLen < currentPath.length;
  if (hasCharAfterPrefix && currentPath.charCodeAt(prefixLen) !== SLASH_CHAR_CODE) return undefined;

  return currentPath.slice(prefixLen) || '/';
}

export function normalizeMountPrefix(path: string): string {
  let n = path.includes('//') ? path.replace(/\/+/g, '/') : path;
  let end = n.length;
  while (end > 1 && n.charCodeAt(end - 1) === SLASH_CHAR_CODE) end--;
  if (end !== n.length) n = n.slice(0, end);
  return n.length === 0 || n.charCodeAt(0) !== SLASH_CHAR_CODE ? '/' + n : n;
}

export function createPrefixMount(
  normalizedPrefix: string,
  routerMiddleware: Middleware,
  routableOrMatcher?: Routable | ((path: string, prefix: string) => string | undefined),
  routeIdOffset = 0,
  prefixedPatterns?: Map<string, string>
): Middleware {
  const patternCache = prefixedPatterns ?? new Map<string, string>();
  const resolvePattern = (routePattern: string): string => {
    let cached = patternCache.get(routePattern);
    if (cached === undefined) {
      cached = routePattern === '/' ? normalizedPrefix : `${normalizedPrefix}${routePattern}`;
      patternCache.set(routePattern, cached);
    }
    return cached;
  };

  return (ctx: Context, next): Promise<void> => {
    const currentPath = ctx.path;
    const adjustedPath = resolveMountedPath(currentPath, normalizedPrefix, routableOrMatcher);
    if (adjustedPath === undefined) return next();

    (ctx as { path: string }).path = adjustedPath;
    const state = ctx.state as Record<symbol, unknown>;
    state[ORIGINAL_PATH] = currentPath;
    state[ROUTE_PREFIX] = normalizedPrefix;

    let carrier: TelemetryCarrier | undefined;
    let origObserver: TelemetryObserver | undefined;
    if (routeIdOffset > 0) {
      carrier = (ctx as unknown as Partial<Record<symbol, TelemetryCarrier>>)[TELEMETRY_CONTEXT_KEY];
      if (carrier?.observer?.onRouteMatched !== undefined) {
        origObserver = carrier.observer;
        const targetObs = origObserver;
        carrier.observer = {
          onRequestStart: targetObs.onRequestStart.bind(targetObs),
          onRequestEnd: targetObs.onRequestEnd.bind(targetObs),
          onStageStart: targetObs.onStageStart?.bind(targetObs),
          onStageEnd: targetObs.onStageEnd?.bind(targetObs),
          onStreamFirstToken: targetObs.onStreamFirstToken?.bind(targetObs),
          onStreamTokens: targetObs.onStreamTokens?.bind(targetObs),
          onRouteMatched(token, routeId, routePattern, methodId) {
            const remappedId = routeId > 1 ? routeId + routeIdOffset : routeId;
            targetObs.onRouteMatched!(token, remappedId, resolvePattern(routePattern), methodId);
          },
        };
      }
    }

    const restoreNext = (): Promise<void> => {
      (ctx as { path: string }).path = currentPath;
      const nextRes = next() as unknown;
      if (nextRes === RESOLVED_PROMISE || nextRes === undefined) {
        (ctx as { path: string }).path = adjustedPath;
        return RESOLVED_PROMISE;
      }
      return awaitAndRestorePath(nextRes as PromiseLike<void>, ctx, adjustedPath);
    };

    try {
      const res = routerMiddleware(ctx, restoreNext) as unknown;
      if (res === RESOLVED_PROMISE || res === undefined) {
        restoreMountedPath(ctx, currentPath, state, carrier, origObserver);
        return RESOLVED_PROMISE;
      }
      return awaitMountedRouter(res as PromiseLike<void>, ctx, currentPath, state, carrier, origObserver);
    } catch (err: unknown) {
      restoreMountedPath(ctx, currentPath, state, carrier, origObserver);
      return rejectSyncError(err);
    }
  };
}

function assertValidPrefix(p: unknown, nonStringMsg: string): string {
  if (typeof p !== 'string') {
    throw new TypeError(`${nonStringMsg}, received ${p === null ? 'null' : typeof p}`);
  }
  if (p.length === 0) {
    throw new TypeError('Route path prefix must be a non-empty string');
  }
  return p;
}

export function mountRouterToStack(
  middlewareStack: Middleware[],
  path: string | readonly string[],
  router: Routable
): Middleware | undefined {
  if (typeof (router as unknown as { routes?: unknown } | null | undefined)?.routes !== 'function') {
    throw new TypeError('app.route() requires a router with a routes() method');
  }

  let rootMount: Middleware | undefined;

  if (Array.isArray(path)) {
    if (path.length === 0) {
      throw new Error('app.route() requires at least one path prefix when an array is provided');
    }
    const prefixes = new Set<string>();
    for (const p of path as readonly unknown[]) {
      prefixes.add(normalizeMountPrefix(assertValidPrefix(p, 'Route path prefix must be a string')));
    }
    for (const normalized of prefixes) {
      rootMount = mountSinglePrefix(middlewareStack, normalized, router) ?? rootMount;
    }
    return rootMount;
  }

  return mountSinglePrefix(
    middlewareStack,
    normalizeMountPrefix(assertValidPrefix(path, 'Route path prefix must be a string or array of strings')),
    router
  );
}

function mountSinglePrefix(
  middlewareStack: Middleware[],
  normalizedPrefix: string,
  router: Routable
): Middleware | undefined {
  const routerMiddleware = router.routes();
  if (normalizedPrefix === '/') {
    middlewareStack.push(routerMiddleware);
    return routerMiddleware;
  }
  const routeIdOffset = nextRouteIdOffset(middlewareStack, router);
  const prefixedPatterns = buildPrefixedPatternMap(normalizedPrefix, router);
  middlewareStack.push(
    createPrefixMount(normalizedPrefix, routerMiddleware, router, routeIdOffset, prefixedPatterns)
  );
  return undefined;
}
