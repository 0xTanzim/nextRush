import {
  CURRENT_IR_SCHEMA_VERSION,
  ROUTE_PATH_RESTORE_KEY,
  RouteCaps,
  StageKind,
} from '@nextrush/stage-meta';
import type {
  CompiledApp,
  CompiledAppIR,
  CompiledRouteIR,
  Context,
  GlobalStackStages,
  Router,
  StageIR,
  TelemetryEnvelopeHooks,
} from '@nextrush/types';
import { RESOLVED_PROMISE } from '@nextrush/http-codec/thenable';
import { methodToId } from '@nextrush/http-codec/http';
import { DEFAULT_PLAN_OBSERVERS } from './telemetry-plan-observer';
import {
  createMetaCycleChecker,
  freezeRouteArrays,
  runPlanObservers,
  verifyAndFreezeRouteMeta,
  verifyRouteHandlerParity,
  verifyRouteSafetyFloor,
  verifyStageList,
  type PlanObserver,
} from './plan-builder';
import { handleApplicationError, type ApplicationPipelineState } from '../application-pipeline';

import {
  buildCompiledDispatchPlan,
  isBodylessMethod,
  type CompiledRouteBuildEntry,
  type GlobalStackModel,
} from './dispatch-plan';
import { compileSlotWithPrefix, compileStageExecutor, rejectSyncError, resetRouteMiss404 } from '@nextrush/stage/exec';
import {
  buildSegmentStackModel,
  resolveRoutePreStages,
  type PipelineSegment,
} from './pipeline-segments';
import { assertCompiledMatcher, assertCompiledRoutes, assertCompilableRouter, matchingOptionsOf } from './router-options';
import {
  createTelemetryEnvelope,
  finalizeTelemetryCarrier,
  readTelemetryCarrier,
} from './telemetry-envelope';

export interface CompilableApplication extends ApplicationPipelineState {
  readonly router?: Router;
  readonly _segments: readonly PipelineSegment[];
  readonly _planObservers?: readonly PlanObserver[];
  compileRunnerCallback(): (ctx: Context) => Promise<void>;
}

const EMPTY_STAGE_LIST: readonly StageIR[] = [];

function verifyCompiledAppFast(
  routes: CompiledRouteIR[],
  fallbackStages: readonly StageIR[],
  stackModel: GlobalStackModel,
  keyCtx: { readonly caseSensitive: boolean; readonly strict: boolean }
): void {
  const seenIds = routes.length > 1 ? new Set<number>() : undefined;
  const seenKeys = routes.length > 1 ? new Set<string>() : undefined;
  const seenStages = new Set<object>();
  const checkMetaCycle = createMetaCycleChecker();
  const guards = stackModel.guardSegments;
  for (let i = 0; i < routes.length; i++) {
    const r = routes[i]!;
    const label = `${r.method} ${r.pattern}`;
    verifyRouteSafetyFloor(r, label, seenIds, seenKeys, keyCtx, guards);
    const { hCount, hFn, onion } = verifyStageList(
      r.stages,
      label,
      false,
      seenStages,
      undefined,
      checkMetaCycle
    );
    verifyRouteHandlerParity(r, hCount, hFn, onion, label);
    const frozenMeta = verifyAndFreezeRouteMeta(r, label, checkMetaCycle);
    freezeRouteArrays(r, r.stages);
    routes[i] = Object.freeze(frozenMeta !== undefined ? { ...r, metadata: frozenMeta } : r);
  }
  if (fallbackStages.length > 0) {
    verifyStageList(fallbackStages, 'fallback', true, seenStages, undefined, checkMetaCycle);
  }
  Object.freeze(routes);
  Object.freeze(fallbackStages);
}

export interface CompileAppOptions {
  readonly runnerManagedErrors?: boolean;
  readonly extraObservers?: readonly PlanObserver[];
}

