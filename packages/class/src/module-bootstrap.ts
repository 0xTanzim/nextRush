import {
  createContainer,
  formatToken,
  isDelayedToken,
  readDependencies,
  unwrapDelayedToken,
  type Constructor,
  type Container,
  type DependencySpec,
  type ModuleVisibilityNode,
  type Provider,
  type RegisterOptions as DIRegisterOptions,
  type ShutdownOptions,
  type Token,
} from '@nextrush/di';
import { getControllerMetadata, getModuleMetadata } from './decorators.js';
import { ClassError, ModuleCollisionError } from './errors.js';
import {
  compileRoute,
  isFilterClass,
  isGuardClass,
  isInterceptorClass,
} from './route-compiler.js';
import {
  ROUTE_CONTEXT,
  type AppLike,
  type ApplicationGraph,
  type CompiledRoute,
  type ControllerMetadata,
  type HttpMethod,
  type ModuleProviderInput,
  type RegisterOptions,
  type RegisteredApplication,
  type RouteHandler,
} from './types.js';

let lifecycleExtCounter = 0;
const appMountedRoutes = new WeakMap<AppLike, Map<string, string>>();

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
      // Missing metadata error will be raised cleanly during container.compile().
    }
  }
  return false;
}

function mountRoute(
  app: AppLike,
  method: HttpMethod,
  path: string,
  handler: RouteHandler,
): void {
  const key = method.toLowerCase() as keyof AppLike;
  const methodFn = app[key];
  if (typeof methodFn === 'function') {
    Reflect.apply(methodFn, app, [path, handler]);
    return;
  }
  if (method === 'OPTIONS' && typeof app.router?.options === 'function') {
    app.router.options(path, handler as never);
    return;
  }
  if (typeof app.route === 'function') {
    app.route(method as never, path as never, handler as never);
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

/**
 * Registers a root `@Module` tree onto `app`:
 *  1. Creates an isolated per-app container by default (RFC-051).
 *  2. Walks the `@Module` import graph cleanly (handling diamonds/cycles).
 *  3. Registers all providers, controllers, guards, interceptors, and filters.
 *  4. Wires `ROUTE_CONTEXT` slot ONLY if injected (0 extra slots when unused).
 *  5. Compiles the DI graph AND enforces `@Module({ exports })` visibility at boot.
 *  6. Detects duplicate routes at boot (`DuplicateRouteError`).
 *  7. Bridges RFC-009 / RFC-022 `OnInit`/`OnShutdown` hooks into `app.extend()` / `app.onClose()`.
 */
export function registerModule(
  app: AppLike,
  rootModule: Constructor,
  options: RegisterOptions = {},
): RegisteredApplication {
  const container = options.container ?? app.container ?? createContainer();
  const discoveredClasses = new Set<Constructor>();
  const discoveredFactoryInjects: DependencySpec[] = [];

  for (const prov of options.providers ?? []) {
    registerProviderInput(container, prov);
    collectProviderMeta(prov, discoveredClasses, discoveredFactoryInjects);
  }

  const visited = new Map<Constructor, ModuleVisibilityNode>();
  const seenModuleNames = new Map<string, Constructor>();
  const providerOwners = new Map<Token, string>();
  const discoveredControllers: DiscoveredController[] = [];
  const moduleNames: string[] = [];

  const visitModule = (modCtor: Constructor): ModuleVisibilityNode => {
    const existing = visited.get(modCtor);
    if (existing) return existing;

    const meta = getModuleMetadata(modCtor);
    if (!meta) {
      throw new ClassError(
        `Class ${modCtor.name || '<Anonymous>'} is not decorated with @Module(...).`,
        'CLASS_MISSING_MODULE_METADATA',
      );
    }

    const name = modCtor.name || '<AnonymousModule>';
    const prevWithSameName = seenModuleNames.get(name);
    if (prevWithSameName !== undefined && prevWithSameName !== modCtor) {
      throw new ModuleCollisionError(name);
    }
    seenModuleNames.set(name, modCtor);
    const providerTokens: Token[] = [];
    const controllerTokens: Token[] = [];
    const childImports: ModuleVisibilityNode[] = [];

    const node: {
      name: string;
      imports: ModuleVisibilityNode[];
      providers: Token[];
      exports: Token[];
      controllers: Token[];
    } = {
      name,
      imports: childImports,
      providers: providerTokens,
      exports: [...(meta.exports ?? [])],
      controllers: controllerTokens,
    };
    visited.set(modCtor, node);
    moduleNames.push(name);

    for (const imp of meta.imports ?? []) {
      childImports.push(visitModule(imp));
    }

    for (const prov of meta.providers ?? []) {
      const provToken: Token = typeof prov === 'function' ? prov : prov.provide;
      const isMulti = typeof prov !== 'function' && prov.multi === true;
      if (!isMulti) {
        const prevOwner = providerOwners.get(provToken);
        if (prevOwner !== undefined && prevOwner !== name) {
          const label =
            typeof provToken === 'function'
              ? provToken.name || '<Anonymous>'
              : typeof provToken === 'string'
                ? JSON.stringify(provToken)
                : String(provToken);
          throw new ClassError(
            `Provider token ${label} is declared in both module "${prevOwner}" and module "${name}". Use distinct Symbol tokens or export it from a shared module instead.`,
            'CLASS_PROVIDER_TOKEN_COLLISION',
          );
        }
        providerOwners.set(provToken, name);
      }
      const token = registerProviderInput(container, prov);
      providerTokens.push(token);
      collectProviderMeta(prov, discoveredClasses, discoveredFactoryInjects);
    }

    for (const ctrlCtor of meta.controllers ?? []) {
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
      controllerTokens.push(ctrlCtor);
      discoveredControllers.push({ meta: ctrlMeta, moduleName: name });
    }

    return node;
  };

  const rootNode = visitModule(rootModule);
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

/**
 * Registers standalone controllers (with optional providers) without `@Module` wrappers.
 */
export function registerControllers(
  app: AppLike,
  controllers: readonly Constructor[],
  options: RegisterOptions = {},
): RegisteredApplication {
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
  const container = options.container ?? app.container ?? createContainer();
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

function finalizeRegistration(
  app: AppLike,
  container: Container,
  controllers: readonly DiscoveredController[],
  discoveredClasses: Set<Constructor>,
  discoveredFactoryInjects: readonly DependencySpec[],
  modules: readonly ModuleVisibilityNode[],
  moduleNames: readonly string[],
  options: RegisterOptions,
): RegisteredApplication {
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

  // Register request-scoped ROUTE_CONTEXT slot ONLY if actually injected (0 slots when unused).
  if (
    !container.isRegistered(ROUTE_CONTEXT) &&
    checkUsesRouteContext(discoveredClasses, discoveredFactoryInjects)
  ) {
    container.register(ROUTE_CONTEXT, { useValue: undefined }, { scope: 'request' });
  }

  const compiled = container.compile({
    modules: modules.length > 0 ? modules : undefined,
    strictScopes: options.strictScopes,
  });

  let seenRoutes = appMountedRoutes.get(app);
  if (!seenRoutes) {
    seenRoutes = new Map<string, string>();
    appMountedRoutes.set(app, seenRoutes);
  }
  const compiledRoutes: CompiledRoute[] = [];

  for (const { meta, moduleName } of controllers) {
    for (const route of meta.routes) {
      const compiledRoute = compileRoute({
        controllerMeta: meta,
        route,
        compiled,
        appGuards,
        appInterceptors,
        appMiddlewares,
        appFilters,
        globalPrefix,
        moduleName,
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

      mountRoute(app, compiledRoute.method, compiledRoute.path, compiledRoute.handler);
      compiledRoutes.push(compiledRoute);
    }
  }

  // Bridge RFC-009 / RFC-022 lifecycle hooks into app.extend() / app.onClose() ONLY when hooks exist.
  if (compiled.hasLifecycleHooks) {
    if (typeof app.extend === 'function') {
      const extName = `nextrush:class-lifecycle#${String(++lifecycleExtCounter)}`;
      app.extend({
        name: extName,
        setup: () => compiled.init(),
        destroy: async () => {
          const errors = await compiled.shutdown();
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
      app.onClose(async () => {
        await compiled.shutdown();
      });
    }
  }

  const graph: ApplicationGraph = Object.freeze({
    routes: Object.freeze(compiledRoutes),
    modules: Object.freeze([...moduleNames]),
    requestSlotCount: compiled.requestSlotCount,
    hasLifecycleHooks: compiled.hasLifecycleHooks,
  });

  return Object.freeze({
    graph,
    container,
    compiled,
    init: () => compiled.init(),
    shutdown: (shutdownOptions?: ShutdownOptions) => compiled.shutdown(shutdownOptions),
    async [Symbol.asyncDispose](): Promise<void> {
      await compiled.shutdown();
    },
  });
}
