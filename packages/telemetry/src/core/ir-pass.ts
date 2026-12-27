import { RESOLVED_PROMISE } from '@nextrush/http-codec/thenable';
import {
  CLASS_OBSERVED_KEY,
  classifyStageEffects,
  MIDDLEWARE_META,
  MIDDLEWARE_NAME_KEY,
  recordWrappedStageOrigins,
  RouteCaps,
  StageKind,
  TELEMETRY_CARRIER_KEY,
} from '@nextrush/stage-meta';
import type {
  CompiledAppIR,
  CompiledRouteIR,
  Context,
  GlobalStackStages,
  Middleware,
  StageEffectsMask,
  StageIR,
  TelemetryEnvelopeHooks,
  TelemetryIRPassResult,
  TelemetryObserver,
} from '@nextrush/types';

export type { TelemetryIRPassResult };

export type ChildStageSpansMode = 'middleware-and-async' | 'all' | 'none';

export interface TelemetryIRPassOptions {
  readonly childStageSpansMode?: ChildStageSpansMode;
  readonly serverTiming?: boolean;
  readonly envelopeHooks?: TelemetryEnvelopeHooks;
  readonly stackStages?: GlobalStackStages;
}

function stageEffectsOf(stage: StageIR): StageEffectsMask | undefined {
  if (stage.effects !== undefined) return stage.effects;
  const tagged = classifyStageEffects(stage.fn);
  return tagged !== 0 ? tagged : undefined;
}

function withWrappedFn(stage: StageIR, fn: Middleware): StageIR {
  const effects = stageEffectsOf(stage);
  recordWrappedStageOrigins(fn, [stage.fn], effects);
  if (effects === undefined) return { ...stage, fn };
  return { ...stage, fn, effects };
}

function wrapStageFn(
  stage: StageIR,
  observer: TelemetryObserver,
  mode: ChildStageSpansMode,
  isHandler: boolean,
  handlerTraceLabel?: string
): StageIR {
  const effects = stageEffectsOf(stage);
  const rewritten = wrapStageCore(stage, observer, mode, isHandler, handlerTraceLabel);
  if (rewritten === stage) return stage;
  recordWrappedStageOrigins(rewritten.fn, [stage.fn], effects);
  if (effects === undefined) return rewritten;
  return { ...rewritten, effects };
}

