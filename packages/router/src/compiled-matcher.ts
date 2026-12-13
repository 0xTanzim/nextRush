import {
  RouteCaps,
  STAGE_KIND,
  StageKind,
  type AllowedMethodsResult,
  type CompiledMatcher,
  type CompiledRouteIR,
  type CompiledRouteMatch,
  type Context,
  type HttpMethod,
  type Middleware,
  type ParamDescriptorIR,
  type StageIR,
  type StageKindValue,
} from '@nextrush/types';
import type { RouteRegistrationRecord } from './ax-ledger';
import { EMPTY_PARAMS } from './constants';
import {
  canonicalizePath,
  classifyAndSplit,
  splitCanonicalSegments,
} from './canonicalize';
import { buildDodTable, buildParams, DOD_FALLBACK } from './dod-table';
import { findAllowedRouteInfo } from './find-node';
import { matchNodeIndexed } from './matching';
import { probeDodDispatch, type MatchState } from './match-route';
import type { HandlerEntry, TrieNode } from './segment-trie';

const EMPTY_ALLOWED: AllowedMethodsResult = {
  allowed: [],
  allowHeader: '',
};

const EMPTY_PARAM_DESCRIPTORS: readonly ParamDescriptorIR[] = [];

function classifyMiddlewareKind(fn: Middleware): StageKindValue {
  const tagged = (fn as unknown as Record<symbol, unknown>)[STAGE_KIND];
  if (
    typeof tagged === 'number' &&
    tagged >= StageKind.ONION &&
    tagged <= StageKind.FILTER
  ) {
    return tagged as StageKindValue;
  }
  return StageKind.ONION;
}

function buildRouteStages(
  routerMiddleware: readonly Middleware[],
  entry: HandlerEntry
): { stages: StageIR[]; hasOnion: boolean } {
  const stages: StageIR[] = [];
  let hasOnion = false;
  for (let i = 0; i < routerMiddleware.length; i++) {
    const fn = routerMiddleware[i]!;
    const kind = classifyMiddlewareKind(fn);
    if (kind === StageKind.ONION) hasOnion = true;
    stages.push({ kind, name: fn.name || 'middleware', fn });
  }
  for (let i = 0; i < entry.middleware.length; i++) {
    const fn = entry.middleware[i]!;
    const kind = classifyMiddlewareKind(fn);
    if (kind === StageKind.ONION) hasOnion = true;
    stages.push({ kind, name: fn.name || 'middleware', fn });
  }
  stages.push({
    kind: StageKind.HANDLER,
    name: entry.handler.name || 'handler',
    fn: entry.handler,
  });
  return { stages, hasOnion };
}

export function buildCompiledRoutes(
  root: TrieNode,
  routerMiddleware: readonly Middleware[],
  registrations?: readonly RouteRegistrationRecord[]
): CompiledRouteIR[] {
  const mountByKey = new Map<string, string>();
  if (registrations !== undefined) {
    for (const reg of registrations) {
      if (reg.mountPrefix !== undefined && !mountByKey.has(`${reg.method} ${reg.path}`)) {
        mountByKey.set(`${reg.method} ${reg.path}`, reg.mountPrefix);
      }
    }
  }
  const routes: CompiledRouteIR[] = [];

  const walk = (node: TrieNode, segs: (string | null)[]): void => {
    if (node.handlers.size > 0) {
      const allowed = Array.from(node.handlers.keys());
      const allowHeader = allowed.join(', ');
      const acceptQuery = node.handlers.get('QUERY')?.metadata?.acceptQuery;
      const staticSegments = segs.slice();

      for (const [method, entry] of node.handlers) {
        const { stages, hasOnion } = buildRouteStages(routerMiddleware, entry);
        let caps = RouteCaps.NONE;
        const params = entry.params ?? EMPTY_PARAM_DESCRIPTORS;
        if (params.length > 0 || entry.isWildcard === true) {
          caps |= RouteCaps.NEEDS_PARAMS;
        }
        if (hasOnion) {
          caps |= RouteCaps.HAS_ONION_WRAPPER;
        }
        const mountPrefix = mountByKey.get(`${method} ${entry.routePattern}`);
        routes.push({
          id: entry.routeId,
          method,
          pattern: entry.routePattern,
          ...(mountPrefix !== undefined ? { mountPrefix } : {}),
          staticSegments,
          params,
          isWildcard: entry.isWildcard === true,
          allowHeader,
          ...(acceptQuery !== undefined ? { acceptQuery } : {}),
          caps,
          executionTier: hasOnion ? 'tier1-onion' : 'tier1-direct',
          stages,
          handler: entry.handler,
          ...(entry.metadata !== undefined ? { metadata: entry.metadata } : {}),
          autoHead: entry.autoHead,
        });
      }
    }

    const visited = new Set<TrieNode>();
    for (const [, child] of node.children) {
      if (visited.has(child)) continue;
      visited.add(child);
      segs.push(child.segment);
      walk(child, segs);
      segs.pop();
    }

    if (node.constrainedParamChildren !== undefined) {
      for (let i = 0; i < node.constrainedParamChildren.length; i++) {
        segs.push(null);
        walk(node.constrainedParamChildren[i]!, segs);
        segs.pop();
      }
    }

    if (node.paramChild !== undefined) {
      segs.push(null);
      walk(node.paramChild, segs);
      segs.pop();
    }

    if (node.wildcardChild !== undefined) {
      segs.push(null);
      walk(node.wildcardChild, segs);
      segs.pop();
    }
  };

  walk(root, []);
  return routes;
}

