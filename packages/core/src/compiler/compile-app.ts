import { CURRENT_IR_SCHEMA_VERSION, ROUTE_PATH_RESTORE_KEY, RouteCaps, StageKind } from '@nextrush/stage-meta';
import type {
  CompiledApp,
  CompiledAppIR,
  CompiledRouteIR,
  Context,
  GlobalStackStages,
  IrPass,
  Router,
  StageIR,
  TelemetryEnvelopeHooks,
} from '@nextrush/types';
import { RESOLVED_PROMISE } from '@nextrush/http-codec/thenable';
import { NextRushError } from '@nextrush/errors';
import { methodToId } from '@nextrush/http-codec/http';
import { PASS_REGISTRY, runIrPasses, snapshotStructuralIr } from './pass-manager';
import { verifyIR } from './verify-ir';
import { handleApplicationError, type ApplicationPipelineState } from '../application-pipeline';

import {
  buildCompiledDispatchPlan,
  isBodylessMethod,
  type CompiledRouteBuildEntry,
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
  readonly _irPasses?: readonly IrPass[];
  compileRunnerCallback(): (ctx: Context) => Promise<void>;
}

const EMPTY_STAGE_LIST: readonly StageIR[] = [];

export interface CompileAppOptions {
  readonly runnerManagedErrors?: boolean;
  readonly extraPasses?: readonly IrPass[];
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
  const prePassStackModel = stackModel;
  const prePassSnapshot = snapshotStructuralIr(rawIr);
  const stackStagesInput: GlobalStackStages = {
    guardPreStages: stackModel.guardSegments.map((seg) => seg.preStages),
    rootPreStages: stackModel.rootPreStages,
    postStages: stackModel.postStages,
    fallbackStages: stackModel.fallbackStages,
  };
  const registeredPasses = app._irPasses;
  const extraPasses = options?.extraPasses;
  const passes =
    (registeredPasses !== undefined && registeredPasses.length > 0) ||
    (extraPasses !== undefined && extraPasses.length > 0)
      ? [...PASS_REGISTRY, ...(registeredPasses ?? []), ...(extraPasses ?? [])]
      : PASS_REGISTRY;
  const passResult = runIrPasses(rawIr, passes, { app, stackStages: stackStagesInput });
  let ir: CompiledAppIR = passResult.ir;
  const envelopeHooks: TelemetryEnvelopeHooks | undefined = passResult.envelopeHooks;
  const stackStagesChanged = passResult.stackStages !== stackStagesInput;
  if (stackStagesChanged) {
    const wrapped = passResult.stackStages;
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

  const postHasPreStages =
    stackModel.rootPreStages.length > 0 ||
    stackModel.guardSegments.some((seg) => seg.preStages.length > 0);

  if (stackStagesChanged) {
    const syncedRoutes = ir.routes.map((route) => {
      const originalPreStages = hasPreStages ? resolveRoutePreStages(route, prePassStackModel) : EMPTY_STAGE_LIST;
      const originalPreLen = originalPreStages.length;
      const resolvedPreStages = postHasPreStages ? resolveRoutePreStages(route, stackModel) : EMPTY_STAGE_LIST;
      let preStagesMatch = resolvedPreStages.length === originalPreLen;
      if (preStagesMatch) {
        for (let i = 0; i < resolvedPreStages.length; i++) {
          const cur = route.stages[i];
          const next = resolvedPreStages[i]!;
          if (
            cur === undefined ||
            cur.fn !== next.fn ||
            cur.kind !== next.kind ||
            (cur.effects ?? 0) !== (next.effects ?? 0) ||
            Boolean(cur.skipOnBodyless) !== Boolean(next.skipOnBodyless)
          ) {
            preStagesMatch = false;
            break;
          }
        }
      }
      if (preStagesMatch) return route;
      const localStages = originalPreLen === 0 ? route.stages : route.stages.slice(originalPreLen);
      const mergedStages =
        resolvedPreStages.length === 0 ? localStages : [...resolvedPreStages, ...localStages];
      return {
        ...route,
        stages: mergedStages,
      };
    });
    if (syncedRoutes.some((r, i) => r !== ir.routes[i])) {
      ir = {
        ...ir,
        routes: syncedRoutes,
      };
    }
  }

  const syncDispatchSafe =
    !hasTelemetry &&
    !stackModel.hasGlobalFallback &&
    ir.fallbackStages.length === 0 &&
    !postHasPreStages &&
    !stackModel.hasUnbakedMounts &&
    effectiveRouter !== undefined;

  verifyIR(ir, {
    stage: 'final',
    syncDispatchSafe,
    hasGlobalFallback: stackModel.hasGlobalFallback,
    stackModel,
    prevIr: prePassSnapshot,
  });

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
    if (localStages.filter((stage) => stage.kind === StageKind.HANDLER).length !== 1) {
      throw new NextRushError(`NR_IR_INVARIANT_VIOLATION: route ${compiled.method} ${compiled.pattern} must retain exactly one local HANDLER stage`, {
        status: 500,
        code: 'NR_IR_INVARIANT_VIOLATION',
        fix: 'Preserve the route HANDLER stage when transforming compiler IR.',
      });
    }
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
    hasTelemetry && observer !== undefined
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
    hasTelemetry,
    slotsById: dispatchPlan.slotsById,
    directStaticGet: !hasTelemetry ? dispatchPlan.directStaticGet : undefined,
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
  return passResult.diagnostics.length > 0
    ? { ...compiledApp, diagnostics: passResult.diagnostics }
    : compiledApp;
}
