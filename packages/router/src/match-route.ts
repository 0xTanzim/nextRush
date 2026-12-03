/**
 * @nextrush/router - Route Matching & Lazy Prefix-Partitioned DOD Dispatch
 *
 * @packageDocumentation
 * @internal
 */

import type { Context, HttpMethod, Middleware, RouteMatch } from '@nextrush/types';
import { EMPTY_PARAMS } from './constants';
import { SEG_ENDS, SEG_STARTS, type CanonicalPaths } from './canonicalize';
import { collapseAndStrip, isProvablyLowerAscii, matchNodeIndexed } from './matching';
import {
  buildDodTable,
  buildParams,
  DOD_FALLBACK,
  probeDodList,
  type DodRouteTable,
} from './dod-table';
import type { WalkPool } from './walk-pool';
import {
  invokeRouteEntry,
  type HandlerEntry,
  type StaticRouteMap,
  type TrieNode,
} from './segment-trie';

function resolveFromPool(
  root: TrieNode,
  walkPath: string,
  method: HttpMethod,
  decode: boolean,
  foldSegments: boolean,
  walkPool: WalkPool | undefined
): { entry: HandlerEntry; params: Record<string, string> } | null {
  const bindNames = walkPool ? walkPool.bindNames : [];
  const bindValues = walkPool ? walkPool.bindValues : [];
  if (walkPool) {
    bindNames.length = 0;
    bindValues.length = 0;
  }
  const entry = matchNodeIndexed(
    root,
    walkPath,
    1,
    bindNames,
    bindValues,
    method,
    decode,
    foldSegments,
    walkPool
  );
  return entry ? { entry, params: buildParams(bindNames, undefined, bindValues) } : null;
}

export function matchRoute(
  method: HttpMethod,
  rawPath: string,
  root: TrieNode,
  staticRoutes: StaticRouteMap,
  hasParamRoutes: boolean,
  caseSensitive: boolean,
  strict: boolean,
  decode: boolean,
  routerMiddleware: Middleware[],
  canonical?: CanonicalPaths,
  walkPool?: WalkPool
): RouteMatch | null {
  let lookupPath: string;
  let walkPath: string;
  let foldSegments: boolean;

  if (canonical) {
    lookupPath = canonical.path;
    walkPath = canonical.valuePath;
    foldSegments = canonical.valuePath !== canonical.path;
  } else {
    let path = rawPath;
    const queryIdx = path.indexOf('?');
    if (queryIdx !== -1) path = path.slice(0, queryIdx);
    const caseStable = caseSensitive || isProvablyLowerAscii(path);
    walkPath = collapseAndStrip(path, strict);
    if (caseStable) {
      lookupPath = walkPath;
      foldSegments = false;
    } else {
      lookupPath = collapseAndStrip(path.toLowerCase(), strict);
      foldSegments = true;
    }
  }

  const methodMap = staticRoutes.get(method);
  if (methodMap) {
    const staticKey =
      lookupPath.length > 1 && lookupPath.endsWith('/') ? lookupPath.slice(0, -1) : lookupPath;
    const staticEntry = methodMap.get(staticKey);
    if (staticEntry) {
      return {
        handler: staticEntry.handler,
        params: EMPTY_PARAMS,
        middleware: routerMiddleware,
        executor: staticEntry.executor,
      };
    }
  }

  if (!hasParamRoutes) return null;

  const resolved = resolveFromPool(root, walkPath, method, decode, foldSegments, walkPool);
  if (!resolved) return null;

  return {
    handler: resolved.entry.handler,
    params: resolved.params,
    middleware: routerMiddleware,
    executor: resolved.entry.executor,
  };
}

