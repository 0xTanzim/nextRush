import type {
  CompiledContainer,
  RouteScopedResolver,
  Scope,
  Token,
} from '@nextrush/di';
import { StageEffects, StageKind, type Middleware as CoreMiddleware, type TelemetryObserver } from '@nextrush/types';
import { isThenable } from '@nextrush/shared/thenable';
import { classifyStageEffects, tagStage, tagStageEffects } from '@nextrush/shared/executor';
import { compileObservedClassRoute } from './telemetry-stages.js';
import { acceptQuery } from '@nextrush/router';
import { normalizePath } from './decorators.js';
import { ClassError } from './errors.js';
import { EMPTY_METADATA_MAP, LazyGuardContext } from './guard-context.js';
import {
  buildFusedAction,
  buildMethodInvoker,
  wrapSelfSettlingHandler,
  type MethodFn,
} from './param-invoker.js';
import {
  DEFAULT_FORBIDDEN_BODY,
  GuardForbiddenError,
  buildErrorHandler,
  compileFilters,
  compileGuards,
  compileInterceptors,
  composeGuards,
  composeInterceptors,
  composeMiddlewares,
  composeValidators,
  isFilterClass,
  isGuardClass,
  isInterceptorClass,
} from './pipeline-stages.js';
import {
  awaitAndDispose,
  buildSettler,
  combineWithPrimaryError,
  finishPlain,
  finishPlainWithError,
  finishStatus,
  settleAsyncWithDispose,
  settleAsyncWithError,
  settleAsyncWithErrorAndDispose,
  settleAsyncWithMeta,
  settlePlain,
  waitDisposeAndReturn,
  waitDisposeAndThrow,
} from './response-settler.js';
import {
  ROUTE_CONTEXT,
  ROUTE_METADATA,
  type CompiledRoute,
  type ControllerMetadata,
  type FilterInput,
  type GuardInput,
  type InterceptorInput,
  type MiddlewareFn,
  type ParamDescriptor,
  type RouteContext,
  type RouteDocMetadata,
  type RouteHandler,
  type RouteMetadata,
} from './types.js';
import {
  VALIDATION_ABORTED,
  compileValidator,
  type CompiledValidatorFn,
  type ValidationOutcome,
} from './validation.js';

export { GuardForbiddenError, isFilterClass, isGuardClass, isInterceptorClass };

const RF_GUARDS = 1 << 0;
const RF_VALIDATORS = 1 << 1;
const RF_INTERCEPTORS = 1 << 2;
const RF_MIDDLEWARES = 1 << 3;
const RF_FILTERS = 1 << 4;
const RF_SLOTS = 1 << 5;
const RF_DISPOSERS = 1 << 6;
const RF_ERROR_BOUNDARY = 1 << 7;
const RF_SLOTS_ONLY = RF_SLOTS;
const RF_SLOTS_AND_DISPOSERS = RF_SLOTS | RF_DISPOSERS;
const RF_GUARDS_AND_SLOTS = RF_GUARDS | RF_SLOTS;
const RF_FILTERS_ONLY = RF_FILTERS | RF_ERROR_BOUNDARY;

function finishGuardPlainAsync(
  allowed: unknown,
  ctx: RouteContext,
  slots: unknown[] | undefined,
  runDirect: (ctx: RouteContext, slots?: unknown[]) => unknown,
): unknown {
  if (isThenable(allowed)) {
    return (allowed as PromiseLike<boolean>).then((ok) => {
      if ((ok as unknown) !== true) return ctx.json(DEFAULT_FORBIDDEN_BODY, 403);
      return finishPlain(ctx, runDirect(ctx, slots));
    });
  }
  if (allowed !== true) return ctx.json(DEFAULT_FORBIDDEN_BODY, 403);
  return finishPlain(ctx, runDirect(ctx, slots));
}

function finishAsyncValidatedPlain(
  pending: PromiseLike<ValidationOutcome>,
  ctx: RouteContext,
  runDirect: (ctx: RouteContext) => unknown,
): PromiseLike<unknown> {
  return pending.then((outcome) => {
    if (outcome === VALIDATION_ABORTED) return undefined;
    return finishPlain(ctx, runDirect(ctx));
  });
}

function disposeAfterPrimaryError(
  slots: unknown[],
  disposeSlots: (slots: unknown[]) => void | Promise<void>,
  err: unknown,
): never | Promise<never> {
  let d: void | Promise<void>;
  try {
    d = disposeSlots(slots);
  } catch (disposalErr) {
    throw combineWithPrimaryError(err, disposalErr);
  }
  if (d !== undefined && isThenable(d)) return waitDisposeAndThrow(d, err);
  throw err;
}

