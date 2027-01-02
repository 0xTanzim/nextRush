import {
  createContainer,
  isDelayedToken,
  readDependencies,
  unwrapDelayedToken,
  type Constructor,
  type Container,
  type DependencySpec,
  type InstanceVisitor,
  type ModuleVisibilityNode,
  type ShutdownOptions,
  type Token,
} from '@nextrush/di';
import { HOST_INSPECTION_PORT } from '@nextrush/http-codec/symbols';
import { StageKind } from '@nextrush/stage-meta';
import type {
  Middleware as CoreMiddleware,
  HostInspectionPort,
  TelemetryObserver,
} from '@nextrush/types';
import {
  CLASS_CONTAINER_KEY,
  CLASS_INSPECTION_KEY,
  CLASS_REBIND_KEY,
  OBSERVE_ASYNC_FACTORY_KEY,
  OBSERVE_HANDLE_KEY,
  OBSERVE_MODULE_HANDLE_KEY,
  OBSERVE_TRACER_CLASS_KEY,
} from '@nextrush/stage-meta';
import { OBSERVE_TRACER_TOKEN } from './symbols.js';
import { getControllerMetadata, getModuleMetadata, normalizePath } from './decorators.js';
import { ClassError } from './errors.js';
import { buildApplicationInspection } from './inspect.js';
import {
  collectProviderMeta,
  isDynamicModule,
  registerProviderInput,
  resolveAsyncModuleTree,
  walkModuleGraph,
  type DiscoveredController,
  type MutableVisibilityNode,
} from './module-graph.js';
import {
  createServiceTracingVisitor,
  resolveTraceServicesOption,
  shouldTraceConstructor,
  visitServiceInstance,
} from './provider-tracing.js';
import {
  compileRoute,
  isFilterClass,
  isGuardClass,
  isInterceptorClass,
} from './route-compiler.js';
import {
  ROUTE_CONTEXT,
  ROUTE_METADATA,
  type AppLike,
  type ApplicationGraph,
  type ApplicationInspection,
  type AsyncModuleInput,
  type CompiledRoute,
  type HttpMethod,
  type MiddlewareFn,
  type ModuleInput,
  type RegisterOptions,
  type RegisteredApplication,
  type RouteHandler,
} from './types.js';

const lifecycleExtCounts = new WeakMap<AppLike, number>();
const observePassCounts = new WeakMap<AppLike, number>();
const appMountedRoutes = new WeakMap<AppLike, Map<string, string>>();
const appMountedRoutesCleanup = new WeakSet<AppLike>();

export class DuplicateRouteError extends ClassError {
  readonly routeKey: string;
  readonly existingController: string;
  readonly duplicateController: string;

  constructor(routeKey: string, existingController: string, duplicateController: string) {
    super(
      `Duplicate route "${routeKey}" declared by ${duplicateController} (already registered by ${existingController}).`,
      'CLASS_DUPLICATE_ROUTE',
    );
    this.name = 'DuplicateRouteError';
    this.routeKey = routeKey;
    this.existingController = existingController;
    this.duplicateController = duplicateController;
  }
}

export { isDynamicModule };

function registerPipelineClasses(
  container: Container,
  items: readonly unknown[],
  checker: (item: unknown) => boolean,
  discoveredClasses: Set<Constructor>,
  ownerModuleNode?: MutableVisibilityNode,
  appPipelineConsumers?: Token[],
): void {
  for (const item of items) {
    if (checker(item)) {
      const ctor = item as Constructor;
      discoveredClasses.add(ctor);
      if (!container.isRegistered(ctor)) {
        container.register(ctor, { useClass: ctor });
      }
      if (ownerModuleNode !== undefined) {
        if (!ownerModuleNode.pipelineConsumers.includes(ctor)) {
          ownerModuleNode.pipelineConsumers.push(ctor);
        }
      } else if (appPipelineConsumers !== undefined && !appPipelineConsumers.includes(ctor)) {
        appPipelineConsumers.push(ctor);
      }
    }
  }
}

