import type { RouteScopedResolver, Scope, Token } from '@nextrush/di';
import type { Middleware as CoreMiddleware, SecurityCapability } from '@nextrush/types';
import {
  GUARD_SKIP_ON_OPTIONAL_KEY,
  GUARD_SKIP_ON_PUBLIC_KEY,
  StageEffects,
  TENANCY_ROUTE_MODE_KEY,
  TENANCY_STAGE_KEY,
  classifySecurityCapabilities,
  classifyStageEffects,
  isTenancyStage,
  registerClassLoweredPreStages,
  tagSecurityCapabilities,
  tagStageEffects,
} from '@nextrush/stage-meta';
import { acceptQuery } from '@nextrush/router';
import { compileObservedClassRoute } from './telemetry-stages.js';
import { normalizePath } from './decorators.js';
import { ClassError } from './errors.js';
import { EMPTY_METADATA_MAP } from './guard-context.js';
import {
  buildFusedAction,
  buildMethodInvoker,
  createValidatedFieldReader,
  type MethodFn,
  type ValidatedParamTarget,
} from './param-invoker.js';
import {
  GuardForbiddenError,
  GuardNotFoundError,
  GuardUnauthorizedError,
  compileFilters,
  compileGuards,
  compileInterceptors,
  isFilterClass,
  isGuardClass,
  isInterceptorClass,
} from './pipeline-stages.js';
import { buildSettler, settlePlain } from './response-settler.js';
import {
  RF_DISPOSERS,
  RF_ERROR_BOUNDARY,
  RF_FILTERS,
  RF_GUARDS,
  RF_INTERCEPTORS,
  RF_MIDDLEWARES,
  RF_SLOTS,
  RF_VALIDATORS,
  compileDirectUnobservedHandler,
} from './direct-handler-compiler.js';
import { buildRouteDocMetadata, type CompileRouteInput } from './route-doc-metadata.js';
import {
  ROUTE_CONTEXT,
  ROUTE_METADATA,
  type CompiledRoute,
  type FilterInput,
  type GuardInput,
  type InterceptorInput,
  type MiddlewareFn,
  type ParamDescriptor,
  type RouteHandler,
} from './types.js';
import { compileValidator, type CompiledValidatorFn } from './validation.js';

export {
  GuardForbiddenError,
  GuardNotFoundError,
  GuardUnauthorizedError,
  isFilterClass,
  isGuardClass,
  isInterceptorClass,
};

function hasGuardFlag(guard: GuardInput, key: symbol): boolean {
  const raw: unknown = guard;
  if (typeof raw === 'function' || (typeof raw === 'object' && raw !== null)) {
    if ((raw as Record<symbol, unknown>)[key] === true) {
      return true;
    }
    const ctor: unknown = (raw as { constructor?: unknown }).constructor;
    if (
      typeof ctor === 'function' &&
      ctor !== Object &&
      ctor !== Function &&
      (ctor as unknown as Record<symbol, unknown>)[key] === true
    ) {
      return true;
    }
  }
  return false;
}

function isGuardTenancyStage(guard: GuardInput): boolean {
  return hasGuardFlag(guard, TENANCY_STAGE_KEY) || isTenancyStage(guard);
}

