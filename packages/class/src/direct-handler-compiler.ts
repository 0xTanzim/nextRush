import type { RouteScopedResolver } from '@nextrush/di';
import {
  MIDDLEWARE_NAME_KEY,
  StageEffects,
  StageKind,
  TENANCY_STAGE_KEY,
  tagSecurityCapabilities,
  tagStage,
  tagStageEffects,
} from '@nextrush/stage-meta';
import type { Middleware as CoreMiddleware } from '@nextrush/types';
import { isThenable } from '@nextrush/http-codec/thenable';
import { LazyGuardContext } from './guard-context.js';
import {
  buildFusedAction,
  wrapSelfSettlingHandler,
  type MethodFn,
} from './param-invoker.js';
import {
  buildErrorHandler,
  composeGuards,
  composeInterceptors,
  composeMiddlewares,
  composeValidators,
  denyGuardResponse,
  type CompiledFilter,
  type CompiledGuardEntry,
  type CompiledInterceptorEntry,
} from './pipeline-stages.js';
import {
  awaitAndDispose,
  finishPlain,
  finishPlainWithError,
  finishStatus,
  settleAsyncWithDispose,
  settleAsyncWithError,
  settleAsyncWithErrorAndDispose,
  settleAsyncWithMeta,
  waitDisposeAndReturn,
} from './response-settler.js';
import {
  disposeAfterPrimaryError,
  finishAsyncValidatedPlain,
  finishGuardPlainAsync,
} from './route-async-helpers.js';
import type {
  MiddlewareFn,
  ParamDescriptor,
  RouteContext,
  RouteHandler,
} from './types.js';
import { VALIDATION_ABORTED, type CompiledValidatorFn } from './validation.js';

export const RF_GUARDS = 1 << 0;
export const RF_VALIDATORS = 1 << 1;
export const RF_INTERCEPTORS = 1 << 2;
export const RF_MIDDLEWARES = 1 << 3;
export const RF_FILTERS = 1 << 4;
export const RF_SLOTS = 1 << 5;
export const RF_DISPOSERS = 1 << 6;
export const RF_ERROR_BOUNDARY = 1 << 7;
const RF_SLOTS_ONLY = RF_SLOTS;
const RF_SLOTS_AND_DISPOSERS = RF_SLOTS | RF_DISPOSERS;
const RF_GUARDS_AND_SLOTS = RF_GUARDS | RF_SLOTS;
const RF_FILTERS_ONLY = RF_FILTERS | RF_ERROR_BOUNDARY;
const SHARED_GUARD_CTX_KEY = Symbol('nextrush.class.guardCtx');

export interface DirectHandlerCompilerInput {
  readonly allowPreStages: boolean;
  readonly isCompilableHost?: boolean;
  readonly routeFlags: number;
  readonly needsSlotArray: boolean;
  readonly hasFilters: boolean;
  readonly hasDisposers: boolean;
  readonly needsErrorBoundary: boolean;
  readonly shortCircuitErrors: boolean;
  readonly isPlainSettler: boolean;
  readonly isStatusOnlySettler: boolean;
  readonly statusCode: number | undefined;
  readonly routeMetadata: ReadonlyMap<string | symbol, unknown>;
  readonly compiledMiddlewares: readonly MiddlewareFn[];
  readonly compiledGuards: readonly CompiledGuardEntry[];
  readonly compiledValidators: readonly CompiledValidatorFn[];
  readonly compiledInterceptors: readonly CompiledInterceptorEntry[];
  readonly compiledFilters: readonly CompiledFilter[];
  readonly singletonController: object | undefined;
  readonly controllerResolver: RouteScopedResolver<object> | undefined;
  readonly protoMethod: MethodFn;
  readonly effectiveParams: readonly ParamDescriptor[];
  readonly invokeMethod: (instance: object, ctx: RouteContext) => unknown;
  readonly createSlots: () => unknown[];
  readonly disposeSlots: (slots: unknown[]) => void | Promise<void>;
  readonly fullCtxSlotId: number | undefined;
  readonly settle: (ctx: RouteContext, result: unknown) => unknown;
}

export interface DirectHandlerCompilerResult {
  readonly handler: RouteHandler;
  readonly preStages: MiddlewareFn[] | undefined;
}