function checkUsesRouteContext(
  classes: ReadonlySet<Constructor>,
  factoryInjects: readonly DependencySpec[],
): boolean {
  for (const spec of factoryInjects) {
    const rawToken = typeof spec === 'object' && 'token' in spec ? spec.token : spec;
    const tok = isDelayedToken(rawToken) ? unwrapDelayedToken(rawToken) : rawToken;
    if (tok === ROUTE_CONTEXT) return true;
  }
  for (const ctor of classes) {
    try {
      const deps = readDependencies(ctor);
      for (const dep of deps) {
        const tok = isDelayedToken(dep.token) ? unwrapDelayedToken(dep.token) : dep.token;
        if (tok === ROUTE_CONTEXT) return true;
      }
    } catch {
      continue;
    }
  }
  return false;
}

function mountRoute(
  app: AppLike,
  method: HttpMethod,
  path: string,
  ...entries: (MiddlewareFn | RouteHandler)[]
): void {
  const key = method.toLowerCase() as keyof AppLike;
  const methodFn = app[key];
  if (typeof methodFn === 'function') {
    Reflect.apply(methodFn, app, [path, ...entries]);
    return;
  }
  if (method === 'OPTIONS' && typeof app.router?.options === 'function') {
    Reflect.apply(app.router.options, app.router, [path, ...entries]);
    return;
  }
  if (typeof app.route === 'function') {
    app.route(method as never, path as never, ...(entries as never[]));
    return;
  }
  throw new ClassError(
    `Cannot mount ${method} ${path}: target app does not implement app.${key}() or app.route().`,
    'CLASS_UNSUPPORTED_APP',
  );
}

interface ObserveHandleLike {
  readonly observer: NonNullable<AppLike['telemetryObserver']>;
  readonly shutdown?: () => Promise<void>;
  readonly [OBSERVE_TRACER_CLASS_KEY]?: Token;
}

function attachObserveHandleToApp(app: AppLike, handle: ObserveHandleLike): void {
  const appRec = app as unknown as {
    setTelemetryObserver?: (obs: NonNullable<AppLike['telemetryObserver']>) => unknown;
    onClose?: (fn: () => void | Promise<void>) => unknown;
  };
  if (app.telemetryObserver === undefined && typeof appRec.setTelemetryObserver === 'function') {
    appRec.setTelemetryObserver(handle.observer);
    if (typeof handle.shutdown === 'function' && typeof appRec.onClose === 'function') {
      appRec.onClose(() => handle.shutdown?.());
    }
  }
}

interface ObserveAsyncFactoryDescriptor {
  readonly inject: readonly unknown[];
  readonly useFactory: (...deps: unknown[]) => unknown;
  readonly createHandle: (opts?: unknown) => ObserveHandleLike;
}

function findSymbolInModuleGraph(
  input: AsyncModuleInput,
  key: symbol,
  seen = new WeakSet<object>(),
): unknown {
  if (typeof (input as { then?: unknown }).then === 'function') return undefined;
  const mod = input as ModuleInput;
  if (isDynamicModule(mod)) {
    const modRec = mod as unknown as Partial<Record<symbol, unknown>>;
    if (modRec[key] !== undefined) {
      return modRec[key];
    }
    if (seen.has(mod)) return undefined;
    seen.add(mod);
    for (const imp of mod.imports ?? []) {
      const found = findSymbolInModuleGraph(imp, key, seen);
      if (found) return found;
    }
    const staticMeta = getModuleMetadata(mod.module);
    for (const imp of staticMeta?.imports ?? []) {
      const found = findSymbolInModuleGraph(imp, key, seen);
      if (found) return found;
    }
    return undefined;
  }
  if (seen.has(mod)) return undefined;
  seen.add(mod);
  const meta = getModuleMetadata(mod);
  for (const imp of meta?.imports ?? []) {
    const found = findSymbolInModuleGraph(imp, key, seen);
    if (found) return found;
  }
  return undefined;
}

function findObserveAsyncFactoryInModule(
  input: ModuleInput,
  seen = new WeakSet<object>(),
): ObserveAsyncFactoryDescriptor | undefined {
  return findSymbolInModuleGraph(input, OBSERVE_ASYNC_FACTORY_KEY, seen) as ObserveAsyncFactoryDescriptor | undefined;
}

