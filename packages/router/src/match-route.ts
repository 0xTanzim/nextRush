import {
  SKIP_ON_BODYLESS,
  StageKind,
  isBodylessMethod,
  type CompiledMatcher,
  type CompiledRouteIR,
  type Context,
  type HttpMethod,
  type Middleware,
  type RouteMatch,
  type StageIR,
} from '@nextrush/types';
import { classifyStageKind, compileStageExecutor } from '@nextrush/types/executor';
import { EMPTY_PARAMS } from './constants';
import { SEG_ENDS, SEG_STARTS, type CanonicalPaths } from './canonicalize';
import { hasDotSegment } from './canonicalize';
import { collapseAndStrip, isProvablyLowerAscii, matchNodeIndexed, mayHaveDotSegment } from './matching';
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
import type { WalkPool } from './walk-pool';
import {
  methodToId,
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
  const entry = matchNodeIndexed(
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
  walkPool?: WalkPool,
  stateForExecutor?: MatchState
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
      return {
        handler: staticEntry.handler,
        params: EMPTY_PARAMS,
        middleware: routerMiddleware,
        executor:
          stateForExecutor !== undefined
            ? getOrCompileMatchExecutor(stateForExecutor, staticEntry, method)
            : undefined,
        routeId: staticEntry.routeId,
        routePattern: staticEntry.routePattern,
      };
    }
  }

  if (!hasParamRoutes) return null;

  const resolved = resolveFromPool(root, walkPath, method, decode, foldSegments, walkPool, -1, strict);
  if (!resolved) return null;

  return {
    handler: resolved.entry.handler,
    params: resolved.params,
    middleware: routerMiddleware,
    executor:
      stateForExecutor !== undefined
        ? getOrCompileMatchExecutor(stateForExecutor, resolved.entry, method)
        : undefined,
    routeId: resolved.entry.routeId,
    routePattern: resolved.entry.routePattern,
  };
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
  if (segCount < 0) return DOD_FALLBACK;
  const dod = (state.dodTable ??= buildDodTable(state.root));
  const mId = methodToId(method);
  const bucket = mId >= 0 ? dod[3][mId]?.[segCount] : undefined;
  if (bucket === undefined) return dod[0] ? DOD_FALLBACK : undefined;
  const hit = probeDodBucket(
    dod,
    bucket,
    segCount,
    lookupPath,
    valuePath,
    state.decode && (flags & 2) !== 0,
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
  const resolved = resolveFromPool(
    state.root,
    valuePath,
    method,
    state.decode && (flags & 2) !== 0,
    (flags & 1) !== 0,
    state.walkPool,
    segCount,
    state.strict
  );
  if (!resolved) return null;
  ctx.params = resolved.params;
  return resolved.entry;
}

export interface CompiledSlot {
  readonly route: CompiledRouteIR;
  readonly exec: (ctx: Context) => Promise<void>;
}

export interface CompiledRoutesCache {
  readonly version: number;
  readonly matcher: CompiledMatcher;
  readonly slotsById: readonly (CompiledSlot | undefined)[];
  readonly overflowByKey?: ReadonlyMap<string, CompiledSlot>;
}

export function toStageIR(fn: Middleware): StageIR {
  const stage: StageIR = { kind: classifyStageKind(fn), name: fn.name || 'middleware', fn };
  if ((fn as unknown as Record<symbol, unknown>)[SKIP_ON_BODYLESS] === true) {
    return { ...stage, skipOnBodyless: true };
  }
  return stage;
}

function getOrCompileMatchExecutor(
  state: MatchState,
  entry: HandlerEntry,
  method: HttpMethod
): (ctx: Context) => Promise<void> {
  const cacheEntry = entry.autoHeadSource ?? entry;
  const cache = (state.matchExecutorCache ??= new WeakMap());
  const hit = cache.get(cacheEntry);
  if (hit !== undefined && hit.version === state.version) return hit.exec;
  const stages: StageIR[] = [];
  for (const fn of state.routerMiddleware) stages.push(toStageIR(fn));
  for (const fn of entry.middleware) stages.push(toStageIR(fn));
  stages.push({ kind: StageKind.HANDLER, name: entry.handler.name || 'handler', fn: entry.handler });
  const exec = compileStageExecutor(stages, {
    warnDoubleResponse: false,
    isBodyless: isBodylessMethod(method),
    mountPrefix: entry.mountPrefix,
  });
  cache.set(cacheEntry, { version: state.version, exec });
  return exec;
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
    state.walkPool,
    state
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
  matchExecutorCache?: WeakMap<HandlerEntry, { readonly version: number; readonly exec: (ctx: Context) => Promise<void> }>;
}
