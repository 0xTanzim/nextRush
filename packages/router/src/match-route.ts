import type {
  CompiledMatcher,
  CompiledRouteIR,
  Context,
  HttpMethod,
  Middleware,
  RouteMatch,
} from '@nextrush/types';
import { createParam1, EMPTY_PARAMS } from './constants';
import { SEG_ENDS, SEG_STARTS, type CanonicalPaths } from './canonicalize';
import { hasDotSegment } from './canonicalize';
import { collapseAndStrip, decodeParam, isProvablyLowerAscii, mayHaveDotSegment } from './matching';
import {
  buildDodTable,
  buildParams,
  DOD_FALLBACK,
  probeDodList,
  probeDodSplit,
  type DodDepthBucket,
  type DodRoute,
  type DodRouteTable,
} from './dod-table';
import { matchNodeIndexedPooled, type WalkPool } from './walk-pool';
import {
  methodToId,
  type HandlerEntry,
  type StaticRouteMap,
  type TrieNode,
} from './segment-trie';

function toRouteMatch(
  entry: HandlerEntry,
  params: Record<string, string>,
  routerMiddleware: Middleware[]
): RouteMatch {
  return {
    handler: entry.handler,
    params,
    middleware: routerMiddleware,
    routeId: entry.routeId,
    routePattern: entry.routePattern,
  };
}

function resolveFromPoolInto(
  root: TrieNode,
  walkPath: string,
  method: HttpMethod,
  decode: boolean,
  foldSegments: boolean,
  walkPool: WalkPool | undefined,
  ctx: Context,
  segCount = -1,
  strict = false
): HandlerEntry | null {
  const bindNames = walkPool ? walkPool.bindNames : [];
  const bindValues = walkPool ? walkPool.bindValues : [];
  if (walkPool) {
    bindNames.length = 0;
    bindValues.length = 0;
  }
  const entry = matchNodeIndexedPooled(
    root,
    walkPath,
    1,
    bindNames,
    bindValues,
    method,
    decode,
    foldSegments,
    walkPool,
    segCount,
    strict
  );
  if (entry === null) return null;
  ctx.params = buildParams(bindNames, undefined, bindValues);
  return entry;
}

function resolveFromPool(
  root: TrieNode,
  walkPath: string,
  method: HttpMethod,
  decode: boolean,
  foldSegments: boolean,
  walkPool: WalkPool | undefined,
  segCount = -1,
  strict = false
): { entry: HandlerEntry; params: Record<string, string> } | null {
  const bindNames = walkPool ? walkPool.bindNames : [];
  const bindValues = walkPool ? walkPool.bindValues : [];
  if (walkPool) {
    bindNames.length = 0;
    bindValues.length = 0;
  }
  const entry = matchNodeIndexedPooled(
    root,
    walkPath,
    1,
    bindNames,
    bindValues,
    method,
    decode,
    foldSegments,
    walkPool,
    segCount,
    strict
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
    if (mayHaveDotSegment(path) && hasDotSegment(path)) return null;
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
      !strict && lookupPath.length > 1 && lookupPath.endsWith('/')
        ? lookupPath.slice(0, -1)
        : lookupPath;
    const staticEntry = methodMap.get(staticKey);
    if (staticEntry) {
      return toRouteMatch(staticEntry, EMPTY_PARAMS, routerMiddleware);
    }
  }

  if (!hasParamRoutes) return null;

  const resolved = resolveFromPool(root, walkPath, method, decode, foldSegments, walkPool, -1, strict);
  if (!resolved) return null;

  return toRouteMatch(resolved.entry, resolved.params, routerMiddleware);
}