function resolveEffectiveRouterAndSegments(app: CompilableApplication): {
  router: Router | undefined;
  segments: PipelineSegment[];
  precompiledRoutes: readonly CompiledRouteIR[] | undefined;
} {
  const segments = app._segments.slice();
  if (app.router !== undefined) {
    return { router: app.router, segments, precompiledRoutes: undefined };
  }
  let rootMountIdx = -1;
  let unbakedCount = 0;
  for (let i = 0; i < segments.length; i++) {
    const seg = segments[i]!;
    if (seg.kind === 'unbaked-mount') {
      unbakedCount++;
      if (seg.prefixes.length === 1 && seg.prefixes[0] === '/') {
        rootMountIdx = i;
      }
    }
  }
  if (unbakedCount !== 1 || rootMountIdx === -1) {
    return { router: undefined, segments, precompiledRoutes: undefined };
  }
  const candidate = segments[rootMountIdx] as Extract<PipelineSegment, { kind: 'unbaked-mount' }>;
  const subRouter = candidate.router;
  if (
    typeof subRouter.compileRoutes !== 'function' ||
    typeof subRouter.compileMatcher !== 'function'
  ) {
    return { router: undefined, segments, precompiledRoutes: undefined };
  }
  if ((matchingOptionsOf(subRouter)?.prefix ?? '') !== '') {
    return { router: undefined, segments, precompiledRoutes: undefined };
  }
  const precompiledRoutes = assertCompiledRoutes(subRouter.compileRoutes(), 'app.compile()');
  if (precompiledRoutes.length === 0) {
    return { router: undefined, segments, precompiledRoutes: undefined };
  }
  segments[rootMountIdx] = { kind: 'root', seq: candidate.seq };
  return { router: subRouter, segments, precompiledRoutes };
}

