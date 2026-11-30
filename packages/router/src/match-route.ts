/**
 * @nextrush/router - Top-Level Route Match Orchestration
 *
 * `matchRoute` was originally part of `matching.ts` (the lookup-primitives
 * module: `decodeParam`/`extractSegment`/`findNode`/`findAllowedMethods`/
 * `matchNodeIndexed`), but `matching.ts` was approaching the 300-line ceiling
 * itself once `matchRoute` moved in — this file separates the top-level
 * "match a request" orchestration (query-strip, normalize, static fast-path,
 * tree-walk delegation, param post-processing) from the lower-level lookup
 * primitives it calls into.
 *
 * @packageDocumentation
 * @internal
 */

import type { Context, HttpMethod, Middleware, RouteMatch } from '@nextrush/types';
import { EMPTY_PARAMS, NULL_PROTO } from './constants';
import type { CanonicalPaths } from './canonicalize';
import {
  decodeParam,
  foldSegment,
  matchNodeIndexed,
  collapseAndStrip,
  isProvablyLowerAscii,
} from './matching';
import type { WalkPool } from './walk-pool';
import { NOOP_NEXT, type HandlerEntry, type StaticRouteMap, type TrieNode } from './segment-trie';

function fallbackResolveEntry(
  root: TrieNode,
  walkPath: string,
  method: HttpMethod,
  decode: boolean,
  foldSegments: boolean,
  walkPool: WalkPool | undefined,
  targetCtx: Context | undefined
): { readonly entry: HandlerEntry; readonly params: Record<string, string> } | HandlerEntry | null {
  const bindNames: string[] = walkPool ? walkPool.bindNames : [];
  const bindValues: string[] = walkPool ? walkPool.bindValues : [];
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
  if (!entry) return null;

  const count = bindNames.length;
  let params: Record<string, string>;
  if (count === 0) {
    params = EMPTY_PARAMS;
  } else {
    params = Object.create(NULL_PROTO) as Record<string, string>;
    for (let i = 0; i < count; i++) {
      const name = bindNames[i];
      const value = bindValues[i];
      if (name !== undefined && value !== undefined) params[name] = value;
    }
  }
  if (targetCtx !== undefined) {
    targetCtx.params = params;
    return entry;
  }
  return { entry, params };
}

function matchChildSeg(child: TrieNode, walkPath: string, pos: number, pathLen: number): boolean {
  const k = child.segment;
  const end = pos + k.length;
  return (
    end <= pathLen &&
    walkPath.startsWith(k, pos) &&
    (end === pathLen || walkPath.charCodeAt(end) === 0x2f)
  );
}

function matchFastStaticChild(
  node: TrieNode,
  walkPath: string,
  pos: number,
  pathLen: number
): TrieNode | undefined {
  const onlyChild = node.onlyChild;
  if (onlyChild !== undefined) {
    return matchChildSeg(onlyChild, walkPath, pos, pathLen) ? onlyChild : undefined;
  }

  const smallNodes = node.smallNodes;
  if (smallNodes !== undefined) {
    for (const candidate of smallNodes) {
      if (matchChildSeg(candidate, walkPath, pos, pathLen)) {
        return candidate;
      }
    }
    return undefined;
  }

  const buckets = node.charBuckets;
  if (buckets !== undefined) {
    const bucket = buckets.get(walkPath.charCodeAt(pos));
    if (bucket === undefined) return undefined;
    if (!Array.isArray(bucket)) {
      return matchChildSeg(bucket, walkPath, pos, pathLen) ? bucket : undefined;
    }
    for (const candidate of bucket) {
      if (matchChildSeg(candidate, walkPath, pos, pathLen)) {
        return candidate;
      }
    }
  }
  return undefined;
}

/**
 * Deterministic stack-register segment walk (0 WalkFrame writes, 0 Old-Space
 * write barriers, 0 bindNames/bindValues array pushes, zero-slice static prefix
 * matching for single, small-fanout, and char-bucketed TrieNodes). Falls back to
 * `fallbackResolveEntry` only on wildcard nodes, manual unindexed test mocks, or
 * ambiguous static+param backtracking candidates.
 *
 * When `targetCtx` is passed (hot dispatch path), binds `targetCtx.params` and
 * returns `HandlerEntry` directly with ZERO `ParamResolveResult` / `RouteMatch` heap allocation!
 */
