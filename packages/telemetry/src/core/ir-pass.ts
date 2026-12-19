import { CLASS_OBSERVED_KEY, MIDDLEWARE_META, MIDDLEWARE_NAME_KEY, RouteCaps, STAGE_EFFECTS, StageKind, TELEMETRY_CARRIER_KEY, type CompiledAppIR, type CompiledRouteIR, type Context, type Middleware, type StageIR, type GlobalStackStages, type StageEffectsMask, type TelemetryEnvelopeHooks, type TelemetryIRPassResult, type TelemetryObserver } from '@nextrush/types';
import { classifyStageEffects } from '@nextrush/shared/executor';
import { RESOLVED_PROMISE } from '@nextrush/shared/settle';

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

function carryStageEffects(fn: Middleware, effects: StageEffectsMask | undefined): void {
  if (effects === undefined || effects === 0) return;
  (fn as unknown as Record<symbol, unknown>)[STAGE_EFFECTS] = effects;
}

function withWrappedFn(stage: StageIR, fn: Middleware): StageIR {
  const effects = stageEffectsOf(stage);
  if (effects === undefined) return { ...stage, fn };
  carryStageEffects(fn, effects);
  return { ...stage, fn, effects };
}

function wrapStageFn(
  stage: StageIR,
  observer: TelemetryObserver,
  mode: ChildStageSpansMode,
  isHandler: boolean
): StageIR {
  const effects = stageEffectsOf(stage);
  const rewritten = wrapStageCore(stage, observer, mode, isHandler);
  if (effects === undefined) return rewritten;
  if (rewritten === stage) return stage;
  carryStageEffects(rewritten.fn, effects);
  return { ...rewritten, effects };
}

function wrapStageCore(
  stage: StageIR,
  observer: TelemetryObserver,
  mode: ChildStageSpansMode,
  isHandler: boolean
): StageIR {
  if (mode === 'none') return stage;
  if (observer.onStageStart === undefined && observer.onStageEnd === undefined) return stage;
  if (isHandler && (stage.fn as unknown as Partial<Record<symbol, boolean>>)[CLASS_OBSERVED_KEY] === true) {
    return stage;
  }

  const inner = stage.fn;
  const stageName = stage.name;
  const kind = isHandler ? ('handler' as const) : ('middleware' as const);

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

    const stageToken = observer.onStageStart?.(token, kind, stageName);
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
  elisionStages: ReadonlySet<StageIR> | null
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
    out[i] = wrapStageFn(stage, observer, mode, isHandler);
  }
  return out;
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
      r.executionTier === 'bun-native' || r.executionTier === 'route-first-lean'
        ? 'tier1-direct'
        : r.executionTier;
    const withCaps = caps === r.caps && executionTier === r.executionTier ? r : { ...r, caps, executionTier };
    const traceLabel =
      typeof r.metadata?.trace === 'string' && r.metadata.trace.length > 0
        ? r.metadata.trace
        : r.pattern;
    const labeledStages = withCaps.stages.map((stage) =>
      stage.kind === StageKind.HANDLER && stage.name !== traceLabel ? { ...stage, name: traceLabel } : stage
    );
    routes[i] = {
      ...withCaps,
      stages: wrapStages(labeledStages, observer, mode, serverTiming, true, globalStackStages),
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
