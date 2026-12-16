import {
  MIDDLEWARE_NAME_KEY,
  RESOLVED_PROMISE,
  ROUTER_DIRECT_DISPATCH,
  ROUTE_PATH_RESTORE_KEY,
  RouteCaps,
  SKIP_ON_BODYLESS,
  StageKind,
  methodToId,
  type CompiledApp,
  type CompiledAppIR,
  type CompiledRouteIR,
  type Context,
  type GlobalStackStages,
  type Middleware,
  type Router,
  type StageIR,
  type TelemetryEnvelopeHooks,
  type TelemetryIRPassResult,
} from '@nextrush/types';
import {
  MOUNT_GUARD_OWNERSHIP_KEY,
  assignMountOwnership,
  type MountGuardSpec,
  type MountOwnershipAssignment,
} from '../application-boot';
import { handleApplicationError, type ApplicationPipelineState } from '../application-pipeline';

import {
  buildCompiledDispatchPlan,
  guardOwnsRoute,
  isBodylessMethod,
  type CompiledRouteBuildEntry,
  type GlobalStackModel,
  type MountSegmentPlan,
} from './dispatch-plan';
import {
  classifyStageKind,
  compileSlotWithPrefix,
  compileStageExecutor,
  composePipeline,
  rejectSyncError,
  resetRouteMiss404,
} from '@nextrush/types/executor';
import { createStructuralMatcher, matchingOptionsOf } from './structural-matcher';
import {
  createTelemetryEnvelope,
  finalizeTelemetryCarrier,
  readTelemetryCarrier,
} from './telemetry-envelope';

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

