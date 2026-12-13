import {
  DISPATCH_SETTLED_SYNC,
  RESOLVED_PROMISE,
  RouteCaps,
  StageKind,
  type CompiledApp,
  type CompiledAppIR,
  type CompiledRouteIR,
  type Context,
  type DispatchMarkerCarrier,
  type Middleware,
  type Router,
  type StageIR,
} from '@nextrush/types';
import {
  handleApplicationError,
  SKIP_ON_BODYLESS,
  type ApplicationPipelineState,
} from '../application-pipeline';
import { classifyStageKind, compileStageExecutor } from './stage-executor';

export interface CompilableApplication extends ApplicationPipelineState {
  readonly router?: Router;
  readonly middlewareStack: readonly Middleware[];
  readonly _rootRoutesMiddleware?: Middleware;
  readonly _mountGuardMiddlewareS?: readonly Middleware[];
  readonly syncDispatchSafe: boolean;
  compileRunnerCallback(): (ctx: Context) => Promise<void>;
}

function isOwnedDispatchMiddleware(
  mw: Middleware,
  rootMw: Middleware | undefined,
  guards: readonly Middleware[] | undefined
): boolean {
  if (rootMw !== undefined && mw === rootMw) return true;
  return guards?.includes(mw) === true;
}

function isBodylessMethod(method: string): boolean {
  return method === 'GET' || method === 'HEAD' || method === 'OPTIONS' || method === 'TRACE';
}

function fnv1aHex(input: string): string {
  let hash = 0x811c9dc5;
  for (let i = 0; i < input.length; i++) {
    hash ^= input.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193) >>> 0;
  }
  return hash.toString(16).padStart(8, '0');
}

function buildGlobalStages(
  stack: readonly Middleware[],
  rootMw: Middleware | undefined,
  guards: readonly Middleware[] | undefined
): { preStages: StageIR[]; postStages: StageIR[]; hasGlobalFallback: boolean } {
  const preStages: StageIR[] = [];
  const postStages: StageIR[] = [];
  let sawRoot = false;
  for (const mw of stack) {
    if (isOwnedDispatchMiddleware(mw, rootMw, guards)) {
      sawRoot = true;
      continue;
    }
    const skipOnBodyless =
      (mw as unknown as Record<symbol, boolean | undefined>)[SKIP_ON_BODYLESS] === true;
    const stage: StageIR = {
      kind: classifyStageKind(mw),
      name: mw.name || 'middleware',
      fn: mw,
      ...(skipOnBodyless ? { skipOnBodyless: true } : {}),
    };
    if (sawRoot) postStages.push(stage);
    else preStages.push(stage);
  }
  return {
    preStages,
    postStages,
    hasGlobalFallback: preStages.length > 0 || postStages.length > 0,
  };
}

export function compileApp(app: CompilableApplication): CompiledApp {
  const warnDoubleResponse = !app.isProduction;
  const hasTelemetry = app._telemetryObserver !== undefined;
  const { preStages, postStages, hasGlobalFallback } = buildGlobalStages(
    app.middlewareStack,
    app._rootRoutesMiddleware,
    app._mountGuardMiddlewareS
  );

  const rawRoutes = app.router?.compileRoutes?.() ?? [];
  const compiledRoutes: CompiledRouteIR[] = [];
  const routeExecutors = new Map<number, (ctx: Context) => Promise<void>>();
  const routeBodylessExecutors = new Map<number, (ctx: Context) => Promise<void>>();
  const hashParts: string[] = [];

  for (const base of rawRoutes) {
    const mergedStages =
      preStages.length === 0 && postStages.length === 0
        ? base.stages
        : [...preStages, ...base.stages, ...postStages];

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
      !hasOnion && !hasTelemetry && preStages.length === 0 && postStages.length === 0
        ? 'route-first-lean'
        : hasOnion
          ? 'tier1-onion'
          : 'tier1-direct';

    const compiled: CompiledRouteIR = {
      ...base,
      caps,
      executionTier,
      stages: mergedStages,
    };
    compiledRoutes.push(compiled);
    hashParts.push(`${compiled.method}:${compiled.pattern}:${String(compiled.caps)}`);

    const fullExec = compileStageExecutor(mergedStages, { warnDoubleResponse });
    routeExecutors.set(compiled.id, fullExec);

    if (mergedStages.some((s) => s.skipOnBodyless === true)) {
      routeBodylessExecutors.set(
        compiled.id,
        compileStageExecutor(mergedStages, { warnDoubleResponse, isBodyless: true })
      );
    }
  }

  const matcher = app.router?.compileMatcher?.(compiledRoutes) ?? null;
  const fallbackStages = [...preStages, ...postStages];
  const missStage: StageIR = {
    kind: StageKind.ONION,
    name: 'route-miss',
    fn: (ctx, next) => {
      if (!ctx.responded) {
        if (matcher?.isRejectedPath?.(ctx.path) === true) {
          ctx.status = 400;
          (ctx as { originalPath: string }).originalPath = ctx.path;
          (ctx as Context & DispatchMarkerCarrier)[DISPATCH_SETTLED_SYNC] = true;
          return RESOLVED_PROMISE;
        }
        if (ctx.status === 200) {
          (ctx as { _routeMiss404?: boolean })._routeMiss404 = true;
        }
        ctx.status = 404;
      }
      return next !== undefined ? next() : RESOLVED_PROMISE;
    },
  };
  const fallbackExec = compileStageExecutor([...preStages, missStage, ...postStages], {
    warnDoubleResponse,
  });
  const execute = app.compileRunnerCallback();

  const rawIr: CompiledAppIR = {
    routes: compiledRoutes,
    fallbackStages,
    hasTelemetry,
    isProduction: app.isProduction,
    strict: false,
    caseSensitive: false,
    modelHash: fnv1aHex(hashParts.join('|')),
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
    return pending.then(undefined, (err: unknown) => handleApplicationError(app, err, ctx));
  };

  return {
    ir,
    matcher,
    syncDispatchSafe: app.syncDispatchSafe,
    hasGlobalFallback,
    hasTelemetry,
    execute,
    executeRoute(route: CompiledRouteIR, ctx: Context): Promise<void> {
      const exec = isBodylessMethod(ctx.method)
        ? (routeBodylessExecutors.get(route.id) ?? routeExecutors.get(route.id))
        : routeExecutors.get(route.id);
      if (exec === undefined) return fallbackExec(ctx);
      return attachError(exec(ctx), ctx);
    },
    executeFallback(ctx: Context): Promise<void> {
      return attachError(fallbackExec(ctx), ctx);
    },
    handleError(error: unknown, ctx: Context): Promise<void> {
      return handleApplicationError(app, error, ctx);
    },
  };
}
