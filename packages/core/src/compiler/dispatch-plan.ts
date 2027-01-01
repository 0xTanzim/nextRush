import { DISPATCH_SETTLED_SYNC, DYNAMIC_OVERFLOW_ROUTE_ID, StageKind, UNMATCHED_ROUTE_ID } from '@nextrush/stage-meta';
import type {
  CompiledMatcher,
  CompiledRouteIR,
  CompiledSlot,
  Context,
  DirectStaticGetTable,
  DirectStaticPostTable,
  DispatchMarkerCarrier,
  HttpMethod,
  RouteHandler,
  StageIR,
} from '@nextrush/types';
import { isBodylessMethod } from '@nextrush/http-codec/http';
import { RESOLVED_PROMISE } from '@nextrush/http-codec/thenable';
import { compileSlotWithPrefix, compileStageExecutor, rejectSyncError, resetRouteMiss404 } from '@nextrush/stage/exec';
import {
  compileMountSeq,
  type MountSegmentPlan,
  type MountSeqTable,
} from './mount-seq-dispatch';
import {
  markDotSegmentReject,
  publishPathFallback,
  resolveMatchOnly,
} from './dispatch-path-helpers';

const EMPTY_PARAMS: Record<string, string> = Object.freeze(
  Object.create(null) as Record<string, string>
);
const DOT_REJECT_SENTINEL = {} as unknown as CompiledSlot;

export type { MountSegmentPlan };

export interface GlobalStackModel {
  readonly guardSegments: readonly MountSegmentPlan[];
  readonly rootPreStages: readonly StageIR[];
  readonly postStages: readonly StageIR[];
  readonly fallbackStages: readonly StageIR[];
  readonly hasGlobalFallback: boolean;
  readonly hasUnbakedMounts?: boolean;
  readonly routeMountSeq?: MountSeqTable;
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
  readonly directStaticGet?: DirectStaticGetTable;
  readonly directStaticPost?: DirectStaticPostTable;
  readonly dispatchRaw: (ctx: Context) => Promise<void>;
  readonly dispatchTracked: (ctx: Context) => Promise<void>;
}

function execMatchedSlot(ctx: Context, slot: CompiledSlot): Promise<void> {
  resetRouteMiss404(ctx);
  return slot.exec(ctx);
}

