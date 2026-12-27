import { CLASS_OBSERVED_KEY, TELEMETRY_CARRIER_KEY } from '@nextrush/stage-meta';
import type { PipelineStage, StageStartOptions, TelemetryObserver } from '@nextrush/types';
import { isThenable } from '@nextrush/http-codec/thenable';
import { monotonicNowMs as nowMs } from '@nextrush/http-codec/time';
import {
  LazyGuardContext,
} from './guard-context.js';
import {
  DEFAULT_FORBIDDEN_BODY,
  GuardForbiddenError,
  collectMatchingFilters,
  handleBuiltInOrRethrow,
  type CompiledFilter,
  type CompiledGuardEntry,
  type CompiledInterceptorEntry,
} from './pipeline-stages.js';
import { combineWithPrimaryError, settlePlain } from './response-settler.js';
import {
  METRIC_METADATA_KEY,
  NO_TRACE_METADATA_KEY,
  SPAN_METADATA_KEY,
  type MetricMetadata,
  type SpanMetadata,
} from './telemetry-decorators.js';
import type { MiddlewareFn, RouteContext, RouteHandler } from './types.js';
import { VALIDATION_ABORTED, type CompiledValidatorFn } from './validation.js';

interface ObservedClassRouteInput {
  readonly controllerName: string;
  readonly handlerName: string | symbol;
  readonly routeMetadata: ReadonlyMap<string | symbol, unknown>;
  readonly compiledMiddlewares: readonly MiddlewareFn[];
  readonly compiledGuards: readonly CompiledGuardEntry[];
  readonly compiledValidators: readonly CompiledValidatorFn[];
  readonly compiledInterceptors: readonly CompiledInterceptorEntry[];
  readonly compiledFilters: readonly CompiledFilter[];
  readonly runAction: (ctx: RouteContext, slots?: unknown[]) => unknown;
  readonly settle: (ctx: RouteContext, value: unknown) => unknown;
  readonly needsSlotArray: boolean;
  readonly hasDisposers: boolean;
  readonly createSlots: () => unknown[];
  readonly disposeSlots: (slots: unknown[]) => void | Promise<void>;
  readonly fullCtxSlotId: number | undefined;
  readonly shortCircuitErrors: boolean;
  readonly needsErrorBoundary: boolean;
  readonly runUnobserved?: (ctx: RouteContext) => unknown;
  readonly compileTimeObserver: TelemetryObserver;
}

interface TelemetryCarrier {
  readonly observer?: TelemetryObserver;
  readonly token?: unknown;
}

function isTraceSampled(token: unknown): boolean {
  const traceCtx =
    token !== undefined
      ? (token as { readonly traceCtx?: { readonly sampled?: boolean } }).traceCtx
      : undefined;
  return traceCtx !== undefined ? (traceCtx.sampled ?? true) : true;
}

function tagClassObserved(handler: RouteHandler): RouteHandler {
  (handler as unknown as Record<symbol, boolean>)[CLASS_OBSERVED_KEY] = true;
  return handler;
}

function getActiveTelemetry(
  ctx: RouteContext,
  fallbackObserver: TelemetryObserver,
): { readonly observer: TelemetryObserver; readonly token: unknown } {
  const rec = ctx as unknown as Partial<Record<symbol, TelemetryCarrier>>;
  const carrier = rec[TELEMETRY_CARRIER_KEY];
  if (carrier?.observer !== undefined) {
    return { observer: carrier.observer, token: carrier.token };
  }
  return { observer: fallbackObserver, token: undefined };
}

function runWithStage<T>(
  observer: TelemetryObserver,
  token: unknown,
  stage: PipelineStage,
  name: string,
  fn: () => T,
  stageOptions?: StageStartOptions,
): T {
  if (observer.onStageStart === undefined && observer.onStageEnd === undefined) {
    return fn();
  }
  const stageToken = observer.onStageStart?.(token, stage, name, stageOptions);
  if (stageToken === undefined && observer.onStageEnd === undefined) {
    return fn();
  }
  try {
    const res = fn();
    if (isThenable(res)) {
      return Promise.resolve(res).then(
        (val) => {
          observer.onStageEnd?.(token, stageToken);
          return val;
        },
        (err: unknown) => {
          observer.onStageEnd?.(token, stageToken, err);
          throw err;
        },
      ) as unknown as T;
    }
    observer.onStageEnd?.(token, stageToken);
    return res;
  } catch (err: unknown) {
    observer.onStageEnd?.(token, stageToken, err);
    throw err;
  }
}

