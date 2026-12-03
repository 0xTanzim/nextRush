/**
 * @nextrush/core - Router Prefix Mount
 *
 * Builds the middleware that mounts a router at a path prefix, rewriting
 * `ctx.path` for the duration of the sub-router and restoring it afterward.
 * Extracted from `Application.route()` (audit C-5).
 *
 * @packageDocumentation
 */

import { RESOLVED_PROMISE, type Context, type Middleware } from '@nextrush/types';
import type { Routable } from './application-types';
import { rejectSyncError } from './middleware-fastpaths';

const SLASH_CHAR_CODE = 0x2f; // '/'.charCodeAt(0)

/** @internal Symbol keys for mount state — avoids polluting the user's ctx.state namespace */
const ORIGINAL_PATH = Symbol.for('nextrush.originalPath');
const ROUTE_PREFIX = Symbol.for('nextrush.routePrefix');

/** Cold outlined async continuation when mounted router or post-mount middleware awaits. */
function restoreMountedPath(
  ctx: Context,
  currentPath: string,
  state: Record<symbol, unknown>
): void {
  (ctx as { path: string }).path = currentPath;
  state[ORIGINAL_PATH] = undefined;
  state[ROUTE_PREFIX] = undefined;
}

async function awaitMountedRouter(
  pending: PromiseLike<void>,
  ctx: Context,
  currentPath: string,
  state: Record<symbol, unknown>
): Promise<void> {
  try {
    await pending;
  } finally {
    restoreMountedPath(ctx, currentPath, state);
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

/**
 * Test whether `currentPath` falls under `normalizedPrefix`, delegating to
 * the mounted router's own `matchesMountPrefix` when it implements one
 * (RFC-029, task 3.8) so the mount boundary uses the SAME case-folding and
 * structural normalization the router's own dispatch does — never a rule of
 * its own. A `Routable` with no such method (e.g. a minimal test double)
 * falls back to the literal, case-sensitive prefix + boundary check this
 * function previously did inline.
 */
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

/**
 * Normalize a route mount path prefix:
 * - Collapses consecutive slashes (e.g. `//api///` -> `/api`, `/api//v1` -> `/api/v1`)
 * - Strips trailing slashes (except for root `/`)
 * - Ensures a leading slash
 *
 * @internal
 */
export function normalizeMountPrefix(path: string): string {
  let normalized = path;
  if (normalized.includes('//')) {
    normalized = normalized.replace(/\/+/g, '/');
  }
  while (normalized.length > 1 && normalized.endsWith('/')) {
    normalized = normalized.slice(0, -1);
  }
  if (!normalized.startsWith('/')) {
    normalized = '/' + normalized;
  }
  return normalized;
}

/**
 * Create a middleware that mounts `routerMiddleware` at `normalizedPrefix`.
 *
 * @remarks
 * On a matching request it strips the prefix from `ctx.path`, runs the mounted
 * middleware, and restores the original path in a `finally` — including across
 * the downstream `next()` boundary, so middleware after the mount sees the
 * original path. Callers pass an already-normalized prefix (leading `/`, no
 * trailing `/`).
 */
export function createPrefixMount(
  normalizedPrefix: string,
  routerMiddleware: Middleware,
  routableOrMatcher?: Routable | ((path: string, prefix: string) => string | undefined)
): Middleware {
  return (ctx: Context, next): Promise<void> => {
    const currentPath = ctx.path;

    const adjustedPath = resolveMountedPath(currentPath, normalizedPrefix, routableOrMatcher);
    if (adjustedPath === undefined) {
      return next();
    }

    // Direct path manipulation (no Proxy - fast!)
    (ctx as { path: string }).path = adjustedPath;

    // Access ctx.state getter once and stash original mount context symbols
    const state = ctx.state as Record<symbol, unknown>;
    state[ORIGINAL_PATH] = currentPath;
    state[ROUTE_PREFIX] = normalizedPrefix;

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
        restoreMountedPath(ctx, currentPath, state);
        return RESOLVED_PROMISE;
      }
      return awaitMountedRouter(res as PromiseLike<void>, ctx, currentPath, state);
    } catch (err: unknown) {
      restoreMountedPath(ctx, currentPath, state);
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

/**
 * Validate and mount a `Routable` onto an application's middleware stack for one or
 * more path prefixes, returning the mounted root middleware when mounted at `/`.
 *
 * @internal
 */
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
  middlewareStack.push(createPrefixMount(normalizedPrefix, routerMiddleware, router));
  return undefined;
}