export function compileDirectUnobservedHandler(
  input: DirectHandlerCompilerInput,
): DirectHandlerCompilerResult {
  const {
    allowPreStages,
    isCompilableHost,
    routeFlags,
    needsSlotArray,
    hasFilters,
    hasDisposers,
    needsErrorBoundary,
    shortCircuitErrors,
    isPlainSettler,
    isStatusOnlySettler,
    statusCode,
    routeMetadata,
    compiledMiddlewares,
    compiledGuards,
    compiledValidators,
    compiledInterceptors,
    compiledFilters,
    singletonController,
    controllerResolver,
    protoMethod,
    effectiveParams,
    invokeMethod,
    createSlots,
    disposeSlots,
    fullCtxSlotId,
    settle,
  } = input;

  const mwLen = compiledMiddlewares.length;
  const guardLen = compiledGuards.length;
  const valLen = compiledValidators.length;
  const icLen = compiledInterceptors.length;
  const runDirect = buildFusedAction(
    singletonController,
    controllerResolver,
    protoMethod,
    effectiveParams,
    invokeMethod,
  );

  let preStages: MiddlewareFn[] | undefined;
  let handler: RouteHandler;

  if (
    allowPreStages &&
    !needsSlotArray &&
    !hasFilters &&
    !hasDisposers &&
    icLen === 0 &&
    (mwLen === 0 || (guardLen === 0 && valLen === 0))
  ) {
    const stagesOut: MiddlewareFn[] = [];
    for (const mw of compiledMiddlewares) {
      stagesOut.push(mw);
    }
    const reuseGuardCtx = guardLen > 1;
    for (let i = 0; i < guardLen; i++) {
      const g = compiledGuards[i]!;
      const guardFn = g.fn;
      const denyStatus = g.denyStatus;
      const isFirstGuard = i === 0;
      const guardStage: MiddlewareFn = (ctx) => {
        let guardCtx: LazyGuardContext;
        if (reuseGuardCtx) {
          const rec = ctx as unknown as Record<symbol, LazyGuardContext>;
          guardCtx = isFirstGuard
            ? (rec[SHARED_GUARD_CTX_KEY] = new LazyGuardContext(ctx, routeMetadata))
            : (rec[SHARED_GUARD_CTX_KEY] ?? new LazyGuardContext(ctx, routeMetadata));
        } else {
          guardCtx = new LazyGuardContext(ctx, routeMetadata);
        }
        const allowed = guardFn(guardCtx);
        if (allowed === true) return;
        if (isThenable(allowed)) {
          return (allowed as PromiseLike<boolean>).then((ok) => {
            if ((ok as unknown) !== true) denyGuardResponse(ctx, denyStatus, true);
          });
        }
        denyGuardResponse(ctx, denyStatus, true);
        return;
      };
      Object.defineProperty(guardStage, MIDDLEWARE_NAME_KEY, {
        value: g.name,
        enumerable: false,
        configurable: true,
      });
      tagStage(guardStage as unknown as CoreMiddleware, StageKind.GUARD);
      if (g.effects !== 0) {
        tagStageEffects(guardStage as unknown as CoreMiddleware, g.effects);
      }
      if (g.securityCapabilities.length > 0) {
        tagSecurityCapabilities(guardStage as unknown as CoreMiddleware, g.securityCapabilities);
      }
      if (g.isTenancy === true) {
        Object.defineProperty(guardStage, TENANCY_STAGE_KEY, {
          value: true,
          enumerable: false,
          configurable: true,
        });
      }
      stagesOut.push(guardStage);
    }
    for (const v of compiledValidators) {
      const valFn = v;
      const valStage: MiddlewareFn = (ctx) => {
        const outcome = valFn(ctx);
        if (outcome === undefined || outcome === VALIDATION_ABORTED) return;
        return (outcome as PromiseLike<unknown>).then(() => undefined);
      };
      tagStage(valStage as unknown as CoreMiddleware, StageKind.VALIDATE);
      tagStageEffects(valStage as unknown as CoreMiddleware, StageEffects.VALIDATES_INPUT);
      stagesOut.push(valStage);
    }
    if (stagesOut.length > 0) {
      preStages = stagesOut;
    }
    if (isPlainSettler) {
      return { handler: runDirect, preStages };
    }
    if (isStatusOnlySettler) {
      const status = statusCode!;
      return {
        handler: (ctx: RouteContext) => finishStatus(ctx, runDirect(ctx), status),
        preStages,
      };
    }
    return {
      handler: (ctx: RouteContext) => {
        const res = runDirect(ctx);
        return isThenable(res) ? settleAsyncWithMeta(res, ctx, settle) : settle(ctx, res);
      },
      preStages,
    };
  } else if (routeFlags === 0 && (isPlainSettler || isStatusOnlySettler)) {
    if (isPlainSettler) {
      handler = wrapSelfSettlingHandler(runDirect);
    } else {
      const status = statusCode!;
      handler = (ctx: RouteContext) => finishStatus(ctx, runDirect(ctx), status);
    }
  } else if (routeFlags === RF_GUARDS && guardLen === 1 && isPlainSettler) {
    const g0 = compiledGuards[0]!;
    const denyStatus0 = g0.denyStatus;
    if (g0.singleton !== undefined) {
      const inst0 = g0.singleton;
      handler = (ctx: RouteContext) => {
        const allowed = inst0.canActivate(new LazyGuardContext(ctx, routeMetadata));
        if (allowed === true) return finishPlain(ctx, runDirect(ctx));
        if (allowed === false) return denyGuardResponse(ctx, denyStatus0, true);
        return finishGuardPlainAsync(allowed, ctx, undefined, runDirect, denyStatus0);
      };
    } else {
      const fn0 = g0.fn;
      handler = (ctx: RouteContext) => {
        const allowed = fn0(new LazyGuardContext(ctx, routeMetadata));
        if (allowed === true) return finishPlain(ctx, runDirect(ctx));
        if (allowed === false) return denyGuardResponse(ctx, denyStatus0, true);
        return finishGuardPlainAsync(allowed, ctx, undefined, runDirect, denyStatus0);
      };
    }
  } else if (
    routeFlags === RF_GUARDS_AND_SLOTS &&
    guardLen === 1 &&
    isPlainSettler &&
    fullCtxSlotId === undefined &&
    compiledGuards[0]!.resolver !== undefined
  ) {
    const guardResolver = compiledGuards[0]!.resolver;
    const denyStatus0 = compiledGuards[0]!.denyStatus;
    handler = (ctx: RouteContext) => {
      const slots = createSlots();
      const allowed = guardResolver(slots, ctx).canActivate(
        new LazyGuardContext(ctx, routeMetadata),
      );
      if (allowed === true) return finishPlain(ctx, runDirect(ctx, slots));
      if (allowed === false) return denyGuardResponse(ctx, denyStatus0, true);
      return finishGuardPlainAsync(allowed, ctx, slots, runDirect, denyStatus0);
    };
  } else if (routeFlags === RF_VALIDATORS && valLen === 1 && isPlainSettler) {
    const v0 = compiledValidators[0]!;
    handler = (ctx: RouteContext) => {
      const outcome = v0(ctx);
      if (outcome === undefined) return finishPlain(ctx, runDirect(ctx));
      if (outcome === VALIDATION_ABORTED) return undefined;
      return finishAsyncValidatedPlain(outcome, ctx, runDirect);
    };
  } else if (routeFlags === RF_INTERCEPTORS && isPlainSettler) {
    const runInterceptors = composeInterceptors(compiledInterceptors, runDirect, false);
    handler = isCompilableHost
      ? runInterceptors
      : (ctx: RouteContext) => finishPlain(ctx, runInterceptors(ctx));
  } else if (routeFlags === RF_FILTERS_ONLY && isPlainSettler) {
    const handleError = buildErrorHandler(compiledFilters);
    handler = (ctx: RouteContext) => {
      try {
        return finishPlainWithError(ctx, runDirect(ctx), undefined, handleError);
      } catch (err) {
        return handleError(err, ctx, undefined);
      }
    };
  } else if (routeFlags === RF_SLOTS_ONLY) {
    handler = isPlainSettler
      ? (ctx: RouteContext) => {
          const slots = createSlots();
          if (fullCtxSlotId !== undefined) slots[fullCtxSlotId] = ctx;
          return finishPlain(ctx, runDirect(ctx, slots));
        }
      : (ctx: RouteContext) => {
          const slots = createSlots();
          if (fullCtxSlotId !== undefined) slots[fullCtxSlotId] = ctx;
          const result = runDirect(ctx, slots);
          if (isThenable(result)) return settleAsyncWithMeta(result, ctx, settle);
          return settle(ctx, result);
        };
  } else if (routeFlags === RF_SLOTS_AND_DISPOSERS) {
    handler = (ctx: RouteContext) => {
      const slots = createSlots();
      if (fullCtxSlotId !== undefined) slots[fullCtxSlotId] = ctx;
      let settled: unknown;
      try {
        const result = runDirect(ctx, slots);
        if (isThenable(result)) {
          return settleAsyncWithDispose(result, ctx, slots, settle, disposeSlots);
        }
        settled = settle(ctx, result);
      } catch (err) {
        return disposeAfterPrimaryError(slots, disposeSlots, err);
      }
      const d = disposeSlots(slots);
      if (d !== undefined && isThenable(d)) return waitDisposeAndReturn(d, settled);
      return settled;
    };
  } else {
    const guardsNeedSlots = compiledGuards.some((g) => g.needsSlots);
    const filtersNeedSlots = compiledFilters.some((f) => f.needsSlots);
    const deferSlotsUntilAfterPreflight =
      needsSlotArray &&
      mwLen === 0 &&
      fullCtxSlotId === undefined &&
      !guardsNeedSlots &&
      !filtersNeedSlots &&
      (guardLen > 0 || valLen > 0);

    const runInterceptors = composeInterceptors(compiledInterceptors, runDirect, needsSlotArray);
    const handleError = needsErrorBoundary ? buildErrorHandler(compiledFilters) : undefined;
    const allocateSlotsThenInterceptors: typeof runInterceptors = deferSlotsUntilAfterPreflight
      ? (ctx) => {
          const slots = createSlots();
          if (!hasDisposers) {
            return isPlainSettler
              ? finishPlain(ctx, runInterceptors(ctx, slots))
              : (() => {
                  const res = runInterceptors(ctx, slots);
                  return isThenable(res) ? settleAsyncWithMeta(res, ctx, settle) : settle(ctx, res);
                })();
          }
          let settled: unknown;
          try {
            const res = runInterceptors(ctx, slots);
            if (isThenable(res)) {
              return handleError !== undefined
                ? settleAsyncWithErrorAndDispose(
                    res,
                    ctx,
                    slots,
                    settle,
                    handleError,
                    disposeSlots,
                  )
                : settleAsyncWithDispose(res, ctx, slots, settle, disposeSlots);
            }
            settled = settle(ctx, res);
          } catch (err) {
            if (handleError !== undefined) {
              try {
                const handled = handleError(err, ctx, slots);
                if (isThenable(handled)) return awaitAndDispose(handled, slots, disposeSlots);
                const d = disposeSlots(slots);
                if (d !== undefined && isThenable(d)) return waitDisposeAndReturn(d, handled);
                return handled;
              } catch (rethrowErr) {
                return disposeAfterPrimaryError(slots, disposeSlots, rethrowErr);
              }
            }
            return disposeAfterPrimaryError(slots, disposeSlots, err);
          }
          const d = disposeSlots(slots);
          if (d !== undefined && isThenable(d)) return waitDisposeAndReturn(d, settled);
          return settled;
        }
      : runInterceptors;

    if (deferSlotsUntilAfterPreflight) {
      const runAfterGuards = composeValidators(
        compiledValidators,
        allocateSlotsThenInterceptors,
        false,
      );
      const runPipeline = composeGuards(
        compiledGuards,
        runAfterGuards,
        shortCircuitErrors,
        routeMetadata,
      );
      if (!handleError) {
        handler = runPipeline;
      } else {
        handler = (ctx) => {
          try {
            const result = runPipeline(ctx);
            if (isThenable(result)) {
              return result.then(undefined, (err: unknown) => handleError(err, ctx, undefined));
            }
            return result;
          } catch (err) {
            return handleError(err, ctx, undefined);
          }
        };
      }
    } else {
      const runAfterGuards = composeValidators(compiledValidators, runInterceptors, needsSlotArray);
      const runPipeline = composeGuards(
        compiledGuards,
        runAfterGuards,
        shortCircuitErrors,
        routeMetadata,
      );
      const runInner =
        compiledMiddlewares.length > 0
          ? (ctx: RouteContext, slots?: unknown[]): unknown => {
              const res = runPipeline(ctx, slots);
              return isThenable(res) ? settleAsyncWithMeta(res, ctx, settle) : settle(ctx, res);
            }
          : runPipeline;
      const runWithMiddleware = composeMiddlewares(compiledMiddlewares, runInner, needsSlotArray);

      if (!needsErrorBoundary && !needsSlotArray) {
        handler = isPlainSettler
          ? (ctx) => finishPlain(ctx, runWithMiddleware(ctx))
          : (ctx) => {
              const result = runWithMiddleware(ctx);
              if (isThenable(result)) return settleAsyncWithMeta(result, ctx, settle);
              return settle(ctx, result);
            };
      } else if (!needsErrorBoundary && needsSlotArray) {
        if (!hasDisposers) {
          handler = isPlainSettler
            ? (ctx) => {
                const slots = createSlots();
                if (fullCtxSlotId !== undefined) slots[fullCtxSlotId] = ctx;
                return finishPlain(ctx, runWithMiddleware(ctx, slots));
              }
            : (ctx) => {
                const slots = createSlots();
                if (fullCtxSlotId !== undefined) slots[fullCtxSlotId] = ctx;
                const result = runWithMiddleware(ctx, slots);
                if (isThenable(result)) return settleAsyncWithMeta(result, ctx, settle);
                return settle(ctx, result);
              };
        } else {
          handler = (ctx) => {
            const slots = createSlots();
            if (fullCtxSlotId !== undefined) slots[fullCtxSlotId] = ctx;
            let settled: unknown;
            try {
              const result = runWithMiddleware(ctx, slots);
              if (isThenable(result)) {
                return settleAsyncWithDispose(result, ctx, slots, settle, disposeSlots);
              }
              settled = settle(ctx, result);
            } catch (err) {
              return disposeAfterPrimaryError(slots, disposeSlots, err);
            }
            const d = disposeSlots(slots);
            if (d !== undefined && isThenable(d)) return waitDisposeAndReturn(d, settled);
            return settled;
          };
        }
      } else {
        const errHandler = buildErrorHandler(compiledFilters);

        if (!needsSlotArray) {
          handler = isPlainSettler
            ? (ctx) => {
                try {
                  return finishPlainWithError(ctx, runWithMiddleware(ctx), undefined, errHandler);
                } catch (err) {
                  return errHandler(err, ctx, undefined);
                }
              }
            : (ctx) => {
                try {
                  const result = runWithMiddleware(ctx);
                  if (isThenable(result)) {
                    return settleAsyncWithError(result, ctx, undefined, settle, errHandler);
                  }
                  return settle(ctx, result);
                } catch (err) {
                  return errHandler(err, ctx, undefined);
                }
              };
        } else if (!hasDisposers) {
          if (fullCtxSlotId !== undefined) {
            handler = (ctx) => {
              const slots = createSlots();
              slots[fullCtxSlotId] = ctx;
              try {
                const result = runWithMiddleware(ctx, slots);
                if (isThenable(result)) {
                  return settleAsyncWithError(result, ctx, slots, settle, errHandler);
                }
                return settle(ctx, result);
              } catch (err) {
                return errHandler(err, ctx, slots);
              }
            };
          } else {
            handler = isPlainSettler
              ? (ctx) => {
                  const slots = createSlots();
                  try {
                    return finishPlainWithError(ctx, runWithMiddleware(ctx, slots), slots, errHandler);
                  } catch (err) {
                    return errHandler(err, ctx, slots);
                  }
                }
              : (ctx) => {
                  const slots = createSlots();
                  try {
                    const result = runWithMiddleware(ctx, slots);
                    if (isThenable(result)) {
                      return settleAsyncWithError(result, ctx, slots, settle, errHandler);
                    }
                    return settle(ctx, result);
                  } catch (err) {
                    return errHandler(err, ctx, slots);
                  }
                };
          }
        } else {
          handler = (ctx) => {
            const slots = createSlots();
            if (fullCtxSlotId !== undefined) slots[fullCtxSlotId] = ctx;
            let settled: unknown;
            try {
              const result = runWithMiddleware(ctx, slots);
              if (isThenable(result)) {
                return settleAsyncWithErrorAndDispose(
                  result,
                  ctx,
                  slots,
                  settle,
                  errHandler,
                  disposeSlots,
                );
              }
              settled = settle(ctx, result);
            } catch (err) {
              try {
                const handled = errHandler(err, ctx, slots);
                if (isThenable(handled)) return awaitAndDispose(handled, slots, disposeSlots);
                const d = disposeSlots(slots);
                if (d !== undefined && isThenable(d)) return waitDisposeAndReturn(d, handled);
                return handled;
              } catch (rethrowErr) {
                return disposeAfterPrimaryError(slots, disposeSlots, rethrowErr);
              }
            }
            const d = disposeSlots(slots);
            if (d !== undefined && isThenable(d)) return waitDisposeAndReturn(d, settled);
            return settled;
          };
        }
      }
    }
  }

  return { handler, preStages };
}