function findObserveHandleInModule(input: ModuleInput, seen = new WeakSet<object>()): ObserveHandleLike | undefined {
  return findSymbolInModuleGraph(input, OBSERVE_MODULE_HANDLE_KEY, seen) as ObserveHandleLike | undefined;
}

function resolveDiContainer(explicit: Container | undefined, appContainer: AppLike['container']): Container {
  if (explicit !== undefined) return explicit;
  if (appContainer !== undefined && typeof (appContainer as Partial<Container>).compile === 'function') {
    return appContainer;
  }
  return createContainer();
}

export function registerModule<TApp extends AppLike>(
  app: TApp,
  rootModule: ModuleInput,
  options: RegisterOptions = {},
): RegisteredApplication<TApp> {
  const pendingAsyncObserve = findObserveAsyncFactoryInModule(rootModule);
  if (pendingAsyncObserve !== undefined) {
    throw new ClassError(
      'ObserveModule.forRootAsync(...) requires registerModuleAsync, not registerModule.',
      'CLASS_OBSERVE_ASYNC_REQUIRES_ASYNC_REGISTER',
      {
        fix: 'Use `await registerModuleAsync(app, AppModule)` when importing ObserveModule.forRootAsync({ inject, useFactory }).',
      },
    );
  }
  const modHandle = findObserveHandleInModule(rootModule);
  if (modHandle !== undefined) {
    attachObserveHandleToApp(app, modHandle);
  }
  const container = resolveDiContainer(options.container, app.container);
  const discoveredClasses = new Set<Constructor>();
  const discoveredFactoryInjects: DependencySpec[] = [];

  const { rootNode, discoveredControllers, moduleNames } = walkModuleGraph(
    rootModule,
    container,
    discoveredClasses,
    discoveredFactoryInjects,
  );
  const overrideTokens: Token[] = [];
  for (const prov of options.providers ?? []) {
    const token = registerProviderInput(container, prov);
    if (!overrideTokens.includes(token)) overrideTokens.push(token);
    collectProviderMeta(prov, discoveredClasses, discoveredFactoryInjects);
  }
  return finalizeRegistration(
    app,
    container,
    discoveredControllers,
    discoveredClasses,
    discoveredFactoryInjects,
    [rootNode],
    moduleNames,
    options,
    overrideTokens,
  );
}

export async function registerModuleAsync<TApp extends AppLike>(
  app: TApp,
  rootModule: AsyncModuleInput,
  options: RegisterOptions = {},
): Promise<RegisteredApplication<TApp>> {
  const syncRoot = await resolveAsyncModuleTree(rootModule);
  const modHandle = findObserveHandleInModule(syncRoot);
  if (modHandle !== undefined) {
    attachObserveHandleToApp(app, modHandle);
  }
  const container = resolveDiContainer(options.container, app.container);
  const discoveredClasses = new Set<Constructor>();
  const discoveredFactoryInjects: DependencySpec[] = [];

  const { rootNode, discoveredControllers, moduleNames } = walkModuleGraph(
    syncRoot,
    container,
    discoveredClasses,
    discoveredFactoryInjects,
  );
  const overrideTokens: Token[] = [];
  for (const prov of options.providers ?? []) {
    const token = registerProviderInput(container, prov);
    if (!overrideTokens.includes(token)) overrideTokens.push(token);
    collectProviderMeta(prov, discoveredClasses, discoveredFactoryInjects);
  }
  await container.bootstrap();
  if (app.telemetryObserver === undefined) {
    const asyncFactory = findObserveAsyncFactoryInModule(syncRoot);
    if (asyncFactory !== undefined) {
      const deps: unknown[] = [];
      for (const token of asyncFactory.inject) {
        deps.push(await container.resolve(token as never));
      }
      const resolvedOpts = await asyncFactory.useFactory(...deps);
      const createdHandle = asyncFactory.createHandle(resolvedOpts);
      attachObserveHandleToApp(app, createdHandle);
    }
  }
  return finalizeRegistration(
    app,
    container,
    discoveredControllers,
    discoveredClasses,
    discoveredFactoryInjects,
    [rootNode],
    moduleNames,
    options,
    overrideTokens,
  );
}