function wrapStageCore(
  stage: StageIR,
  observer: TelemetryObserver,
  mode: ChildStageSpansMode,
  isHandler: boolean,
  handlerTraceLabel?: string
): StageIR {
  if (mode === 'none') return stage;
  if (observer.onStageStart === undefined && observer.onStageEnd === undefined) return stage;
  if (isHandler && (stage.fn as unknown as Partial<Record<symbol, boolean>>)[CLASS_OBSERVED_KEY] === true) {
    return stage;
  }

  const inner = stage.fn;
  const stageName = isHandler && handlerTraceLabel !== undefined ? handlerTraceLabel : stage.name;

  if (isHandler) {
    const runHandler = inner as (ctx: Context, next?: () => Promise<void>) => unknown;
    const handlerWrapped = (ctx: Context, next?: () => Promise<void>): unknown => {
      const rec = ctx as unknown as Partial<Record<symbol, unknown>>;
      const carrier = rec[TELEMETRY_CARRIER_KEY] as
        | { readonly token?: unknown }
        | undefined;
      const token = carrier?.token;
      if (
        token === undefined ||
        (token as { readonly traceCtx?: { readonly sampled?: boolean } } | undefined)?.traceCtx
          ?.sampled !== true
      ) {
        return runHandler(ctx, next);
      }
      const stageToken = observer.onStageStart?.(token, 'handler', stageName);
      try {
        const out = runHandler(ctx, next);
        if (
          out === RESOLVED_PROMISE ||
          out === undefined ||
          typeof (out as PromiseLike<unknown>).then !== 'function'
        ) {
          observer.onStageEnd?.(token, stageToken);
          return out;
        }
        return Promise.resolve(out).then(
          (value) => {
            observer.onStageEnd?.(token, stageToken);
            return value;
          },
          (err: unknown) => {
            observer.onStageEnd?.(token, stageToken, err);
            throw err;
          }
        );
      } catch (err: unknown) {
        observer.onStageEnd?.(token, stageToken, err);
        throw err;
      }
    };
    return { ...stage, fn: handlerWrapped as typeof stage.fn };
  }

  const wrapped: Middleware = (ctx: Context, next): Promise<void> => {
    const rec = ctx as unknown as Partial<Record<symbol, unknown>>;
    const carrier = rec[TELEMETRY_CARRIER_KEY] as
      | { readonly token?: unknown }
      | undefined;
    const token = carrier?.token;
    if (
      token === undefined ||
      (token as { readonly traceCtx?: { readonly sampled?: boolean } } | undefined)?.traceCtx
        ?.sampled !== true
    ) {
      const out = inner(ctx, next);
      if (
        out === RESOLVED_PROMISE ||
        out === undefined ||
        typeof (out as PromiseLike<void>).then !== 'function'
      ) {
        return RESOLVED_PROMISE;
      }
      return Promise.resolve(out);
    }

    const stageToken = observer.onStageStart?.(token, 'middleware', stageName);
    try {
      const out = inner(ctx, next);
      if (
        out === RESOLVED_PROMISE ||
        out === undefined ||
        typeof (out as PromiseLike<void>).then !== 'function'
      ) {
        observer.onStageEnd?.(token, stageToken);
        return RESOLVED_PROMISE;
      }
      return Promise.resolve(out).then(
        () => {
          observer.onStageEnd?.(token, stageToken);
        },
        (err: unknown) => {
          observer.onStageEnd?.(token, stageToken, err);
          throw err;
        }
      );
    } catch (err: unknown) {
      observer.onStageEnd?.(token, stageToken, err);
      throw err;
    }
  };

  const customName = (inner as unknown as Partial<Record<symbol, unknown>>)[MIDDLEWARE_NAME_KEY];
  if (typeof customName === 'string' && customName.length > 0) {
    (wrapped as unknown as Record<symbol, unknown>)[MIDDLEWARE_NAME_KEY] = customName;
  }
  const meta = (inner as unknown as Partial<Record<symbol, unknown>>)[MIDDLEWARE_META];
  if (meta !== undefined) {
    (wrapped as unknown as Record<symbol, unknown>)[MIDDLEWARE_META] = meta;
  }
  return { ...stage, fn: wrapped };
}

function shouldElideSelfMiddleware(
  stage: StageIR,
  observer: TelemetryObserver,
  serverTiming: boolean,
  elisionStages: ReadonlySet<StageIR> | null
): boolean {
  if (serverTiming) return false;
  if (elisionStages !== null && !elisionStages.has(stage)) return false;
  const marked = (stage.fn as { readonly telemetryObserver?: TelemetryObserver }).telemetryObserver;
  return marked === observer;
}

function elidePassThrough(): Middleware {
  return (_ctx, next) => next();
}

function wrapStages(
  stages: readonly StageIR[],
  observer: TelemetryObserver,
  mode: ChildStageSpansMode,
  serverTiming: boolean,
  routeTraced: boolean,
  elisionStages: ReadonlySet<StageIR> | null,
  handlerTraceLabel?: string
): StageIR[] {
  if (!routeTraced || mode === 'none') {
    let changed = false;
    const out = new Array<StageIR>(stages.length);
    for (let i = 0; i < stages.length; i++) {
      const stage = stages[i]!;
      if (shouldElideSelfMiddleware(stage, observer, serverTiming, elisionStages)) {
        changed = true;
        out[i] = withWrappedFn(stage, elidePassThrough());
      } else {
        out[i] = stage;
      }
    }
    return changed ? out : stages.slice();
  }

  const out = new Array<StageIR>(stages.length);
  for (let i = 0; i < stages.length; i++) {
    const stage = stages[i]!;
    if (shouldElideSelfMiddleware(stage, observer, serverTiming, elisionStages)) {
      out[i] = withWrappedFn(stage, elidePassThrough());
      continue;
    }
    const isHandler = stage.kind === StageKind.HANDLER;
    out[i] = wrapStageFn(stage, observer, mode, isHandler, handlerTraceLabel);
  }
  return out;
}

