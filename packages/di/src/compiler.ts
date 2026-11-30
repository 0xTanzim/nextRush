import {
  CircularDependencyError,
  DependencyResolutionError,
  InvalidProviderError,
  formatToken,
} from './errors.js';
import {
  analyzeDependencyGraph,
  getProviderDependencies,
  validateModuleVisibility,
  validateProvider,
  type ProviderRecord,
} from './graph-analyzer.js';
import {
  compileSlotDisposer,
  isOnInit,
  isOnShutdown,
  runInitHooks,
  runShutdownHooks,
} from './lifecycle.js';
import { getServiceScope, isDelayedToken } from './metadata.js';
import { compileRoutePlanForGraph, type SlotDisposerFn } from './route-planner.js';
import {
  buildArgBindings,
  buildClassThunk,
  buildFactoryThunk,
  getRecordDisposerKind,
  isTokenPotentiallyDisposable,
  type RawResolverFn,
} from './thunk-compiler.js';
import type {
  CompileOptions,
  CompiledContainer,
  CompiledRoutePlan,
  Constructor,
  Container,
  RequestScope,
  RoutePlanOptions,
  Scope,
  ShutdownOptions,
  Token,
} from './types.js';

export { getProviderDependencies, validateProvider, type ProviderRecord };

const UNINITIALIZED = Symbol('nextrush:di:uninitialized');
const RESOLVING = Symbol('nextrush:di:resolving');

const EMPTY_SLOTS_FACTORY = (): unknown[] => [];
const NOOP_DISPOSE = (): void => undefined;

/**
 * Builds an inline exact-size packed slot array creator for small counts (0..4)
 * to avoid `Array.prototype.slice()` C++ builtin overhead on the hot path.
 * Note: Fresh young-generation literals avoid V8 Old-Space remembered-set write
 * barriers that object pooling introduces when storing newly allocated request services.
 */
function buildSlotCreator(slotCount: number): () => unknown[] {
  switch (slotCount) {
    case 0:
      return EMPTY_SLOTS_FACTORY;
    case 1:
      return () => [UNINITIALIZED];
    case 2:
      return () => [UNINITIALIZED, UNINITIALIZED];
    case 3:
      return () => [UNINITIALIZED, UNINITIALIZED, UNINITIALIZED];
    case 4:
      return () => [UNINITIALIZED, UNINITIALIZED, UNINITIALIZED, UNINITIALIZED];
    default: {
      const template: readonly unknown[] = new Array<unknown>(slotCount).fill(UNINITIALIZED);
      return () => template.slice();
    }
  }
}

function clearSlotsAfterDispose(
  slots: unknown[],
  result: void | Promise<void>,
): void | Promise<void> {
  if (result !== undefined && typeof (result as Promise<void>).then === 'function') {
    return (result as Promise<void>).then(() => {
      slots.fill(UNINITIALIZED);
    });
  }
  slots.fill(UNINITIALIZED);
  return undefined;
}

class ArrayRequestScope implements RequestScope {
  readonly slots: unknown[];
  private readonly _dispose: SlotDisposerFn;

  constructor(slots: unknown[], dispose: SlotDisposerFn) {
    this.slots = slots;
    this._dispose = dispose;
  }

  get<T>(slotId: number): T | undefined {
    const val = this.slots[slotId];
    return val === UNINITIALIZED || val === RESOLVING ? undefined : (val as T);
  }

  set<T>(slotId: number, value: T): void {
    this.slots[slotId] = value;
  }

  has(slotId: number): boolean {
    const val = this.slots[slotId];
    return val !== UNINITIALIZED && val !== RESOLVING;
  }

  [Symbol.dispose](): void {
    void clearSlotsAfterDispose(this.slots, this._dispose(this.slots));
  }

  async [Symbol.asyncDispose](): Promise<void> {
    await clearSlotsAfterDispose(this.slots, this._dispose(this.slots));
  }
}

function wrapSlotMemo(
  token: Token,
  slotId: number,
  rawFactory: RawResolverFn,
  guardReentrancy: boolean,
): RawResolverFn {
  if (!guardReentrancy) {
    return (slots, ctxValue) => {
      const arr = slots as unknown[];
      const existing = arr[slotId];
      if (existing !== UNINITIALIZED) return existing;
      const created = rawFactory(arr, ctxValue);
      arr[slotId] = created;
      return created;
    };
  }
  const label = formatToken(token);
  return (slots, ctxValue) => {
    const arr = slots as unknown[];
    const existing = arr[slotId];
    if (existing === RESOLVING) {
      throw new CircularDependencyError([label, `${label} (eager delay() access in constructor)`]);
    }
    if (existing !== UNINITIALIZED) return existing;
    arr[slotId] = RESOLVING;
    try {
      const created = rawFactory(arr, ctxValue);
      arr[slotId] = created;
      return created;
    } catch (err) {
      arr[slotId] = UNINITIALIZED;
      throw err;
    }
  };
}

