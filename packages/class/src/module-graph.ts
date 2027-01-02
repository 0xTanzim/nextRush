import {
  InvalidProviderError,
  formatToken,
  normalizeProviderInput,
  unwrapToken,
  type Constructor,
  type Container,
  type DependencySpec,
  type ModuleVisibilityNode,
  type NormalizedProviderRegistration,
  type Token,
} from '@nextrush/di';
import { getControllerMetadata, getModuleMetadata, normalizePath } from './decorators.js';
import { ClassError, ModuleCollisionError } from './errors.js';
import type {
  AsyncModuleInput,
  ControllerMetadata,
  DynamicModule,
  ModuleInput,
  ModuleMetadata,
  ModuleProviderInput,
} from './types.js';

export interface DiscoveredController {
  readonly meta: ControllerMetadata;
  readonly moduleName?: string;
  readonly moduleNode?: MutableVisibilityNode;
  readonly modulePrefix?: string;
}

export interface MutableVisibilityNode {
  name: string;
  global?: boolean;
  imports: ModuleVisibilityNode[];
  providers: Token[];
  exports: Token[];
  exportedModules: ModuleVisibilityNode[];
  controllers: Token[];
  pipelineConsumers: Token[];
}

export interface ModuleGraphWalkResult {
  readonly rootNode: ModuleVisibilityNode;
  readonly discoveredControllers: DiscoveredController[];
  readonly moduleNames: string[];
}

export function isDynamicModule(input: unknown): input is DynamicModule {
  return (
    typeof input === 'object' &&
    input !== null &&
    'module' in input &&
    typeof (input as { module?: unknown }).module === 'function'
  );
}

function normalizeClassProvider(input: ModuleProviderInput): NormalizedProviderRegistration {
  try {
    return normalizeProviderInput(input);
  } catch (err) {
    if (err instanceof InvalidProviderError) {
      throw new ClassError(err.message, 'CLASS_INVALID_PROVIDER', { cause: err });
    }
    throw err;
  }
}

export function registerProviderInput(container: Container, input: ModuleProviderInput): Token {
  if (typeof input === 'function') {
    if (!container.isRegistered(input)) {
      container.register(input, { useClass: input });
    }
    return input;
  }
  const normalized = normalizeClassProvider(input);
  container.register(normalized.provide, normalized.provider, normalized.options);
  return normalized.provide;
}

export function collectProviderMeta(
  input: ModuleProviderInput,
  discoveredClasses: Set<Constructor>,
  discoveredFactoryInjects: DependencySpec[],
): void {
  if (typeof input === 'function') {
    discoveredClasses.add(input);
    return;
  }
  if ('useClass' in input && typeof input.useClass === 'function') {
    discoveredClasses.add(input.useClass);
  }
  if ('useFactory' in input && Array.isArray(input.inject)) {
    const injectList: readonly DependencySpec[] = input.inject;
    for (const dep of injectList) {
      discoveredFactoryInjects.push(dep);
    }
  }
}

const RESOLVED_STATIC_WRAPPER = Symbol('nextrush:class:resolvedStaticWrapper');