export interface TelemetryPlanBuilderLike {
  readonly routes: readonly CompiledRouteIR[];
  readonly stackStages: GlobalStackStages;
  getRouteMeta(routeIdx: number): { readonly trace?: false | string } | undefined;
  getRoutePreStageCount(routeIdx: number): number;
  observeStage(
    target: number | 'rootPre' | 'post' | 'fallback' | { readonly guardSegment: number },
    stageIdx: number,
    wrapperFn: (
      fn: Middleware,
      stage: StageIR,
      originStageId: number,
      route: CompiledRouteIR | undefined
    ) => Middleware
  ): unknown;
  setRouteTraceDisabled(routeIdx: number): unknown;
  setRouteCaps(routeIdx: number, caps: number): unknown;
  setRouteExecutionTier(routeIdx: number, tier: CompiledRouteIR['executionTier']): unknown;
  setHasTelemetry(value: boolean): unknown;
  setEnvelopeHooks(hooks: TelemetryEnvelopeHooks): unknown;
}

export function applyTelemetryPlanObserver(
  builder: TelemetryPlanBuilderLike,
  observer: TelemetryObserver | undefined,
  options?: TelemetryIRPassOptions
): void {
  if (observer === undefined) return;

  const mode = options?.childStageSpansMode ?? 'middleware-and-async';
  const serverTiming = options?.serverTiming === true;
  const canWrapStages =
    mode !== 'none' &&
    (observer.onStageStart !== undefined || observer.onStageEnd !== undefined);

  if (options?.envelopeHooks !== undefined) {
    builder.setEnvelopeHooks(options.envelopeHooks);
  }
  builder.setHasTelemetry(true);

  const elidedByOriginId = new Map<number, Middleware>();
  const getElidedWrapper = (originStageId: number): Middleware => {
    let wrapped = elidedByOriginId.get(originStageId);
    if (wrapped === undefined) {
      wrapped = elidePassThrough();
      elidedByOriginId.set(originStageId, wrapped);
    }
    return wrapped;
  };

  const observeGlobal = (
    target: 'rootPre' | 'post' | 'fallback' | { readonly guardSegment: number },
    stages: readonly StageIR[]
  ): void => {
    for (let si = 0; si < stages.length; si++) {
      const stage = stages[si]!;
      if (shouldElideSelfMiddleware(stage, observer, serverTiming, null)) {
        builder.observeStage(target, si, (_fn, _s, originStageId) =>
          getElidedWrapper(originStageId)
        );
      } else if (canWrapStages) {
        builder.observeStage(target, si, (_fn, s) =>
          wrapStageCore(s, observer, mode, false).fn
        );
      }
    }
  };

  const stack = builder.stackStages;
  for (let g = 0; g < stack.guardPreStages.length; g++) {
    observeGlobal({ guardSegment: g }, stack.guardPreStages[g]!);
  }
  observeGlobal('rootPre', stack.rootPreStages);
  observeGlobal('post', stack.postStages);
  observeGlobal('fallback', stack.fallbackStages);

  const routes = builder.routes;
  for (let ri = 0; ri < routes.length; ri++) {
    const route = routes[ri]!;
    const meta = builder.getRouteMeta(ri);
    if (meta?.trace === false) {
      if ((route.caps & RouteCaps.HAS_TELEMETRY) !== 0) {
        builder.setRouteTraceDisabled(ri);
      }
      const preLen = builder.getRoutePreStageCount(ri);
      for (let si = preLen; si < route.stages.length; si++) {
        const stage = route.stages[si];
        if (stage !== undefined && shouldElideSelfMiddleware(stage, observer, serverTiming, null)) {
          builder.observeStage(ri, si, () => elidePassThrough());
        }
      }
      continue;
    }

    const nextCaps = route.caps | RouteCaps.HAS_TELEMETRY;
    if (nextCaps !== route.caps) {
      builder.setRouteCaps(ri, nextCaps);
    } else if (route.executionTier === 'route-first-lean') {
      builder.setRouteExecutionTier(ri, 'tier1-direct');
    }

    const traceLabel =
      typeof meta?.trace === 'string' && meta.trace.length > 0
        ? meta.trace
        : route.pattern;
    const preLen = builder.getRoutePreStageCount(ri);
    for (let si = preLen; si < route.stages.length; si++) {
      const stage = route.stages[si];
      if (stage === undefined) continue;
      if (shouldElideSelfMiddleware(stage, observer, serverTiming, null)) {
        builder.observeStage(ri, si, () => elidePassThrough());
      } else if (canWrapStages) {
        const isHandler = stage.kind === StageKind.HANDLER;
        builder.observeStage(ri, si, (_fn, s) =>
          wrapStageCore(s, observer, mode, isHandler, traceLabel).fn
        );
      }
    }
  }
}

