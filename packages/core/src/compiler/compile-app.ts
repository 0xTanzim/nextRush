import {
  RESOLVED_PROMISE,
  ROUTE_PATH_RESTORE_KEY,
  RouteCaps,
  StageKind,
  type CompiledApp,
  type CompiledAppIR,
  type CompiledRouteIR,
  type Context,
  type Middleware,
  type Router,
  type StageIR,
} from '@nextrush/types';
import {
  MOUNT_GUARD_OWNERSHIP_KEY,
  assignMountOwnership,
  type MountGuardSpec,
  type MountOwnershipAssignment,
} from '../application-boot';
import {
  compileApplicationCallback,
  handleApplicationError,
  SKIP_ON_BODYLESS,
  type ApplicationPipelineState,
} from '../application-pipeline';
import { rejectSyncError } from '../middleware-fastpaths';
import {
  buildCompiledDispatchPlan,
  guardOwnsRoute,
  isBodylessMethod,
  resetRouteMiss404,
  type CompiledRouteBuildEntry,
  type GlobalStackModel,
  type MountSegmentPlan,
} from './dispatch-plan';
import {
  classifyStageKind,
  compileSlotWithPrefix,
  compileStageExecutor,
} from './stage-executor';
import { createStructuralMatcher, matchingOptionsOf } from './structural-matcher';

export interface CompilableApplication extends ApplicationPipelineState {
  readonly router?: Router;
  readonly middlewareStack: readonly Middleware[];
  readonly _rootRoutesMiddleware?: Middleware;
  readonly _mountGuardMiddlewareS?: readonly Middleware[];
  readonly _mountGuardSpecs?: readonly MountGuardSpec[];
  readonly syncDispatchSafe: boolean;
  compileRunnerCallback(): (ctx: Context) => Promise<void>;
}

const EMPTY_STAGE_LIST: readonly StageIR[] = [];

function fnv1aFeed(hash: number, input: string): number {
  for (let i = 0; i < input.length; i++) {
    hash ^= input.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193) >>> 0;
  }
  return hash;
}

function fnv1aFeedByte(hash: number, code: number): number {
  return Math.imul(hash ^ code, 0x01000193) >>> 0;
}

function toStageIR(mw: Middleware): StageIR {
  const skipOnBodyless =
    (mw as unknown as Record<symbol, boolean | undefined>)[SKIP_ON_BODYLESS] === true;
  return {
    kind: classifyStageKind(mw),
    name: mw.name || 'middleware',
    fn: mw,
    ...(skipOnBodyless ? { skipOnBodyless: true } : {}),
  };
}

function buildGlobalStackModel(
  stack: readonly Middleware[],
  rootMw: Middleware | undefined,
  guards: readonly Middleware[] | undefined,
  rawRoutes: readonly CompiledRouteIR[],
  specs: readonly MountGuardSpec[] | undefined
): GlobalStackModel {
  const computedAssignments =
    specs !== undefined && specs.length > 0
      ? assignMountOwnership(rawRoutes, specs)
      : [];
  const guardSegments: MountSegmentPlan[] = [];
  const beforeRootStages: StageIR[] = [];
  const postStages: StageIR[] = [];
  let deltaStages: StageIR[] = [];
  let sawRoot = false;
  let guardIdx = 0;

  for (const mw of stack) {
    if (rootMw !== undefined && mw === rootMw) {
      sawRoot = true;
      continue;
    }
    if (guards?.includes(mw)) {
      const attached = (mw as unknown as Record<symbol, MountOwnershipAssignment | undefined>)[
        MOUNT_GUARD_OWNERSHIP_KEY
      ];
      const assignment = attached ?? computedAssignments[guardIdx];
      guardIdx++;
      if (assignment !== undefined) {
        guardSegments.push({ preStages: deltaStages, assignment });
        deltaStages = [];
      }
      continue;
    }
    const stage = toStageIR(mw);
    if (sawRoot) {
      postStages.push(stage);
    } else {
      beforeRootStages.push(stage);
      deltaStages.push(stage);
    }
  }

  const fallbackStages = [...beforeRootStages, ...postStages];
  return {
    guardSegments,
    rootPreStages: deltaStages,
    postStages,
    fallbackStages,
    hasGlobalFallback: fallbackStages.length > 0,
  };
}

function resolveRoutePreStages(
  route: CompiledRouteIR,
  model: GlobalStackModel
): readonly StageIR[] {
  const cumulative: StageIR[] = [];
  for (const seg of model.guardSegments) {
    for (const s of seg.preStages) cumulative.push(s);
    if (guardOwnsRoute(seg.assignment, route)) {
      return cumulative;
    }
  }
  for (const s of model.rootPreStages) cumulative.push(s);
  return cumulative;
}

