import { NextRushError } from '@nextrush/errors';
import { RESOLVED_PROMISE, type Context, type Middleware } from '@nextrush/types';
import type { Routable } from './application-types';
import { recordAppMount, type ApplicationMountRecord } from './ax-ledger';
import { rejectSyncError } from '@nextrush/types/executor';

const SLASH_CHAR_CODE = 0x2f;

const ORIGINAL_PATH = Symbol.for('nextrush.originalPath');
const ROUTE_PREFIX = Symbol.for('nextrush.routePrefix');

function restoreMountedPath(
  ctx: Context,
  currentPath: string,
  state: Record<symbol, unknown>,
  outerOriginal: unknown,
  outerPrefix: unknown
): void {
  (ctx as { path: string }).path = currentPath;
  state[ORIGINAL_PATH] = outerOriginal;
  state[ROUTE_PREFIX] = outerPrefix;
}

async function awaitMountedRouter(
  pending: PromiseLike<void>,
  ctx: Context,
  currentPath: string,
  state: Record<symbol, unknown>,
  outerOriginal: unknown,
  outerPrefix: unknown
): Promise<void> {
  try {
    await pending;
  } finally {
    restoreMountedPath(ctx, currentPath, state, outerOriginal, outerPrefix);
  }
}

function reenterMount(
  ctx: Context,
  adjustedPath: string,
  currentPath: string,
  normalizedPrefix: string,
  state: Record<symbol, unknown>
): void {
  (ctx as { path: string }).path = adjustedPath;
  state[ORIGINAL_PATH] = currentPath;
  state[ROUTE_PREFIX] = normalizedPrefix;
}

async function awaitAndReenter(
  pending: PromiseLike<void>,
  ctx: Context,
  adjustedPath: string,
  currentPath: string,
  normalizedPrefix: string,
  state: Record<symbol, unknown>
): Promise<void> {
  await pending;
  reenterMount(ctx, adjustedPath, currentPath, normalizedPrefix, state);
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
  routableOrMatcher?: Routable | ((path: string, prefix: string) => string | undefined)
): Middleware {
  return (ctx: Context, next): Promise<void> => {
    const currentPath = ctx.path;
    const adjustedPath = resolveMountedPath(currentPath, normalizedPrefix, routableOrMatcher);
    if (adjustedPath === undefined) return next();

    (ctx as { path: string }).path = adjustedPath;
    const state = ctx.state as Record<symbol, unknown>;
    const outerOriginal = state[ORIGINAL_PATH];
    const outerPrefix = state[ROUTE_PREFIX];
    state[ORIGINAL_PATH] = currentPath;
    state[ROUTE_PREFIX] = normalizedPrefix;

    const restoreNext = (): Promise<void> => {
      (ctx as { path: string }).path = currentPath;
      state[ORIGINAL_PATH] = outerOriginal;
      state[ROUTE_PREFIX] = outerPrefix;
      const nextRes = next() as unknown;
      if (nextRes === RESOLVED_PROMISE || nextRes === undefined) {
        reenterMount(ctx, adjustedPath, currentPath, normalizedPrefix, state);
        return RESOLVED_PROMISE;
      }
      return awaitAndReenter(
        nextRes as PromiseLike<void>,
        ctx,
        adjustedPath,
        currentPath,
        normalizedPrefix,
        state
      );
    };

    try {
      const res = routerMiddleware(ctx, restoreNext) as unknown;
      if (res === RESOLVED_PROMISE || res === undefined) {
        restoreMountedPath(ctx, currentPath, state, outerOriginal, outerPrefix);
        return RESOLVED_PROMISE;
      }
      return awaitMountedRouter(
        res as PromiseLike<void>,
        ctx,
        currentPath,
        state,
        outerOriginal,
        outerPrefix
      );
    } catch (err: unknown) {
      restoreMountedPath(ctx, currentPath, state, outerOriginal, outerPrefix);
      return rejectSyncError(err);
    }
  };
}

function assertValidPrefix(p: unknown, nonStringMsg: string): string {
  if (typeof p !== 'string') {
    // ax-allow: web-spec
    throw new TypeError(`${nonStringMsg}, received ${p === null ? 'null' : typeof p}`);
  }
  if (p.length === 0) {
    // ax-allow: web-spec
    throw new TypeError('Route path prefix must be a non-empty string');
  }
  return p;
}

export function mountRouterToStack(
  middlewareStack: Middleware[],
  path: string | readonly string[],
  router: Routable,
  mountLedger?: ApplicationMountRecord[]
): Middleware | undefined {
  if (typeof (router as unknown as { routes?: unknown } | null | undefined)?.routes !== 'function') {
    // ax-allow: web-spec
    throw new TypeError('app.route() requires a router with a routes() method');
  }

  let rootMount: Middleware | undefined;

  if (Array.isArray(path)) {
    if (path.length === 0) {
      throw new NextRushError(
        'app.route() requires at least one path prefix when an array is provided',
        { code: 'INVALID_ROUTE_PREFIX' }
      );
    }
    const prefixes = new Set<string>();
    for (const p of path as readonly unknown[]) {
      prefixes.add(normalizeMountPrefix(assertValidPrefix(p, 'Route path prefix must be a string')));
    }
    for (const normalized of prefixes) {
      rootMount = mountSinglePrefix(middlewareStack, normalized, router, mountLedger) ?? rootMount;
    }
    return rootMount;
  }

  return mountSinglePrefix(
    middlewareStack,
    normalizeMountPrefix(assertValidPrefix(path, 'Route path prefix must be a string or array of strings')),
    router,
    mountLedger
  );
}

function mountSinglePrefix(
  middlewareStack: Middleware[],
  normalizedPrefix: string,
  router: Routable,
  mountLedger?: ApplicationMountRecord[]
): Middleware | undefined {
  const rm = router.routes();
  const isRoot = normalizedPrefix === '/';
  const fn = isRoot ? rm : createPrefixMount(normalizedPrefix, rm, router);
  (fn as unknown as { _rm?: 1 })._rm = 1;
  middlewareStack.push(fn);
  if (mountLedger !== undefined) recordAppMount(mountLedger, normalizedPrefix, router);
  return isRoot ? fn : undefined;
}