export function registerControllers<TApp extends AppLike>(
  app: TApp,
  controllers: readonly Constructor[],
  options: RegisterOptions = {},
): RegisteredApplication<TApp> {
  const ctrlInput: unknown = controllers;
  if (!Array.isArray(ctrlInput)) {
    const isV3Root = typeof ctrlInput === 'object' && ctrlInput !== null && 'root' in ctrlInput;
    throw new ClassError(
      isV3Root
        ? 'registerControllers(app, controllers, options?) no longer accepts { root } (v3 API removed). Pass [YourController] as an array, or call registerModule(app, RootModule, options) for @Module apps.'
        : 'registerControllers(app, controllers, options?) expects an array of controller classes as the second argument.',
      'CLASS_INVALID_ARGUMENTS',
    );
  }
  const typedControllers = ctrlInput as readonly Constructor[];
  const container = resolveDiContainer(options.container, app.container);
  const discoveredClasses = new Set<Constructor>();
  const discoveredFactoryInjects: DependencySpec[] = [];

  for (const prov of options.providers ?? []) {
    registerProviderInput(container, prov);
    collectProviderMeta(prov, discoveredClasses, discoveredFactoryInjects);
  }

  const discovered: DiscoveredController[] = [];
  for (const ctrlCtor of typedControllers) {
    const meta = getControllerMetadata(ctrlCtor);
    if (!meta) {
      throw new ClassError(
        `Controller ${ctrlCtor.name || '<Anonymous>'} has no @Controller() or defineController() metadata.`,
        'CLASS_MISSING_CONTROLLER_METADATA',
      );
    }
    if (!container.isRegistered(ctrlCtor)) {
      container.register(ctrlCtor, { useClass: ctrlCtor });
    }
    discoveredClasses.add(ctrlCtor);
    discovered.push({ meta });
  }

  return finalizeRegistration(
    app,
    container,
    discovered,
    discoveredClasses,
    discoveredFactoryInjects,
    [],
    [],
    options,
  );
}