export function compileObservedClassRoute(input: ObservedClassRouteInput): RouteHandler {
  const {
    controllerName,
    handlerName,
    routeMetadata,
    compiledMiddlewares,
    compiledGuards,
    compiledValidators,
    compiledInterceptors,
    compiledFilters,
    runAction,
    settle,
    needsSlotArray,
    hasDisposers,
    createSlots,
    disposeSlots,
    fullCtxSlotId,
    shortCircuitErrors,
    needsErrorBoundary,
    runUnobserved,
    compileTimeObserver,
  } = input;

  const spanMeta = routeMetadata.get(SPAN_METADATA_KEY) as SpanMetadata | undefined;
  const metricMeta = routeMetadata.get(METRIC_METADATA_KEY) as MetricMetadata | undefined;
  const noTrace = routeMetadata.get(NO_TRACE_METADATA_KEY) === true;
  const handlerLabel = spanMeta?.name ?? `${controllerName}.${String(handlerName)}`;
  const metricKind = metricMeta?.options?.kind ?? 'histogram';
  const handlerStageOpts: StageStartOptions = {
    ...(spanMeta?.options?.kind !== undefined ? { kind: spanMeta.options.kind } : {}),
    attributes: {
      ...(spanMeta?.options?.attributes ?? {}),
      'code.namespace': controllerName,
      'code.function.name': String(handlerName),
    },
  };

  const recordRouteMetric = (observer: TelemetryObserver, startMs: number): void => {
    if (metricMeta === undefined || observer.onMetricRecord === undefined) return;
    const val = metricKind === 'counter' ? 1 : Math.max(0, nowMs() - startMs);
    observer.onMetricRecord(metricMeta.name, val, metricKind, metricMeta.options?.labels, {
      unit: metricMeta.options?.unit,
      description: metricMeta.options?.description,
    });
  };

  if (
    compiledMiddlewares.length === 0 &&
    compiledGuards.length === 0 &&
    compiledValidators.length === 0 &&
    compiledInterceptors.length === 0 &&
    compiledFilters.length === 0 &&
    !hasDisposers
  ) {
    return tagClassObserved((ctx: RouteContext): unknown => {
      const rec = ctx as unknown as Partial<Record<symbol, TelemetryCarrier>>;
      const carrier = rec[TELEMETRY_CARRIER_KEY];
      const hasCarrier = carrier?.observer !== undefined;
      const observer = carrier?.observer ?? compileTimeObserver;
      const token = hasCarrier ? carrier.token : undefined;
      const slots = needsSlotArray ? createSlots() : undefined;
      if (slots !== undefined && fullCtxSlotId !== undefined) {
        slots[fullCtxSlotId] = ctx;
      }

      const hasMetric = metricMeta !== undefined && observer.onMetricRecord !== undefined;
      const sampled =
        !noTrace &&
        (observer.onStageStart !== undefined || observer.onStageEnd !== undefined) &&
        isTraceSampled(token);

      if (!sampled && !hasMetric) {
        const raw = runAction(ctx, slots);
        if (isThenable(raw)) {
          return Promise.resolve(raw).then((resolved) => settle(ctx, resolved));
        }
        return settle(ctx, raw);
      }

      const metricStart = hasMetric && metricKind === 'histogram' ? nowMs() : 0;
      const stageToken = sampled
        ? observer.onStageStart?.(token, 'handler', handlerLabel, handlerStageOpts)
        : undefined;
      try {
        const raw = runAction(ctx, slots);
        if (isThenable(raw)) {
          return Promise.resolve(raw).then(
            (resolved) => {
              if (sampled) observer.onStageEnd?.(token, stageToken);
              recordRouteMetric(observer, metricStart);
              return settle(ctx, resolved);
            },
            (err: unknown) => {
              if (sampled) observer.onStageEnd?.(token, stageToken, err);
              recordRouteMetric(observer, metricStart);
              throw err;
            },
          );
        }
        if (sampled) observer.onStageEnd?.(token, stageToken);
        recordRouteMetric(observer, metricStart);
        return settle(ctx, raw);
      } catch (err: unknown) {
        if (sampled) observer.onStageEnd?.(token, stageToken, err);
        recordRouteMetric(observer, metricStart);
        throw err;
      }
    });
  }

  const runObservedPipeline = async (
    ctx: RouteContext,
    observer: TelemetryObserver,
    token: unknown,
    sampled: boolean,
  ): Promise<unknown> => {
    const slots = needsSlotArray ? createSlots() : undefined;
    if (slots !== undefined && fullCtxSlotId !== undefined) {
      slots[fullCtxSlotId] = ctx;
    }

    const executePipeline = async (): Promise<unknown> => {
      if (compiledGuards.length > 0) {
        const guardCtx = new LazyGuardContext(ctx, routeMetadata);
        let guardOk = true;
        for (const g of compiledGuards) {
          const allowed = sampled
            ? await runWithStage(observer, token, 'class.guard', g.name, () =>
                g.fn(guardCtx, slots, ctx),
              )
            : await g.fn(guardCtx, slots, ctx);
          if ((allowed as unknown) !== true) {
            guardOk = false;
            break;
          }
        }
        if (!guardOk) {
          if (shortCircuitErrors) {
            return ctx.json(DEFAULT_FORBIDDEN_BODY, 403);
          }
          throw new GuardForbiddenError();
        }
      }

      if (compiledValidators.length > 0) {
        const runValidators = async (): Promise<boolean> => {
          for (const validate of compiledValidators) {
            const outcome = await validate(ctx);
            if (outcome === VALIDATION_ABORTED) return false;
          }
          return true;
        };
        const valid = sampled
          ? await runWithStage(observer, token, 'class.validate', controllerName, runValidators)
          : await runValidators();
        if (!valid) return undefined;
      }

      const invokeHandler = async (): Promise<unknown> => {
        const metricStart =
          metricMeta !== undefined && metricKind === 'histogram' ? nowMs() : 0;
        try {
          const raw = sampled
            ? await runWithStage(
                observer,
                token,
                'handler',
                handlerLabel,
                () => runAction(ctx, slots),
                handlerStageOpts,
              )
            : await runAction(ctx, slots);
          recordRouteMetric(observer, metricStart);
          return raw;
        } catch (err: unknown) {
          recordRouteMetric(observer, metricStart);
          throw err;
        }
      };

      const dispatchInterceptors = async (idx: number): Promise<unknown> => {
        if (idx >= compiledInterceptors.length) {
          return invokeHandler();
        }
        const ic = compiledInterceptors[idx];
        if (!ic) {
          return invokeHandler();
        }
        if (!sampled) {
          return ic.fn(ctx, () => dispatchInterceptors(idx + 1), slots);
        }
        const icName = ic.name || `interceptor#${String(idx)}`;
        const beforeToken = observer.onStageStart?.(token, 'class.interceptor.before', icName);
        let nextCalled = false;
        let afterToken: unknown;

        const next = async (): Promise<unknown> => {
          if (!nextCalled) {
            nextCalled = true;
            observer.onStageEnd?.(token, beforeToken);
          }
          const inner = await dispatchInterceptors(idx + 1);
          if (afterToken !== undefined) {
            observer.onStageEnd?.(token, afterToken);
          }
          afterToken = observer.onStageStart?.(token, 'class.interceptor.after', icName);
          return inner;
        };

        const wasNextCalled = (): boolean => nextCalled;

        try {
          const res = await ic.fn(ctx, next, slots);
          if (!wasNextCalled()) {
            observer.onStageEnd?.(token, beforeToken);
          }
          if (afterToken !== undefined) {
            observer.onStageEnd?.(token, afterToken);
          }
          return res;
        } catch (err: unknown) {
          if (!wasNextCalled()) {
            observer.onStageEnd?.(token, beforeToken, err);
          } else if (afterToken !== undefined) {
            observer.onStageEnd?.(token, afterToken, err);
          }
          throw err;
        }
      };

      const result = compiledInterceptors.length > 0 ? await dispatchInterceptors(0) : await invokeHandler();
      return await settle(ctx, result);
    };

    const runWithMiddlewares = async (idx: number): Promise<unknown> => {
      if (idx >= compiledMiddlewares.length) {
        return executePipeline();
      }
      const mw = compiledMiddlewares[idx];
      if (!mw) {
        return executePipeline();
      }
      if (!sampled) {
        return mw(ctx, () => runWithMiddlewares(idx + 1));
      }
      return runWithStage(observer, token, 'middleware', mw.name || `middleware#${String(idx)}`, () =>
        mw(ctx, () => runWithMiddlewares(idx + 1)),
      );
    };

    const runDisposal = async (hasPrimary: boolean, primary: unknown): Promise<void> => {
      if (slots === undefined || !hasDisposers) return;
      if (!sampled) {
        try {
          await disposeSlots(slots);
        } catch (disposalErr: unknown) {
          if (hasPrimary) {
            throw combineWithPrimaryError(primary, disposalErr);
          }
          if (ctx.responded && (!ctx.status || ctx.status < 400)) {
            ctx.status = 500;
          }
          throw disposalErr;
        }
        return;
      }
      const endToken = observer.onStageStart?.(token, 'class.onRequestEnd', controllerName);
      try {
        await disposeSlots(slots);
        observer.onStageEnd?.(token, endToken);
      } catch (disposalErr: unknown) {
        observer.onStageEnd?.(token, endToken, disposalErr);
        if (hasPrimary) {
          throw combineWithPrimaryError(primary, disposalErr);
        }
        if (ctx.responded && (!ctx.status || ctx.status < 400)) {
          ctx.status = 500;
        }
        throw disposalErr;
      }
    };

    try {
      const out =
        compiledMiddlewares.length > 0
          ? await settle(ctx, await runWithMiddlewares(0))
          : await executePipeline();
      if (hasDisposers && slots !== undefined) {
        await runDisposal(false, undefined);
      }
      return out;
    } catch (err: unknown) {
      if (needsErrorBoundary) {
        try {
          const matched =
            compiledFilters.length > 0 ? collectMatchingFilters(compiledFilters, err) : [];
          let handledValue: unknown;
          let wasHandled = false;
          for (const filter of matched) {
            const res = sampled
              ? await runWithStage(observer, token, 'class.filter', filter.name || controllerName, () =>
                  filter.invoke(err, ctx, slots),
                )
              : await filter.invoke(err, ctx, slots);
            if (res !== undefined || ctx.responded) {
              handledValue = await settlePlain(ctx, res);
              wasHandled = true;
              break;
            }
          }
          const finalOut = wasHandled ? handledValue : await handleBuiltInOrRethrow(err, ctx);
          if (hasDisposers && slots !== undefined) {
            await runDisposal(false, undefined);
          }
          return finalOut;
        } catch (filterErr: unknown) {
          if (hasDisposers && slots !== undefined) {
            await runDisposal(true, filterErr);
          }
          throw filterErr;
        }
      }
      if (hasDisposers && slots !== undefined) {
        await runDisposal(true, err);
      }
      throw err;
    }
  };

  return tagClassObserved((ctx: RouteContext): unknown => {
    const { observer, token } = getActiveTelemetry(ctx, compileTimeObserver);
    const hasMetric = metricMeta !== undefined && observer.onMetricRecord !== undefined;
    const sampled =
      !noTrace &&
      (observer.onStageStart !== undefined || observer.onStageEnd !== undefined) &&
      isTraceSampled(token);

    if (!sampled && !hasMetric && runUnobserved !== undefined) {
      return runUnobserved(ctx);
    }

    return runObservedPipeline(ctx, observer, token, sampled);
  });
}
