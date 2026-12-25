import {
  DYNAMIC_OVERFLOW_ROUTE_ID,
  RouteCaps,
  StageKind,
  UNMATCHED_ROUTE_ID,
  classifyStageEffects,
  toStageIR,
} from '@nextrush/stage-meta';
import type {
  AllowedMethodsResult,
  CompiledMatcher,
  CompiledRouteIR,
  CompiledRouteMatch,
  Context,
  HttpMethod,
  Middleware,
  ParamDescriptorIR,
  StageIR,
} from '@nextrush/types';
import { EMPTY_PARAMS } from './constants';
import {
  CLASSIFY_SLOT,
  canonicalizePath,
  classifyAndSplit,
  splitCanonicalSegments,
} from './canonicalize';
import { findAllowedRouteInfo } from './find-node';
import { collapseAndStrip } from './matching';
import { lookupStaticEntry, matchDynamicEntry, type MatchState } from './match-route';
import type { HandlerEntry, TrieNode } from './segment-trie';

type CanonicalPathCarrier = Context & {
  _canonicalValuePath?: string;
  _canonicalForPath?: string;
  _publishedCanonicalPath?: string;
};

const EMPTY_ALLOWED: AllowedMethodsResult = {
  allowed: [],
  allowHeader: '',
};

const EMPTY_PARAM_DESCRIPTORS: readonly ParamDescriptorIR[] = [];

function stripQuery(raw: string): string {
  const qIdx = raw.indexOf('?');
  return qIdx === -1 ? raw : raw.slice(0, qIdx);
}

function buildMiddlewareStages(
  middleware: readonly Middleware[],
  target: StageIR[],
  initialHasOnion: boolean
): boolean {
  let hasOnion = initialHasOnion;
  let index = target.length;
  for (const fn of middleware) {
    const stage = toStageIR(fn, index++);
    if (stage.kind === StageKind.ONION) hasOnion = true;
    target.push(stage);
  }
  return hasOnion;
}

export function buildCompiledRoutes(
  root: TrieNode,
  routerMiddleware: readonly Middleware[]
): CompiledRouteIR[] {
  const routes: CompiledRouteIR[] = [];
  const baseRouterStages: StageIR[] = [];
  const baseHasOnion =
    routerMiddleware.length > 0
      ? buildMiddlewareStages(routerMiddleware, baseRouterStages, false)
      : false;

  const segs: (string | null)[] = [];

  const walk = (node: TrieNode): void => {
    if (node.handlers.size > 0) {
      let allowHeader = '';
      for (const key of node.handlers.keys()) allowHeader = allowHeader === '' ? key : `${allowHeader}, ${key}`;
      const acceptQuery = node.handlers.get('QUERY')?.metadata?.acceptQuery;
      const staticSegments = segs.slice();
      let lastFn: Middleware | undefined, lastEff = 0;

      for (const [method, entry] of node.handlers) {
        const handlerEffects = entry.handler === lastFn ? lastEff : (lastEff = classifyStageEffects((lastFn = entry.handler)));
          const handlerStage: StageIR =
            handlerEffects !== 0
              ? {
                  kind: StageKind.HANDLER,
                  name: entry.handler.name || 'handler',
                  fn: entry.handler,
                  effects: handlerEffects,
                }
              : {
                  kind: StageKind.HANDLER,
                  name: entry.handler.name || 'handler',
                  fn: entry.handler,
                };
        let stages: StageIR[];
        let hasOnion: boolean;
        if (baseRouterStages.length === 0 && entry.middleware.length === 0) {
          stages = [handlerStage];
          hasOnion = false;
        } else {
          stages = baseRouterStages.slice();
          hasOnion =
            entry.middleware.length > 0
              ? buildMiddlewareStages(entry.middleware, stages, baseHasOnion)
              : baseHasOnion;
          stages.push(handlerStage);
        }
        let caps = RouteCaps.NONE;
        const params = entry.params ?? EMPTY_PARAM_DESCRIPTORS;
        if (params.length > 0 || entry.isWildcard === true) {
          caps |= RouteCaps.NEEDS_PARAMS;
        }
        if (hasOnion) {
          caps |= RouteCaps.HAS_ONION_WRAPPER;
        }
        const mountPrefix = entry.mountPrefix;
        const route: CompiledRouteIR = {
          id: entry.routeId,
          method,
          pattern: entry.routePattern,
          staticSegments,
          params,
          isWildcard: entry.isWildcard === true,
          allowHeader,
          caps,
          executionTier: hasOnion ? 'tier1-onion' : 'route-first-lean',
          stages,
          handler: entry.handler,
          autoHead: entry.autoHead,
        };
        if (mountPrefix !== undefined) (route as { mountPrefix?: string }).mountPrefix = mountPrefix;
        if (entry.mountOrdinal !== undefined) {
          (route as { mountOrdinal?: number }).mountOrdinal = entry.mountOrdinal;
        }
        if (acceptQuery !== undefined) {
          (route as { acceptQuery?: CompiledRouteIR['acceptQuery'] }).acceptQuery = acceptQuery;
        }
        if (entry.metadata !== undefined) {
          (route as { metadata?: CompiledRouteIR['metadata'] }).metadata = entry.metadata;
        }
        if (entry.origin !== undefined) {
          (route as { origin?: CompiledRouteIR['origin'] }).origin = entry.origin;
        }
        if (entry.groupPrefix !== undefined) {
          (route as { groupPrefix?: string }).groupPrefix = entry.groupPrefix;
        }
        if (entry.isAnyMethod) {
          (route as { isAnyMethod?: boolean }).isAnyMethod = true;
        }
        routes.push(route);
      }
    }

    const childCount = node.children.size;
    if (childCount > 0) {
      const visited = childCount > 1 ? new Set<TrieNode>() : undefined;
      for (const [, child] of node.children) {
        if (visited !== undefined) {
          if (visited.has(child)) continue;
          visited.add(child);
        }
        segs.push(child.segment);
        walk(child);
        segs.pop();
      }
    }

    if (node.constrainedParamChildren !== undefined) {
      for (const child of node.constrainedParamChildren) {
        segs.push(null);
        walk(child);
        segs.pop();
      }
    }
    if (node.paramChild !== undefined) {
      segs.push(null);
      walk(node.paramChild);
      segs.pop();
    }
    if (node.wildcardChild !== undefined) {
      segs.push(null);
      walk(node.wildcardChild);
      segs.pop();
    }
  };

  walk(root);
  return routes;
}