export function compileApp(
  app: CompilableApplication,
  options?: CompileAppOptions
): CompiledApp {
  const warnDoubleResponse = !app.isProduction;
  const hasTelemetry = app._telemetryObserver !== undefined;
  const runnerManagedErrors = options?.runnerManagedErrors === true;
  const {
    router: effectiveRouter,
    segments: effectiveSegments,
    precompiledRoutes,
  } = resolveEffectiveRouterAndSegments(app);
  if (effectiveRouter !== undefined) {
    assertCompilableRouter(effectiveRouter, 'app.compile()');
  }
  const rawRoutes =
    precompiledRoutes ??
    (effectiveRouter !== undefined
      ? assertCompiledRoutes(effectiveRouter.compileRoutes(), 'app.compile()')
      : []);
  const routerOpts = matchingOptionsOf(effectiveRouter);
  const mountCaseSensitive = routerOpts?.caseSensitive === true;
  let stackModel = buildSegmentStackModel(effectiveSegments, rawRoutes, mountCaseSensitive);

  const rawCount = rawRoutes.length;
  const compiledRoutes = new Array<CompiledRouteIR>(rawCount);
  let overflowExecutors: Map<string, (ctx: Context) => Promise<void>> | undefined;
  const routeBuildEntries = new Array<CompiledRouteBuildEntry>(rawCount);
  const hasPreStages =
    stackModel.rootPreStages.length > 0 ||
    stackModel.guardSegments.some((seg) => seg.preStages.length > 0);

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
  }

  const fallbackStages = stackModel.fallbackStages;

  const rawIr: CompiledAppIR = {
    irSchemaVersion: CURRENT_IR_SCHEMA_VERSION,
    routes: compiledRoutes,
    fallbackStages,
    hasTelemetry,
    isProduction: app.isProduction,
    strict: routerOpts?.strict === true,
    caseSensitive: routerOpts?.caseSensitive === true,
  };
  const registeredObservers = app._planObservers;
  const extraObservers = options?.extraObservers;
  const hasObservers =
    (registeredObservers !== undefined && registeredObservers.length > 0) ||
    (extraObservers !== undefined && extraObservers.length > 0);
  let ir: CompiledAppIR;
  let effectiveHasTelemetry: boolean;
  let envelopeHooks: TelemetryEnvelopeHooks | undefined;
  let diagnostics: readonly import('@nextrush/types').IrDiagnostic[] | undefined;

  if (!hasObservers && !hasTelemetry) {
    verifyCompiledAppFast(compiledRoutes, fallbackStages, stackModel, {
      caseSensitive: rawIr.caseSensitive,
      strict: rawIr.strict,
    });
    ir = Object.freeze(rawIr);
    effectiveHasTelemetry = false;
  } else {
    const stackStagesInput: GlobalStackStages = {
      guardPreStages: stackModel.guardSegments.map((seg) => seg.preStages),
      rootPreStages: stackModel.rootPreStages,
      postStages: stackModel.postStages,
      fallbackStages: stackModel.fallbackStages,
    };
    const observers = hasObservers
      ? [...DEFAULT_PLAN_OBSERVERS, ...(registeredObservers ?? []), ...(extraObservers ?? [])]
      : DEFAULT_PLAN_OBSERVERS;
    const sealedPlan = runPlanObservers(rawIr, observers, {
      app,
      stackStages: stackStagesInput,
      stackModel,
      hasGlobalFallback: stackModel.hasGlobalFallback,
    });
    ir = sealedPlan.ir;
    effectiveHasTelemetry = ir.hasTelemetry;
    envelopeHooks = sealedPlan.envelopeHooks;
    if (sealedPlan.diagnostics.length > 0) {
      diagnostics = sealedPlan.diagnostics;
    }
    const stackStagesChanged = sealedPlan.stackStages !== stackStagesInput;
    if (stackStagesChanged) {
      const wrapped = sealedPlan.stackStages;
      stackModel = {
        ...stackModel,
        guardSegments: stackModel.guardSegments.map((seg, i) => ({
          ...seg,
          preStages: [...(wrapped.guardPreStages[i] ?? seg.preStages)],
        })),
        rootPreStages: [...wrapped.rootPreStages],
        postStages: [...wrapped.postStages],
        fallbackStages: [...wrapped.fallbackStages],
        hasGlobalFallback: wrapped.fallbackStages.length > 0,
      };
    }
  }

  const postHasPreStages =
    stackModel.rootPreStages.length > 0 ||
    stackModel.guardSegments.some((seg) => seg.preStages.length > 0);

  const syncDispatchSafe =
    !effectiveHasTelemetry &&
    !stackModel.hasGlobalFallback &&
    ir.fallbackStages.length === 0 &&
    !postHasPreStages &&
    !stackModel.hasUnbakedMounts &&
    effectiveRouter !== undefined;

  const observer = app._telemetryObserver;
  const mountEquivalence =
    effectiveRouter !== undefined && typeof effectiveRouter.matchesMountPrefix === 'function'
      ? (path: string, prefix: string) => effectiveRouter.matchesMountPrefix!(path, prefix)
      : undefined;
  for (let idx = 0; idx < ir.routes.length; idx++) {
    const compiled = ir.routes[idx]!;
    const resolvedPreStages = postHasPreStages ? resolveRoutePreStages(compiled, stackModel) : EMPTY_STAGE_LIST;
    const isBodyless = isBodylessMethod(compiled.method);
    const baseStageOpts: {
      warnDoubleResponse: boolean;
      isBodyless: boolean;
      mountPrefix?: string;
      resolveMountPath?: (path: string) => string | undefined;
      mountCaseSensitive?: boolean;
    } = {
      warnDoubleResponse,
      isBodyless,
      mountCaseSensitive,
    };
    if (compiled.mountPrefix !== undefined) {
      baseStageOpts.mountPrefix = compiled.mountPrefix;
      if (mountEquivalence !== undefined) {
        const mountPrefix = compiled.mountPrefix;
        baseStageOpts.resolveMountPath = (path: string): string | undefined =>
          mountEquivalence.call(effectiveRouter, path, mountPrefix);
      }
    }
    const preStages = resolvedPreStages;
    const localStages = resolvedPreStages.length === 0
      ? compiled.stages
      : compiled.stages.slice(resolvedPreStages.length);
    let baseSlotExec = compileStageExecutor(localStages, baseStageOpts);
    if (observer?.onRouteMatched !== undefined) {
      const routeId = compiled.id;
      const routePattern = compiled.pattern;
      const matchedObserver = observer;
      const innerBase = baseSlotExec;
      baseSlotExec = (ctx: Context): Promise<void> => {
        const carrier = readTelemetryCarrier(ctx);
        if (carrier !== undefined) {
          matchedObserver.onRouteMatched?.(
            carrier.token,
            routeId,
            routePattern,
            methodToId(ctx.method)
          );
        }
        return innerBase(ctx);
      };
    }
    const activePreStages =
      preStages.length === 0
        ? EMPTY_STAGE_LIST
        : isBodyless
          ? preStages.filter((s) => s.skipOnBodyless !== true)
          : preStages;
    const guardedBaseExec =
      activePreStages.length > 0
        ? (ctx: Context): Promise<void> => {
            resetRouteMiss404(ctx);
            return baseSlotExec(ctx);
          }
        : baseSlotExec;
    const fullSlotExec = compileSlotWithPrefix(activePreStages, guardedBaseExec, warnDoubleResponse);
    const directHandlerOnly =
      localStages.length === 1 &&
      localStages[0]!.kind === StageKind.HANDLER &&
      activePreStages.length === 0 &&
      (compiled.mountPrefix === undefined || compiled.mountPrefix === '/') &&
      !effectiveHasTelemetry;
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

  const matcher =
    effectiveRouter !== undefined
      ? assertCompiledMatcher(effectiveRouter.compileMatcher(ir.routes), 'app.compile()')
      : null;
  const fallbackExec = compileStageExecutor(ir.fallbackStages, { warnDoubleResponse });

  const attachError = (
    pending: Promise<void>,
    ctx: Context,
    finalizeOnBypass = true
  ): Promise<void> => {
    if (pending === RESOLVED_PROMISE) return pending;
    if (app.options.fetch?.onError && app._errorHandler === null) {
      if (!finalizeOnBypass) return pending;
      return pending.then(undefined, (err: unknown) => {
        finalizeTelemetryCarrier(ctx, ctx.status >= 400 ? ctx.status : 500, err);
        throw err;
      });
    }
    return pending.then(undefined, (err: unknown) => {
      (ctx as unknown as Record<symbol, (() => void) | undefined>)[ROUTE_PATH_RESTORE_KEY]?.();
      return handleApplicationError(app, err, ctx).then(
        () => {
          finalizeTelemetryCarrier(ctx, ctx.status || 500, err);
        },
        (fatal: unknown) => {
          finalizeTelemetryCarrier(ctx, ctx.status || 500, fatal);
          throw fatal;
        }
      );
    });
  };

  const dispatchPlan = buildCompiledDispatchPlan({
    entries: routeBuildEntries,
    matcher,
    stackModel,
    warnDoubleResponse,
    caseSensitive: ir.caseSensitive,
    strict: ir.strict,
    attachError,
  });

  const wrapEnvelope =
    effectiveHasTelemetry && observer !== undefined
      ? createTelemetryEnvelope({
          observer,
          hooks: envelopeHooks,
          runnerManagedErrors: true,
          isProduction: ir.isProduction,
        })
      : undefined;

  const rawExecute = dispatchPlan.dispatchRaw;
  const trackedDispatch = dispatchPlan.dispatchTracked;
  const execute = wrapEnvelope !== undefined ? wrapEnvelope(rawExecute) : rawExecute;
  const dispatch =
    wrapEnvelope !== undefined
      ? wrapEnvelope(runnerManagedErrors ? rawExecute : trackedDispatch)
      : runnerManagedErrors
        ? rawExecute
        : trackedDispatch;

  const compiledApp: CompiledApp = {
    ir,
    matcher,
    syncDispatchSafe,
    hasGlobalFallback: stackModel.hasGlobalFallback,
    hasTelemetry: effectiveHasTelemetry,
    slotsById: dispatchPlan.slotsById,
    directStaticGet: !effectiveHasTelemetry ? dispatchPlan.directStaticGet : undefined,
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
          : attachError(pending, ctx, false);
      } catch (err: unknown) {
        const rejected = rejectSyncError(err);
        return runnerManagedErrors ? rejected : attachError(rejected, ctx, false);
      }
    },
    executeFallback(ctx: Context): Promise<void> {
      try {
        const pending = fallbackExec(ctx);
        return runnerManagedErrors || pending === RESOLVED_PROMISE
          ? pending
          : attachError(pending, ctx, false);
      } catch (err: unknown) {
        const rejected = rejectSyncError(err);
        return runnerManagedErrors ? rejected : attachError(rejected, ctx, false);
      }
    },
    handleError(error: unknown, ctx: Context): Promise<void> {
      return handleApplicationError(app, error, ctx);
    },
    finalizeTelemetry(ctx: Context, statusCode: number, error?: unknown): void {
      finalizeTelemetryCarrier(ctx, statusCode, error);
    },
  };
  return diagnostics !== undefined ? { ...compiledApp, diagnostics } : compiledApp;
}