function toStageIR(mw: Middleware, index = 0): StageIR {
  const skipOnBodyless =
    (mw as unknown as Record<symbol, boolean | undefined>)[SKIP_ON_BODYLESS] === true;
  const customName = (mw as unknown as Record<symbol, unknown>)[MIDDLEWARE_NAME_KEY];
  const name =
    typeof customName === 'string' && customName.length > 0
      ? customName
      : typeof mw.name === 'string' && mw.name.length > 0
        ? mw.name
        : `middleware#${String(index)}`;
  return {
    kind: classifyStageKind(mw),
    name,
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
  let stageIdx = 0;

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
    const stage = toStageIR(mw, stageIdx++);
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

function isDirectRouterMiddleware(mw: Middleware | undefined): mw is (ctx: Context) => Promise<void> {
  return (
    mw !== undefined &&
    (mw as unknown as Record<symbol, boolean | undefined>)[ROUTER_DIRECT_DISPATCH] === true
  );
}

function compileUnbakedFallback(
  stack: readonly Middleware[],
  root: Middleware | undefined,
  warnDoubleResponse: boolean
): (ctx: Context) => Promise<void> {
  const compileStack = (middlewares: readonly Middleware[]): ((ctx: Context) => Promise<void>) => {
    if (root !== undefined && middlewares.length === 1 && middlewares[0] === root && isDirectRouterMiddleware(root)) {
      return (ctx: Context): Promise<void> => {
        try {
          const res = root(ctx) as Promise<void> | undefined;
          if (res === undefined || res === RESOLVED_PROMISE) return RESOLVED_PROMISE;
          return res;
        } catch (err: unknown) {
          return rejectSyncError(err);
        }
      };
    }
    const terminalLast =
      root !== undefined &&
      middlewares.length > 0 &&
      middlewares[middlewares.length - 1] === root &&
      isDirectRouterMiddleware(root);
    const fn = composePipeline([...middlewares], warnDoubleResponse, terminalLast);
    return (ctx: Context): Promise<void> => {
      try {
        return fn(ctx);
      } catch (err: unknown) {
        return rejectSyncError(err);
      }
    };
  };

  const bodylessStack = stack.filter(
    (mw) => (mw as unknown as Record<symbol, boolean | undefined>)[SKIP_ON_BODYLESS] !== true
  );
  const fullRunner = compileStack(stack);
  if (bodylessStack.length === stack.length) return fullRunner;
  const bodylessRunner = compileStack(bodylessStack);
  return (ctx: Context): Promise<void> =>
    isBodylessMethod(ctx.method) ? bodylessRunner(ctx) : fullRunner(ctx);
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
  let stackModel = buildGlobalStackModel(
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

  const routerOpts = matchingOptionsOf(app.router);
  const fallbackStages = stackModel.fallbackStages;

  const rawIr: CompiledAppIR = {
    routes: compiledRoutes,
    fallbackStages,
    hasTelemetry,
    isProduction: app.isProduction,
    strict: routerOpts?.strict === true,
    caseSensitive: routerOpts?.caseSensitive === true,
    modelHash: '00000000',
  };
  const stackStagesInput: GlobalStackStages = {
    guardPreStages: stackModel.guardSegments.map((seg) => seg.preStages),
    rootPreStages: stackModel.rootPreStages,
    postStages: stackModel.postStages,
    fallbackStages: stackModel.fallbackStages,
  };
  const telemetryIrPass = (
    app._telemetryObserver as unknown as Partial<Record<symbol, unknown>> | undefined
  )?.[Symbol.for('nr.telemetryIrPass')] as
    | ((
        input: CompiledAppIR,
        obs: unknown,
        stack?: GlobalStackStages
      ) => TelemetryIRPassResult)
    | undefined;
  const passResult =
    telemetryIrPass !== undefined
      ? telemetryIrPass(rawIr, app._telemetryObserver, stackStagesInput)
      : undefined;
  let ir: CompiledAppIR = passResult?.ir ?? rawIr;
  const envelopeHooks: TelemetryEnvelopeHooks | undefined = passResult?.envelopeHooks;
  if (passResult?.stackStages !== undefined) {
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
    };
  }

  modelHashAcc = 0x811c9dc5;
  for (let idx = 0; idx < ir.routes.length; idx++) {
    const compiled = ir.routes[idx]!;
    if (idx > 0) modelHashAcc = fnv1aFeedByte(modelHashAcc, 0x7c);
    modelHashAcc = fnv1aFeed(modelHashAcc, compiled.method);
    modelHashAcc = fnv1aFeedByte(modelHashAcc, 0x3a);
    modelHashAcc = fnv1aFeed(modelHashAcc, compiled.pattern);
    modelHashAcc = fnv1aFeedByte(modelHashAcc, 0x3a);
    modelHashAcc = fnv1aFeed(modelHashAcc, String(compiled.caps));
  }
  ir = { ...ir, modelHash: modelHashAcc.toString(16).padStart(8, '0') };

  const observer = app._telemetryObserver;
  for (let idx = 0; idx < ir.routes.length; idx++) {
    const compiled = ir.routes[idx]!;
    const routePreLen = hasPreStages ? resolveRoutePreStages(compiled, stackModel).length : 0;
    const isBodyless = isBodylessMethod(compiled.method);
    const baseStageOpts: { warnDoubleResponse: boolean; isBodyless: boolean; mountPrefix?: string } =
      {
        warnDoubleResponse,
        isBodyless,
      };
    if (compiled.mountPrefix !== undefined) baseStageOpts.mountPrefix = compiled.mountPrefix;
    const preStages =
      routePreLen === 0 ? EMPTY_STAGE_LIST : compiled.stages.slice(0, routePreLen);
    const localStages =
      routePreLen === 0 ? compiled.stages : compiled.stages.slice(routePreLen);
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
    app.router?.compileMatcher?.(ir.routes) ??
    (ir.routes.length > 0 ? createStructuralMatcher(ir.routes, routerOpts) : null);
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
    attachError,
  });

  const wrapEnvelope =
    hasTelemetry && observer !== undefined
      ? createTelemetryEnvelope({
          observer,
          hooks: envelopeHooks,
          runnerManagedErrors: true,
        })
      : undefined;

  let execute: (ctx: Context) => Promise<void>;
  let dispatch: (ctx: Context) => Promise<void>;
  if (matcher === null && app.router !== undefined) {
    const legacyRaw = compileUnbakedFallback(
      app.middlewareStack,
      app._rootRoutesMiddleware,
      warnDoubleResponse
    );
    const trackedLegacy = runnerManagedErrors
      ? legacyRaw
      : (ctx: Context): Promise<void> => attachError(legacyRaw(ctx), ctx);
    execute = wrapEnvelope !== undefined ? wrapEnvelope(legacyRaw) : legacyRaw;
    dispatch = wrapEnvelope !== undefined ? wrapEnvelope(trackedLegacy) : trackedLegacy;
  } else {
    const rawExecute = dispatchPlan.dispatchRaw;
    const trackedDispatch = dispatchPlan.dispatchTracked;
    execute = wrapEnvelope !== undefined ? wrapEnvelope(rawExecute) : rawExecute;
    dispatch =
      wrapEnvelope !== undefined
        ? wrapEnvelope(runnerManagedErrors ? rawExecute : trackedDispatch)
        : runnerManagedErrors
          ? rawExecute
          : trackedDispatch;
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
}