function probeDodDispatch(
  state: MatchState,
  method: HttpMethod,
  lookupPath: string,
  valuePath: string,
  segCount: number,
  hasPercent: boolean,
  ctx: Context
): HandlerEntry | undefined {
  if (segCount < 0) return DOD_FALLBACK;
  const dod = (state.dodTable ??= buildDodTable(state.root));
  const hasWildcard = dod[0];
  const bucket = dod[3].get(method)?.[segCount];
  if (bucket === undefined) return hasWildcard ? DOD_FALLBACK : undefined;

  const decodeVals = state.decode && hasPercent;
  const tainted = dod[1];
  let firstSeg: string | undefined;
  let hit: HandlerEntry | undefined;
  if (segCount > 0) {
    const s0 = SEG_STARTS[0] ?? 0;
    const e0 = SEG_ENDS[0] ?? 0;
    const single = bucket[2];
    if (single !== undefined) {
      const onlyKey = single[0];
      if (e0 - s0 === onlyKey.length && lookupPath.startsWith(onlyKey, s0)) {
        hit =
          tainted?.has(onlyKey)
            ? DOD_FALLBACK
            : probeDodList(single[1], 1, lookupPath, valuePath, ctx, decodeVals);
      }
    } else if (bucket[0] !== undefined) {
      firstSeg = lookupPath.slice(s0, e0);
      hit =
        tainted?.has(firstSeg)
          ? DOD_FALLBACK
          : probeDodList(bucket[0].get(firstSeg), 1, lookupPath, valuePath, ctx, decodeVals);
    }
  }
  if (hit === undefined && bucket[1] !== undefined) {
    if (dod[2]) return DOD_FALLBACK;
    if (tainted !== undefined && segCount > 0) {
      firstSeg ??= lookupPath.slice(SEG_STARTS[0], SEG_ENDS[0]);
      if (tainted.has(firstSeg)) return DOD_FALLBACK;
    }
    hit = probeDodList(bucket[1], 0, lookupPath, valuePath, ctx, decodeVals);
  }
  if (hit !== undefined) return hit;
  return hasWildcard ? DOD_FALLBACK : undefined;
}

function dispatchTrieFallback(
  state: MatchState,
  method: HttpMethod,
  valuePath: string,
  foldSegments: boolean,
  hasPercent: boolean,
  hasOuterNext: boolean,
  ctx: Context
): Promise<void> | null {
  const resolved = resolveFromPool(
    state.root,
    valuePath,
    method,
    state.decode && hasPercent,
    foldSegments,
    state.walkPool
  );
  if (!resolved) return null;

  ctx.params = resolved.params;
  return invokeRouteEntry(ctx, resolved.entry, hasOuterNext);
}

export function dispatchParamRoute(
  state: MatchState,
  method: HttpMethod,
  lookupPath: string,
  valuePath: string,
  segCount: number,
  foldSegments: boolean,
  hasPercent: boolean,
  hasOuterNext: boolean,
  ctx: Context
): Promise<void> | null {
  if (!state.hasParamRoutes) return null;

  const hit = probeDodDispatch(state, method, lookupPath, valuePath, segCount, hasPercent, ctx);
  if (hit === undefined) return null;
  if (hit !== DOD_FALLBACK) return invokeRouteEntry(ctx, hit, hasOuterNext);

  return dispatchTrieFallback(state, method, valuePath, foldSegments, hasPercent, hasOuterNext, ctx);
}

export function resolveMatch(
  state: MatchState,
  hasParamRoutes: boolean,
  method: HttpMethod,
  path: string,
  canonical?: CanonicalPaths
): RouteMatch | null {
  return matchRoute(
    method,
    path,
    state.root,
    state.staticRoutes,
    hasParamRoutes,
    state.caseSensitive,
    state.strict,
    state.decode,
    state.routerMiddleware,
    canonical,
    state.walkPool
  );
}

export interface MatchState {
  readonly root: TrieNode;
  readonly staticRoutes: StaticRouteMap;
  readonly staticGet?: Map<string, HandlerEntry>;
  readonly staticPost?: Map<string, HandlerEntry>;
  hasParamRoutes: boolean;
  readonly caseSensitive: boolean;
  readonly strict: boolean;
  readonly decode: boolean;
  readonly routerMiddleware: Middleware[];
  walkPool?: WalkPool;
  dodTable?: DodRouteTable;
  hasUnsafeStaticKey?: boolean;
}
