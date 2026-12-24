import {
  createContainer,
  formatToken,
  isDelayedToken,
  readDependencies,
  unwrapDelayedToken,
  type Constructor,
  type Container,
  type DependencySpec,
  type InstanceVisitor,
  type ModuleVisibilityNode,
  type Provider,
  type RegisterOptions as DIRegisterOptions,
  type ShutdownOptions,
  type Token,
} from '@nextrush/di';
import {
  RouteCaps,
  StageKind,
  type IrPass,
  type Middleware as CoreMiddleware,
  type RouteHandler as CoreRouteHandler,
  type TelemetryObserver,
} from '@nextrush/types';
import { recordWrappedStageOrigins } from '@nextrush/shared/executor';
import {
  CLASS_CONTAINER_KEY,
  CLASS_INSPECTION_KEY,
  CLASS_REBIND_KEY,
  OBSERVE_ASYNC_FACTORY_KEY,
  OBSERVE_HANDLE_KEY,
  OBSERVE_MODULE_HANDLE_KEY,
  OBSERVE_TRACER_CLASS_KEY,
  OBSERVE_TRACER_TOKEN,
} from '@nextrush/types/symbols';
import { getControllerMetadata, getModuleMetadata } from './decorators.js';
import { ClassError, ModuleCollisionError } from './errors.js';
import { buildApplicationInspection } from './inspect.js';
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
  type ControllerMetadata,
  type DynamicModule,
  type HttpMethod,
  type MiddlewareFn,
  type ModuleInput,
  type ModuleMetadata,
  type ModuleProviderInput,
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

function normalizeProviderRegistration(input: ModuleProviderInput): {
  provide: Token;
  provider: Provider;
  options?: DIRegisterOptions;
} {
  if (typeof input === 'function') {
    return { provide: input, provider: { useClass: input } };
  }
  const raw = input as Record<string, unknown>;
  const label = formatToken(raw.provide);
  if ('provider' in raw) {
    throw new ClassError(
      `Invalid provider for ${label}: nested "{ provide, provider: { ... } }" syntax is not supported. Use the flat shape: { provide, useValue | useClass | useFactory, inject?, scope?, multi? }.`,
      'CLASS_INVALID_PROVIDER',
    );
  }
  const hasValue = 'useValue' in raw;
  const hasClass = 'useClass' in raw;
  const hasFactory = 'useFactory' in raw;
  const count = (hasValue ? 1 : 0) + (hasClass ? 1 : 0) + (hasFactory ? 1 : 0);
  if (count !== 1) {
    throw new ClassError(
      `Invalid provider for ${label}: specify exactly one of useValue, useClass, or useFactory.`,
      'CLASS_INVALID_PROVIDER',
    );
  }
  const options: DIRegisterOptions | undefined =
    raw.scope !== undefined || raw.multi !== undefined
      ? {
          ...(raw.scope !== undefined ? { scope: raw.scope as DIRegisterOptions['scope'] } : {}),
          ...(raw.multi !== undefined ? { multi: raw.multi as boolean } : {}),
        }
      : undefined;
  if (hasValue) {
    return { provide: input.provide, provider: { useValue: raw.useValue }, options };
  }
  if (hasClass) {
    return { provide: input.provide, provider: { useClass: raw.useClass as Constructor }, options };
  }
  return {
    provide: input.provide,
    provider: {
      useFactory: raw.useFactory as (...deps: unknown[]) => unknown,
      ...(raw.inject !== undefined ? { inject: raw.inject as readonly DependencySpec[] } : {}),
    },
    options,
  };
}

function registerProviderInput(container: Container, input: ModuleProviderInput): Token {
  if (typeof input === 'function') {
    if (!container.isRegistered(input)) {
      container.register(input, { useClass: input });
    }
    return input;
  }
  const normalized = normalizeProviderRegistration(input);
  container.register(normalized.provide, normalized.provider, normalized.options);
  return normalized.provide;
}

function registerPipelineClasses(
  container: Container,
  items: readonly unknown[],
  checker: (item: unknown) => boolean,
  discoveredClasses: Set<Constructor>,
): void {
  for (const item of items) {
    if (checker(item)) {
      const ctor = item as Constructor;
      discoveredClasses.add(ctor);
      if (!container.isRegistered(ctor)) {
        container.register(ctor, { useClass: ctor });
      }
    }
  }
}