interface CompileRouteInput {
  readonly controllerMeta: ControllerMetadata;
  readonly route: RouteMetadata;
  readonly compiled: CompiledContainer;
  readonly appGuards: readonly GuardInput[];
  readonly appInterceptors: readonly InterceptorInput[];
  readonly appMiddlewares: readonly MiddlewareFn[];
  readonly appFilters: readonly FilterInput[];
  readonly globalPrefix: string;
  readonly moduleName?: string;
  readonly telemetryObserver?: TelemetryObserver;
  readonly isCompilableHost?: boolean;
}

function buildRouteDocMetadata(
  controllerMeta: ControllerMetadata,
  route: RouteMetadata,
): RouteDocMetadata | undefined {
  let reqBody = route.doc?.request?.body;
  let reqQuery = route.doc?.request?.query;
  let reqParams = route.doc?.request?.params;
  let reqHeaders = route.doc?.request?.headers;

  for (const v of route.validations) {
    if (v.spec.body) reqBody = v.spec.body;
    if (v.spec.query) reqQuery = v.spec.query;
    if (v.spec.params) reqParams = v.spec.params;
    if (v.spec.headers) reqHeaders = v.spec.headers;
  }

  let mergedTags = route.doc?.tags;
  if (controllerMeta.tags && controllerMeta.tags.length > 0) {
    if (!mergedTags || mergedTags.length === 0) {
      mergedTags = controllerMeta.tags;
    } else {
      const seen = new Set(controllerMeta.tags);
      const combined = [...controllerMeta.tags];
      for (const t of mergedTags) {
        if (!seen.has(t)) {
          seen.add(t);
          combined.push(t);
        }
      }
      mergedTags = Object.freeze(combined);
    }
  }

  const hasRequest = Boolean(reqBody ?? reqQuery ?? reqParams ?? reqHeaders);
  const statusCode = route.statusCode ?? route.doc?.statusCode;
  if (!route.doc && !hasRequest && !mergedTags && statusCode === undefined) return undefined;

  return Object.freeze({
    ...route.doc,
    ...(mergedTags ? { tags: mergedTags } : {}),
    ...(statusCode !== undefined ? { statusCode } : {}),
    request: hasRequest
      ? Object.freeze({
          ...(reqBody ? { body: reqBody } : {}),
          ...(reqQuery ? { query: reqQuery } : {}),
          ...(reqParams ? { params: reqParams } : {}),
          ...(reqHeaders ? { headers: reqHeaders } : {}),
        })
      : undefined,
  });
}