function shouldElideGuard(
  guard: GuardInput,
  effectiveAuthPolicy: string | undefined,
  skipTenancy: boolean,
): boolean {
  if (skipTenancy && isGuardTenancyStage(guard)) return true;
  if (effectiveAuthPolicy === 'public' && hasGuardFlag(guard, GUARD_SKIP_ON_PUBLIC_KEY)) {
    return true;
  }
  if (effectiveAuthPolicy === 'optional' && hasGuardFlag(guard, GUARD_SKIP_ON_OPTIONAL_KEY)) {
    return true;
  }
  return false;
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
    validationOptions,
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

  const effectiveAuthPolicy =
    route.authPolicy ?? route.doc?.authPolicy ?? controllerMeta.authPolicy;
  const routeTenancyMode = routeMetadata.get(TENANCY_ROUTE_MODE_KEY);
  const skipTenancy = routeTenancyMode === 'skip';
  const effectiveAppGuards = appGuards.filter(
    (g) => !shouldElideGuard(g, effectiveAuthPolicy, skipTenancy),
  );
  const effectiveControllerGuards = controllerMeta.guards.filter(
    (g) => !shouldElideGuard(g, effectiveAuthPolicy, skipTenancy),
  );

  const effectiveRouteGuards = skipTenancy
    ? route.guards.filter((g) => !isGuardTenancyStage(g))
    : route.guards;

  const rawGuards: GuardInput[] = [
    ...effectiveAppGuards,
    ...effectiveControllerGuards,
    ...effectiveRouteGuards,
  ];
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

  const isEagerSingletonCtrl =
    ctrlScope === 'singleton' && !compiled.isLazyOf(ctrlCtor);
  const singletonController =
    isEagerSingletonCtrl ? (compiled.getSingleton(ctrlCtor) as object) : undefined;
  const controllerResolver: RouteScopedResolver<object> | undefined =
    isEagerSingletonCtrl
      ? undefined
      : (plan.getResolver(ctrlCtor) as RouteScopedResolver<object>);

  const protoMethod = (
    (singletonController ?? ctrlCtor.prototype) as Record<string | symbol, MethodFn | undefined>
  )[route.handlerName];

  if (typeof protoMethod !== 'function') {
    const shadowed =
      singletonController !== undefined &&
      typeof Object.getOwnPropertyDescriptor(ctrlCtor.prototype, route.handlerName)?.value ===
        'function';
    throw new ClassError(
      shadowed
        ? `Controller ${ctrlCtor.name}: "${String(route.handlerName)}" shadowed by instance property.`
        : `Controller ${ctrlCtor.name} is missing route method "${String(route.handlerName)}".`,
      shadowed ? 'CLASS_METHOD_SHADOWED' : 'CLASS_MISSING_ROUTE_METHOD',
      shadowed ? { fix: 'Rename the injected property or route method.' } : undefined,
    );
  }

  const hasValidatedBody = route.validations.some((v) => v.spec.body !== undefined);
  const hasValidatedQuery = route.validations.some((v) => v.spec.query !== undefined);
  const hasValidatedParams = route.validations.some((v) => v.spec.params !== undefined);
  const hasValidatedHeaders = route.validations.some((v) => v.spec.headers !== undefined);
  let effectiveParams = route.params;
  if (hasValidatedBody || hasValidatedQuery || hasValidatedParams || hasValidatedHeaders) {
    effectiveParams = route.params.map((p): ParamDescriptor => {
      let target: ValidatedParamTarget | undefined;
      if (hasValidatedBody && p.source === 'body') target = 'body';
      else if (hasValidatedQuery && p.source === 'query') target = 'query';
      else if (hasValidatedParams && p.source === 'param') target = 'params';
      else if (hasValidatedHeaders && p.source === 'header') target = 'headers';
      if (target === undefined) return p;
      return p.key === undefined
        ? { index: p.index, source: 'validated', key: target }
        : {
            index: p.index,
            source: 'custom',
            key: p.key,
            customFn: createValidatedFieldReader(target, p.key),
          };
    });
  }

  const invokeMethod = buildMethodInvoker(protoMethod, effectiveParams);
  const settle = buildSettler(route.statusCode, route.headers, route.redirect);
  const isPlainSettler = settle === settlePlain;
  const isStatusOnlySettler = route.statusCode !== undefined && !route.headers && !route.redirect;

  const mwLen = compiledMiddlewares.length;
  const hasFilters = rawFilters.length > 0;
  const shortCircuitErrors = !hasFilters && mwLen === 0;

  const compiledGuards = compileGuards(rawGuards, compiled, plan);
  const fullRoutePath = normalizePath(normalizePath(globalPrefix, controllerMeta.prefix), route.path);
  if (effectiveAuthPolicy === 'public') {
    const preElisionGuards = compileGuards(
      [...controllerMeta.guards, ...route.guards],
      compiled,
      plan,
    );
    for (const guard of preElisionGuards) {
      if ((guard.effects & StageEffects.ENFORCES_AUTHZ) !== 0) {
        throw new ClassError(
          `Route ${route.method} ${fullRoutePath} declares @Public() while also attaching authorization guard "${guard.name}".`,
          'CLASS_CONFLICTING_AUTH_POLICY',
          {
            fix: 'Remove @Public() or replace it with @AuthPolicy("authorized") / @RequirePermission() on the protected route.',
          },
        );
      }
    }
  }
  let firstAuthGuardName: string | undefined;
  for (const guard of compiledGuards) {
    const isAuthZ = (guard.effects & StageEffects.ENFORCES_AUTHZ) !== 0;
    const isAuth =
      (guard.effects & (StageEffects.ENFORCES_AUTHN | StageEffects.ENFORCES_AUTHZ)) !== 0;
    if (effectiveAuthPolicy === 'public' && isAuthZ) {
      throw new ClassError(
        `Route ${route.method} ${fullRoutePath} declares @Public() while also attaching authorization guard "${guard.name}".`,
        'CLASS_CONFLICTING_AUTH_POLICY',
        {
          fix: 'Remove @Public() or replace it with @AuthPolicy("authorized") / @RequirePermission() on the protected route.',
        },
      );
    }
    if (guard.isTenancy && firstAuthGuardName !== undefined) {
      throw new ClassError(
        `Route ${route.method} ${fullRoutePath} registers auth guard "${firstAuthGuardName}" before tenancy guard "${guard.name}". Place tenancy guards before auth guards.`,
        'TENANT_CONFIG_INVALID',
      );
    }
    if (isAuth && firstAuthGuardName === undefined) {
      firstAuthGuardName = guard.name;
    }
  }
  const compiledValidators: CompiledValidatorFn[] = route.validations.map((v) => {
    const mergedOptions =
      validationOptions !== undefined || v.options !== undefined
        ? { ...validationOptions, ...v.options }
        : undefined;
    return compileValidator(v.spec, mergedOptions, shortCircuitErrors);
  });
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
    input.telemetryObserver === undefined &&
    input.isCompilableHost === true &&
    !needsSlotArray &&
    !hasFilters &&
    !hasDisposers &&
    icLen === 0 &&
    (mwLen === 0 || (guardLen === 0 && valLen === 0));

  const sharedCompilerInput = {
    routeFlags,
    needsSlotArray,
    hasFilters,
    hasDisposers,
    needsErrorBoundary,
    shortCircuitErrors,
    isPlainSettler,
    isStatusOnlySettler,
    statusCode: route.statusCode,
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
  };

  let preStages: MiddlewareFn[] | undefined;
  let handler: RouteHandler;

  if (input.telemetryObserver !== undefined) {
    const runAction = buildFusedAction(
      singletonController,
      controllerResolver,
      protoMethod,
      effectiveParams,
      invokeMethod,
    );
    const unobserved = compileDirectUnobservedHandler({
      ...sharedCompilerInput,
      allowPreStages: false,
      isCompilableHost: false,
    });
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
      runUnobserved: unobserved.handler,
      compileTimeObserver: input.telemetryObserver,
    });
  } else {
    const direct = compileDirectUnobservedHandler({
      ...sharedCompilerInput,
      allowPreStages: lowerToStageIr,
      isCompilableHost: input.isCompilableHost === true,
    });
    handler = direct.handler;
    preStages = direct.preStages;
    if (preStages !== undefined && preStages.length > 0) {
      registerClassLoweredPreStages(
        handler as unknown as CoreMiddleware,
        preStages as unknown as readonly CoreMiddleware[],
      );
    }
  }

  if (!lowerToStageIr && (guardLen > 0 || mwLen > 0)) {
    let combinedEffects = 0;
    let hasTenancy = false;
    const combinedCaps = new Set<SecurityCapability>();
    for (const guard of compiledGuards) {
      combinedEffects |= guard.effects;
      if (guard.isTenancy === true) hasTenancy = true;
      for (const cap of guard.securityCapabilities) combinedCaps.add(cap);
    }
    for (const mw of compiledMiddlewares) {
      combinedEffects |= classifyStageEffects(mw as unknown as CoreMiddleware);
      if (isTenancyStage(mw)) hasTenancy = true;
      for (const cap of classifySecurityCapabilities(mw as unknown as CoreMiddleware)) {
        combinedCaps.add(cap);
      }
    }
    if (combinedEffects !== 0) {
      tagStageEffects(handler as unknown as CoreMiddleware, combinedEffects);
    }
    if (combinedCaps.size > 0) {
      tagSecurityCapabilities(handler as unknown as CoreMiddleware, Array.from(combinedCaps));
    }
    if (hasTenancy) {
      Object.defineProperty(handler, TENANCY_STAGE_KEY, {
        value: true,
        enumerable: false,
        configurable: true,
      });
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
