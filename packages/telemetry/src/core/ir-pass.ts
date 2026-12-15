import {
  MIDDLEWARE_NAME_KEY,
  RESOLVED_PROMISE,
  RouteCaps,
  StageKind,
  TELEMETRY_CARRIER_KEY,
  TELEMETRY_CONTEXT_KEY,
  type CompiledAppIR,
  type CompiledRouteIR,
  type Context,
  type Middleware,
  type StageIR,
  type GlobalStackStages,
  type TelemetryEnvelopeHooks,
  type TelemetryIRPassResult,
  type TelemetryObserver,
} from '@nextrush/types';

export type { TelemetryIRPassResult };

const CLASS_OBSERVED_KEY = Symbol.for('nr.classObserved');
const TELEMETRY_OBSERVER_KEY = Symbol.for('nr.telemetryObserver');

export type ChildStageSpansMode = 'middleware-and-async' | 'all' | 'none';

export interface TelemetryIRPassOptions {
  readonly childStageSpansMode?: ChildStageSpansMode;
  readonly serverTiming?: boolean;
  readonly envelopeHooks?: TelemetryEnvelopeHooks;
  readonly stackStages?: GlobalStackStages;
}

function wrapStageFn(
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

  const wrapped: Middleware = (ctx: Context, next?: () => Promise<void>): Promise<void> => {
    const rec = ctx as unknown as Partial<Record<symbol, unknown>>;
    const carrier = (rec[TELEMETRY_CARRIER_KEY] ?? rec[TELEMETRY_CONTEXT_KEY]) as
      | { readonly token?: unknown }
      | undefined;
    const token = carrier?.token;
    if (
      token === undefined ||
      (token as { readonly traceCtx?: { readonly sampled?: boolean } } | undefined)?.traceCtx
        ?.sampled !== true
    ) {
      return (inner as Middleware)(ctx, next as () => Promise<void>) as Promise<void>;
    }

    const stageToken = observer.onStageStart?.(token, kind, stageName);
    try {
      const out = (inner as Middleware)(ctx, next as () => Promise<void>);
      if (
        out === RESOLVED_PROMISE ||
        out === undefined ||
        typeof (out as PromiseLike<void>).then !== 'function'
      ) {
        observer.onStageEnd?.(token, stageToken);
        return RESOLVED_PROMISE;
      }
      return (out as Promise<void>).then(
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
    const handlerWrapped = (ctx: Context): unknown => {
      const rec = ctx as unknown as Partial<Record<symbol, unknown>>;
      const carrier = (rec[TELEMETRY_CARRIER_KEY] ?? rec[TELEMETRY_CONTEXT_KEY]) as
        | { readonly token?: unknown }
        | undefined;
      const token = carrier?.token;
      if (
        token === undefined ||
        (token as { readonly traceCtx?: { readonly sampled?: boolean } } | undefined)?.traceCtx
          ?.sampled !== true
      ) {
        return inner(ctx as never);
      }
      const stageToken = observer.onStageStart?.(token, 'handler', stageName);
      try {
        const out = inner(ctx as never);
        if (
          out === RESOLVED_PROMISE ||
          out === undefined ||
          typeof (out as PromiseLike<unknown>).then !== 'function'
        ) {
          observer.onStageEnd?.(token, stageToken);
          return out;
        }
        return (out as Promise<unknown>).then(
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
  return { ...stage, fn: wrapped };
}

function shouldElideSelfMiddleware(
  stage: StageIR,
  observer: TelemetryObserver,
  serverTiming: boolean
): boolean {
  if (serverTiming) return false;
  const marked = (stage.fn as unknown as Partial<Record<symbol, unknown>>)[TELEMETRY_OBSERVER_KEY];
  return marked === observer;
}

function elidePassThrough(): Middleware {
  return (_ctx, next) => (next !== undefined ? next() : RESOLVED_PROMISE);
}

function wrapStages(
  stages: readonly StageIR[],
  observer: TelemetryObserver,
  mode: ChildStageSpansMode,
  serverTiming: boolean,
  routeTraced: boolean
): StageIR[] {
  if (!routeTraced || mode === 'none') {
    let changed = false;
    const out: StageIR[] = new Array(stages.length);
    for (let i = 0; i < stages.length; i++) {
      const stage = stages[i]!;
      if (shouldElideSelfMiddleware(stage, observer, serverTiming)) {
        changed = true;
        out[i] = { ...stage, fn: elidePassThrough() };
      } else {
        out[i] = stage;
      }
    }
    return changed ? out : (stages as StageIR[]);
  }

  const out: StageIR[] = new Array(stages.length);
  for (let i = 0; i < stages.length; i++) {
    const stage = stages[i]!;
    if (shouldElideSelfMiddleware(stage, observer, serverTiming)) {
      out[i] = { ...stage, fn: elidePassThrough() };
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
        stages: wrapStages(cleared.stages, observer, 'none', serverTiming, false),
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
      stages: wrapStages(labeledStages, observer, mode, serverTiming, true),
    };
  }

  const fallbackStages = wrapStages(
    options?.stackStages?.fallbackStages ?? ir.fallbackStages,
    observer,
    mode,
    serverTiming,
    true
  );

  let stackStages: GlobalStackStages | undefined;
  if (options?.stackStages !== undefined) {
    const input = options.stackStages;
    stackStages = {
      guardPreStages: input.guardPreStages.map((stages) =>
        wrapStages(stages, observer, mode, serverTiming, true)
      ),
      rootPreStages: wrapStages(input.rootPreStages, observer, mode, serverTiming, true),
      postStages: wrapStages(input.postStages, observer, mode, serverTiming, true),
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
