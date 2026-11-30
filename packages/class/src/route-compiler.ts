import type {
  CompiledContainer,
  RouteScopedResolver,
  Scope,
  Token,
} from '@nextrush/di';
import { normalizePath } from './decorators.js';
import {
  buildFusedAction,
  buildFusedPlainHandler,
  buildMethodInvoker,
  type MethodFn,
} from './param-invoker.js';
import {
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
  finishPlain,
  finishPlainWithError,
  finishStatus,
  isPromiseLike,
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
  type RouteContext,
  type RouteDocMetadata,
  type RouteHandler,
  type RouteMetadata,
} from './types.js';
import { compileValidator, type CompiledValidatorFn } from './validation.js';

export { GuardForbiddenError, isFilterClass, isGuardClass, isInterceptorClass };

export interface CompileRouteInput {
  readonly controllerMeta: ControllerMetadata;
  readonly route: RouteMetadata;
  readonly compiled: CompiledContainer;
  readonly appGuards: readonly GuardInput[];
  readonly appInterceptors: readonly InterceptorInput[];
  readonly appMiddlewares: readonly MiddlewareFn[];
  readonly appFilters: readonly FilterInput[];
  readonly globalPrefix: string;
  readonly moduleName?: string;
}

function buildRouteDocMetadata(route: RouteMetadata): RouteDocMetadata | undefined {
  let reqBody = route.doc?.request?.body;
  let reqQuery = route.doc?.request?.query;
  let reqParams = route.doc?.request?.params;

  for (const v of route.validations) {
    if (v.spec.body) reqBody = v.spec.body;
    if (v.spec.query) reqQuery = v.spec.query;
    if (v.spec.params) reqParams = v.spec.params;
  }

  const hasRequest = Boolean(reqBody || reqQuery || reqParams);
  if (!route.doc && !hasRequest) return undefined;

  return Object.freeze({
    ...route.doc,
    request: hasRequest
      ? Object.freeze({
          ...(reqBody ? { body: reqBody } : {}),
          ...(reqQuery ? { query: reqQuery } : {}),
          ...(reqParams ? { params: reqParams } : {}),
        })
      : undefined,
  });
}

