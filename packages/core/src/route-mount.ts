import { NextRushError } from '@nextrush/errors';
import { MIDDLEWARE_META } from '@nextrush/stage-meta';
import type { Context, Middleware } from '@nextrush/types';
import { RESOLVED_PROMISE } from '@nextrush/http-codec/thenable';
import { resolveMountPathEquivalence } from '@nextrush/http-codec/text';
import { ORIGINAL_PATH_KEY as ORIGINAL_PATH } from './symbols';
import { ROUTE_PREFIX_KEY as ROUTE_PREFIX, ROUTER_SEAL_CONTROL_KEY } from '@nextrush/stage-meta';
import type { Routable } from './application-types';
import { assertCompiledRoutes, hasUnsafeDotSeg } from './compiler/router-options';
import { rejectSyncError } from '@nextrush/stage/exec';

const SLASH_CHAR_CODE = 0x2f;

function restoreMountedContext(
  ctx: Context,
  currentPath: string,
  outerCtxOriginalPath: string | undefined,
  outerParams: Record<string, string>,
  state: Record<symbol, unknown>,
  outerOriginal: unknown,
  outerPrefix: unknown
): void {
  (ctx as { path: string }).path = currentPath;
  (ctx as { originalPath?: string }).originalPath = outerCtxOriginalPath;
  (ctx as { params: Record<string, string> }).params = outerParams;
  state[ORIGINAL_PATH] = outerOriginal;
  state[ROUTE_PREFIX] = outerPrefix;
}

function restoreMountedHitContext(
  ctx: Context,
  currentPath: string,
  outerCtxOriginalPath: string | undefined,
  state: Record<symbol, unknown>,
  outerOriginal: unknown,
  outerPrefix: unknown
): void {
  (ctx as { path: string }).path = currentPath;
  if (outerCtxOriginalPath !== undefined) {
    (ctx as { originalPath?: string }).originalPath = outerCtxOriginalPath;
  }
  state[ORIGINAL_PATH] = outerOriginal;
  state[ROUTE_PREFIX] = outerPrefix;
}

async function awaitMountedRouter(
  pending: PromiseLike<void>,
  outcome: { missed: boolean },
  restoreFull: () => void,
  restoreHit: () => void
): Promise<void> {
  try {
    await pending;
  } catch (err: unknown) {
    restoreFull();
    throw err;
  }
  if (outcome.missed) {
    restoreFull();
  } else {
    restoreHit();
  }
}

function reenterMount(
  ctx: Context,
  adjustedPath: string,
  currentPath: string,
  normalizedPrefix: string,
  isRoot: boolean,
  state: Record<symbol, unknown>,
  childParams?: Record<string, string>,
  childOriginalPath?: string
): void {
  if (!isRoot) {
    (ctx as { path: string }).path = adjustedPath;
    state[ORIGINAL_PATH] = currentPath;
    state[ROUTE_PREFIX] = normalizedPrefix;
  }
  if (childParams !== undefined) {
    (ctx as { params: Record<string, string> }).params = childParams;
  }
  if (childOriginalPath !== undefined) {
    (ctx as { originalPath?: string }).originalPath = childOriginalPath;
  }
}

