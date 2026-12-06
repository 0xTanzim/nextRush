import {
  TELEMETRY_CONTEXT_KEY,
  type PipelineStage,
  type TelemetryObserver,
} from '@nextrush/types';
import { LazyGuardContext } from './guard-context.js';
import {
  DEFAULT_FORBIDDEN_BODY,
  type CompiledFilter,
  type CompiledGuardEntry,
  type CompiledInterceptorEntry,
} from './pipeline-stages.js';
import { isPromiseLike } from './response-settler.js';
import {
  METRIC_METADATA_KEY,
  SPAN_METADATA_KEY,
  type MetricMetadata,
  type SpanMetadata,
} from './telemetry-decorators.js';
import type { MiddlewareFn, RouteContext, RouteHandler } from './types.js';
import { VALIDATION_ABORTED, type CompiledValidatorFn } from './validation.js';

export interface ObservedClassRouteInput {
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
  readonly compileTimeObserver: TelemetryObserver;
}

interface TelemetryCarrier {
  readonly observer?: TelemetryObserver;
  readonly token?: unknown;
}

const TELEMETRY_CARRIER_KEY = Symbol.for('nr.telemetryCarrier');

function getActiveTelemetry(
  ctx: RouteContext,
  fallbackObserver: TelemetryObserver,
): { readonly observer: TelemetryObserver; readonly token: unknown } {
  const rec = ctx as unknown as Partial<Record<symbol, TelemetryCarrier>>;
  const carrier = rec[TELEMETRY_CARRIER_KEY] ?? rec[TELEMETRY_CONTEXT_KEY];
  if (carrier?.observer !== undefined) {
    return { observer: carrier.observer, token: carrier.token };
  }
  return { observer: fallbackObserver, token: undefined };
}

function combineSuppressed(primary: unknown, disposal: unknown): unknown {
  if (typeof SuppressedError === 'function') {
    return new SuppressedError(disposal, primary, 'An error was suppressed during disposal');
  }
  return primary;
}