/**
 * Boot-time DI compiler orchestrator (v4.5):
 * Delegates graph analysis, thunk specialization, and per-route SSA/compact
 * planning to single-responsibility internal modules while exposing an
 * immutable, zero-reflection `CompiledContainer`.
 */
export function compileContainerGraph(
  sourceRecords: ReadonlyMap<Token, ProviderRecord>,
  bootstrappedValues: ReadonlyMap<Token, unknown>,
  containerView: Container,
  options: CompileOptions = {},
): CompiledContainer {
  const records = new Map<Token, ProviderRecord>(sourceRecords);

  for (const entry of options.entryTokens ?? []) {
    if (!records.has(entry) && typeof entry === 'function') {
      const ctor = entry as Constructor;
      records.set(entry, {
        token: entry,
        provider: { useClass: ctor },
        declaredScope: getServiceScope(ctor) ?? 'singleton',
      });
    }
  }

  // Step 1: Boot-time @Module.exports encapsulation check.
  if (options.modules && options.modules.length > 0) {
    validateModuleVisibility(options.modules, records);
  }

  // Step 2 & 3: Topological sort, cycle detection, and transitive scope bubbling.
  const graph = analyzeDependencyGraph(records, options.strictScopes);
  const { topoOrder, depsByToken, delayedTargets, effectiveScopes, usesRequestScope } = graph;

  // Step 4: Dense integer slot IDs + reverse-topo disposable slot table.
  const slotIds = new Map<Token, number>();
  const fullDisposableSlotIds: number[] = [];
  const fullDisposableKinds: ('onRequestEnd' | 'asyncDispose' | 'dispose' | 'dynamic')[] = [];
  let nextSlotId = 0;

  for (const token of topoOrder) {
    if (effectiveScopes.get(token) === 'request') {
      slotIds.set(token, nextSlotId++);
    }
  }
  for (let i = topoOrder.length - 1; i >= 0; i--) {
    const token = topoOrder[i]!;
    if (effectiveScopes.get(token) === 'request') {
      const record = records.get(token)!;
      if (isTokenPotentiallyDisposable(record)) {
        fullDisposableSlotIds.push(slotIds.get(token)!);
        fullDisposableKinds.push(getRecordDisposerKind(record));
      }
    }
  }

  const requestSlotCount = nextSlotId;
  const hasRequestDisposers = fullDisposableSlotIds.length > 0;
  const createRawSlots = buildSlotCreator(requestSlotCount);
  const disposeFullSlots = compileSlotDisposer(
    fullDisposableSlotIds,
    fullDisposableKinds,
    UNINITIALIZED,
    RESOLVING,
    delayedTargets.size > 0,
  );

  // Step 5: Compile full-container raw-slot resolvers & eagerly instantiate singletons in topo order.
  const singletons = new Map<Token, unknown>();
  const orderedSingletonInstances: unknown[] = [];
  const rawResolvers = new Map<Token, RawResolverFn>();

  for (const token of topoOrder) {
    const record = records.get(token)!;
    const scopeKind = effectiveScopes.get(token)!;
    const deps = depsByToken.get(token) ?? [];
    const reqDep = usesRequestScope.get(token) ?? false;

    let rawFactory: RawResolverFn;

    if (bootstrappedValues.has(token) && scopeKind === 'singleton') {
      const value = bootstrappedValues.get(token);
      rawFactory = () => value;
    } else if ('useValue' in record.provider) {
      const value = record.provider.useValue;
      rawFactory = () => value;
    } else if ('useClass' in record.provider) {
      const bindings = buildArgBindings(deps, records, effectiveScopes, singletons, rawResolvers);
      rawFactory = buildClassThunk(record.provider.useClass, bindings);
    } else {
      const bindings = buildArgBindings(deps, records, effectiveScopes, singletons, rawResolvers);
      rawFactory = buildFactoryThunk(
        record.provider.useFactory,
        bindings,
        containerView,
        rawResolvers,
        reqDep,
      );
    }

    if (scopeKind === 'singleton') {
      const instance = rawFactory(undefined, undefined);
      singletons.set(token, instance);
      orderedSingletonInstances.push(instance);
      rawResolvers.set(token, () => instance);
    } else if (scopeKind === 'request') {
      const slotId = slotIds.get(token)!;
      const guardReentrancy =
        delayedTargets.has(token) || deps.some((d) => isDelayedToken(d.token));
      rawResolvers.set(token, wrapSlotMemo(token, slotId, rawFactory, guardReentrancy));
    } else {
      rawResolvers.set(token, rawFactory);
    }
  }

  let hasLifecycleHooks = false;
  for (let i = 0; i < orderedSingletonInstances.length; i++) {
    const inst = orderedSingletonInstances[i];
    if (isOnInit(inst) || isOnShutdown(inst)) {
      hasLifecycleHooks = true;
      break;
    }
  }

  const plannerCtx = {
    graph,
    singletons,
    rawResolvers,
    slotIds,
    requestSlotCount,
    hasRequestDisposers,
    createRawSlots,
    disposeFullSlots,
    containerView,
    uninitialized: UNINITIALIZED,
    resolving: RESOLVING,
    emptySlotsFactory: EMPTY_SLOTS_FACTORY,
    noopDispose: NOOP_DISPOSE,
    buildSlotCreator,
    wrapSlotMemo,
  };

  const compileRoutePlan = (
    rootTokens: readonly Token[],
    planOptions?: RoutePlanOptions,
  ): CompiledRoutePlan => compileRoutePlanForGraph(plannerCtx, rootTokens, planOptions);

  let initPromise: Promise<void> | undefined;
  let shutdownPromise: Promise<Error[]> | undefined;

  return Object.freeze<CompiledContainer>({
    requestSlotCount,
    hasLifecycleHooks,
    hasRequestDisposers,

    has(token: Token): boolean {
      return records.has(token);
    },

    effectiveScopeOf(token: Token): Scope {
      const found = effectiveScopes.get(token);
      if (!found) throw new DependencyResolutionError(token);
      return found;
    },

    usesRequestScopeOf(token: Token): boolean {
      if (!records.has(token)) throw new DependencyResolutionError(token);
      return usesRequestScope.get(token) ?? false;
    },

    getSlotId(token: Token): number | undefined {
      return slotIds.get(token);
    },

    getSingleton<T>(token: Token<T>): T {
      if (!records.has(token)) throw new DependencyResolutionError(token);
      const eff = effectiveScopes.get(token)!;
      if (eff !== 'singleton') {
        throw new InvalidProviderError(
          token,
          `cannot read ${formatToken(token)} via getSingleton() because its effectiveScope is "${eff}"`,
        );
      }
      return singletons.get(token) as T;
    },

    createRequestScope(): RequestScope {
      return new ArrayRequestScope(createRawSlots(), disposeFullSlots);
    },

    createRawSlots,

    resolveInRequest<T>(token: Token<T>, scope: RequestScope): T {
      const resolver = rawResolvers.get(token);
      if (!resolver) throw new DependencyResolutionError(token);
      if (!scope || !Array.isArray(scope.slots)) {
        throw new InvalidProviderError(
          token,
          'resolveInRequest() requires an active RequestScope created by createRequestScope()',
        );
      }
      return resolver(scope.slots) as T;
    },

    disposeRequestScope(scope: RequestScope): void | Promise<void> {
      if (!scope || !Array.isArray(scope.slots)) return undefined;
      if (!hasRequestDisposers) {
        scope.slots.fill(UNINITIALIZED);
        return undefined;
      }
      return clearSlotsAfterDispose(scope.slots, disposeFullSlots(scope.slots));
    },

    getResolver<T>(token: Token<T>): (scope?: RequestScope) => T {
      const resolver = rawResolvers.get(token);
      if (!resolver) throw new DependencyResolutionError(token);
      const reqDep = usesRequestScope.get(token) ?? false;
      const eff = effectiveScopes.get(token)!;
      if (eff === 'singleton') return resolver as (scope?: RequestScope) => T;
      if (reqDep) {
        return (scope?: RequestScope): T => {
          if (!scope) {
            throw new InvalidProviderError(
              token,
              'request-scoped token requires an active RequestScope; call createRequestScope() first',
            );
          }
          return resolver(scope.slots) as T;
        };
      }
      return (scope?: RequestScope): T => resolver(scope?.slots) as T;
    },

    getRawResolver<T>(token: Token<T>): (slots?: unknown[]) => T {
      const resolver = rawResolvers.get(token);
      if (!resolver) throw new DependencyResolutionError(token);
      return resolver as (slots?: unknown[]) => T;
    },

    compileRoutePlan,

    init(): Promise<void> {
      if (!initPromise) initPromise = runInitHooks(orderedSingletonInstances);
      return initPromise;
    },

    shutdown(shutdownOptions?: ShutdownOptions): Promise<Error[]> {
      if (!shutdownPromise) {
        shutdownPromise = runShutdownHooks(orderedSingletonInstances, shutdownOptions);
      }
      return shutdownPromise;
    },

    async [Symbol.asyncDispose](): Promise<void> {
      if (!shutdownPromise) {
        shutdownPromise = runShutdownHooks(orderedSingletonInstances);
      }
      await shutdownPromise;
    },
  });
}
