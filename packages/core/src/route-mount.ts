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

const SLASH_CHAR_CODE = 0x2f; // '/'.charCodeAt(0)

/** @internal Symbol keys for mount state — avoids polluting the user's ctx.state namespace */
const ORIGINAL_PATH = Symbol.for('nextrush.originalPath');
const ROUTE_PREFIX = Symbol.for('nextrush.routePrefix');

/** Cold outlined async continuation when mounted router or post-mount middleware awaits. */
async function awaitMountedRouter(
  pending: PromiseLike<void>,
  ctx: Context,
  currentPath: string,
  state: Record<symbol, unknown>
): Promise<void> {
  try {
    await pending;
  } finally {
    (ctx as { path: string }).path = currentPath;
    state[ORIGINAL_PATH] = undefined;
    state[ROUTE_PREFIX] = undefined;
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
  matchesMountPrefix?: (path: string, prefix: string) => string | undefined
): string | undefined {
  if (matchesMountPrefix) {
    return matchesMountPrefix(currentPath, normalizedPrefix);
  }

  const prefixLen = normalizedPrefix.length;
  if (!currentPath.startsWith(normalizedPrefix)) return undefined;

  const hasCharAfterPrefix = prefixLen < currentPath.length;
  if (hasCharAfterPrefix && currentPath.charCodeAt(prefixLen) !== SLASH_CHAR_CODE) return undefined;

  return currentPath.slice(prefixLen) || '/';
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
 *
 * @param normalizedPrefix - The mount prefix (e.g. `/api/users`).
 * @param routerMiddleware - The mounted router's `routes()` middleware.
 * @param matchesMountPrefix - The mounted router's own prefix test, when it
 *   implements {@link import('./application').Routable.matchesMountPrefix} —
 *   see {@link resolveMountedPath}.
 */
export function createPrefixMount(
  normalizedPrefix: string,
  routerMiddleware: Middleware,
  matchesMountPrefix?: (path: string, prefix: string) => string | undefined
): Middleware {
  return (ctx: Context, next): Promise<void> => {
    const currentPath = ctx.path;

    const adjustedPath = resolveMountedPath(currentPath, normalizedPrefix, matchesMountPrefix);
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
        (ctx as { path: string }).path = currentPath;
        state[ORIGINAL_PATH] = undefined;
        state[ROUTE_PREFIX] = undefined;
        return RESOLVED_PROMISE;
      }
      return awaitMountedRouter(res as PromiseLike<void>, ctx, currentPath, state);
    } catch (err: unknown) {
      (ctx as { path: string }).path = currentPath;
      state[ORIGINAL_PATH] = undefined;
      state[ROUTE_PREFIX] = undefined;
      return Promise.reject(err instanceof Error ? err : new Error(String(err)));
    }
  };
}