function runWithStage<T>(
  observer: TelemetryObserver,
  token: unknown,
  stage: PipelineStage,
  name: string,
  fn: () => T,
): T {
  if (observer.onStageStart === undefined && observer.onStageEnd === undefined) {
    return fn();
  }
  const stageToken = observer.onStageStart?.(token, stage, name);
  if (stageToken === undefined && observer.onStageEnd === undefined) {
    return fn();
  }
  try {
    const res = fn();
    if (isPromiseLike(res)) {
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
    compileTimeObserver,
  } = input;

  const spanMeta = routeMetadata.get(SPAN_METADATA_KEY) as SpanMetadata | undefined;
  const metricMeta = routeMetadata.get(METRIC_METADATA_KEY) as MetricMetadata | undefined;
  const handlerLabel = spanMeta?.name ?? `${controllerName}.${String(handlerName)}`;
  const metricLabel = metricMeta?.name;

  if (
    compiledMiddlewares.length === 0 &&
    compiledGuards.length === 0 &&
    compiledValidators.length === 0 &&
    compiledInterceptors.length === 0 &&
    compiledFilters.length === 0 &&
    !hasDisposers
  ) {
    return (ctx: RouteContext): unknown => {
      const rec = ctx as unknown as Partial<Record<symbol, TelemetryCarrier>>;
      const carrier = rec[TELEMETRY_CARRIER_KEY] ?? rec[TELEMETRY_CONTEXT_KEY];
      const hasCarrier = carrier?.observer !== undefined;
      const observer = carrier?.observer ?? compileTimeObserver;
      const token = hasCarrier ? carrier.token : undefined;
      const slots = needsSlotArray ? createSlots() : undefined;
      if (slots !== undefined && fullCtxSlotId !== undefined) {
        slots[fullCtxSlotId] = ctx;
      }

      const sampled =
        (observer.onStageStart !== undefined || observer.onStageEnd !== undefined) &&
        (token === undefined ||
          (token as { readonly traceCtx?: { readonly sampled?: boolean } }).traceCtx?.sampled !== false);

      if (!sampled) {
        const raw = runAction(ctx, slots);
        if (isPromiseLike(raw)) {
          return Promise.resolve(raw).then((resolved) => settle(ctx, resolved));
        }
        return settle(ctx, raw);
      }

      const metricToken =
        metricLabel !== undefined ? observer.onStageStart?.(token, 'handler', `metric:${metricLabel}`) : undefined;
      const stageToken = observer.onStageStart?.(token, 'handler', handlerLabel);
      try {
        const raw = runAction(ctx, slots);
        if (isPromiseLike(raw)) {
          return Promise.resolve(raw).then(
            (resolved) => {
              observer.onStageEnd?.(token, stageToken);
              if (metricToken !== undefined) observer.onStageEnd?.(token, metricToken);
              return settle(ctx, resolved);
            },
            (err: unknown) => {
              observer.onStageEnd?.(token, stageToken, err);
              if (metricToken !== undefined) observer.onStageEnd?.(token, metricToken, err);
              throw err;
            },
          );
        }
        observer.onStageEnd?.(token, stageToken);
        if (metricToken !== undefined) observer.onStageEnd?.(token, metricToken);
        return settle(ctx, raw);
      } catch (err: unknown) {
        observer.onStageEnd?.(token, stageToken, err);
        if (metricToken !== undefined) observer.onStageEnd?.(token, metricToken, err);
        throw err;
      }
    };
  }

  return async (ctx: RouteContext): Promise<unknown> => {
    const { observer, token } = getActiveTelemetry(ctx, compileTimeObserver);
    const slots = needsSlotArray ? createSlots() : undefined;
    if (slots !== undefined && fullCtxSlotId !== undefined) {
      slots[fullCtxSlotId] = ctx;
    }

    const executePipeline = async (): Promise<unknown> => {
      if (compiledGuards.length > 0) {
        const guardOk = await runWithStage(observer, token, 'class.guard', controllerName, async () => {
          const guardCtx = new LazyGuardContext(ctx, routeMetadata);
          for (const g of compiledGuards) {
            const allowed = await g.fn(guardCtx, slots, ctx);
            if (!allowed) return false;
          }
          return true;
        });
        if (!guardOk) {
          return ctx.json(DEFAULT_FORBIDDEN_BODY, 403);
        }
      }

      if (compiledValidators.length > 0) {
        const valid = await runWithStage(observer, token, 'class.validate', controllerName, async () => {
          for (const validate of compiledValidators) {
            const outcome = await validate(ctx);
            if (outcome === VALIDATION_ABORTED) return false;
          }
          return true;
        });
        if (!valid) return undefined;
      }

      const invokeHandler = async (): Promise<unknown> => {
        const metricToken =
          metricLabel !== undefined
            ? observer.onStageStart?.(token, 'handler', `metric:${metricLabel}`)
            : undefined;
        try {
          const raw = await runWithStage(observer, token, 'handler', handlerLabel, () =>
            runAction(ctx, slots),
          );
          if (metricToken !== undefined) {
            observer.onStageEnd?.(token, metricToken);
          }
          return raw;
        } catch (err: unknown) {
          if (metricToken !== undefined) {
            observer.onStageEnd?.(token, metricToken, err);
          }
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
        const icName = `interceptor#${String(idx)}`;
        const beforeToken = observer.onStageStart?.(token, 'class.interceptor.before', icName);
        let nextCalled = false;
        let afterToken: unknown;

        const next = async (): Promise<unknown> => {
          if (!nextCalled) {
            nextCalled = true;
            observer.onStageEnd?.(token, beforeToken);
          }
          const inner = await dispatchInterceptors(idx + 1);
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
      return runWithStage(observer, token, 'middleware', mw.name || `middleware#${String(idx)}`, () =>
        mw(ctx, () => runWithMiddlewares(idx + 1)),
      );
    };

    const runDisposal = async (hasPrimary: boolean, primary: unknown): Promise<void> => {
      if (slots === undefined || !hasDisposers) return;
      const endToken = observer.onStageStart?.(token, 'class.onRequestEnd', controllerName);
      try {
        await disposeSlots(slots);
        observer.onStageEnd?.(token, endToken);
      } catch (disposalErr: unknown) {
        observer.onStageEnd?.(token, endToken, disposalErr);
        if (hasPrimary) {
          throw combineSuppressed(primary, disposalErr);
        }
        throw disposalErr;
      }
    };

    try {
      const out = compiledMiddlewares.length > 0 ? await runWithMiddlewares(0) : await executePipeline();
      if (hasDisposers && slots !== undefined) {
        await runDisposal(false, undefined);
      }
      return out;
    } catch (err: unknown) {
      if (compiledFilters.length > 0) {
        try {
          const filtered = await runWithStage(observer, token, 'class.filter', controllerName, async () => {
            for (const filter of compiledFilters) {
              const matches =
                filter.catchTypes.length === 0 ||
                filter.catchTypes.some((Ctor) => err instanceof Ctor);
              if (matches) {
                return await filter.invoke(err, ctx, slots);
              }
            }
            throw err;
          });
          if (hasDisposers && slots !== undefined) {
            await runDisposal(false, undefined);
          }
          return filtered;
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
}