function finalizeRegistration<TApp extends AppLike>(
  app: TApp,
  container: Container,
  controllers: readonly DiscoveredController[],
  discoveredClasses: Set<Constructor>,
  discoveredFactoryInjects: readonly DependencySpec[],
  modules: readonly ModuleVisibilityNode[],
  moduleNames: readonly string[],
  options: RegisterOptions,
  overrideTokens: readonly Token[] = [],
): RegisteredApplication<TApp> {
  const appGuards = options.guards ?? [];
  const appInterceptors = options.interceptors ?? [];
  const appMiddlewares = options.middlewares ?? [];
  const appFilters = options.filters ?? [];
  const globalPrefix = options.prefix ?? '';

  const appPipelineConsumers: Token[] = [];
  registerPipelineClasses(container, appGuards, isGuardClass as (x: unknown) => boolean, discoveredClasses, undefined, appPipelineConsumers);
  registerPipelineClasses(container, appInterceptors, isInterceptorClass as (x: unknown) => boolean, discoveredClasses, undefined, appPipelineConsumers);
  registerPipelineClasses(container, appFilters, isFilterClass as (x: unknown) => boolean, discoveredClasses, undefined, appPipelineConsumers);

  for (const { meta, moduleNode } of controllers) {
    registerPipelineClasses(container, meta.guards, isGuardClass as (x: unknown) => boolean, discoveredClasses, moduleNode);
    registerPipelineClasses(container, meta.interceptors, isInterceptorClass as (x: unknown) => boolean, discoveredClasses, moduleNode);
    registerPipelineClasses(container, meta.filters, isFilterClass as (x: unknown) => boolean, discoveredClasses, moduleNode);

    for (const route of meta.routes) {
      registerPipelineClasses(container, route.guards, isGuardClass as (x: unknown) => boolean, discoveredClasses, moduleNode);
      registerPipelineClasses(container, route.interceptors, isInterceptorClass as (x: unknown) => boolean, discoveredClasses, moduleNode);
      registerPipelineClasses(container, route.filters, isFilterClass as (x: unknown) => boolean, discoveredClasses, moduleNode);
    }
  }

  if (
    !container.isRegistered(ROUTE_CONTEXT) &&
    checkUsesRouteContext(discoveredClasses, discoveredFactoryInjects)
  ) {
    container.register(ROUTE_CONTEXT, { useValue: undefined }, { scope: 'request' });
  }

  const obsRef = app.telemetryObserver;
  const isCompilableHost =
    typeof (app as { compile?: unknown }).compile === 'function' &&
    typeof (app.router as { compileRoutes?: unknown } | undefined)?.compileRoutes === 'function';
  const attachedHandle = app.capabilities?.get<ObserveHandleLike>(OBSERVE_HANDLE_KEY);
  if (attachedHandle !== undefined) {
    const tracerClass = attachedHandle[OBSERVE_TRACER_CLASS_KEY];
    if (tracerClass !== undefined && !container.isRegistered(tracerClass)) {
      container.register(tracerClass, { useValue: attachedHandle });
    }
    if (!container.isRegistered(OBSERVE_TRACER_TOKEN)) {
      container.register(OBSERVE_TRACER_TOKEN, { useValue: attachedHandle });
    }
  }

  const traceServicesOpt = resolveTraceServicesOption(obsRef);
  const initialVisitor =
    obsRef !== undefined ? createServiceTracingVisitor(obsRef, traceServicesOpt) : undefined;
  const lateVisitorRef: { current: InstanceVisitor | undefined } = { current: initialVisitor };
  const instanceVisitor: InstanceVisitor | undefined =
    initialVisitor ??
    (isCompilableHost
      ? {
          match(meta) {
            if (lateVisitorRef.current !== undefined) {
              return lateVisitorRef.current.match === undefined || lateVisitorRef.current.match(meta);
            }
            return (
              meta.scope !== 'singleton' &&
              meta.providerKind === 'class' &&
              shouldTraceConstructor(meta.target as Constructor, true)
            );
          },
          visit(instance, meta) {
            const visitor = lateVisitorRef.current;
            if (visitor === undefined) return instance;
            if (visitor.match !== undefined && !visitor.match(meta)) return instance;
            return visitor.visit(instance, meta);
          },
        }
      : undefined);

  const compiled = container.compile({
    modules: modules.length > 0 ? modules : undefined,
    ...(overrideTokens.length > 0 ? { overrideTokens } : {}),
    ...(appPipelineConsumers.length > 0 ? { appPipelineConsumers } : {}),
    strictScopes: options.strictScopes,
    ...(options.lazySingletons === true ? { lazySingletons: true } : {}),
    ...(instanceVisitor !== undefined ? { instanceVisitor } : {}),
  });

  let seenRoutes = appMountedRoutes.get(app);
  if (!seenRoutes) {
    seenRoutes = new Map<string, string>();
    appMountedRoutes.set(app, seenRoutes);
  }
  const existingRouterRoutes = (
    app.router as { compileRoutes?: () => readonly { method: string; pattern: string }[] } | undefined
  )?.compileRoutes?.();
  if (existingRouterRoutes) {
    for (const existing of existingRouterRoutes) {
      const existingKey = `${existing.method.toUpperCase()} ${existing.pattern}`;
      if (!seenRoutes.has(existingKey)) {
        seenRoutes.set(existingKey, 'functional route');
      }
    }
  }
  const compiledRoutes: CompiledRoute[] = [];
  const pendingRebinds: {
    readonly leafHandler: RouteHandler;
    readonly preStages: readonly MiddlewareFn[] | undefined;
    readonly compileInput: Omit<Parameters<typeof compileRoute>[0], 'telemetryObserver' | 'isCompilableHost'>;
  }[] = [];

  for (const { meta, moduleName, modulePrefix } of controllers) {
    const effectivePrefix = modulePrefix ? normalizePath(globalPrefix, modulePrefix) : globalPrefix;
    for (const route of meta.routes) {
      const compileInput = {
        controllerMeta: meta,
        route,
        compiled,
        appGuards,
        appInterceptors,
        appMiddlewares,
        appFilters,
        globalPrefix: effectivePrefix,
        validationOptions: options.validation,
        moduleName,
      };
      const compiledRoute = compileRoute({
        ...compileInput,
        telemetryObserver: app.telemetryObserver,
        isCompilableHost,
      });

      const existingOwner = seenRoutes.get(compiledRoute.key);
      if (existingOwner !== undefined) {
        throw new DuplicateRouteError(
          compiledRoute.key,
          existingOwner,
          compiledRoute.controllerName,
        );
      }
      seenRoutes.set(compiledRoute.key, compiledRoute.controllerName);

      if (compiledRoute.preStages !== undefined && compiledRoute.preStages.length > 0) {
        mountRoute(
          app,
          compiledRoute.method,
          compiledRoute.path,
          ...compiledRoute.preStages,
          compiledRoute.handler,
        );
      } else {
        mountRoute(
          app,
          compiledRoute.method,
          compiledRoute.path,
          compiledRoute.handler,
        );
      }
      if (app.telemetryObserver === undefined && isCompilableHost) {
        pendingRebinds.push({
          leafHandler: compiledRoute.handler,
          preStages: compiledRoute.preStages,
          compileInput,
        });
      }
      compiledRoutes.push(compiledRoute);
    }
  }

  const tracedLateObservers = new WeakSet<TelemetryObserver>();
  const ensureLateServiceTracing = (obs: TelemetryObserver): void => {
    if (tracedLateObservers.has(obs)) return;
    tracedLateObservers.add(obs);
    const lateOpt = resolveTraceServicesOption(obs);
    const lateVisitor = createServiceTracingVisitor(obs, lateOpt);
    if (lateVisitor === undefined) return;
    lateVisitorRef.current = lateVisitor;
    for (const clsCtor of discoveredClasses) {
      if (
        compiled.has(clsCtor) &&
        compiled.effectiveScopeOf(clsCtor) === 'singleton' &&
        !compiled.isLazyOf(clsCtor)
      ) {
        const meta = {
          token: clsCtor,
          scope: 'singleton' as const,
          providerKind: 'class' as const,
          target: clsCtor,
        };
        if (lateVisitor.match === undefined || lateVisitor.match(meta)) {
          visitServiceInstance(compiled.getSingleton(clsCtor), clsCtor, obs);
        }
      }
    }
  };

  if (pendingRebinds.length > 0) {
    const passHost = app as unknown as {
      addPlanObserver?: (observer: {
        readonly name: string;
        readonly order: number;
        readonly phase?: 'observe' | 'analyze';
        readonly requiresTelemetry?: boolean;
        observe(
          builder: {
            readonly routes: readonly {
              readonly handler: unknown;
              readonly stages: readonly { readonly kind: number; readonly fn: unknown }[];
            }[];
            wrapHandler(
              routeIdx: number,
              wrapperFn: (fn: CoreMiddleware) => CoreMiddleware,
              options?: {
                readonly name?: string;
                readonly subsumedPreStages?: readonly CoreMiddleware[];
              },
            ): unknown;
          },
          context: { readonly app: unknown },
        ): void;
      }) => unknown;
    };

    const appRec = app as unknown as Record<symbol, unknown>;
    const prevRebind = appRec[CLASS_REBIND_KEY] as (() => void) | undefined;
    appRec[CLASS_REBIND_KEY] = () => {
      prevRebind?.();
      const obs = app.telemetryObserver;
      if (obs !== undefined) {
        ensureLateServiceTracing(obs);
      }
    };

    if (typeof passHost.addPlanObserver === 'function') {
      const nextPassId = (observePassCounts.get(app) ?? 0) + 1;
      observePassCounts.set(app, nextPassId);
      passHost.addPlanObserver({
        name: `nextrush:class-observe#${String(nextPassId)}`,
        order: 50,
        requiresTelemetry: true,
        observe(builder, context) {
          const portFn = (context.app as Partial<Record<symbol, unknown>>)[HOST_INSPECTION_PORT];
          const obs: TelemetryObserver | undefined =
            typeof portFn === 'function'
              ? (portFn as () => HostInspectionPort).call(context.app).telemetryObserver
              : undefined;
          if (obs === undefined) return;
          ensureLateServiceTracing(obs);
          const byLeaf = new Map<RouteHandler, (typeof pendingRebinds)[number]>();
          for (const p of pendingRebinds) {
            byLeaf.set(p.leafHandler, p);
          }
          const routes = builder.routes;
          for (let rIdx = 0; rIdx < routes.length; rIdx++) {
            const route = routes[rIdx]!;
            const entry = byLeaf.get(route.handler as RouteHandler);
            if (entry === undefined) continue;
            const stages = route.stages;
            let hIdx = -1;
            for (let i = stages.length - 1; i >= 0; i--) {
              if (stages[i]!.kind === StageKind.HANDLER && stages[i]!.fn === (entry.leafHandler as unknown)) {
                hIdx = i;
                break;
              }
            }
            if (hIdx === -1) {
              continue;
            }
            const observed = compileRoute({
              ...entry.compileInput,
              telemetryObserver: obs,
            }).handler;
            if (entry.leafHandler[ROUTE_METADATA] !== undefined) {
              observed[ROUTE_METADATA] = entry.leafHandler[ROUTE_METADATA];
            }
            builder.wrapHandler(
              rIdx,
              () => observed as unknown as CoreMiddleware,
              {
                name: observed.name || 'classHandler',
                ...(entry.preStages !== undefined && entry.preStages.length > 0
                  ? { subsumedPreStages: entry.preStages as unknown as readonly CoreMiddleware[] }
                  : {}),
              },
            );
          }
        },
      });
    }
  }

  let lifecycleWiredToApp = false;
  if (compiled.hasLifecycleHooks) {
    if (typeof app.extend === 'function') {
      lifecycleWiredToApp = true;
      const nextExtId = (lifecycleExtCounts.get(app) ?? 0) + 1;
      lifecycleExtCounts.set(app, nextExtId);
      const extName = `nextrush:class-lifecycle#${String(nextExtId)}`;
      app.extend({
        name: extName,
        setup: () => compiled.init(),
        destroy: async (ctx) => {
          const remaining = ctx?.remainingMs();
          const destroyOptions: ShutdownOptions | undefined =
            typeof remaining === 'number' && Number.isFinite(remaining)
              ? { timeout: Math.max(0, remaining) }
              : undefined;
          const errors = await compiled.shutdown(destroyOptions);
          if (errors.length === 1) throw errors[0] ?? new Error('Service shutdown hook failed');
          if (errors.length > 1) {
            throw new AggregateError(
              errors,
              `${String(errors.length)} service shutdown hooks failed`,
            );
          }
        },
      });
    } else if (typeof app.onClose === 'function') {
      lifecycleWiredToApp = true;
      appMountedRoutesCleanup.add(app);
      app.onClose(async () => {
        appMountedRoutes.delete(app);
        appMountedRoutesCleanup.delete(app);
        await compiled.shutdown();
      });
    }
  }
  if (!appMountedRoutesCleanup.has(app) && typeof app.onClose === 'function') {
    appMountedRoutesCleanup.add(app);
    app.onClose(() => {
      appMountedRoutes.delete(app);
      appMountedRoutesCleanup.delete(app);
    });
  }

  const graph: ApplicationGraph = Object.freeze({
    routes: Object.freeze(compiledRoutes),
    modules: Object.freeze([...moduleNames]),
    requestSlotCount: compiled.requestSlotCount,
    hasLifecycleHooks: compiled.hasLifecycleHooks,
  });

  const inspectApp = (): ApplicationInspection =>
    buildApplicationInspection(graph, compiled, modules, lifecycleWiredToApp);
  const appMeta = app as unknown as Record<symbol, unknown>;
  appMeta[CLASS_INSPECTION_KEY] = inspectApp;
  appMeta[CLASS_CONTAINER_KEY] = compiled;

  return Object.freeze({
    application: app,
    graph,
    container,
    compiled,
    inspect: inspectApp,
    init: () => compiled.init(),
    shutdown: (shutdownOptions?: ShutdownOptions) => compiled.shutdown(shutdownOptions),
    async [Symbol.asyncDispose](): Promise<void> {
      await compiled.shutdown();
    },
  });
}
