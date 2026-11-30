/**
 * @nextrush/router - Route Matching & Lazy Prefix-Partitioned DOD Dispatch
 *
 * @packageDocumentation
 * @internal
 */

import type { Context, HttpMethod, Middleware, RouteMatch } from '@nextrush/types';
import { createEmptyParamRecord, createParam1, EMPTY_PARAMS } from './constants';
import { SEG_ENDS, SEG_STARTS, type CanonicalPaths } from './canonicalize';
import { collapseAndStrip, isProvablyLowerAscii, matchNodeIndexed } from './matching';
import type { WalkPool } from './walk-pool';
import {
  invokeRouteEntry,
  type HandlerEntry,
  type StaticRouteMap,
  type TrieNode,
} from './segment-trie';

const DOD_BUCKET_CAP = 32;
const DOD_FALLBACK = {} as HandlerEntry;

type DodRoute = readonly [
  segs: readonly (string | null)[],
  pNames: readonly string[],
  pPos: readonly number[],
  entry: HandlerEntry,
];
type DodDepthBucket = [byFirst?: Map<string, DodRoute[]>, paramFirst?: DodRoute[]];
type DodRouteTable = [
  hasWildcard: boolean,
  byMethod: Map<HttpMethod, (DodDepthBucket | undefined)[]>,
];

function cmpDod(a: DodRoute, b: DodRoute): number {
  const sa = a[0];
  const sb = b[0];
  for (let i = 0; i < sa.length; i++) {
    const ka = sa[i] === null ? 1 : 0;
    const kb = sb[i] === null ? 1 : 0;
    if (ka !== kb) return ka - kb;
  }
  return 0;
}

function collectTrieDod(
  node: TrieNode,
  curSegs: (string | null)[],
  curNames: string[],
  curPos: number[],
  byMethod: Map<HttpMethod, (DodDepthBucket | undefined)[]>
): boolean {
  if (node.wildcardChild !== undefined) return true;

  const depth = curSegs.length;
  if (depth > 0 && curNames.length > 0 && node.handlers.size > 0) {
    const segs = curSegs.slice();
    const pNames = curNames.slice();
    const pPos = curPos.slice();
    const firstSeg = segs[0];
    for (const [method, entry] of node.handlers) {
      let depths = byMethod.get(method);
      if (depths === undefined) byMethod.set(method, (depths = []));
      const bucket = (depths[depth] ??= []);
      const route: DodRoute = [segs, pNames, pPos, entry];
      if (firstSeg === null || firstSeg === undefined) (bucket[1] ??= []).push(route);
      else {
        const m = (bucket[0] ??= new Map<string, DodRoute[]>());
        const list = m.get(firstSeg);
        if (list === undefined) m.set(firstSeg, [route]);
        else list.push(route);
      }
    }
  }

  if (node.children.size > 0) {
    const visited = new Set<TrieNode>();
    for (const [, child] of node.children) {
      if (visited.has(child)) continue;
      visited.add(child);
      curSegs.push(child.segment);
      if (collectTrieDod(child, curSegs, curNames, curPos, byMethod)) return true;
      curSegs.pop();
    }
  }

  if (node.paramChild !== undefined) {
    curPos.push(depth);
    curNames.push(node.paramChild.paramName ?? '');
    curSegs.push(null);
    if (collectTrieDod(node.paramChild, curSegs, curNames, curPos, byMethod)) return true;
    curSegs.pop();
    curNames.pop();
    curPos.pop();
  }
  return false;
}

function buildDodTable(root: TrieNode): DodRouteTable {
  const byMethod = new Map<HttpMethod, (DodDepthBucket | undefined)[]>();
  const hasWildcard = collectTrieDod(root, [], [], [], byMethod);
  if (!hasWildcard) {
    for (const [, depths] of byMethod) {
      for (const b of depths) {
        if (b === undefined) continue;
        if (b[1] && b[1].length > 1) b[1].sort(cmpDod);
        if (b[0]) for (const [, list] of b[0]) if (list.length > 1) list.sort(cmpDod);
      }
    }
  }
  return [hasWildcard, byMethod];
}

function buildParams(
  names: readonly string[],
  pos: readonly number[] | undefined,
  values: readonly string[] | string
): Record<string, string> {
  const count = names.length;
  if (count === 0) return EMPTY_PARAMS;
  if (count === 1) {
    const v0 = pos !== undefined ? (values as string).slice(SEG_STARTS[pos[0]!], SEG_ENDS[pos[0]!]) : (values as readonly string[])[0]!;
    return createParam1(names[0]!, v0);
  }
  const params = createEmptyParamRecord();
  for (let i = 0; i < count; i++) {
    const k = names[i];
    const v = pos !== undefined
      ? (values as string).slice(SEG_STARTS[pos[i]!], SEG_ENDS[pos[i]!])
      : (values as readonly string[])[i];
    if (k !== undefined && v !== undefined) params[k] = v;
  }
  return params;
}

function probeDodList(
  list: readonly DodRoute[] | undefined,
  startIdx: number,
  lookupPath: string,
  valuePath: string,
  ctx: Context
): HandlerEntry | undefined {
  if (list === undefined) return undefined;
  if (list.length > DOD_BUCKET_CAP) return DOD_FALLBACK;
  for (const r of list) {
    const segs = r[0];
    let ok = true;
    for (let idx = startIdx; idx < segs.length; idx++) {
      const exp = segs[idx];
      if (exp !== null && exp !== undefined) {
        const start = SEG_STARTS[idx] ?? 0;
        const end = SEG_ENDS[idx] ?? 0;
        if (end - start !== exp.length || !lookupPath.startsWith(exp, start)) {
          ok = false;
          break;
        }
      }
    }
    if (ok) {
      ctx.params = buildParams(r[1], r[2], valuePath);
      return r[3];
    }
  }
  return undefined;
}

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

  if (segCount >= 0) {
    const dod = (state.dodTable ??= buildDodTable(state.root));
    if (!dod[0]) {
      const bucket = dod[1].get(method)?.[segCount];
      if (bucket === undefined) return null;
      const firstHit =
        bucket[0] && segCount > 0
          ? probeDodList(
              bucket[0].get(lookupPath.slice(SEG_STARTS[0], SEG_ENDS[0])),
              1,
              lookupPath,
              valuePath,
              ctx
            )
          : undefined;
      const hit = firstHit ?? probeDodList(bucket[1], 0, lookupPath, valuePath, ctx);
      if (hit === undefined) return null;
      if (hit !== DOD_FALLBACK) return invokeRouteEntry(ctx, hit, hasOuterNext);
    }
  }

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
}
