import { DISPATCH_SETTLED_SYNC, DYNAMIC_OVERFLOW_ROUTE_ID, StageKind, UNMATCHED_ROUTE_ID, type CompiledMatcher, type CompiledRouteIR, type CompiledSlot, type Context, type DispatchMarkerCarrier, type HttpMethod, type Middleware, type StageIR } from '@nextrush/types';
import { isBodylessMethod } from '@nextrush/shared/http';
import { RESOLVED_PROMISE } from '@nextrush/shared/settle';
import type { MountOwnershipAssignment } from './mount-ownership';
import {
  appendStagesWithAfter,
  compileSlotWithPrefix,
  compileStageExecutor,
  composePipeline,
  rejectSyncError,
  resetRouteMiss404,
} from '@nextrush/shared/executor';
import {
  GUARD_MATCH_CACHE,
  applyCachedMatch,
  getFoldedPrefixes,
  guardOwnsRoute,
  guardOwnsRouteWithPrefixes,
  type CanonicalCarrier,
} from './dispatch-guard-cache';
import {
  markDotSegmentReject,
  publishPathFallback,
  resolveMatchOnly,
} from './dispatch-path-helpers';

const EMPTY_PARAMS: Record<string, string> = Object.freeze(
  Object.create(null) as Record<string, string>
);
const DOT_REJECT_SENTINEL = {} as unknown as CompiledSlot;

export interface MountSegmentPlan {
  readonly preStages: StageIR[];
  readonly assignment: MountOwnershipAssignment;
}

export interface GlobalStackModel {
  readonly guardSegments: readonly MountSegmentPlan[];
  readonly rootPreStages: readonly StageIR[];
  readonly postStages: readonly StageIR[];
  readonly fallbackStages: readonly StageIR[];
  readonly hasGlobalFallback: boolean;
  readonly hasUnbakedMounts?: boolean;
}

export interface CompiledRouteBuildEntry {
  readonly compiled: CompiledRouteIR;
  readonly baseSlotExec: (ctx: Context) => Promise<void>;
  readonly fullSlotExec: (ctx: Context) => Promise<void>;
  readonly directHandlerOnly?: boolean;
}

interface CompiledDispatchPlanInput {
  readonly entries: readonly CompiledRouteBuildEntry[];
  readonly matcher: CompiledMatcher | null;
  readonly stackModel: GlobalStackModel;
  readonly warnDoubleResponse: boolean;
  readonly caseSensitive?: boolean;
  readonly strict?: boolean;
  readonly attachError: (pending: Promise<void>, ctx: Context) => Promise<void>;
}

export interface CompiledDispatchPlan {
  readonly slotsById: readonly (CompiledSlot | undefined)[];
  readonly dispatchRaw: (ctx: Context) => Promise<void>;
  readonly dispatchTracked: (ctx: Context) => Promise<void>;
}

function execMatchedSlot(ctx: Context, slot: CompiledSlot): Promise<void> {
  resetRouteMiss404(ctx);
  return slot.exec(ctx);
}

export { guardOwnsRoute, isBodylessMethod };

function filterBodylessStages(stages: readonly StageIR[]): StageIR[] {
  return stages.filter((s) => s.skipOnBodyless !== true);
}

function hasAnyBodylessSkip(model: GlobalStackModel): boolean {
  for (const seg of model.guardSegments) {
    for (const s of seg.preStages) {
      if (s.skipOnBodyless === true) return true;
    }
  }
  for (const s of model.rootPreStages) {
    if (s.skipOnBodyless === true) return true;
  }
  for (const s of model.postStages) {
    if (s.skipOnBodyless === true) return true;
  }
  return false;
}