export interface CompileAppOptions {
  readonly runnerManagedErrors?: boolean;
}

export function compileApp(
  app: CompilableApplication,
  options?: CompileAppOptions
): CompiledApp {
  const warnDoubleResponse = !app.isProduction;
  const hasTelemetry = app._telemetryObserver !== undefined;
  const runnerManagedErrors = options?.runnerManagedErrors === true;
  const rawRoutes = app.router?.compileRoutes?.() ?? [];
  const stackModel = buildGlobalStackModel(
    app.middlewareStack,
    app.router !== undefined ? app._rootRoutesMiddleware : undefined,
    app._mountGuardMiddlewareS,
    rawRoutes,
    app._mountGuardSpecs
  );

  const rawCount = rawRoutes.length;
  const compiledRoutes = new Array<CompiledRouteIR>(rawCount);
  let overflowExecutors: Map<string, (ctx: Context) => Promise<void>> | undefined;
  const routeBuildEntries = new Array<CompiledRouteBuildEntry>(rawCount);
  const hasPreStages = stackModel.guardSegments.length > 0 || stackModel.rootPreStages.length > 0;
  let modelHashAcc = 0x811c9dc5;

  for (let idx = 0; idx < rawCount; idx++) {
    const base = rawRoutes[idx]!;
    const routePreStages = hasPreStages ? resolveRoutePreStages(base, stackModel) : EMPTY_STAGE_LIST;
    const mergedStages =
      routePreStages.length === 0 ? base.stages : [...routePreStages, ...base.stages];

    let hasOnion = (base.caps & RouteCaps.HAS_ONION_WRAPPER) !== 0;
    if (!hasOnion) {
      for (const stage of mergedStages) {
        if (stage.kind === StageKind.ONION) {
          hasOnion = true;
          break;
        }
      }
    }

    let caps = base.caps;
    if (hasOnion) caps |= RouteCaps.HAS_ONION_WRAPPER;
    if (hasTelemetry) caps |= RouteCaps.HAS_TELEMETRY;

    const executionTier =
      !hasOnion && !hasTelemetry && routePreStages.length === 0
        ? 'route-first-lean'
        : hasOnion
          ? 'tier1-onion'
          : 'tier1-direct';

    const compiled: CompiledRouteIR =
      routePreStages.length === 0 && caps === base.caps && executionTier === base.executionTier
        ? base
        : {
            ...base,
            caps,
            executionTier,
            stages: mergedStages,
          };
    compiledRoutes[idx] = compiled;
    if (idx > 0) modelHashAcc = fnv1aFeedByte(modelHashAcc, 0x7c);
    modelHashAcc = fnv1aFeed(modelHashAcc, compiled.method);
    modelHashAcc = fnv1aFeedByte(modelHashAcc, 0x3a);
    modelHashAcc = fnv1aFeed(modelHashAcc, compiled.pattern);
    modelHashAcc = fnv1aFeedByte(modelHashAcc, 0x3a);
    modelHashAcc = fnv1aFeed(modelHashAcc, String(compiled.caps));

    const isBodyless = isBodylessMethod(compiled.method);
    const baseStageOpts: { warnDoubleResponse: boolean; isBodyless: boolean; mountPrefix?: string } =
      {
        warnDoubleResponse,
        isBodyless,
      };
    if (compiled.mountPrefix !== undefined) baseStageOpts.mountPrefix = compiled.mountPrefix;
    const baseSlotExec = compileStageExecutor(base.stages, baseStageOpts);
    const activePreStages =
      routePreStages.length === 0
        ? EMPTY_STAGE_LIST
        : isBodyless
          ? routePreStages.filter((s) => s.skipOnBodyless !== true)
          : routePreStages;
    const guardedBaseExec =
      activePreStages.length > 0
        ? (ctx: Context): Promise<void> => {
            resetRouteMiss404(ctx);
            return baseSlotExec(ctx);
          }
        : baseSlotExec;
    const fullSlotExec = compileSlotWithPrefix(activePreStages, guardedBaseExec, warnDoubleResponse);
    const directHandlerOnly =
      base.stages.length === 1 &&
      base.stages[0]!.kind === StageKind.HANDLER &&
      activePreStages.length === 0 &&
      (compiled.mountPrefix === undefined || compiled.mountPrefix === '/') &&
      !hasTelemetry;
    if (compiled.id < 2) {
      (overflowExecutors ??= new Map<string, (ctx: Context) => Promise<void>>()).set(
        `${compiled.method}\0${compiled.pattern}`,
        fullSlotExec
      );
    }
    routeBuildEntries[idx] = directHandlerOnly
      ? { compiled, baseSlotExec, fullSlotExec, directHandlerOnly: true }
      : { compiled, baseSlotExec, fullSlotExec };
  }

  const routerOpts = matchingOptionsOf(app.router);
  const matcher =
    app.router?.compileMatcher?.(compiledRoutes) ??
    (compiledRoutes.length > 0 ? createStructuralMatcher(compiledRoutes, routerOpts) : null);
  const fallbackStages = stackModel.fallbackStages;
  const fallbackExec = compileStageExecutor(fallbackStages, { warnDoubleResponse });

  const rawIr: CompiledAppIR = {
    routes: compiledRoutes,
    fallbackStages,
    hasTelemetry,
    isProduction: app.isProduction,
    strict: routerOpts?.strict === true,
    caseSensitive: routerOpts?.caseSensitive === true,
    modelHash: modelHashAcc.toString(16).padStart(8, '0'),
  };
  const telemetryIrPass = (
    app._telemetryObserver as unknown as Partial<Record<symbol, unknown>> | undefined
  )?.[Symbol.for('nr.telemetryIrPass')] as
    | ((input: CompiledAppIR, obs: unknown) => { readonly ir: CompiledAppIR })
    | undefined;
  const ir: CompiledAppIR =
    telemetryIrPass !== undefined ? telemetryIrPass(rawIr, app._telemetryObserver).ir : rawIr;

  const attachError = (pending: Promise<void>, ctx: Context): Promise<void> => {
    if (pending === RESOLVED_PROMISE) return pending;
    if (app.options.fetch?.onError && app._errorHandler === null) return pending;
    return pending.then(undefined, (err: unknown) => {
      (ctx as unknown as Record<symbol, (() => void) | undefined>)[ROUTE_PATH_RESTORE_KEY]?.();
      return handleApplicationError(app, err, ctx);
    });
  };

  const dispatchPlan = buildCompiledDispatchPlan({
    entries: routeBuildEntries,
    matcher,
    stackModel,
    warnDoubleResponse,
    caseSensitive: ir.caseSensitive,
    attachError,
  });

  let execute: (ctx: Context) => Promise<void>;
  let dispatch: (ctx: Context) => Promise<void>;
  if (matcher === null && app.router !== undefined) {
    const legacyRaw = compileApplicationCallback(
      app.middlewareStack as Middleware[],
      app._rootRoutesMiddleware,
      app,
      true
    );
    execute = legacyRaw;
    dispatch = runnerManagedErrors
      ? legacyRaw
      : (ctx: Context): Promise<void> => attachError(legacyRaw(ctx), ctx);
  } else {
    execute = dispatchPlan.dispatchRaw;
    dispatch = runnerManagedErrors ? dispatchPlan.dispatchRaw : dispatchPlan.dispatchTracked;
  }

  return {
    ir,
    matcher,
    syncDispatchSafe: app.syncDispatchSafe,
    hasGlobalFallback: stackModel.hasGlobalFallback,
    hasTelemetry,
    slotsById: dispatchPlan.slotsById,
    dispatch,
    execute,
    executeRoute(route: CompiledRouteIR, ctx: Context): Promise<void> {
      resetRouteMiss404(ctx);
      const exec =
        (route.id >= 2
          ? dispatchPlan.slotsById[route.id]?.exec
          : overflowExecutors?.get(`${route.method}\0${route.pattern}`)) ?? fallbackExec;
      try {
        const pending = exec(ctx);
        return runnerManagedErrors || pending === RESOLVED_PROMISE
          ? pending
          : attachError(pending, ctx);
      } catch (err: unknown) {
        const rejected = rejectSyncError(err);
        return runnerManagedErrors ? rejected : attachError(rejected, ctx);
      }
    },
    executeFallback(ctx: Context): Promise<void> {
      try {
        const pending = fallbackExec(ctx);
        return runnerManagedErrors || pending === RESOLVED_PROMISE
          ? pending
          : attachError(pending, ctx);
      } catch (err: unknown) {
        const rejected = rejectSyncError(err);
        return runnerManagedErrors ? rejected : attachError(rejected, ctx);
      }
    },
    handleError(error: unknown, ctx: Context): Promise<void> {
      return handleApplicationError(app, error, ctx);
    },
  };
}