function collectProviderMeta(
  input: ModuleProviderInput,
  discoveredClasses: Set<Constructor>,
  discoveredFactoryInjects: DependencySpec[],
): void {
  if (typeof input === 'function') {
    discoveredClasses.add(input);
    return;
  }
  if (typeof input.provide === 'function') {
    discoveredClasses.add(input.provide as Constructor);
  }
  if ('useClass' in input) {
    discoveredClasses.add(input.useClass);
  } else if ('useFactory' in input && input.inject !== undefined) {
    for (const spec of input.inject) {
      discoveredFactoryInjects.push(spec);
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

interface DiscoveredController {
  readonly meta: ControllerMetadata;
  readonly moduleName?: string;
}

export function isDynamicModule(input: unknown): input is DynamicModule {
  return (
    typeof input === 'object' &&
    input !== null &&
    'module' in input &&
    typeof (input as { module?: unknown }).module === 'function'
  );
}

interface MutableVisibilityNode {
  name: string;
  global?: boolean;
  imports: ModuleVisibilityNode[];
  providers: Token[];
  exports: Token[];
  controllers: Token[];
}

interface ModuleGraphWalkResult {
  readonly rootNode: ModuleVisibilityNode;
  readonly discoveredControllers: DiscoveredController[];
  readonly moduleNames: string[];
}

function resolveModuleEntry(
  input: ModuleInput,
): { ctor: Constructor; meta: ModuleMetadata } {
  if (isDynamicModule(input)) {
    const staticMeta = getModuleMetadata(input.module);
    return {
      ctor: input.module,
      meta: {
        imports: [...(staticMeta?.imports ?? []), ...(input.imports ?? [])],
        providers: [...(staticMeta?.providers ?? []), ...(input.providers ?? [])],
        exports: [...(staticMeta?.exports ?? []), ...(input.exports ?? [])],
        controllers: [...(staticMeta?.controllers ?? []), ...(input.controllers ?? [])],
        global: input.global ?? staticMeta?.global,
      },
    };
  }
  const meta = getModuleMetadata(input);
  if (!meta) {
    throw new ClassError(
      `Class ${input.name || '<Anonymous>'} is not decorated with @Module(...).`,
      'CLASS_MISSING_MODULE_METADATA',
    );
  }
  return { ctor: input, meta };
}

function walkModuleGraph(
  rootModule: ModuleInput,
  container: Container,
  discoveredClasses: Set<Constructor>,
  discoveredFactoryInjects: DependencySpec[],
): ModuleGraphWalkResult {
  const visited = new Map<Constructor, MutableVisibilityNode>();
  const seenModuleNames = new Map<string, Constructor>();
  const providerOwners = new Map<Token, string>();
  const mountedControllers = new Set<Constructor>();
  const discoveredControllers: DiscoveredController[] = [];
  const moduleNames: string[] = [];

  const registerProvidersAndControllers = (
    name: string,
    node: MutableVisibilityNode,
    providers: readonly ModuleProviderInput[] | undefined,
    controllers: readonly Constructor[] | undefined,
  ): void => {
    for (const prov of providers ?? []) {
      const provToken: Token = typeof prov === 'function' ? prov : prov.provide;
      const isMulti = typeof prov !== 'function' && prov.multi === true;
      if (!isMulti) {
        const prevOwner = providerOwners.get(provToken);
        if (prevOwner !== undefined && prevOwner !== name) {
          throw new ClassError(
            `Provider token ${formatToken(provToken)} is declared in both module "${prevOwner}" and module "${name}". Use createToken() or export it from a shared module instead.`,
            'CLASS_PROVIDER_TOKEN_COLLISION',
          );
        }
        providerOwners.set(provToken, name);
      }
      const token = registerProviderInput(container, prov);
      if (!node.providers.includes(token)) node.providers.push(token);
      collectProviderMeta(prov, discoveredClasses, discoveredFactoryInjects);
    }

    for (const ctrlCtor of controllers ?? []) {
      const ctrlMeta = getControllerMetadata(ctrlCtor);
      if (!ctrlMeta) {
        throw new ClassError(
          `Controller ${ctrlCtor.name || '<Anonymous>'} in module "${name}" has no @Controller() or defineController() metadata.`,
          'CLASS_MISSING_CONTROLLER_METADATA',
        );
      }
      if (!container.isRegistered(ctrlCtor)) {
        container.register(ctrlCtor, { useClass: ctrlCtor });
      }
      discoveredClasses.add(ctrlCtor);
      if (!node.controllers.includes(ctrlCtor)) node.controllers.push(ctrlCtor);
      if (!mountedControllers.has(ctrlCtor)) {
        mountedControllers.add(ctrlCtor);
        discoveredControllers.push({ meta: ctrlMeta, moduleName: name });
      }
    }
  };

  const visitModule = (input: ModuleInput): ModuleVisibilityNode => {
    const { ctor: modCtor, meta } = resolveModuleEntry(input);
    const existing = visited.get(modCtor);
    if (existing) {
      if (isDynamicModule(input)) {
        if (input.global) existing.global = true;
        for (const exp of input.exports ?? []) {
          if (!existing.exports.includes(exp)) existing.exports.push(exp);
        }
        for (const imp of input.imports ?? []) {
          const child = visitModule(imp);
          if (!existing.imports.includes(child)) existing.imports.push(child);
        }
        registerProvidersAndControllers(existing.name, existing, input.providers, input.controllers);
      }
      return existing;
    }

    const name = modCtor.name || '<AnonymousModule>';
    const prevWithSameName = seenModuleNames.get(name);
    if (prevWithSameName !== undefined && prevWithSameName !== modCtor) {
      throw new ModuleCollisionError(name);
    }
    seenModuleNames.set(name, modCtor);

    const node: MutableVisibilityNode = {
      name,
      ...(meta.global ? { global: true } : {}),
      imports: [],
      providers: [],
      exports: [...(meta.exports ?? [])],
      controllers: [],
    };
    visited.set(modCtor, node);
    moduleNames.push(name);

    for (const imp of meta.imports ?? []) {
      const child = visitModule(imp);
      if (!node.imports.includes(child)) node.imports.push(child);
    }

    registerProvidersAndControllers(name, node, meta.providers, meta.controllers);
    return node;
  };

  const rootNode = visitModule(rootModule);
  return { rootNode, discoveredControllers, moduleNames };
}

async function resolveAsyncModuleTree(
  input: AsyncModuleInput,
  seen = new WeakSet<object>(),
): Promise<ModuleInput> {
  const resolved = await input;
  if (!isDynamicModule(resolved)) return resolved;
  if (seen.has(resolved)) return resolved;
  seen.add(resolved);
  const rawImports = resolved.imports as readonly AsyncModuleInput[] | undefined;
  if (!rawImports || rawImports.length === 0) return resolved;
  const resolvedImports = await Promise.all(
    rawImports.map((imp) => resolveAsyncModuleTree(imp, seen)),
  );
  return { ...resolved, imports: resolvedImports };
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
  input: ModuleInput,
  key: symbol,
  seen = new WeakSet<object>(),
): unknown {
  if (isDynamicModule(input)) {
    const modRec = input as unknown as Partial<Record<symbol, unknown>>;
    if (modRec[key] !== undefined) {
      return modRec[key];
    }
    if (seen.has(input)) return undefined;
    seen.add(input);
    for (const imp of input.imports ?? []) {
      const found = findSymbolInModuleGraph(imp, key, seen);
      if (found) return found;
    }
    const staticMeta = getModuleMetadata(input.module);
    for (const imp of staticMeta?.imports ?? []) {
      const found = findSymbolInModuleGraph(imp, key, seen);
      if (found) return found;
    }
    return undefined;
  }
  if (seen.has(input)) return undefined;
  seen.add(input);
  const meta = getModuleMetadata(input);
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
    return appContainer as Container;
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

  for (const prov of options.providers ?? []) {
    registerProviderInput(container, prov);
    collectProviderMeta(prov, discoveredClasses, discoveredFactoryInjects);
  }

  const { rootNode, discoveredControllers, moduleNames } = walkModuleGraph(
    rootModule,
    container,
    discoveredClasses,
    discoveredFactoryInjects,
  );
  return finalizeRegistration(
    app,
    container,
    discoveredControllers,
    discoveredClasses,
    discoveredFactoryInjects,
    [rootNode],
    moduleNames,
    options,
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

  for (const prov of options.providers ?? []) {
    registerProviderInput(container, prov);
    collectProviderMeta(prov, discoveredClasses, discoveredFactoryInjects);
  }

  const { rootNode, discoveredControllers, moduleNames } = walkModuleGraph(
    syncRoot,
    container,
    discoveredClasses,
    discoveredFactoryInjects,
  );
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
): RegisteredApplication<TApp> {
  const appGuards = options.guards ?? [];
  const appInterceptors = options.interceptors ?? [];
  const appMiddlewares = options.middlewares ?? [];
  const appFilters = options.filters ?? [];
  const globalPrefix = options.prefix ?? '';

  registerPipelineClasses(container, appGuards, isGuardClass as (x: unknown) => boolean, discoveredClasses);
  registerPipelineClasses(container, appInterceptors, isInterceptorClass as (x: unknown) => boolean, discoveredClasses);
  registerPipelineClasses(container, appFilters, isFilterClass as (x: unknown) => boolean, discoveredClasses);

  for (const { meta } of controllers) {
    registerPipelineClasses(container, meta.guards, isGuardClass as (x: unknown) => boolean, discoveredClasses);
    registerPipelineClasses(container, meta.interceptors, isInterceptorClass as (x: unknown) => boolean, discoveredClasses);
    registerPipelineClasses(container, meta.filters, isFilterClass as (x: unknown) => boolean, discoveredClasses);

    for (const route of meta.routes) {
      registerPipelineClasses(container, route.guards, isGuardClass as (x: unknown) => boolean, discoveredClasses);
      registerPipelineClasses(container, route.interceptors, isInterceptorClass as (x: unknown) => boolean, discoveredClasses);
      registerPipelineClasses(container, route.filters, isFilterClass as (x: unknown) => boolean, discoveredClasses);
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
  const attachedHandle = (obsRef as unknown as Partial<Record<symbol, ObserveHandleLike>> | undefined)?.[
    OBSERVE_HANDLE_KEY
  ];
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
    strictScopes: options.strictScopes,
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
    readonly preStageCount: number;
    readonly compileInput: Omit<Parameters<typeof compileRoute>[0], 'telemetryObserver' | 'isCompilableHost'>;
  }[] = [];

  for (const { meta, moduleName } of controllers) {
    for (const route of meta.routes) {
      const compileInput = {
        controllerMeta: meta,
        route,
        compiled,
        appGuards,
        appInterceptors,
        appMiddlewares,
        appFilters,
        globalPrefix,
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
          preStageCount: compiledRoute.preStages?.length ?? 0,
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
      if (compiled.has(clsCtor) && compiled.effectiveScopeOf(clsCtor) === 'singleton') {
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
    const appRec = app as unknown as Record<symbol, unknown>;
    const prevRebind = appRec[CLASS_REBIND_KEY] as (() => void) | undefined;
    appRec[CLASS_REBIND_KEY] = () => {
      prevRebind?.();
      const obs = app.telemetryObserver;
      if (obs !== undefined) {
        ensureLateServiceTracing(obs);
      }
    };

    const passHost = app as unknown as { addIrPass?: (pass: IrPass) => unknown };
    if (typeof passHost.addIrPass === 'function') {
      const nextPassId = (observePassCounts.get(app) ?? 0) + 1;
      observePassCounts.set(app, nextPassId);
      const observePass: IrPass = {
        name: `nextrush:class-observe#${String(nextPassId)}`,
        order: 50,
        apply(ir, context) {
          const obs = (context.app as { readonly _telemetryObserver?: TelemetryObserver })
            ._telemetryObserver;
          if (obs === undefined) return { ir };
          ensureLateServiceTracing(obs);
          const byLeaf = new Map<RouteHandler, (typeof pendingRebinds)[number]>();
          for (const p of pendingRebinds) {
            byLeaf.set(p.leafHandler, p);
          }
          let changed = false;
          const nextRoutes = ir.routes.slice();
          for (let rIdx = 0; rIdx < nextRoutes.length; rIdx++) {
            const route = nextRoutes[rIdx]!;
            const entry = byLeaf.get(route.handler as unknown as RouteHandler);
            if (entry === undefined) continue;
            const observed = compileRoute({
              ...entry.compileInput,
              telemetryObserver: obs,
            }).handler;
            if (entry.leafHandler[ROUTE_METADATA] !== undefined) {
              observed[ROUTE_METADATA] = entry.leafHandler[ROUTE_METADATA];
            }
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
            const preStart = Math.max(0, hIdx - entry.preStageCount);
            const prefix = stages.slice(0, preStart);
            const suffix = stages.slice(hIdx + 1);
            const subsumedFns: CoreMiddleware[] = [];
            let fusedEffects = 0;
            for (let i = preStart; i <= hIdx; i++) {
              const s = stages[i]!;
              subsumedFns.push(s.fn);
              const e = s.effects;
              if (e !== undefined) fusedEffects |= e;
            }
            recordWrappedStageOrigins(
              observed as unknown as CoreMiddleware,
              subsumedFns,
              fusedEffects,
            );
            const nextStages = [
              ...prefix,
              {
                kind: StageKind.HANDLER,
                name: observed.name || 'classHandler',
                fn: observed as unknown as CoreMiddleware,
                ...(fusedEffects !== 0 ? { effects: fusedEffects } : {}),
              },
              ...suffix,
            ];
            let hasOnion = false;
            for (const stage of nextStages) {
              if (stage.kind === StageKind.ONION) {
                hasOnion = true;
                break;
              }
            }
            changed = true;
            nextRoutes[rIdx] = {
              ...route,
              caps: hasOnion ? route.caps | RouteCaps.HAS_ONION_WRAPPER : route.caps & ~RouteCaps.HAS_ONION_WRAPPER,
              stages: nextStages,
              handler: observed as unknown as CoreRouteHandler,
              executionTier: hasOnion ? 'tier1-onion' : 'tier1-direct',
            };
          }
          return changed ? { ir: { ...ir, routes: nextRoutes } } : { ir };
        },
      };
      passHost.addIrPass(observePass);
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