function resolveModuleEntry(
  input: ModuleInput,
): { ctor: Constructor; meta: ModuleMetadata } {
  if (isDynamicModule(input)) {
    if ((input as unknown as Record<symbol, unknown>)[RESOLVED_STATIC_WRAPPER] === true) {
      return { ctor: input.module, meta: input };
    }
    const staticMeta = getModuleMetadata(input.module);
    return {
      ctor: input.module,
      meta: {
        imports: [...(staticMeta?.imports ?? []), ...(input.imports ?? [])],
        providers: [...(staticMeta?.providers ?? []), ...(input.providers ?? [])],
        exports: [...(staticMeta?.exports ?? []), ...(input.exports ?? [])],
        controllers: [...(staticMeta?.controllers ?? []), ...(input.controllers ?? [])],
        global: input.global ?? staticMeta?.global,
        prefix: input.prefix ?? staticMeta?.prefix,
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

export function walkModuleGraph(
  rootModule: ModuleInput,
  container: Container,
  discoveredClasses: Set<Constructor>,
  discoveredFactoryInjects: DependencySpec[],
): ModuleGraphWalkResult {
  const visited = new Map<Constructor, MutableVisibilityNode>();
  const modulePrefixes = new Map<Constructor, string>();
  const moduleHasControllers = new Map<Constructor, boolean>();
  const hasControllersInSubtree = new WeakMap<ModuleVisibilityNode, boolean>();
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
    modulePrefix: string,
  ): void => {
    for (const prov of providers ?? []) {
      const normalized = normalizeClassProvider(prov);
      const provToken = normalized.provide;
      const isMulti = normalized.options?.multi === true;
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
        discoveredControllers.push({
          meta: ctrlMeta,
          moduleName: name,
          moduleNode: node,
          ...(modulePrefix ? { modulePrefix } : {}),
        });
      }
    }
  };

  const applyExports = (node: MutableVisibilityNode, exportsList: readonly unknown[] | undefined): void => {
    for (const rawExp of exportsList ?? []) {
      const expToken = unwrapToken(rawExp as never);
      const exportedModNode =
        typeof expToken === 'function' ? visited.get(expToken as Constructor) : undefined;
      if (exportedModNode !== undefined) {
        if (!node.exportedModules.includes(exportedModNode)) {
          node.exportedModules.push(exportedModNode);
        }
      } else if (!node.exports.includes(expToken)) {
        node.exports.push(expToken);
      }
    }
  };

  const visitModule = (input: ModuleInput, parentPrefix: string): ModuleVisibilityNode => {
    const { ctor: modCtor, meta } = resolveModuleEntry(input);
    const currentPrefix = meta.prefix ? normalizePath(parentPrefix, meta.prefix) : parentPrefix;
    const existing = visited.get(modCtor);
    if (existing) {
      const prevPrefix = modulePrefixes.get(modCtor) ?? '';
      if (moduleHasControllers.get(modCtor) === true && prevPrefix !== currentPrefix) {
        throw new ClassError(
          `Module "${existing.name}" declares controllers and is imported under conflicting prefixes ("${prevPrefix || '/'}" vs "${currentPrefix || '/'}").`,
          'CLASS_MODULE_PREFIX_CONFLICT',
          {
            fix: 'Mount controller-bearing modules under a single prefix, or wrap them in distinct feature modules per prefix.',
          },
        );
      }
      if (isDynamicModule(input)) {
        if (input.global) existing.global = true;
        if ((input.controllers?.length ?? 0) > 0) {
          hasControllersInSubtree.set(existing, true);
          moduleHasControllers.set(modCtor, true);
        }
        for (const imp of input.imports ?? []) {
          const child = visitModule(imp as ModuleInput, currentPrefix);
          if (!existing.imports.includes(child)) existing.imports.push(child);
          if (hasControllersInSubtree.get(child) === true) {
            hasControllersInSubtree.set(existing, true);
            moduleHasControllers.set(modCtor, true);
          }
        }
        registerProvidersAndControllers(
          existing.name,
          existing,
          input.providers,
          input.controllers,
          currentPrefix,
        );
        applyExports(existing, input.exports);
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
      exports: [],
      exportedModules: [],
      controllers: [],
      pipelineConsumers: [],
    };
    visited.set(modCtor, node);
    modulePrefixes.set(modCtor, currentPrefix);
    const hasDirectControllers = (meta.controllers?.length ?? 0) > 0;
    moduleHasControllers.set(modCtor, hasDirectControllers);
    hasControllersInSubtree.set(node, hasDirectControllers);
    moduleNames.push(name);

    for (const imp of meta.imports ?? []) {
      const child = visitModule(imp as ModuleInput, currentPrefix);
      if (!node.imports.includes(child)) node.imports.push(child);
      if (hasControllersInSubtree.get(child) === true) {
        hasControllersInSubtree.set(node, true);
        moduleHasControllers.set(modCtor, true);
      }
    }

    registerProvidersAndControllers(name, node, meta.providers, meta.controllers, currentPrefix);
    applyExports(node, meta.exports);
    return node;
  };

  const rootNode = visitModule(rootModule, '');
  return { rootNode, discoveredControllers, moduleNames };
}

export async function resolveAsyncModuleTree(
  input: AsyncModuleInput,
  seen = new WeakSet<object>(),
): Promise<ModuleInput> {
  const resolved = await input;
  if (seen.has(resolved)) return resolved;
  seen.add(resolved);

  if (isDynamicModule(resolved)) {
    const rawImports = resolved.imports;
    if (!rawImports || rawImports.length === 0) return resolved;
    const resolvedImports = await Promise.all(
      rawImports.map((imp) => resolveAsyncModuleTree(imp, seen)),
    );
    return { ...resolved, imports: resolvedImports };
  }

  const staticMeta = getModuleMetadata(resolved);
  const rawImports = staticMeta?.imports;
  if (!rawImports || rawImports.length === 0) return resolved;
  let hasPromiseImport = false;
  for (const imp of rawImports) {
    const rawImp: unknown = imp;
    if (
      rawImp !== null &&
      (typeof rawImp === 'object' || typeof rawImp === 'function') &&
      typeof (rawImp as { then?: unknown }).then === 'function'
    ) {
      hasPromiseImport = true;
      break;
    }
  }
  const resolvedImports = await Promise.all(
    rawImports.map((imp) => resolveAsyncModuleTree(imp, seen)),
  );
  if (!hasPromiseImport && resolvedImports.every((r, idx) => r === rawImports[idx])) {
    return resolved;
  }
  const wrapped: DynamicModule = {
    module: resolved,
    imports: resolvedImports,
    providers: staticMeta.providers,
    exports: staticMeta.exports,
    controllers: staticMeta.controllers,
    global: staticMeta.global,
    prefix: staticMeta.prefix,
  };
  Object.defineProperty(wrapped, RESOLVED_STATIC_WRAPPER, { value: true, enumerable: false });
  return wrapped;
}