/**
 * Boot-compiles one controller route into a specialized `RouteHandler` function
 * ready to hand to any router (`app.route(method, path, handler)`):
 * - Delegates DI allocation planning to `@nextrush/di` (`none`, `tree`, `SSA`, `compact`, `full`).
 * - Delegates param binding to `param-invoker.ts` (register-direct 0..4 non-body & 1..3 `@Body`).
 * - Delegates guards/validators/interceptors/filters to `pipeline-stages.ts`.
 * - Delegates response finalization & disposal to `response-settler.ts`.
 */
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

  const rawGuards: GuardInput[] = [...appGuards, ...controllerMeta.guards, ...route.guards];
  const rawInterceptors: InterceptorInput[] = [
    ...appInterceptors,
    ...controllerMeta.interceptors,
    ...route.interceptors,
  ];
  const compiledMiddlewares: MiddlewareFn[] = [
    ...appMiddlewares,
    ...controllerMeta.middlewares,
    ...route.middlewares,
  ];
  const rawFilters: FilterInput[] = [...route.filters, ...controllerMeta.filters, ...appFilters];

  const rootTokens: Token[] = [ctrlCtor];
  for (let i = 0; i < rawGuards.length; i++) {
    const g = rawGuards[i]!;
    if (isGuardClass(g)) rootTokens.push(g);
  }
  for (let i = 0; i < rawInterceptors.length; i++) {
    const ic = rawInterceptors[i]!;
    if (isInterceptorClass(ic)) rootTokens.push(ic);
  }
  for (let i = 0; i < rawFilters.length; i++) {
    const f = rawFilters[i]!;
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
    throw new Error(
      `Controller ${ctrlCtor.name} is missing route method "${String(route.handlerName)}".`,
    );
  }

  const invokeMethod = buildMethodInvoker(protoMethod, route.params);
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
  const needsErrorBoundary = hasFilters || guardLen > 0 || valLen > 0;

  let handler: RouteHandler;

  if (
    !needsErrorBoundary &&
    !needsSlotArray &&
    !hasDisposers &&
    mwLen === 0 &&
    icLen === 0 &&
    (isPlainSettler || isStatusOnlySettler)
  ) {
    if (isPlainSettler) {
      handler = buildFusedPlainHandler(
        singletonController,
        controllerResolver,
        protoMethod,
        route.params,
        invokeMethod,
      );
    } else {
      const status = route.statusCode!;
      const runDirect = buildFusedAction(
        singletonController,
        controllerResolver,
        protoMethod,
        route.params,
        invokeMethod,
      );
      handler = (ctx: RouteContext) => finishStatus(ctx, runDirect(ctx), status);
    }
  } else {
    const runAction = buildFusedAction(
      singletonController,
      controllerResolver,
      protoMethod,
      route.params,
      invokeMethod,
    );
    const runInterceptors = composeInterceptors(compiledInterceptors, runAction, needsSlotArray);
    const runAfterGuards = composeValidators(compiledValidators, runInterceptors, needsSlotArray);
    const runPipeline = composeGuards(compiledGuards, runAfterGuards, shortCircuitErrors);
    const runInner =
      compiledMiddlewares.length > 0
        ? (ctx: RouteContext, slots?: unknown[]): unknown => {
            const res = runPipeline(ctx, slots);
            return isPromiseLike(res) ? settleAsyncWithMeta(res, ctx, settle) : settle(ctx, res);
          }
        : runPipeline;
    const runWithMiddleware = composeMiddlewares(compiledMiddlewares, runInner, needsSlotArray);

    if (!needsErrorBoundary && !needsSlotArray) {
      handler = isPlainSettler
        ? (ctx) => finishPlain(ctx, runWithMiddleware(ctx))
        : (ctx) => {
            const result = runWithMiddleware(ctx);
            if (isPromiseLike(result)) return settleAsyncWithMeta(result, ctx, settle);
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
              if (isPromiseLike(result)) return settleAsyncWithMeta(result, ctx, settle);
              return settle(ctx, result);
            };
      } else {
        handler = (ctx) => {
          const slots = createSlots();
          if (fullCtxSlotId !== undefined) slots[fullCtxSlotId] = ctx;
          let settled: unknown;
          try {
            const result = runWithMiddleware(ctx, slots);
            if (isPromiseLike(result)) {
              return settleAsyncWithDispose(result, ctx, slots, settle, disposeSlots);
            }
            settled = settle(ctx, result);
          } catch (err) {
            const d = disposeSlots(slots);
            if (d !== undefined && isPromiseLike(d)) return waitDisposeAndThrow(d, err);
            throw err;
          }
          const d = disposeSlots(slots);
          if (d !== undefined && isPromiseLike(d)) return waitDisposeAndReturn(d, settled);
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
                if (isPromiseLike(result)) {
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
              if (isPromiseLike(result)) {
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
                  if (isPromiseLike(result)) {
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
            if (isPromiseLike(result)) {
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
              if (isPromiseLike(handled)) return awaitAndDispose(handled, slots, disposeSlots);
              const d = disposeSlots(slots);
              if (d !== undefined && isPromiseLike(d)) return waitDisposeAndReturn(d, handled);
              return handled;
            } catch (rethrowErr) {
              const d = disposeSlots(slots);
              if (d !== undefined && isPromiseLike(d)) return waitDisposeAndThrow(d, rethrowErr);
              throw rethrowErr;
            }
          }
          const d = disposeSlots(slots);
          if (d !== undefined && isPromiseLike(d)) return waitDisposeAndReturn(d, settled);
          return settled;
        };
      }
    }
  }

  const docMetadata = buildRouteDocMetadata(route);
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
    handler,
  });
}