export function applyTelemetryIRPass(
  ir: CompiledAppIR,
  observer: TelemetryObserver | undefined,
  options?: TelemetryIRPassOptions
): TelemetryIRPassResult {
  if (observer === undefined) {
    return { ir, routeCount: ir.routes.length, tracedRouteCount: 0 };
  }

  const mode = options?.childStageSpansMode ?? 'middleware-and-async';
  const serverTiming = options?.serverTiming === true;
  const globalStackStages = new Set<StageIR>();
  if (options?.stackStages !== undefined) {
    const collect = (stages: readonly StageIR[]): void => {
      for (const stage of stages) globalStackStages.add(stage);
    };
    for (const seg of options.stackStages.guardPreStages) collect(seg);
    collect(options.stackStages.rootPreStages);
    collect(options.stackStages.postStages);
    collect(options.stackStages.fallbackStages);
  }
  let tracedRouteCount = 0;
  const routes: CompiledRouteIR[] = new Array<CompiledRouteIR>(ir.routes.length);

  for (let i = 0; i < ir.routes.length; i++) {
    const r = ir.routes[i]!;
    const traceDisabled =
      r.metadata !== undefined &&
      (r.metadata as unknown as Record<string, unknown>).trace === false;
    if (traceDisabled) {
      const cleared =
        (r.caps & RouteCaps.HAS_TELEMETRY) !== 0
          ? { ...r, caps: r.caps & ~RouteCaps.HAS_TELEMETRY }
          : r;
      routes[i] = {
        ...cleared,
        stages: wrapStages(cleared.stages, observer, 'none', serverTiming, false, globalStackStages),
      };
      continue;
    }

    tracedRouteCount++;
    const caps = r.caps | RouteCaps.HAS_TELEMETRY;
    const executionTier =
      r.executionTier === 'route-first-lean'
        ? 'tier1-direct'
        : r.executionTier;
    const withCaps = caps === r.caps && executionTier === r.executionTier ? r : { ...r, caps, executionTier };
    const traceLabel =
      typeof r.metadata?.trace === 'string' && r.metadata.trace.length > 0
        ? r.metadata.trace
        : r.pattern;
    routes[i] = {
      ...withCaps,
      stages: wrapStages(withCaps.stages, observer, mode, serverTiming, true, globalStackStages, traceLabel),
    };
  }

  const fallbackStages = wrapStages(
    options?.stackStages?.fallbackStages ?? ir.fallbackStages,
    observer,
    mode,
    serverTiming,
    true,
    options?.stackStages !== undefined ? globalStackStages : null
  );

  let stackStages: GlobalStackStages | undefined;
  if (options?.stackStages !== undefined) {
    const input = options.stackStages;
    stackStages = {
      guardPreStages: input.guardPreStages.map((stages) =>
        wrapStages(stages, observer, mode, serverTiming, true, null)
      ),
      rootPreStages: wrapStages(input.rootPreStages, observer, mode, serverTiming, true, null),
      postStages: wrapStages(input.postStages, observer, mode, serverTiming, true, null),
      fallbackStages,
    };
  }

  const result: TelemetryIRPassResult = {
    ir: {
      ...ir,
      hasTelemetry: true,
      routes,
      fallbackStages,
    },
    routeCount: routes.length,
    tracedRouteCount,
    ...(stackStages !== undefined ? { stackStages } : {}),
  };

  if (options?.envelopeHooks !== undefined) {
    return { ...result, envelopeHooks: options.envelopeHooks };
  }
  return result;
}