export function createCompiledMatcher(
  state: MatchState,
  routes?: readonly CompiledRouteIR[]
): CompiledMatcher {
  const compiledRoutes = routes ?? buildCompiledRoutes(state.root, state.routerMiddleware);
  const routeById = new Map<number, CompiledRouteIR>();
  for (let i = 0; i < compiledRoutes.length; i++) {
    const r = compiledRoutes[i]!;
    routeById.set(r.id, r);
  }

  if (state.hasParamRoutes) {
    state.dodTable ??= buildDodTable(state.root);
  }

  const staticGet = state.staticGet;
  const staticPost = state.staticPost;
  const staticRoutes = state.staticRoutes;
  const hasUnsafeStatic = state.hasUnsafeStaticKey === true;
  const caseSensitive = state.caseSensitive;
  const strict = state.strict;
  const decode = state.decode;
  const paramSlot = { params: EMPTY_PARAMS } as Context;

  const lookupStatic = (method: HttpMethod, key: string): CompiledRouteMatch | null => {
    const entry = (
      method === 'GET' ? staticGet : method === 'POST' ? staticPost : staticRoutes.get(method)
    )?.get(key);
    if (entry === undefined) return null;
    const ir = routeById.get(entry.routeId);
    return ir === undefined ? null : { route: ir, params: EMPTY_PARAMS };
  };

  const matchDynamic = (
    method: HttpMethod,
    lookupPath: string,
    valuePath: string,
    segCount: number,
    decodeVals: boolean,
    foldSegments: boolean
  ): CompiledRouteMatch | null => {
    const flags = (foldSegments ? 1 : 0) | (decodeVals ? 2 : 0);
    const hit = probeDodDispatch(state, method, lookupPath, valuePath, segCount, flags, paramSlot);
    if (hit === undefined) return null;
    if (hit !== DOD_FALLBACK) {
      const ir = routeById.get(hit.routeId);
      return ir === undefined ? null : { route: ir, params: paramSlot.params };
    }
    const pool = state.walkPool;
    const bindNames = pool ? pool.bindNames : [];
    const bindValues = pool ? pool.bindValues : [];
    if (pool) {
      bindNames.length = 0;
      bindValues.length = 0;
    }
    const entry = matchNodeIndexed(
      state.root,
      valuePath,
      1,
      bindNames,
      bindValues,
      method,
      decodeVals,
      foldSegments,
      pool,
      segCount
    );
    if (entry === null) return null;
    const ir = routeById.get(entry.routeId);
    return ir === undefined ? null : { route: ir, params: buildParams(bindNames, undefined, bindValues) };
  };

  return {
    match(method: HttpMethod, rawPath: string): CompiledRouteMatch | null {
      const qIdx = rawPath.indexOf('?');
      const path = qIdx === -1 ? rawPath : rawPath.slice(0, qIdx);

      if (!hasUnsafeStatic) {
        const staticHit = lookupStatic(method, path);
        if (staticHit !== null) return staticHit;
      }

      const packed = classifyAndSplit(path, caseSensitive);
      const cls = packed & 3;
      if (cls === 0) {
        const canonical = canonicalizePath(path, caseSensitive, strict);
        if (canonical.rejected) return null;
        const cPath = canonical.path;
        const valuePath = canonical.valuePath;
        const staticKey =
          cPath.length > 1 && cPath.charCodeAt(cPath.length - 1) === 0x2f
            ? cPath.slice(0, -1)
            : cPath;
        const staticHit = lookupStatic(method, staticKey);
        if (staticHit !== null) return staticHit;
        if (!state.hasParamRoutes) return null;
        const segCount = cPath.length === valuePath.length ? splitCanonicalSegments(cPath) : -1;
        return matchDynamic(
          method,
          cPath,
          valuePath,
          segCount,
          decode && valuePath.includes('%'),
          valuePath !== cPath
        );
      }

      const segCount = packed >>> 2;
      const canonicalPath = cls === 2 ? path.toLowerCase() : path;
      if (hasUnsafeStatic || cls === 2) {
        const staticHit = lookupStatic(method, canonicalPath);
        if (staticHit !== null) return staticHit;
      }
      if (!state.hasParamRoutes) return null;
      return matchDynamic(method, canonicalPath, path, segCount, false, false);
    },

    findAllowed(rawPath: string): AllowedMethodsResult {
      const qIdx = rawPath.indexOf('?');
      const path = qIdx === -1 ? rawPath : rawPath.slice(0, qIdx);
      const info = findAllowedRouteInfo(path, state.root, caseSensitive, strict);
      if (info.allowed.length === 0) return EMPTY_ALLOWED;
      return {
        allowed: info.allowed,
        allowHeader: info.allowed.join(', '),
        ...(info.acceptQuery !== undefined ? { acceptQuery: info.acceptQuery } : {}),
      };
    },
  };
}