function walkAndResolveEntry(
  root: TrieNode,
  walkPath: string,
  method: HttpMethod,
  decode: boolean,
  foldSegments: boolean,
  walkPool: WalkPool | undefined,
  targetCtx: Context | undefined
): { readonly entry: HandlerEntry; readonly params: Record<string, string> } | HandlerEntry | null {
  const pathLen = walkPath.length;
  let node = root;
  let pos = 1;
  let pCount = 0;
  let pN0 = '';
  let pV0 = '';
  let pN1 = '';
  let pV1 = '';
  let extraNames: string[] | undefined;
  let extraVals: string[] | undefined;
  let useFallback = false;

  while (pos < pathLen) {
    if (walkPath.charCodeAt(pos) === 0x2f) {
      break;
    }

    const wildcardChild = node.wildcardChild;
    if (wildcardChild !== undefined) {
      useFallback = true;
      break;
    }

    const hasStatic = node.children.size > 0;
    const paramChild = node.paramChild;

    if (!foldSegments && hasStatic) {
      if (
        node.onlyChild !== undefined ||
        node.smallNodes !== undefined ||
        node.charBuckets !== undefined
      ) {
        const staticChild = matchFastStaticChild(node, walkPath, pos, pathLen);
        if (staticChild !== undefined) {
          if (paramChild !== undefined) {
            useFallback = true;
            break;
          }
          node = staticChild;
          pos += staticChild.segment.length + 1;
          continue;
        }
        if (paramChild === undefined) {
          return null;
        }
        // No static child matched at `pos`, so advance directly into `paramChild` without backtracking.
      } else if (paramChild !== undefined) {
        useFallback = true;
        break;
      }
    } else if (hasStatic && paramChild !== undefined) {
      useFallback = true;
      break;
    }

    const slashPos = walkPath.indexOf('/', pos);
    const nextPos = slashPos === -1 ? pathLen : slashPos + 1;
    const seg = slashPos === -1 ? walkPath.slice(pos) : walkPath.slice(pos, slashPos);

    if (paramChild === undefined) {
      if (!hasStatic) return null;
      const key = foldSegments ? foldSegment(seg, true) : seg;
      const child = node.children.get(key);
      if (child === undefined) return null;
      node = child;
      pos = nextPos;
      continue;
    }

    const paramName = paramChild.paramName;
    if (paramName === undefined) return null;
    const val = decode && seg.includes('%') ? decodeParam(seg, true) : seg;

    if (pCount === 0) {
      pN0 = paramName;
      pV0 = val;
    } else if (pCount === 1) {
      pN1 = paramName;
      pV1 = val;
    } else {
      if (extraNames === undefined || extraVals === undefined) {
        extraNames = [pN0, pN1];
        extraVals = [pV0, pV1];
      }
      extraNames.push(paramName);
      extraVals.push(val);
    }
    pCount++;
    node = paramChild;
    pos = nextPos;
  }

  if (useFallback) {
    return fallbackResolveEntry(
      root,
      walkPath,
      method,
      decode,
      foldSegments,
      walkPool,
      targetCtx
    );
  }

  const entry = getNodeEntry(node, method);
  if (!entry) return null;

  let params: Record<string, string>;
  if (pCount === 1) {
    params = Object.create(NULL_PROTO) as Record<string, string>;
    params[pN0] = pV0;
  } else {
    params = buildParams(pCount, pN0, pV0, pN1, pV1, extraNames, extraVals);
  }
  if (targetCtx !== undefined) {
    targetCtx.params = params;
    return entry;
  }
  return { entry, params };
}

function getNodeEntry(node: TrieNode, method: HttpMethod): HandlerEntry | undefined {
  if (method === 'GET') return node.getEntry ?? node.handlers.get('GET');
  if (method === 'POST') return node.postEntry ?? node.handlers.get('POST');
  return node.handlers.get(method);
}

function buildParams(
  count: number,
  n0: string,
  v0: string,
  n1: string,
  v1: string,
  extraNames: string[] | undefined,
  extraVals: string[] | undefined
): Record<string, string> {
  if (count === 0) return EMPTY_PARAMS;
  const params = Object.create(NULL_PROTO) as Record<string, string>;
  if (count === 2) {
    params[n0] = v0;
    params[n1] = v1;
    return params;
  }
  if (extraNames !== undefined && extraVals !== undefined) {
    for (let i = 0; i < extraNames.length; i++) {
      const k = extraNames[i];
      const v = extraVals[i];
      if (k !== undefined && v !== undefined) params[k] = v;
    }
  }
  return params;
}