async function awaitAndReenter(
  pending: PromiseLike<void>,
  ctx: Context,
  adjustedPath: string,
  currentPath: string,
  normalizedPrefix: string,
  isRoot: boolean,
  state: Record<symbol, unknown>,
  childParams?: Record<string, string>,
  childOriginalPath?: string
): Promise<void> {
  await pending;
  reenterMount(ctx, adjustedPath, currentPath, normalizedPrefix, isRoot, state, childParams, childOriginalPath);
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
  if (hasUnsafeDotSeg(currentPath)) return undefined;

  const canonicalPath = currentPath.includes('//')
    ? currentPath.replace(/\/{2,}/g, '/')
    : currentPath;
  return resolveMountPathEquivalence(canonicalPath, normalizedPrefix, true);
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
  const isRoot = normalizedPrefix === '/';
  return (ctx: Context, next): Promise<void> => {
    const currentPath = ctx.path;
    if (
      isRoot &&
      typeof routableOrMatcher !== 'function' &&
      routableOrMatcher?.matchesMountPrefix === undefined &&
      hasUnsafeDotSeg(currentPath)
    ) {
      ctx.status = 400;
      return RESOLVED_PROMISE;
    }
    const carrier = ctx as Context & { _canonicalValuePath?: string; _canonicalForPath?: string };
    const outerValuePath = carrier._canonicalValuePath;
    const outerForPath = carrier._canonicalForPath;
    const hasOuterValue = outerForPath === currentPath && outerValuePath !== undefined;
    const adjustedPath = isRoot
      ? currentPath
      : resolveMountedPath(
          hasOuterValue ? outerValuePath : currentPath,
          normalizedPrefix,
          routableOrMatcher
        );
    if (adjustedPath === undefined) return next();

    const outerCtxOriginalPath = ctx.originalPath;
    const outerParams = ctx.params;
    const outerParamsSnapshot = { ...outerParams };
    const state = ctx.state as Record<symbol, unknown>;
    const outerOriginal = state[ORIGINAL_PATH];
    const outerPrefix = state[ROUTE_PREFIX];
    if (isRoot) {
      if (hasOuterValue && outerValuePath !== currentPath) {
        (ctx as { path: string }).path = outerValuePath;
        carrier._canonicalValuePath = undefined;
        carrier._canonicalForPath = undefined;
      }
    } else {
      if (hasOuterValue) {
        const adjustedValuePath = resolveMountedPath(outerValuePath, normalizedPrefix, routableOrMatcher);
        if (adjustedValuePath !== undefined && adjustedValuePath !== adjustedPath) {
          carrier._canonicalValuePath = adjustedValuePath;
          carrier._canonicalForPath = adjustedPath;
        }
      }
      (ctx as { path: string }).path = adjustedPath;
      state[ORIGINAL_PATH] = hasOuterValue ? outerValuePath : currentPath;
      state[ROUTE_PREFIX] = normalizedPrefix;
    }

    const outcome = { missed: false };
    let childParams: Record<string, string> | undefined;
    let childOriginalPath: string | undefined;
    const fullRestore = (): void => {
      carrier._canonicalValuePath = outerValuePath;
      carrier._canonicalForPath = outerForPath;
      restoreMountedContext(
        ctx,
        currentPath,
        outerCtxOriginalPath,
        outerParamsSnapshot,
        state,
        outerOriginal,
        outerPrefix
      );
    };
    const hitRestore = (): void => {
      carrier._canonicalValuePath = outerValuePath;
      carrier._canonicalForPath = outerForPath;
      restoreMountedHitContext(ctx, currentPath, outerCtxOriginalPath, state, outerOriginal, outerPrefix);
    };

    const restoreNext = (): Promise<void> => {
      outcome.missed = true;
      childParams = ctx.params;
      childOriginalPath = ctx.originalPath;
      fullRestore();
      const nextRes = next() as unknown;
      if (nextRes === RESOLVED_PROMISE || nextRes === undefined) {
        reenterMount(ctx, adjustedPath, currentPath, normalizedPrefix, isRoot, state, childParams, childOriginalPath);
        return RESOLVED_PROMISE;
      }
      return awaitAndReenter(
        nextRes as PromiseLike<void>,
        ctx,
        adjustedPath,
        currentPath,
        normalizedPrefix,
        isRoot,
        state,
        childParams,
        childOriginalPath
      );
    };

    try {
      const res = routerMiddleware(ctx, restoreNext) as unknown;
      if (res === RESOLVED_PROMISE || res === undefined) {
        if (outcome.missed) {
          fullRestore();
        } else {
          hitRestore();
        }
        return RESOLVED_PROMISE;
      }
      return awaitMountedRouter(res as PromiseLike<void>, outcome, fullRestore, hitRestore);
    } catch (err: unknown) {
      fullRestore();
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

export interface MountedRouterEntry {
  readonly prefix: string;
  readonly middleware: Middleware;
  readonly seq: number;
}

export interface RouteSnapshotEntry {
  readonly mountOrdinal: number | undefined;
  readonly mountPrefix: string | undefined;
  readonly autoHead: boolean | undefined;
  readonly handler: unknown;
}

export function snapshotRouterRoutes(
  router: { compileRoutes(): unknown },
  op: string
): Map<string, RouteSnapshotEntry> {
  return new Map(
    assertCompiledRoutes(router.compileRoutes(), op).map((r) => [
      `${r.method} ${r.pattern}`,
      {
        mountOrdinal: r.mountOrdinal,
        mountPrefix: r.mountPrefix,
        autoHead: r.autoHead,
        handler: r.handler,
      },
    ])
  );
}

export function diffRouterRoutes(
  router: { compileRoutes(): unknown },
  before: ReadonlyMap<string, RouteSnapshotEntry>,
  op: string
): { patterns: string[]; ordinals?: number[] } {
  const patterns: string[] = [];
  const ordinalSet = new Set<number>();
  for (const r of assertCompiledRoutes(router.compileRoutes(), op)) {
    const prev = before.get(`${r.method} ${r.pattern}`);
    if (
      prev !== undefined &&
      prev.mountOrdinal === r.mountOrdinal &&
      prev.mountPrefix === r.mountPrefix &&
      prev.autoHead === r.autoHead &&
      prev.handler === r.handler
    ) {
      continue;
    }
    patterns.push(`${r.method} ${r.pattern}`);
    if (r.mountOrdinal !== undefined) ordinalSet.add(r.mountOrdinal);
  }
  return ordinalSet.size > 0 ? { patterns, ordinals: [...ordinalSet] } : { patterns };
}

export function tryDiffRouterRoutes(
  router: { compileRoutes(): unknown },
  before: ReadonlyMap<string, RouteSnapshotEntry>,
  op: string
): { patterns: string[]; ordinals?: number[] } | undefined {
  try {
    return diffRouterRoutes(router, before, op);
  } catch {
    return undefined;
  }
}

export function releaseRoutedRouterClaim(router: Routable, owner: object, prefix: string): void {
  const control = (router as unknown as Record<symbol, unknown>)[ROUTER_SEAL_CONTROL_KEY] as
    | (() => { unclaimMount?: (owner: object, prefix: string) => void })
    | undefined;
  if (typeof control !== 'function') return;
  control.call(router).unclaimMount?.(owner, prefix);
}

export function claimRoutedRouter(
  prefix: string,
  router: Routable,
  operation = 'app.route()',
  owner?: object
): void {
  const control = (router as unknown as Record<symbol, unknown>)[ROUTER_SEAL_CONTROL_KEY] as
    | (() => { claimForMount?: (p: string, op?: string, owner?: object) => void })
    | undefined;
  if (typeof control !== 'function') return;
  control.call(router).claimForMount?.(prefix, operation, owner);
}

export interface MountDeltaCollector {
  patterns: string[];
  ordinals?: number[];
}

export function supportsMountDelta(router: unknown): boolean {
  return (
    router !== null &&
    typeof router === 'object' &&
    typeof (router as { readonly matchingOptions?: unknown }).matchingOptions === 'object'
  );
}

export function mountAsApp(
  router: Routable,
  path: string | readonly string[],
  child: Routable,
  owner: object,
  delta?: MountDeltaCollector
): void {
  const c = (router as unknown as Record<symbol, unknown>)[ROUTER_SEAL_CONTROL_KEY] as
    | (() => { withMountOwner?: <T>(o: object, fn: () => T) => T })
    | undefined;
  const run = () => {
    (
      router as unknown as {
        mount(p: string | readonly string[], r: Routable, d?: MountDeltaCollector): void;
      }
    ).mount(path, child, delta);
  };
  const w = typeof c === 'function' ? c.call(router).withMountOwner : undefined;
  if (typeof w === 'function') w(owner, run);
  else run();
}

export function mountRouterToEntries(
  path: string | readonly string[],
  router: Routable,
  nextSeq?: () => number
): MountedRouterEntry[] {
  if (typeof (router as unknown as { routes?: unknown } | null | undefined)?.routes !== 'function') {
    // ax-allow: web-spec
    throw new TypeError('app.route() requires a router with a routes() method');
  }

  const entries: MountedRouterEntry[] = [];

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
      entries.push(buildMountEntry(normalized, router, nextSeq));
    }
    return entries;
  }

  entries.push(
    buildMountEntry(
      normalizeMountPrefix(
        assertValidPrefix(path, 'Route path prefix must be a string or array of strings')
      ),
      router,
      nextSeq
    )
  );
  return entries;
}

function buildMountEntry(
  normalizedPrefix: string,
  router: Routable,
  nextSeq: (() => number) | undefined
): MountedRouterEntry {
  const rm = router.routes();
  const mw = createPrefixMount(normalizedPrefix, rm, router);
  const middleware = Object.assign(mw, {
    [MIDDLEWARE_META]: {
      name: `router:${normalizedPrefix}`,
      category: 'routing',
    },
  });
  const seq = nextSeq !== undefined ? nextSeq() : 0;
  return { prefix: normalizedPrefix, middleware, seq };
}