export { isBodylessMethod };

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
        baseSlotsById[compiled.id] = directHandlerOnly
          ? { route: compiled, exec: baseSlotExec, directHandlerOnly: true }
          : { route: compiled, exec: baseSlotExec };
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
  const directGetHandlers = new Map<string, RouteHandler>();
  const staticPost = new Map<string, CompiledSlot>();
  const directPostSlots = new Map<string, CompiledSlot>();
  const directPostHandlers = new Map<string, RouteHandler>();
  const staticOther = new Map<HttpMethod, Map<string, CompiledSlot>>();
  let staticGetMaxLen = -1;
  let staticGetLenMask = 0;
  let directGetMaxLen = -1;
  let directGetLenMask = 0;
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
      if (slot.directHandlerOnly === true) {
        const stages = slot.route.stages;
        let directFn: RouteHandler | undefined;
        if (stages.length === 1) {
          directFn = stages[0]!.fn;
        } else if (stages.length > 1) {
          const lastIdx = stages.length - 1;
          const lastStage = stages[lastIdx]!;
          if (lastStage.kind === StageKind.HANDLER && lastStage.fn === slot.route.handler) {
            let allSkip = true;
            for (let i = 0; i < lastIdx; i++) {
              if (stages[i]!.skipOnBodyless !== true) {
                allSkip = false;
                break;
              }
            }
            if (allSkip) directFn = lastStage.fn;
          }
        }
        if (typeof directFn === 'function') {
          if (len > directGetMaxLen) directGetMaxLen = len;
          directGetLenMask |= 1 << (len & 31);
          directGetHandlers.set(key, directFn);
        }
      }
    } else if (method === 'POST') {
      const len = key.length;
      if (len > staticPostMaxLen) staticPostMaxLen = len;
      staticPostLenMask |= 1 << (len & 31);
      staticPost.set(key, slot);
      const fullSlot = slotsById[routeId];
      if (fullSlot !== undefined) {
        directPostSlots.set(key, fullSlot);
        if (
          fullSlot.directHandlerOnly === true &&
          fullSlot.route.stages.length === 1 &&
          fullSlot.route.stages[0]!.kind === StageKind.HANDLER &&
          typeof fullSlot.route.stages[0]!.fn === 'function'
        ) {
          directPostHandlers.set(key, fullSlot.route.stages[0]!.fn);
        }
      }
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
        (ctx as { params: Record<string, string> }).params = EMPTY_PARAMS;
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

    const tryDefault405 = (ctx: Context, method: string, path: string): boolean => {
      const carrier = ctx as Context & { _canonicalValuePath?: string; _canonicalForPath?: string };
      const matchPath =
        carrier._canonicalForPath === path && carrier._canonicalValuePath !== undefined
          ? carrier._canonicalValuePath
          : path;
      const info = matcher.findAllowed(matchPath) as {
        readonly allowed: readonly string[];
        readonly allowHeader: string;
        readonly acceptQuery?: string;
      };
      if (info.allowed.length === 0 || info.allowed.includes(method)) {
        return false;
      }
      ctx.set('Allow', info.allowHeader);
      if (info.acceptQuery !== undefined && info.acceptQuery.length > 0) {
        ctx.set('Accept-Query', info.acceptQuery);
      }
      ctx.status = 405;
      (ctx as Context & DispatchMarkerCarrier)[DISPATCH_SETTLED_SYNC] = true;
      return true;
    };

    const dispatchMiss = (ctx: Context): Promise<void> => {
      if (postExec !== undefined) {
        if (ctx.status === 200) {
          (ctx as { _routeMiss404?: boolean })._routeMiss404 = true;
        }
        ctx.status = 404;
        return postExec(ctx);
      }
      if (ctx.status === 200) {
        if (ctx.method !== 'OPTIONS' && tryDefault405(ctx, ctx.method, ctx.path)) {
          return RESOLVED_PROMISE;
        }
        (ctx as { _routeMiss404?: boolean })._routeMiss404 = true;
      }
      ctx.status = 404;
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

    return compileMountSeq(
      guardSegments,
      rootPreStages,
      stackModel.routeMountSeq,
      warnDoubleResponse,
      (ctx) => {
        const slot = resolveSlotAny(ctx);
        if (slot === DOT_REJECT_SENTINEL) {
          void markDotSegmentReject(ctx);
          return null;
        }
        return slot;
      },
      execMatchedSlot,
      dispatchMiss
    );
  };

  const fullDispatch = compileVariant(
    stackModel.guardSegments,
    stackModel.rootPreStages,
    stackModel.postStages
  );

  const hasPublish = matcher?.publishCanonicalPath !== undefined;
  const withPublishedPath = (
    inner: (ctx: Context) => Promise<void>
  ): ((ctx: Context) => Promise<void>) => {
    return (ctx: Context): Promise<void> => {
      const ok = hasPublish
        ? matcher.publishCanonicalPath!(ctx)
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
  let getMissFallbackDispatch = fullDispatch;
  const anyBodylessSkip = hasAnyBodylessSkip(stackModel);
  if (anyBodylessSkip) {
    const bodylessGuards: MountSegmentPlan[] = stackModel.guardSegments.map((seg) => ({
      ...seg,
      preStages: filterBodylessStages(seg.preStages),
    }));
    const bodylessInner = compileVariant(
      bodylessGuards,
      filterBodylessStages(stackModel.rootPreStages),
      filterBodylessStages(stackModel.postStages)
    );
    getMissFallbackDispatch = bodylessInner;
    const bodylessDispatch = withPublishedPath(bodylessInner);
    const publishedFull = rawDispatch;
    rawDispatch = (ctx: Context): Promise<void> =>
      isBodylessMethod(ctx.method) ? bodylessDispatch(ctx) : publishedFull(ctx);
  }

  const hasBodylessGlobalPre =
    stackModel.rootPreStages.some((s) => s.skipOnBodyless !== true) ||
    stackModel.guardSegments.some((seg) => seg.preStages.some((s) => s.skipOnBodyless !== true));
  const hasBodylessPost = stackModel.postStages.some((s) => s.skipOnBodyless !== true);

  const directGet =
    !hasBodylessGlobalPre &&
    !hasUnsafeStatic &&
    !hasBodylessPost &&
    baseOverflowSlots.size === 0;

  const isPureDirectGet = directGet && matcher !== null && !hasBodylessGlobalPre;

  const rawDispatchDirectGetMiss = (ctx: Context): Promise<void> => {
    const prePath = ctx.path;
    const ok = hasPublish ? matcher.publishCanonicalPath!(ctx) : true;
    if (!ok) {
      return markDotSegmentReject(ctx);
    }
    if (ctx.path === prePath) {
      const slot = resolveDynamicOrFallback('GET', prePath, ctx, skipCleanStatic);
      if (slot === DOT_REJECT_SENTINEL) {
        return markDotSegmentReject(ctx);
      }
      if (slot !== undefined) {
        return execMatchedSlot(ctx, slot);
      }
      if (ctx.status === 200) {
        if (matcher !== null) {
          const carrier = ctx as Context & { _canonicalValuePath?: string; _canonicalForPath?: string };
          const matchPath =
            carrier._canonicalForPath === prePath && carrier._canonicalValuePath !== undefined
              ? carrier._canonicalValuePath
              : prePath;
          const info = matcher.findAllowed(matchPath) as {
            readonly allowed: readonly string[];
            readonly allowHeader: string;
            readonly acceptQuery?: string;
          };
          if (info.allowed.length > 0 && !info.allowed.includes('GET')) {
            ctx.set('Allow', info.allowHeader);
            if (info.acceptQuery !== undefined && info.acceptQuery.length > 0) {
              ctx.set('Accept-Query', info.acceptQuery);
            }
            ctx.status = 405;
            (ctx as Context & DispatchMarkerCarrier)[DISPATCH_SETTLED_SYNC] = true;
            return RESOLVED_PROMISE;
          }
        }
        (ctx as { _routeMiss404?: boolean })._routeMiss404 = true;
      }
      ctx.status = 404;
      (ctx as Context & DispatchMarkerCarrier)[DISPATCH_SETTLED_SYNC] = true;
      return RESOLVED_PROMISE;
    }
    return getMissFallbackDispatch(ctx);
  };

  const getMissDispatch = isPureDirectGet ? rawDispatchDirectGetMiss : rawDispatch;

  const dispatchDirectGet = (ctx: Context): Promise<void> => {
    const path = ctx.path;
    const len = path.length;
    if (len <= staticGetMaxLen && ((staticGetLenMask >>> (len & 31)) & 1) !== 0) {
      const slot = staticGet.get(path);
      if (slot !== undefined) return slot.exec(ctx);
    }
    return getMissDispatch(ctx);
  };

  const dispatchRaw = (ctx: Context): Promise<void> => {
    try {
      return directGet && ctx.method === 'GET' ? dispatchDirectGet(ctx) : rawDispatch(ctx);
    } catch (err: unknown) {
      return rejectSyncError(err);
    }
  };

  const dispatchTracked = (ctx: Context): Promise<void> => {
    const pending = dispatchRaw(ctx);
    return pending === RESOLVED_PROMISE ? pending : attachError(pending, ctx);
  };

  const directStaticGet: DirectStaticGetTable | undefined =
    directGet && directGetHandlers.size > 0
      ? { maxLen: directGetMaxLen, lenMask: directGetLenMask, handlers: directGetHandlers }
      : undefined;

  const directStaticPost: DirectStaticPostTable | undefined =
    matcher !== null &&
    !hasUnsafeStatic &&
    stackModel.postStages.length === 0 &&
    !stackModel.hasUnbakedMounts &&
    baseOverflowSlots.size === 0 &&
    directPostSlots.size > 0
      ? directPostHandlers.size > 0
        ? {
            maxLen: staticPostMaxLen,
            lenMask: staticPostLenMask,
            slots: directPostSlots,
            handlers: directPostHandlers,
          }
        : {
            maxLen: staticPostMaxLen,
            lenMask: staticPostLenMask,
            slots: directPostSlots,
          }
      : undefined;

  return {
    slotsById,
    directStaticGet,
    directStaticPost,
    dispatchRaw,
    dispatchTracked,
  };
}