export function compileRoute(input: CompileRouteInput): CompiledRoute {
  const {
    controllerMeta,
    route,
    compiled,
    appGuards,
    appInterceptors,
    appMiddlewares,
    appFilters,
    globalPrefix,
    moduleName,
  } = input;

  const ctrlCtor = controllerMeta.target;
  const ctrlScope = compiled.effectiveScopeOf(ctrlCtor);

  let routeMetadata: ReadonlyMap<string | symbol, unknown> = EMPTY_METADATA_MAP;
  if (controllerMeta.metadata || route.metadata) {
    const merged = new Map<string | symbol, unknown>();
    if (controllerMeta.metadata) {
      for (const [k, v] of controllerMeta.metadata) merged.set(k, v);
    }
    if (route.metadata) {
      for (const [k, v] of route.metadata) merged.set(k, v);
    }
    routeMetadata = merged.size > 0 ? Object.freeze(merged) : EMPTY_METADATA_MAP;
  }

  const rawGuards: GuardInput[] = [...appGuards, ...controllerMeta.guards, ...route.guards];
  const rawInterceptors: InterceptorInput[] = [
    ...appInterceptors,
    ...controllerMeta.interceptors,
    ...route.interceptors,
  ];
  const routeAcceptQuery =
    (route.method === 'QUERY' || route.method === 'ALL') &&
    route.doc?.acceptQuery !== undefined &&
    route.doc.acceptQuery.length > 0
      ? (acceptQuery(route.doc.acceptQuery) as unknown as MiddlewareFn)
      : undefined;
  const compiledMiddlewares: MiddlewareFn[] = [
    ...appMiddlewares,
    ...controllerMeta.middlewares,
    ...(routeAcceptQuery !== undefined ? [routeAcceptQuery] : []),
    ...route.middlewares,
  ];
  const rawFilters: FilterInput[] = [...route.filters, ...controllerMeta.filters, ...appFilters];

  const rootTokens: Token[] = [ctrlCtor];
  for (const g of rawGuards) {
    if (isGuardClass(g)) rootTokens.push(g);
  }
  for (const ic of rawInterceptors) {
    if (isInterceptorClass(ic)) rootTokens.push(ic);
  }
  for (const f of rawFilters) {
    if (isFilterClass(f)) rootTokens.push(f);
  }

  const plan = compiled.compileRoutePlan(rootTokens, { contextToken: ROUTE_CONTEXT });
  const needsSlotArray = plan.mode === 'compact' || plan.mode === 'full';
  const hasDisposers = plan.hasDisposers;
  const createSlots = plan.createSlots;
  const disposeSlots = plan.disposeSlots;
  const fullCtxSlotId = plan.mode === 'full' ? plan.contextSlotId : undefined;

  const singletonController =
    ctrlScope === 'singleton' ? (compiled.getSingleton(ctrlCtor) as object) : undefined;
  const controllerResolver: RouteScopedResolver<object> | undefined =
    ctrlScope === 'singleton'
      ? undefined
      : (plan.getResolver(ctrlCtor) as RouteScopedResolver<object>);

  const protoMethod = (
    (singletonController ?? ctrlCtor.prototype) as Record<string | symbol, MethodFn | undefined>
  )[route.handlerName];

  if (typeof protoMethod !== 'function') {
    throw new ClassError(
      `Controller ${ctrlCtor.name} is missing route method "${String(route.handlerName)}".`,
      'CLASS_MISSING_ROUTE_METHOD',
    );
  }

  const hasValidatedBody = route.validations.some((v) => v.spec.body !== undefined);
  let effectiveParams = route.params;
  if (hasValidatedBody && route.params.some((p) => p.source === 'body' && p.key === undefined)) {
    effectiveParams = route.params.map((p): ParamDescriptor =>
      p.source === 'body' && p.key === undefined
        ? { index: p.index, source: 'validated', key: 'body' }
        : p,
    );
  }

  const invokeMethod = buildMethodInvoker(protoMethod, effectiveParams);
  const settle = buildSettler(route.statusCode, route.headers, route.redirect);
  const isPlainSettler = settle === settlePlain;
  const isStatusOnlySettler = route.statusCode !== undefined && !route.headers && !route.redirect;

  const mwLen = compiledMiddlewares.length;
  const hasFilters = rawFilters.length > 0;
  const shortCircuitErrors = !hasFilters && mwLen === 0;

  const compiledGuards = compileGuards(rawGuards, compiled, plan);
  const compiledValidators: CompiledValidatorFn[] = route.validations.map((v) =>
    compileValidator(v.spec, v.options, shortCircuitErrors),
  );
  const compiledInterceptors = compileInterceptors(rawInterceptors, compiled, plan);
  const compiledFilters = compileFilters(rawFilters, compiled, plan);

  const effectiveScope: Scope =
    plan.mode !== 'none' ? 'request' : ctrlScope === 'transient' ? 'transient' : 'singleton';

  const fullPath = normalizePath(normalizePath(globalPrefix, controllerMeta.prefix), route.path);
  const routeKey = `${route.method} ${fullPath}`;

  const guardLen = compiledGuards.length;
  const valLen = compiledValidators.length;
  const icLen = compiledInterceptors.length;
  const needsErrorBoundary = hasFilters || (!shortCircuitErrors && (guardLen > 0 || valLen > 0));
  const routeFlags =
    (guardLen > 0 ? RF_GUARDS : 0) |
    (valLen > 0 ? RF_VALIDATORS : 0) |
    (icLen > 0 ? RF_INTERCEPTORS : 0) |
    (mwLen > 0 ? RF_MIDDLEWARES : 0) |
    (hasFilters ? RF_FILTERS : 0) |
    (needsSlotArray ? RF_SLOTS : 0) |
    (hasDisposers ? RF_DISPOSERS : 0) |
    (needsErrorBoundary ? RF_ERROR_BOUNDARY : 0);

  const lowerToStageIr =
    input.isCompilableHost === true &&
    !needsSlotArray &&
    !hasFilters &&
    !hasDisposers &&
    icLen === 0 &&
    (mwLen === 0 || (guardLen === 0 && valLen === 0));

  let preStages: MiddlewareFn[] | undefined;

  const compileDirectUnobservedHandler = (allowPreStages: boolean): RouteHandler => {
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
      if (compiledGuards.length === 1) {
        const g = compiledGuards[0]!;
        const guardFn = g.fn;
        const guardStage: MiddlewareFn = (ctx) => {
          const allowed = guardFn(new LazyGuardContext(ctx, routeMetadata));
          if (allowed === true) return;
          if (isThenable(allowed)) {
            return (allowed as PromiseLike<boolean>).then((ok) => {
              if ((ok as unknown) !== true) ctx.json(DEFAULT_FORBIDDEN_BODY, 403);
            });
          }
          ctx.json(DEFAULT_FORBIDDEN_BODY, 403);
          return;
        };
        tagStage(guardStage as unknown as CoreMiddleware, StageKind.GUARD);
        const guardEffects = classifyStageEffects(
          (g.singleton ?? guardFn) as unknown as CoreMiddleware,
        );
        if (guardEffects !== 0) {
          tagStageEffects(guardStage as unknown as CoreMiddleware, guardEffects);
        }
        stagesOut.push(guardStage);
      } else if (compiledGuards.length > 1) {
        const guardFns = compiledGuards.map((g) => g.fn);
        const guardCount = guardFns.length;
        const continuePreGuardsAsync = async (
          startIdx: number,
          pending: PromiseLike<boolean>,
          guardCtx: LazyGuardContext,
          ctx: RouteContext,
        ): Promise<void> => {
          if (((await pending) as unknown) !== true) {
            ctx.json(DEFAULT_FORBIDDEN_BODY, 403);
            return;
          }
          for (let i = startIdx + 1; i < guardCount; i++) {
            if (((await guardFns[i]!(guardCtx)) as unknown) !== true) {
              ctx.json(DEFAULT_FORBIDDEN_BODY, 403);
              return;
            }
          }
        };
        const guardStage: MiddlewareFn = (ctx) => {
          const guardCtx = new LazyGuardContext(ctx, routeMetadata);
          for (let i = 0; i < guardCount; i++) {
            const allowed = guardFns[i]!(guardCtx);
            if (allowed === true) continue;
            if (isThenable(allowed)) {
              return continuePreGuardsAsync(i, allowed, guardCtx, ctx);
            }
            ctx.json(DEFAULT_FORBIDDEN_BODY, 403);
            return;
          }
          return;
        };
        tagStage(guardStage as unknown as CoreMiddleware, StageKind.GUARD);
        let guardEffects = 0;
        for (const g of compiledGuards) {
          guardEffects |= classifyStageEffects(
            (g.singleton ?? g.fn) as unknown as CoreMiddleware,
          );
        }
        if (guardEffects !== 0) {
          tagStageEffects(guardStage as unknown as CoreMiddleware, guardEffects);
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
      const runDirect = buildFusedAction(
        singletonController,
        controllerResolver,
        protoMethod,
        effectiveParams,
        invokeMethod,
      );
      if (isPlainSettler) {
        return runDirect;
      }
      if (isStatusOnlySettler) {
        const status = route.statusCode;
        return (ctx: RouteContext) => finishStatus(ctx, runDirect(ctx), status);
      }
      return (ctx: RouteContext) => {
        const res = runDirect(ctx);
        return isThenable(res) ? settleAsyncWithMeta(res, ctx, settle) : settle(ctx, res);
      };
    } else if (routeFlags === 0 && (isPlainSettler || isStatusOnlySettler)) {
    if (isPlainSettler) {
      handler = wrapSelfSettlingHandler(
        buildFusedAction(
          singletonController,
          controllerResolver,
          protoMethod,
          effectiveParams,
          invokeMethod,
        ),
      );
    } else {
      const status = route.statusCode!;
      const runDirect = buildFusedAction(
        singletonController,
        controllerResolver,
        protoMethod,
        effectiveParams,
        invokeMethod,
      );
      handler = (ctx: RouteContext) => finishStatus(ctx, runDirect(ctx), status);
    }
  } else if (routeFlags === RF_GUARDS && guardLen === 1 && isPlainSettler) {
    const g0 = compiledGuards[0]!;
    const runDirect = buildFusedAction(
      singletonController,
      controllerResolver,
      protoMethod,
      effectiveParams,
      invokeMethod,
    );
    if (g0.singleton !== undefined) {
      const inst0 = g0.singleton;
      handler = (ctx: RouteContext) => {
        const allowed = inst0.canActivate(new LazyGuardContext(ctx, routeMetadata));
        if (allowed === true) return finishPlain(ctx, runDirect(ctx));
        if (allowed === false) return ctx.json(DEFAULT_FORBIDDEN_BODY, 403);
        return finishGuardPlainAsync(allowed, ctx, undefined, runDirect);
      };
    } else {
      const fn0 = g0.fn;
      handler = (ctx: RouteContext) => {
        const allowed = fn0(new LazyGuardContext(ctx, routeMetadata));
        if (allowed === true) return finishPlain(ctx, runDirect(ctx));
        if (allowed === false) return ctx.json(DEFAULT_FORBIDDEN_BODY, 403);
        return finishGuardPlainAsync(allowed, ctx, undefined, runDirect);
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
    const runDirect = buildFusedAction(
      singletonController,
      controllerResolver,
      protoMethod,
      effectiveParams,
      invokeMethod,
    );
    handler = (ctx: RouteContext) => {
      const slots = createSlots();
      const allowed = guardResolver(slots, ctx).canActivate(
        new LazyGuardContext(ctx, routeMetadata),
      );
      if (allowed === true) return finishPlain(ctx, runDirect(ctx, slots));
      if (allowed === false) return ctx.json(DEFAULT_FORBIDDEN_BODY, 403);
      return finishGuardPlainAsync(allowed, ctx, slots, runDirect);
    };
  } else if (routeFlags === RF_VALIDATORS && valLen === 1 && isPlainSettler) {
    const v0 = compiledValidators[0]!;
    const runDirect = buildFusedAction(
      singletonController,
      controllerResolver,
      protoMethod,
      effectiveParams,
      invokeMethod,
    );
    handler = (ctx: RouteContext) => {
      const outcome = v0(ctx);
      if (outcome === undefined) return finishPlain(ctx, runDirect(ctx));
      if (outcome === VALIDATION_ABORTED) return undefined;
      return finishAsyncValidatedPlain(outcome, ctx, runDirect);
    };
  } else if (routeFlags === RF_INTERCEPTORS && isPlainSettler) {
    const runDirect = buildFusedAction(
      singletonController,
      controllerResolver,
      protoMethod,
      effectiveParams,
      invokeMethod,
    );
    const runInterceptors = composeInterceptors(compiledInterceptors, runDirect, false);
    handler = (ctx: RouteContext) => finishPlain(ctx, runInterceptors(ctx));
  } else if (routeFlags === RF_FILTERS_ONLY && isPlainSettler) {
    const runDirect = buildFusedAction(
      singletonController,
      controllerResolver,
      protoMethod,
      effectiveParams,
      invokeMethod,
    );
    const handleError = buildErrorHandler(compiledFilters);
    handler = (ctx: RouteContext) => {
      try {
        return finishPlainWithError(ctx, runDirect(ctx), undefined, handleError);
      } catch (err) {
        return handleError(err, ctx, undefined);
      }
    };
  } else if (routeFlags === RF_SLOTS_ONLY) {
    const runDirect = buildFusedAction(
      singletonController,
      controllerResolver,
      protoMethod,
      effectiveParams,
      invokeMethod,
    );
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
    const runDirect = buildFusedAction(
      singletonController,
      controllerResolver,
      protoMethod,
      effectiveParams,
      invokeMethod,
    );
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

    const runAction = buildFusedAction(
      singletonController,
      controllerResolver,
      protoMethod,
      effectiveParams,
      invokeMethod,
    );
    const runInterceptors = composeInterceptors(compiledInterceptors, runAction, needsSlotArray);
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
                let d: void | Promise<void>;
                try {
                  d = disposeSlots(slots);
                } catch (disposalErr) {
                  throw combineWithPrimaryError(rethrowErr, disposalErr);
                }
                if (d !== undefined && isThenable(d)) return waitDisposeAndThrow(d, rethrowErr);
                throw rethrowErr;
              }
            }
            let d: void | Promise<void>;
            try {
              d = disposeSlots(slots);
            } catch (disposalErr) {
              throw combineWithPrimaryError(err, disposalErr);
            }
            if (d !== undefined && isThenable(d)) return waitDisposeAndThrow(d, err);
            throw err;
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
            let d: void | Promise<void>;
            try {
              d = disposeSlots(slots);
            } catch (disposalErr) {
              throw combineWithPrimaryError(err, disposalErr);
            }
            if (d !== undefined && isThenable(d)) return waitDisposeAndThrow(d, err);
            throw err;
          }
          const d = disposeSlots(slots);
          if (d !== undefined && isThenable(d)) return waitDisposeAndReturn(d, settled);
          return settled;
        };
      }
    } else {
      const handleError = buildErrorHandler(compiledFilters);

      if (!needsSlotArray) {
        handler = isPlainSettler
          ? (ctx) => {
              try {
                return finishPlainWithError(ctx, runWithMiddleware(ctx), undefined, handleError);
              } catch (err) {
                return handleError(err, ctx, undefined);
              }
            }
          : (ctx) => {
              try {
                const result = runWithMiddleware(ctx);
                if (isThenable(result)) {
                  return settleAsyncWithError(result, ctx, undefined, settle, handleError);
                }
                return settle(ctx, result);
              } catch (err) {
                return handleError(err, ctx, undefined);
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
                return settleAsyncWithError(result, ctx, slots, settle, handleError);
              }
              return settle(ctx, result);
            } catch (err) {
              return handleError(err, ctx, slots);
            }
          };
        } else {
          handler = isPlainSettler
            ? (ctx) => {
                const slots = createSlots();
                try {
                  return finishPlainWithError(ctx, runWithMiddleware(ctx, slots), slots, handleError);
                } catch (err) {
                  return handleError(err, ctx, slots);
                }
              }
            : (ctx) => {
                const slots = createSlots();
                try {
                  const result = runWithMiddleware(ctx, slots);
                  if (isThenable(result)) {
                    return settleAsyncWithError(result, ctx, slots, settle, handleError);
                  }
                  return settle(ctx, result);
                } catch (err) {
                  return handleError(err, ctx, slots);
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
                handleError,
                disposeSlots,
              );
            }
            settled = settle(ctx, result);
          } catch (err) {
            try {
              const handled = handleError(err, ctx, slots);
              if (isThenable(handled)) return awaitAndDispose(handled, slots, disposeSlots);
              const d = disposeSlots(slots);
              if (d !== undefined && isThenable(d)) return waitDisposeAndReturn(d, handled);
              return handled;
            } catch (rethrowErr) {
              let d: void | Promise<void>;
              try {
                d = disposeSlots(slots);
              } catch (disposalErr) {
                throw combineWithPrimaryError(rethrowErr, disposalErr);
              }
              if (d !== undefined && isThenable(d)) return waitDisposeAndThrow(d, rethrowErr);
              throw rethrowErr;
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
    return handler;
  };

  let handler: RouteHandler;
  if (input.telemetryObserver !== undefined) {
    const runAction = buildFusedAction(
      singletonController,
      controllerResolver,
      protoMethod,
      effectiveParams,
      invokeMethod,
    );
    const runUnobserved = compileDirectUnobservedHandler(false);
    handler = compileObservedClassRoute({
      controllerName: ctrlCtor.name || '<Anonymous>',
      handlerName: route.handlerName,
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
      compileTimeObserver: input.telemetryObserver,
    });
  } else {
    handler = compileDirectUnobservedHandler(lowerToStageIr);
  }

  if (!lowerToStageIr && guardLen > 0) {
    let guardEffects = 0;
    for (const guard of compiledGuards) {
      guardEffects |= classifyStageEffects(
        (guard.singleton ?? guard.fn) as unknown as CoreMiddleware,
      );
    }
    if (guardEffects !== 0) {
      tagStageEffects(handler as unknown as CoreMiddleware, guardEffects);
    }
  }

  const docMetadata = buildRouteDocMetadata(controllerMeta, route);
  if (docMetadata) {
    handler[ROUTE_METADATA] = docMetadata;
  }

  return Object.freeze<CompiledRoute>({
    key: routeKey,
    method: route.method,
    path: fullPath,
    controllerName: ctrlCtor.name || '<AnonymousController>',
    handlerName: String(route.handlerName),
    moduleName,
    effectiveScope,
    allocationPlan: plan.mode,
    localSlotCount: plan.slotCount,
    hasRequestDisposers: hasDisposers,
    paramCount: route.params.length,
    guardCount: guardLen,
    interceptorCount: icLen,
    filterCount: compiledFilters.length,
    hasValidation: valLen > 0,
    metadata: docMetadata,
    metadataKeys:
      routeMetadata.size > 0
        ? Object.freeze(Array.from(routeMetadata.keys(), (k) => String(k)))
        : undefined,
    ...(preStages !== undefined ? { preStages } : {}),
    handler,
  });
}