export function createCompiledMatcher(
  state: MatchState,
  routes?: readonly CompiledRouteIR[]
): CompiledMatcher {
  const compiledRoutes = routes ?? buildCompiledRoutes(state.root, state.routerMiddleware);
  const routeById: (CompiledRouteIR | undefined)[] = [];
  let overflowByKey: Map<string, CompiledRouteIR> | undefined;
  for (const r of compiledRoutes) {
    if (r.id >= 2) {
      routeById[r.id] = r;
    } else {
      (overflowByKey ??= new Map<string, CompiledRouteIR>()).set(`${r.method}\0${r.pattern}`, r);
    }
  }

  const staticRoutes = state.staticRoutes;
  const hasUnsafeStatic = state.hasUnsafeStaticKey === true;
  const caseSensitive = state.caseSensitive;
  const strict = state.strict;
  const decode = state.decode;

  const syncOrig = (ctx: Context, cleanPath: string): void => {
    if (ctx.originalPath === undefined || ctx.originalPath === ctx.path) {
      (ctx as { originalPath: string }).originalPath = cleanPath;
    }
  };

  const hitStatic = (method: HttpMethod, key: string, ctx: Context): HandlerEntry | undefined => {
    const staticEntry = lookupStaticEntry(state, method, key);
    if (staticEntry !== undefined && staticEntry.routeId >= 2) {
      ctx.params = EMPTY_PARAMS;
    }
    return staticEntry;
  };

  const lookupOrDynamic = (
    method: HttpMethod,
    lookupPath: string,
    valuePath: string,
    staticKey: string,
    segCount: number,
    flags: number,
    checkStatic: boolean,
    ctx: Context
  ): HandlerEntry | undefined => {
    if (checkStatic) {
      const staticEntry = hitStatic(method, staticKey, ctx);
      if (staticEntry !== undefined) return staticEntry;
    }
    ctx.params = EMPTY_PARAMS;
    if (!state.hasParamRoutes) return undefined;
    return matchDynamicEntry(state, method, lookupPath, valuePath, segCount, flags, ctx) ?? undefined;
  };

  const resolveEntry = (
    method: HttpMethod,
    cleanPath: string,
    ctx: Context,
    skipCleanStatic: boolean
  ): HandlerEntry | undefined | null => {
    if (!hasUnsafeStatic && !skipCleanStatic) {
      const staticEntry = hitStatic(method, cleanPath, ctx);
      if (staticEntry !== undefined) {
        if (staticEntry.routeId >= 2) syncOrig(ctx, cleanPath);
        return staticEntry;
      }
    }

    const packed =
      CLASSIFY_SLOT.path === cleanPath && CLASSIFY_SLOT.cs === caseSensitive
        ? CLASSIFY_SLOT.packed
        : classifyAndSplit(cleanPath, caseSensitive);
    const cls = packed & 3;
    if (cls === 0) {
      const carrier = ctx as CanonicalPathCarrier;
      let cPath: string;
      let valuePath: string;
      if (carrier._publishedCanonicalPath === cleanPath) {
        syncOrig(ctx, cleanPath);
        cPath = cleanPath;
        valuePath =
          carrier._canonicalForPath === cleanPath && carrier._canonicalValuePath !== undefined
            ? carrier._canonicalValuePath
            : cleanPath;
      } else {
        const canonical = canonicalizePath(cleanPath, caseSensitive, strict);
        syncOrig(ctx, cleanPath);
        if (canonical.rejected) return null;
        cPath = canonical.path;
        valuePath =
          carrier._canonicalForPath === cleanPath && carrier._canonicalValuePath !== undefined
            ? carrier._canonicalValuePath
            : canonical.valuePath;
        if (ctx.path !== cPath) (ctx as { path: string }).path = cPath;
      }
      const staticKey =
        !strict && cPath.length > 1 && cPath.charCodeAt(cPath.length - 1) === 0x2f
          ? cPath.slice(0, -1)
          : cPath;
      const segCount = cPath.length === valuePath.length ? splitCanonicalSegments(cPath) : -1;
      const flags = (valuePath !== cPath ? 1 : 0) | (decode && valuePath.includes('%') ? 2 : 0);
      return lookupOrDynamic(method, cPath, valuePath, staticKey, segCount, flags, true, ctx);
    }

    const canonicalPath = cls === 2 ? cleanPath.toLowerCase() : cleanPath;
    if (cls === 2) (ctx as { path: string }).path = canonicalPath;
    syncOrig(ctx, cleanPath);
    const carrier = ctx as CanonicalPathCarrier;
    const valuePath =
      carrier._canonicalForPath === cleanPath && carrier._canonicalValuePath !== undefined
        ? carrier._canonicalValuePath
        : cleanPath;
    return lookupOrDynamic(
      method,
      canonicalPath,
      valuePath,
      canonicalPath,
      packed >>> 2,
      (cls === 2 || valuePath !== canonicalPath ? 1 : 0) | (decode && valuePath.includes('%') ? 2 : 0),
      hasUnsafeStatic || cls === 2,
      ctx
    );
  };

  return {
    hasUnsafeStaticKey: hasUnsafeStatic,

    publishCanonicalPath(ctx: Context): boolean {
      const raw = ctx.path;
      const cleanPath = stripQuery(raw);
      if (ctx.originalPath === undefined || ctx.originalPath === ctx.path) {
        (ctx as { originalPath: string }).originalPath = raw;
      }
      const carrier = ctx as CanonicalPathCarrier;
      if ((classifyAndSplit(cleanPath, caseSensitive) & 3) === 1) {
        if (carrier._canonicalForPath !== undefined) {
          carrier._canonicalValuePath = undefined;
          carrier._canonicalForPath = undefined;
        }
        carrier._publishedCanonicalPath = cleanPath;
        if (ctx.path !== cleanPath) {
          (ctx as { path: string }).path = cleanPath;
        }
        return true;
      }
      const canonical = canonicalizePath(cleanPath, caseSensitive, strict);
      if (canonical.rejected) return false;
      const rawValuePath =
        !strict && cleanPath.length > 1 && cleanPath.charCodeAt(cleanPath.length - 1) === 0x2f
          ? collapseAndStrip(cleanPath, true)
          : canonical.valuePath;
      if (rawValuePath !== canonical.path) {
        carrier._canonicalValuePath = rawValuePath;
        carrier._canonicalForPath = canonical.path;
      } else if (carrier._canonicalForPath !== undefined) {
        carrier._canonicalValuePath = undefined;
        carrier._canonicalForPath = undefined;
      }
      carrier._publishedCanonicalPath = canonical.path;
      if (ctx.path !== canonical.path) {
        (ctx as { path: string }).path = canonical.path;
      }
      return true;
    },

    forEachStaticKey(cb: (method: HttpMethod, key: string, routeId: number) => void): void {
      for (const [method, methodMap] of staticRoutes) {
        for (const [key, entry] of methodMap) {
          cb(method, key, entry.routeId);
        }
      }
    },

    matchRouteId(
      method: HttpMethod,
      cleanPath: string,
      ctx: Context,
      skipCleanStatic = false
    ): number {
      const entry = resolveEntry(method, cleanPath, ctx, skipCleanStatic);
      if (entry === null) return -2;
      if (entry === undefined) return -1;
      const id = entry.routeId;
      return id === UNMATCHED_ROUTE_ID || id === DYNAMIC_OVERFLOW_ROUTE_ID ? -3 : id;
    },

    match(method: HttpMethod, rawPath: string): CompiledRouteMatch | null {
      const path = stripQuery(rawPath);
      const slot = { path, originalPath: path, params: EMPTY_PARAMS } as Context;
      const entry = resolveEntry(method, path, slot, false);
      if (entry === undefined || entry === null) return null;
      let ir = entry.routeId >= 2 ? routeById[entry.routeId] : overflowByKey?.get(`${method}\0${entry.routePattern}`);
      if (ir === undefined && entry.routeId < 2 && overflowByKey !== undefined) {
        const p = entry.routePattern;
        ir = (method === 'HEAD' ? overflowByKey.get(`GET\0${p}`) : undefined) ?? overflowByKey.get(`ALL\0${p}`);
      }
      return ir === undefined ? null : { route: ir, params: slot.params };
    },

    findAllowed(rawPath: string): AllowedMethodsResult {
      const info = findAllowedRouteInfo(stripQuery(rawPath), state.root, caseSensitive, strict, state.decode);
      if (info.allowed.length === 0) return EMPTY_ALLOWED;
      return {
        allowed: info.allowed,
        allowHeader: info.allowed.join(', '),
        ...(info.acceptQuery !== undefined ? { acceptQuery: info.acceptQuery } : {}),
      };
    },
  };
}