function probeDodBucket(
  dod: DodRouteTable,
  bucket: DodDepthBucket,
  segCount: number,
  lookupPath: string,
  valuePath: string,
  decodeVals: boolean,
  ctx: Context
): HandlerEntry | undefined {
  const tainted = dod[1];
  let firstSeg: string | undefined;
  let hit: HandlerEntry | undefined;
  if (segCount > 0) {
    const s0 = SEG_STARTS[0] ?? 0;
    const e0 = SEG_ENDS[0] ?? 0;
    const small = bucket[2];
    if (small !== undefined) {
      const segLen = e0 - s0;
      for (let i = 0; i < small.length; i += 2) {
        const key = small[i] as string;
        if (segLen === key.length && lookupPath.startsWith(key, s0)) {
          if (tainted?.has(key)) {
            hit = DOD_FALLBACK;
          } else {
            const split = bucket[3]?.get(key);
            hit =
              split !== undefined
                ? probeDodSplit(split, 1, lookupPath, valuePath, ctx, decodeVals)
                : probeDodList(small[i + 1] as readonly DodRoute[], 1, lookupPath, valuePath, ctx, decodeVals);
          }
          break;
        }
      }
    } else if (bucket[0] !== undefined) {
      firstSeg = lookupPath.slice(s0, e0);
      if (tainted?.has(firstSeg)) {
        hit = DOD_FALLBACK;
      } else {
        const split = bucket[3]?.get(firstSeg);
        hit =
          split !== undefined
            ? probeDodSplit(split, 1, lookupPath, valuePath, ctx, decodeVals)
            : probeDodList(bucket[0].get(firstSeg), 1, lookupPath, valuePath, ctx, decodeVals);
      }
    }
  }
  if (hit === undefined && bucket[1] !== undefined) {
    if (dod[2]) return DOD_FALLBACK;
    if (tainted !== undefined && segCount > 0) {
      firstSeg ??= lookupPath.slice(SEG_STARTS[0] ?? 0, SEG_ENDS[0] ?? 0);
      if (tainted.has(firstSeg)) return DOD_FALLBACK;
    }
    hit = probeDodList(bucket[1], 0, lookupPath, valuePath, ctx, decodeVals);
  }
  if (hit !== undefined) return hit;
  return dod[0] ? DOD_FALLBACK : undefined;
}

export function probeDodDispatch(
  state: MatchState,
  method: HttpMethod,
  lookupPath: string,
  valuePath: string,
  segCount: number,
  flags: number,
  ctx: Context
): HandlerEntry | undefined {
  const dod = (state.dodTable ??= buildDodTable(state.root));
  const mId = methodToId(method);
  const decodeVals = state.decode && (flags & 2) !== 0;
  const prefixWildcardMap = mId >= 0 ? dod[4]?.[mId] : undefined;
  if (prefixWildcardMap !== undefined && lookupPath.length > 1 && lookupPath.length === valuePath.length) {
    const slash = lookupPath.indexOf('/', 1);
    if (slash !== -1 && slash + 1 < lookupPath.length) {
      const firstSeg = lookupPath.slice(1, slash);
      const wcEntry = prefixWildcardMap.get(firstSeg);
      if (wcEntry !== undefined) {
        const rest = valuePath.slice(slash + 1);
        ctx.params = createParam1('*', decodeVals ? decodeParam(rest, true) : rest);
        return wcEntry;
      }
    }
  }
  if (segCount < 0) return DOD_FALLBACK;
  const bucket = mId >= 0 ? dod[3][mId]?.[segCount] : undefined;
  if (bucket === undefined) return dod[0] ? DOD_FALLBACK : undefined;
  const hit = probeDodBucket(
    dod,
    bucket,
    segCount,
    lookupPath,
    valuePath,
    decodeVals,
    ctx
  );
  if (
    hit !== undefined &&
    hit !== DOD_FALLBACK &&
    state.strict &&
    hit.isWildcard !== true &&
    (lookupPath.length > 1 && lookupPath.endsWith('/')) !==
      (hit.routePattern.length > 1 && hit.routePattern.endsWith('/'))
  ) {
    return DOD_FALLBACK;
  }
  return hit;
}

export function lookupStaticEntry(
  state: MatchState,
  method: HttpMethod,
  key: string
): HandlerEntry | undefined {
  return (
    method === 'GET' ? state.staticGet : method === 'POST' ? state.staticPost : state.staticRoutes.get(method)
  )?.get(key);
}

export function matchDynamicEntry(
  state: MatchState,
  method: HttpMethod,
  lookupPath: string,
  valuePath: string,
  segCount: number,
  flags: number,
  ctx: Context
): HandlerEntry | null {
  const hit = probeDodDispatch(state, method, lookupPath, valuePath, segCount, flags, ctx);
  if (hit === undefined) return null;
  if (hit !== DOD_FALLBACK) return hit;
  return resolveFromPoolInto(
    state.root,
    valuePath,
    method,
    state.decode && (flags & 2) !== 0,
    (flags & 1) !== 0,
    state.walkPool,
    ctx,
    segCount,
    state.strict
  );
}

export interface RouterCompiledSlot {
  readonly route: CompiledRouteIR;
  exec?: (ctx: Context) => Promise<void>;
}

export interface CompiledRoutesCache {
  readonly version: number;
  readonly matcher: CompiledMatcher;
  readonly slotsById: readonly (RouterCompiledSlot | undefined)[];
  readonly overflowByKey?: ReadonlyMap<string, RouterCompiledSlot>;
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
  version: number;
  compiledRoutesCache?: CompiledRoutesCache;
}