/**
 * Match a route and return the full {@link RouteMatch} in a SINGLE allocation
 * (design.md D1 / HP-10).
 *
 * `matchRoute` builds the final `RouteMatch` — including `middleware:
 * routerMiddleware` — directly at each return site, so `Router.match()` gets
 * one object per matched request instead of a bare result later re-wrapped by
 * `resolveMatch`. `routerMiddleware` is threaded in as a parameter (its
 * contents are never read here — only attached by reference), preserving the
 * "no implicit `Router` state" property of the earlier extraction while
 * removing the duplicate wrapper object.
 *
 * Every other piece of `Router` state it reads (`root`, `staticRoutes`,
 * `hasParamRoutes`, the option flags) is read-only here (no mutation, unlike
 * `addRoute` in `registration.ts`), so it is threaded as plain parameters.
 */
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
  /**
   * The request's already-canonicalized path pair, when the caller ran
   * `canonicalizePath()` on this exact input first (the router's own dispatch
   * path is the only caller that does). Supplying it removes the fold/collapse
   * re-derivation below AND carries the case-preserved value path, so the
   * matcher never has to reconstruct one. Omitted — as `Router.match()` omits it
   * — this function normalizes `rawPath` itself, exactly as it always has.
   */
  canonical?: CanonicalPaths,
  /**
   * When supplied, the param walk reuses this router instance's pooled
   * `WalkFrame[]`/binding-array scratch space instead of allocating fresh
   * arrays on this call (F-02, `reduce-router-match-allocations`). Omitted,
   * `matchRoute` behaves exactly as before.
   */
  walkPool?: WalkPool
): RouteMatch | null {
  // Two strings describe one request: the folded one every matching decision
  // uses, and the case-preserved one values come from. `foldSegments` is true
  // only when a fold actually changed something, so an all-lowercase path (the
  // common case) skips folding entirely and walks its one and only path.
  let lookupPath: string;
  let walkPath: string;
  let foldSegments: boolean;

  if (canonical) {
    lookupPath = canonical.path;
    walkPath = canonical.valuePath;
    foldSegments = canonical.valuePath !== canonical.path;
  } else {
    let path = rawPath;
    // Query string must not affect path matching (RFC 3986 §3.4). Strip it here,
    // before normalization, so both the lookup path and extracted param values
    // exclude it. This strip is caller-specific: `findAllowedMethods` receives an
    // already query-free `ctx.path`, so the shared `normalizePathForMatch` does
    // not strip — only `matchRoute` does.
    const queryIdx = path.indexOf('?');
    if (queryIdx !== -1) path = path.slice(0, queryIdx);

    // Decide case-stability ONCE. When the path is provably case-stable
    // (case-sensitive router, or an all-lowercase-ASCII path), folding is a no-op
    // and the value path is the lookup path — one string, no extra allocation.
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

  // FAST PATH: O(1) static route lookup (no tree traversal). Method-nested map
  // (HP-9): select the inner map by method, then probe by the normalized path —
  // no per-request `${method} ${path}` key-string allocation. For static routes
  // a trailing slash is irrelevant, so always strip it for the probe.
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

  // Only walk tree if we have param/wildcard routes
  if (!hasParamRoutes) return null;

  const resolved = walkAndResolveEntry(
    root,
    walkPath,
    method,
    decode,
    foldSegments,
    walkPool,
    undefined
  ) as { readonly entry: HandlerEntry; readonly params: Record<string, string> } | null;
  if (!resolved) return null;

  return {
    handler: resolved.entry.handler,
    params: resolved.params,
    middleware: routerMiddleware,
    executor: resolved.entry.executor,
  };
}

/**
 * Zero-RouteMatch-allocation dispatch helper used by `createRoutesMiddleware`.
 * Matches param/wildcard routes directly, populates `ctx.params`, and invokes
 * the compiled executor without building any transient wrapper object.
 */
export function dispatchParamRoute(
  state: MatchState,
  method: HttpMethod,
  walkPath: string,
  foldSegments: boolean,
  hasPercent: boolean,
  ctx: Context
): Promise<void> | null {
  if (!state.hasParamRoutes) return null;

  const entry = walkAndResolveEntry(
    state.root,
    walkPath,
    method,
    state.decode && hasPercent,
    foldSegments,
    state.walkPool,
    ctx
  ) as HandlerEntry | null;
  if (!entry) return null;

  return entry.executor
    ? entry.executor(ctx)
    : Promise.resolve(entry.handler(ctx, NOOP_NEXT));
}

/**
 * Stable router state `resolveMatch` reads on every request. All fields are
 * fixed references for the router's lifetime, so the caller memoizes this once
 * rather than rebuilding it per request.
 *
 * `walkPool` is the one field that is itself mutable (its contents, not the
 * reference) — the reused `WalkFrame[]`/binding-array scratch space (F-02,
 * `reduce-router-match-allocations`). It is `undefined` until the router has
 * at least one param/wildcard route (no pool needed for a static-only router,
 * per `createWalkPool(0)` never being called) and is rebuilt whenever the
 * router's `maxDepth` grows past what the current pool was sized for — see
 * `Router`'s own wiring, not this interface, for when that rebuild happens.
 */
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
}

/**
 * Resolve a request to a full {@link RouteMatch}. Thin delegator to
 * {@link matchRoute}, which now builds the final `RouteMatch` (incl.
 * `state.routerMiddleware`) in one allocation — so this no longer wraps a
 * result in a second object (HP-10). `Router.match()` is a one-line delegator
 * to this. `hasParamRoutes` is passed separately from `state` because it is
 * the one piece of router state that flips after construction.
 */
export function resolveMatch(
  state: MatchState,
  hasParamRoutes: boolean,
  method: HttpMethod,
  path: string,
  /**
   * Forwarded to {@link matchRoute} — see its own doc comment for the caller
   * contract. Omitted, the match normalizes `path` itself.
   */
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