export function buildCompiledDispatchPlan(
  input: CompiledDispatchPlanInput
): CompiledDispatchPlan {
  const {
    entries,
    matcher,
    stackModel,
    warnDoubleResponse,
    caseSensitive = false,
    strict = false,
    attachError,
  } = input;

  let maxDenseId = 1;
  for (const { compiled } of entries) {
    if (compiled.id >= 2 && compiled.id > maxDenseId) {
      maxDenseId = compiled.id;
    }
  }

  const hasGlobalPre = stackModel.guardSegments.length > 0 || stackModel.rootPreStages.length > 0;
  const slotsById = new Array<CompiledSlot | undefined>(maxDenseId + 1);
  const overflowSlots = new Map<CompiledRouteIR, CompiledSlot>();
  const overflowSlotByKey = new Map<string, CompiledSlot>();
  const baseSlotsById = hasGlobalPre
    ? new Array<CompiledSlot | undefined>(maxDenseId + 1)
    : slotsById;
  const baseOverflowSlots = hasGlobalPre ? new Map<CompiledRouteIR, CompiledSlot>() : overflowSlots;
  const baseOverflowSlotByKey = hasGlobalPre
    ? new Map<string, CompiledSlot>()
    : overflowSlotByKey;

  slotsById[UNMATCHED_ROUTE_ID] = undefined;
  slotsById[DYNAMIC_OVERFLOW_ROUTE_ID] = undefined;
  baseSlotsById[UNMATCHED_ROUTE_ID] = undefined;
  baseSlotsById[DYNAMIC_OVERFLOW_ROUTE_ID] = undefined;

  for (const entry of entries) {
    const { compiled, fullSlotExec, baseSlotExec, directHandlerOnly } = entry;
    const fullSlot: CompiledSlot = directHandlerOnly
      ? { route: compiled, exec: fullSlotExec, directHandlerOnly: true }
      : { route: compiled, exec: fullSlotExec };
    if (compiled.id >= 2) {
      slotsById[compiled.id] = fullSlot;
      if (hasGlobalPre) {
        baseSlotsById[compiled.id] = { route: compiled, exec: baseSlotExec };
      }
    } else {
      const routeKey = `${compiled.method}\0${compiled.pattern}`;
      overflowSlots.set(compiled, fullSlot);
      overflowSlotByKey.set(routeKey, fullSlot);
      if (hasGlobalPre) {
        const baseSlot: CompiledSlot = { route: compiled, exec: baseSlotExec };
        baseOverflowSlots.set(compiled, baseSlot);
        baseOverflowSlotByKey.set(routeKey, baseSlot);
      }
    }
  }

  const staticGet = new Map<string, CompiledSlot>();
  const staticPost = new Map<string, CompiledSlot>();
  const staticOther = new Map<HttpMethod, Map<string, CompiledSlot>>();
  let staticGetMaxLen = -1;
  let staticGetLenMask = 0;
  let staticPostMaxLen = -1;
  let staticPostLenMask = 0;
  const hasUnsafeStatic = matcher?.hasUnsafeStaticKey === true;
  const skipCleanStatic =
    !hasUnsafeStatic &&
    baseOverflowSlots.size === 0 &&
    typeof matcher?.forEachStaticKey === 'function';

  matcher?.forEachStaticKey?.((method, key, routeId) => {
    if (routeId < 2) return;
    const slot = baseSlotsById[routeId];
    if (slot === undefined) return;
    if (method === 'GET') {
      const len = key.length;
      if (len > staticGetMaxLen) staticGetMaxLen = len;
      staticGetLenMask |= 1 << (len & 31);
      staticGet.set(key, slot);
    } else if (method === 'POST') {
      const len = key.length;
      if (len > staticPostMaxLen) staticPostMaxLen = len;
      staticPostLenMask |= 1 << (len & 31);
      staticPost.set(key, slot);
    } else {
      let methodMap = staticOther.get(method);
      if (methodMap === undefined) {
        methodMap = new Map<string, CompiledSlot>();
        staticOther.set(method, methodMap);
      }
      methodMap.set(key, slot);
    }
  });

  const resolveStaticSlot = (method: HttpMethod, path: string): CompiledSlot | undefined => {
    const len = path.length;
    if (method === 'GET') {
      return len <= staticGetMaxLen && ((staticGetLenMask >>> (len & 31)) & 1) !== 0
        ? staticGet.get(path)
        : undefined;
    }
    if (method === 'POST') {
      return len <= staticPostMaxLen && ((staticPostLenMask >>> (len & 31)) & 1) !== 0
        ? staticPost.get(path)
        : undefined;
    }
    return staticOther.size > 0 ? staticOther.get(method)?.get(path) : undefined;
  };

  const resolveOverflowOrDenseSlot = (route: CompiledRouteIR): CompiledSlot | undefined => {
    if (route.id >= 2) {
      return baseSlotsById[route.id];
    }
    return (
      baseOverflowSlots.get(route) ??
      baseOverflowSlotByKey.get(`${route.method}\0${route.pattern}`)
    );
  };

  const resolveDynamicOrFallback = (
    method: HttpMethod,
    path: string,
    ctx: Context,
    shouldSkipCleanStatic: boolean
  ): CompiledSlot | undefined => {
    if (matcher === null) return undefined;
    if (matcher.matchRouteId === undefined) {
      const res = resolveMatchOnly(method, path, matcher, caseSensitive);
      if (res.rejected) return DOT_REJECT_SENTINEL;
      if (res.hit === null) return undefined;
      if (ctx.originalPath === ctx.path) {
        (ctx as { originalPath: string }).originalPath = path;
      }
      if (ctx.path !== res.canonicalPath) {
        (ctx as { path: string }).path = res.canonicalPath;
      }
      (ctx as { params: Record<string, string> }).params = res.hit.params;
      return resolveOverflowOrDenseSlot(res.hit.route);
    }
    const id = matcher.matchRouteId(method, path, ctx, shouldSkipCleanStatic);
    if (id >= 2) {
      return baseSlotsById[id];
    }
    if (id === -3) {
      const carrier = ctx as Context & { _canonicalValuePath?: string; _canonicalForPath?: string };
      const matchPath =
        carrier._canonicalForPath === path && carrier._canonicalValuePath !== undefined
          ? carrier._canonicalValuePath
          : path;
      const hit = matcher.match(method, matchPath);
      if (hit === null) return undefined;
      (ctx as { params: Record<string, string> }).params = hit.params;
      return resolveOverflowOrDenseSlot(hit.route);
    }
    if (id === -2) {
      return DOT_REJECT_SENTINEL;
    }
    return undefined;
  };

  const resolveSlotAny = (ctx: Context): CompiledSlot | undefined => {
    const method = ctx.method;
    const path = ctx.path;
    if (!hasUnsafeStatic) {
      const staticSlot = resolveStaticSlot(method, path);
      if (staticSlot !== undefined) {
        if (ctx.originalPath === ctx.path) {
          (ctx as { originalPath: string }).originalPath = path;
        }
        ctx.params = EMPTY_PARAMS;
        return staticSlot;
      }
    }
    return resolveDynamicOrFallback(method, path, ctx, skipCleanStatic);
  };

  const compileVariant = (
    guardSegments: readonly MountSegmentPlan[],
    rootPreStages: readonly StageIR[],
    postStages: readonly StageIR[]
  ): ((ctx: Context) => Promise<void>) => {
    const postExec =
      postStages.length > 0 ? compileStageExecutor(postStages, { warnDoubleResponse }) : undefined;

    if (matcher === null) {
      const fallbackAll: StageIR[] = [];
      for (const seg of guardSegments) {
        for (const s of seg.preStages) fallbackAll.push(s);
      }
      for (const s of rootPreStages) fallbackAll.push(s);
      for (const s of postStages) fallbackAll.push(s);
      return compileStageExecutor(fallbackAll, { warnDoubleResponse });
    }

    const dispatchMiss = (ctx: Context): Promise<void> => {
      if (ctx.status === 200) {
        (ctx as { _routeMiss404?: boolean })._routeMiss404 = true;
      }
      ctx.status = 404;
      if (postExec !== undefined) {
        return postExec(ctx);
      }
      (ctx as Context & DispatchMarkerCarrier)[DISPATCH_SETTLED_SYNC] = true;
      return RESOLVED_PROMISE;
    };

    const dispatchTerminal = (ctx: Context): Promise<void> => {
      const slot = resolveSlotAny(ctx);
      if (slot === DOT_REJECT_SENTINEL) {
        return markDotSegmentReject(ctx);
      }
      if (slot !== undefined) {
        return execMatchedSlot(ctx, slot);
      }
      return dispatchMiss(ctx);
    };

    if (rootPreStages.length === 0 && guardSegments.every((seg) => seg.preStages.length === 0)) {
      return dispatchTerminal;
    }

    if (guardSegments.length === 0) {
      return compileSlotWithPrefix(rootPreStages, dispatchTerminal, warnDoubleResponse);
    }

    const hasAfterInStages = (stages: readonly StageIR[]): boolean => {
      for (const s of stages) {
        if (s.kind === StageKind.AFTER) return true;
      }
      return false;
    };

    const tailHasAfter = new Array<boolean>(guardSegments.length);
    let runningAfter = hasAfterInStages(rootPreStages);
    const rootHasAfter = runningAfter;
    for (let si = guardSegments.length - 1; si >= 0; si--) {
      tailHasAfter[si] = runningAfter;
      if (!runningAfter && hasAfterInStages(guardSegments[si]!.preStages)) {
        runningAfter = true;
      }
    }

    const useGuardCache = guardSegments.length > 1;
    const clearGuardCache = (c: Context): void => {
      if (useGuardCache) GUARD_MATCH_CACHE.delete(c);
    };
    const storeMatchCache = (
      carrier: CanonicalCarrier,
      inputMethod: HttpMethod,
      inputPath: string,
      slot: CompiledSlot | undefined,
      canonicalPath: string,
      originalPath: string | undefined,
      params: Record<string, string>
    ): void => {
      if (!useGuardCache) return;
      GUARD_MATCH_CACHE.set(carrier, {
        inputMethod,
        inputPath,
        slot,
        canonicalPath,
        originalPath,
        params,
        canonicalValuePath: carrier._canonicalValuePath,
        canonicalForPath: carrier._canonicalForPath,
      });
    };

    const fns: Middleware[] = [];
    for (let si = 0; si < guardSegments.length; si++) {
      const seg = guardSegments[si]!;
      const downstreamAfter = tailHasAfter[si] ?? false;
      appendStagesWithAfter(fns, seg.preStages, downstreamAfter);
      const assignment = seg.assignment;
      const foldedPrefixes = getFoldedPrefixes(assignment);
      fns.push((ctx: Context, next?: () => Promise<void>): Promise<void> => {
        if (ctx.responded) {
          return downstreamAfter && next !== undefined ? next() : RESOLVED_PROMISE;
        }
        const carrier = ctx as CanonicalCarrier;
        const method = ctx.method;
        const path = ctx.path;
        if (useGuardCache) {
          const cached = GUARD_MATCH_CACHE.get(ctx);
          if (cached?.inputMethod === method && cached.inputPath === path) {
            if (
              cached.slot !== undefined &&
              guardOwnsRouteWithPrefixes(assignment, cached.slot.route, foldedPrefixes)
            ) {
              GUARD_MATCH_CACHE.delete(ctx);
              applyCachedMatch(carrier, cached);
              return execMatchedSlot(ctx, cached.slot);
            }
            return next !== undefined ? next() : RESOLVED_PROMISE;
          }
        }
        if (!hasUnsafeStatic) {
          const staticSlot = resolveStaticSlot(method, path);
          if (staticSlot !== undefined) {
            if (guardOwnsRouteWithPrefixes(assignment, staticSlot.route, foldedPrefixes)) {
              clearGuardCache(ctx);
              if (ctx.originalPath === ctx.path) {
                (ctx as { originalPath: string }).originalPath = path;
              }
              ctx.params = EMPTY_PARAMS;
              return execMatchedSlot(ctx, staticSlot);
            }
            storeMatchCache(
              carrier,
              method,
              path,
              staticSlot,
              path,
              ctx.originalPath === ctx.path ? path : ctx.originalPath,
              EMPTY_PARAMS
            );
            return next !== undefined ? next() : RESOLVED_PROMISE;
          }
        }
        if (matcher.matchRouteId === undefined) {
          const res = resolveMatchOnly(method, path, matcher, caseSensitive);
          if (res.rejected) {
            clearGuardCache(ctx);
            return markDotSegmentReject(ctx);
          }
          const resolved =
            res.hit !== null ? resolveOverflowOrDenseSlot(res.hit.route) : undefined;
          if (
            resolved !== undefined &&
            guardOwnsRouteWithPrefixes(assignment, resolved.route, foldedPrefixes)
          ) {
            clearGuardCache(ctx);
            if (ctx.originalPath === ctx.path) {
              (ctx as { originalPath: string }).originalPath = path;
            }
            if (ctx.path !== res.canonicalPath) {
              (ctx as { path: string }).path = res.canonicalPath;
            }
            (ctx as { params: Record<string, string> }).params = res.hit!.params;
            return execMatchedSlot(ctx, resolved);
          }
          storeMatchCache(
            carrier,
            method,
            path,
            resolved,
            res.canonicalPath,
            ctx.originalPath === ctx.path ? path : ctx.originalPath,
            res.hit !== null ? res.hit.params : ctx.params
          );
        } else {
          const prevPath = ctx.path;
          const prevOrig = ctx.originalPath;
          const prevParams = ctx.params;
          const prevCanonicalValuePath = carrier._canonicalValuePath;
          const prevCanonicalForPath = carrier._canonicalForPath;
          const id = matcher.matchRouteId(method, path, ctx, skipCleanStatic);
          if (id === -2) {
            clearGuardCache(ctx);
            return markDotSegmentReject(ctx);
          }
          let resolved: CompiledSlot | undefined;
          if (id >= 2) {
            resolved = baseSlotsById[id];
          } else if (id === -3) {
            const matchPath =
              carrier._canonicalForPath === path && carrier._canonicalValuePath !== undefined
                ? carrier._canonicalValuePath
                : path;
            const hit = matcher.match(method, matchPath);
            if (hit !== null) {
              resolved = resolveOverflowOrDenseSlot(hit.route);
              if (resolved !== undefined) {
                (ctx as { params: Record<string, string> }).params = hit.params;
              }
            }
          }
          if (
            resolved !== undefined &&
            guardOwnsRouteWithPrefixes(assignment, resolved.route, foldedPrefixes)
          ) {
            clearGuardCache(ctx);
            return execMatchedSlot(ctx, resolved);
          }
          storeMatchCache(
            carrier,
            method,
            path,
            resolved,
            ctx.path,
            ctx.originalPath,
            ctx.params
          );
          if (ctx.path !== prevPath) {
            (ctx as { path: string }).path = prevPath;
          }
          if (ctx.originalPath !== prevOrig) {
            (ctx as { originalPath?: string }).originalPath = prevOrig;
          }
          if (ctx.params !== prevParams) {
            (ctx as { params: Record<string, string> }).params = prevParams;
          }
          if (carrier._canonicalValuePath !== prevCanonicalValuePath) {
            carrier._canonicalValuePath = prevCanonicalValuePath;
          }
          if (carrier._canonicalForPath !== prevCanonicalForPath) {
            carrier._canonicalForPath = prevCanonicalForPath;
          }
        }
        return next !== undefined ? next() : RESOLVED_PROMISE;
      });
    }

    const dispatchTerminalGuarded = (ctx: Context): Promise<void> => {
      if (useGuardCache) {
        const cached = GUARD_MATCH_CACHE.get(ctx);
        if (cached !== undefined) {
          GUARD_MATCH_CACHE.delete(ctx);
          if (cached.inputMethod === ctx.method && cached.inputPath === ctx.path) {
            if (cached.slot !== undefined) {
              applyCachedMatch(ctx, cached);
              return execMatchedSlot(ctx, cached.slot);
            }
            return dispatchMiss(ctx);
          }
        }
      }
      return dispatchTerminal(ctx);
    };

    appendStagesWithAfter(fns, rootPreStages, false);
    fns.push(
      rootHasAfter || runningAfter
        ? (ctx: Context): Promise<void> =>
            ctx.responded ? RESOLVED_PROMISE : dispatchTerminalGuarded(ctx)
        : dispatchTerminalGuarded
    );
    return composePipeline(fns, warnDoubleResponse, true);
  };

  const fullDispatch = compileVariant(
    stackModel.guardSegments,
    stackModel.rootPreStages,
    stackModel.postStages
  );

  const publish = matcher?.publishCanonicalPath?.bind(matcher);
  const withPublishedPath = (
    inner: (ctx: Context) => Promise<void>
  ): ((ctx: Context) => Promise<void>) => {
    return (ctx: Context): Promise<void> => {
      const ok =
        publish !== undefined
          ? publish(ctx)
          : matcher === null
            ? publishPathFallback(ctx, caseSensitive, strict)
            : true;
      if (!ok) {
        return markDotSegmentReject(ctx);
      }
      return inner(ctx);
    };
  };

  let rawDispatch = withPublishedPath(fullDispatch);
  const anyBodylessSkip = hasAnyBodylessSkip(stackModel);
  if (anyBodylessSkip) {
    const bodylessGuards: MountSegmentPlan[] = stackModel.guardSegments.map((seg) => ({
      preStages: filterBodylessStages(seg.preStages),
      assignment: seg.assignment,
    }));
    const bodylessDispatch = withPublishedPath(
      compileVariant(
        bodylessGuards,
        filterBodylessStages(stackModel.rootPreStages),
        filterBodylessStages(stackModel.postStages)
      )
    );
    const publishedFull = rawDispatch;
    rawDispatch = (ctx: Context): Promise<void> =>
      isBodylessMethod(ctx.method) ? bodylessDispatch(ctx) : publishedFull(ctx);
  }

  const directGet =
    !hasGlobalPre &&
    !hasUnsafeStatic &&
    !anyBodylessSkip &&
    stackModel.postStages.length === 0 &&
    baseOverflowSlots.size === 0;

  const dispatchRaw = (ctx: Context): Promise<void> => {
    try {
      if (directGet && ctx.method === 'GET') {
        const slot = staticGet.get(ctx.path);
        if (slot !== undefined) return slot.exec(ctx);
      }
      return rawDispatch(ctx);
    } catch (err: unknown) {
      return rejectSyncError(err);
    }
  };

  const dispatchTracked = (ctx: Context): Promise<void> => {
    const pending = dispatchRaw(ctx);
    return pending === RESOLVED_PROMISE ? pending : attachError(pending, ctx);
  };

  return {
    slotsById,
    dispatchRaw,
    dispatchTracked,
  };
}
