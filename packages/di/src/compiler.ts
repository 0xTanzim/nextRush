import {
  CircularDependencyError,
  DIError,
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
  DISPOSED_SLOT_ARRAYS,
  compileSlotDisposer,
  isOnInit,
  isOnShutdown,
  runInitHooks,
  runShutdownHooks,
} from './lifecycle.js';
import { getServiceScope, isDelayedToken, isServiceLazy, unwrapDelayedToken } from './metadata.js';
import { compileRoutePlanForGraph, type SlotDisposerFn } from './route-planner.js';
import { buildContainerInspection } from './compiler-diagnostics.js';
import {
  ResolutionChains,
  buildArgBindings,
  buildClassThunk,
  buildFactoryThunk,
  getRecordDisposerKind,
  invalidateScopedView,
  isTokenPotentiallyDisposable,
  makeContainerArgResolver,
  wrapResolutionChain,
  wrapTransientDisposable,
  type RawResolverFn,
} from './thunk-compiler.js';
import { getDefaultTokenProvider, unwrapToken } from './token.js';
import { CONTAINER } from './types.js';
import type {
  CompileOptions,
  CompiledContainer,
  CompiledRoutePlan,
  Constructor,
  Container,
  ContainerInspection,
  RequestScope,
  RoutePlanOptions,
  Scope,
  ShutdownOptions,
  Token,
  TokenInput,
} from './types.js';

export { getProviderDependencies, validateProvider, type ProviderRecord };

const UNINITIALIZED = Symbol('nextrush:di:uninitialized');
const RESOLVING = Symbol('nextrush:di:resolving');

const EMPTY_SLOTS_FACTORY = (): unknown[] => [];
const NOOP_DISPOSE = (): void => undefined;

function buildSlotCreator(slotCount: number, uniqueZeroHandle = false): () => unknown[] {
  switch (slotCount) {
    case 0:
      return uniqueZeroHandle ? () => [] : EMPTY_SLOTS_FACTORY;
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

const DISPOSING_SLOT_PROMISES = new WeakMap<unknown[], Promise<void>>();

function finalizeSlotsReset(
  slots: unknown[],
  trackWeakDisposal: boolean,
  hasContainerView: boolean,
): void {
  slots.fill(UNINITIALIZED);
  if (trackWeakDisposal) DISPOSED_SLOT_ARRAYS.add(slots);
  if (hasContainerView) invalidateScopedView(slots);
}

function runDisposeAndClear(
  slots: unknown[],
  disposeFn: SlotDisposerFn,
  trackWeakDisposal = true,
  hasContainerView = true,
): void | Promise<void> {
  if (trackWeakDisposal) {
    const existing = DISPOSING_SLOT_PROMISES.get(slots);
    if (existing !== undefined) return existing;
    if (DISPOSED_SLOT_ARRAYS.has(slots)) return undefined;
    // Mark unavailable before invoking disposeFn so concurrent or re-entrant calls cannot double-dispose.
    DISPOSED_SLOT_ARRAYS.add(slots);
  }
  try {
    const result = disposeFn(slots);
    if (result !== undefined && typeof result.then === 'function') {
      const pending = result.finally(() => {
        finalizeSlotsReset(slots, trackWeakDisposal, hasContainerView);
        if (trackWeakDisposal) {
          DISPOSING_SLOT_PROMISES.delete(slots);
        }
      });
      if (trackWeakDisposal) {
        DISPOSING_SLOT_PROMISES.set(slots, pending);
      }
      return pending;
    }
    finalizeSlotsReset(slots, trackWeakDisposal, hasContainerView);
    return undefined;
  } catch (err) {
    finalizeSlotsReset(slots, trackWeakDisposal, hasContainerView);
    throw err;
  }
}

class ArrayRequestScope implements RequestScope {
  readonly slots: unknown[];
  private readonly _dispose: SlotDisposerFn;

  constructor(slots: unknown[], dispose: SlotDisposerFn) {
    this.slots = slots;
    this._dispose = dispose;
  }

  get(slotId: number): unknown {
    const val = this.slots[slotId];
    return val === UNINITIALIZED || val === RESOLVING ? undefined : val;
  }

  set(slotId: number, value: unknown): void {
    this.slots[slotId] = value;
  }

  has(slotId: number): boolean {
    const val = this.slots[slotId];
    return val !== UNINITIALIZED && val !== RESOLVING;
  }

  [Symbol.dispose](): void {
    if (DISPOSING_SLOT_PROMISES.has(this.slots) || DISPOSED_SLOT_ARRAYS.has(this.slots)) return;
    const pending = runDisposeAndClear(this.slots, this._dispose);
    if (pending !== undefined && typeof pending.then === 'function') {
      pending.then(undefined, (err: unknown) => {
        queueMicrotask(() => {
          throw err;
        });
      });
    }
  }

  async [Symbol.asyncDispose](): Promise<void> {
    const inFlight = DISPOSING_SLOT_PROMISES.get(this.slots);
    if (inFlight !== undefined) {
      await inFlight;
      return;
    }
    if (DISPOSED_SLOT_ARRAYS.has(this.slots)) return;
    await runDisposeAndClear(this.slots, this._dispose);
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

export function compileContainerGraph(
  sourceRecords: ReadonlyMap<Token, ProviderRecord>,
  bootstrappedValues: ReadonlyMap<Token, unknown>,
  containerView: Container,
  options: CompileOptions = {},
  onSingletonCreated?: (token: Token, instance: unknown) => void,
): CompiledContainer {
  const records = new Map<Token, ProviderRecord>(sourceRecords);

  for (const entry of options.entryTokens ?? []) {
    if (!records.has(entry) && typeof entry === 'function') {
      const ctor = entry as Constructor;
      const lazy = isServiceLazy(ctor);
      records.set(entry, {
        token: entry,
        provider: { useClass: ctor },
        declaredScope: getServiceScope(ctor) ?? 'singleton',
        ...(lazy ? { lazy: true } : {}),
      });
    }
  }

  const defaultProviderTokens = new Set<Token>();
  const expansionQueue: Token[] = Array.from(records.keys());
  for (const curTok of expansionQueue) {
    const rec = records.get(curTok);
    if (!rec) continue;
    for (const dep of getProviderDependencies(rec)) {
      const depTok = isDelayedToken(dep.token) ? unwrapDelayedToken(dep.token) : dep.token;
      if (depTok === CONTAINER || records.has(depTok)) continue;
      const defaultRec = getDefaultTokenProvider(depTok);
      if (defaultRec !== undefined) {
        records.set(depTok, defaultRec);
        defaultProviderTokens.add(depTok);
        expansionQueue.push(depTok);
      }
    }
  }

  if (options.modules && options.modules.length > 0) {
    validateModuleVisibility(options.modules, records, {
      overrideTokens: options.overrideTokens,
      appPipelineConsumers: options.appPipelineConsumers,
      defaultProviderTokens,
    });
  }

  const graph = analyzeDependencyGraph(records, options.strictScopes, options.lazySingletons === true);
  const { topoOrder, depsByToken, delayedTargets, effectiveScopes, usesRequestScope, lazySingletons } = graph;

  let hasGraphContainerToken = false;
  for (const deps of depsByToken.values()) {
    for (const d of deps) {
      const target = isDelayedToken(d.token) ? unwrapDelayedToken(d.token) : d.token;
      if (target === CONTAINER) {
        hasGraphContainerToken = true;
        break;
      }
    }
    if (hasGraphContainerToken) break;
  }

  const slotIds = new Map<Token, number>();
  const fullDisposableSlotIds: number[] = [];
  const fullDisposableKinds: ('onRequestEnd' | 'asyncDispose' | 'dispose' | 'dynamic')[] = [];
  let nextSlotId = 0;
  let hasGraphTransientDisposers = false;

  for (const token of topoOrder) {
    const eff = effectiveScopes.get(token);
    if (eff === 'request') {
      slotIds.set(token, nextSlotId++);
    } else if (eff === 'transient') {
      const rec = records.get(token)!;
      if (isTokenPotentiallyDisposable(rec)) {
        hasGraphTransientDisposers = true;
      }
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
  const hasRequestDisposers = fullDisposableSlotIds.length > 0 || hasGraphTransientDisposers;
  const createRawSlots = buildSlotCreator(requestSlotCount, hasGraphTransientDisposers);
  const disposeFullSlots = compileSlotDisposer(
    fullDisposableSlotIds,
    fullDisposableKinds,
    UNINITIALIZED,
    RESOLVING,
    delayedTargets.size > 0,
    options.onDisposalError,
    hasGraphTransientDisposers,
  );

  const singletons = new Map<Token, unknown>();
  const orderedSingletonInstances: unknown[] = [];
  const rawResolvers = new Map<Token, RawResolverFn>();
  const resolvingSingletonChain: Token[] = [];
  const resolutionChains = new ResolutionChains();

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
      const containerResolver = deps.some((d) => d.token === CONTAINER)
        ? makeContainerArgResolver(
            containerView,
            singletons,
            rawResolvers,
            scopeKind !== 'singleton' && (reqDep || hasGraphTransientDisposers),
            resolutionChains,
          )
        : undefined;
      const bindings = buildArgBindings(
        deps,
        records,
        effectiveScopes,
        singletons,
        rawResolvers,
        undefined,
        undefined,
        undefined,
        resolvingSingletonChain,
        containerResolver,
        lazySingletons,
      );
      rawFactory = buildClassThunk(record.provider.useClass, bindings);
    } else {
      const fn = record.provider.useFactory;
      const isAsyncFactory =
        (fn as { constructor?: { name?: string } }).constructor?.name === 'AsyncFunction';
      if (scopeKind !== 'singleton' && isAsyncFactory) {
        throw new InvalidProviderError(
          token,
          'async useFactory is only supported for singleton scope (call await container.bootstrap() before compile())',
        );
      }
      if (lazySingletons.has(token) && isAsyncFactory) {
        throw new InvalidProviderError(
          token,
          'async useFactory cannot be combined with lazy: true',
        );
      }
      const bindings = buildArgBindings(
        deps,
        records,
        effectiveScopes,
        singletons,
        rawResolvers,
        undefined,
        undefined,
        undefined,
        resolvingSingletonChain,
        undefined,
        lazySingletons,
      );
      rawFactory = buildFactoryThunk(
        token,
        fn,
        bindings,
        containerView,
        singletons,
        rawResolvers,
        reqDep || hasGraphTransientDisposers,
        scopeKind !== 'singleton',
        resolutionChains,
      );
    }

    const visitor = options.instanceVisitor;
    if (visitor !== undefined) {
      const providerKind: 'class' | 'factory' | 'value' = 'useClass' in record.provider
        ? 'class'
        : 'useFactory' in record.provider
          ? 'factory'
          : 'value';
      const meta = {
        token,
        scope: scopeKind,
        providerKind,
        ...('useClass' in record.provider ? { target: record.provider.useClass } : {}),
      };
      if (visitor.match === undefined || visitor.match(meta)) {
        const innerFactory = rawFactory;
        rawFactory = (slots, ctxValue) => visitor.visit(innerFactory(slots, ctxValue), meta);
      }
    }

    if (hasGraphContainerToken) {
      rawFactory = wrapResolutionChain(token, rawFactory, resolutionChains);
    }

    if (scopeKind === 'singleton') {
      if (lazySingletons.has(token) && !bootstrappedValues.has(token)) {
        if ('useClass' in record.provider && isOnInit(record.provider.useClass.prototype)) {
          throw new InvalidProviderError(
            token,
            'OnInit lifecycle hook cannot be combined with lazy: true',
          );
        }
        const factory = rawFactory;
        let initialized = false;
        let cached: unknown;
        rawResolvers.set(token, () => {
          if (initialized) return cached;
          const cycleIdx = resolvingSingletonChain.indexOf(token);
          if (cycleIdx !== -1) {
            throw new CircularDependencyError(
              [...resolvingSingletonChain.slice(cycleIdx), token].map(formatToken),
            );
          }
          resolvingSingletonChain.push(token);
          try {
            cached = factory(undefined, undefined);
          } finally {
            resolvingSingletonChain.pop();
          }
          if (
            cached !== null &&
            (typeof cached === 'object' || typeof cached === 'function') &&
            typeof (cached as { then?: unknown }).then === 'function'
          ) {
            throw new DIError(
              `Lazy singleton factory for ${formatToken(token)} returned a Promise at runtime. Async factories cannot be lazy; call await container.bootstrap() before compile() and remove lazy: true.`,
              'DI_ASYNC_FACTORY_NOT_BOOTSTRAPPED',
            );
          }
          initialized = true;
          singletons.set(token, cached);
          onSingletonCreated?.(token, cached);
          orderedSingletonInstances.push(cached);
          return cached;
        });
      } else {
        resolvingSingletonChain.push(token);
        let instance: unknown;
        try {
          instance = rawFactory(undefined, undefined);
        } finally {
          resolvingSingletonChain.pop();
        }
        singletons.set(token, instance);
        onSingletonCreated?.(token, instance);
        orderedSingletonInstances.push(instance);
        rawResolvers.set(token, () => instance);
      }
    } else if (scopeKind === 'request') {
      const slotId = slotIds.get(token)!;
      const guardReentrancy =
        delayedTargets.has(token) || deps.some((d) => isDelayedToken(d.token));
      rawResolvers.set(token, wrapSlotMemo(token, slotId, rawFactory, guardReentrancy));
    } else if (isTokenPotentiallyDisposable(record)) {
      rawResolvers.set(token, wrapTransientDisposable(rawFactory, !('useClass' in record.provider)));
    } else {
      rawResolvers.set(token, rawFactory);
    }
  }

  let hasLifecycleHooks = false;
  for (const inst of orderedSingletonInstances) {
    if (isOnInit(inst) || isOnShutdown(inst)) {
      hasLifecycleHooks = true;
      break;
    }
  }
  if (!hasLifecycleHooks && lazySingletons.size > 0) {
    for (const token of lazySingletons) {
      const rec = records.get(token);
      if (!rec) continue;
      if ('useClass' in rec.provider) {
        const proto: unknown = rec.provider.useClass.prototype;
        if (isOnInit(proto) || isOnShutdown(proto)) {
          hasLifecycleHooks = true;
          break;
        }
      } else if ('useFactory' in rec.provider) {
        hasLifecycleHooks = true;
        break;
      }
    }
  }

  const trackFullWeakDisposal = delayedTargets.size > 0 || hasGraphContainerToken;

  const plannerCtx = {
    graph,
    singletons,
    rawResolvers,
    slotIds,
    requestSlotCount,
    hasRequestDisposers,
    hasGraphTransientDisposers,
    hasGraphContainerToken,
    createRawSlots,
    disposeFullSlots: (slots: unknown[]): void | Promise<void> =>
      runDisposeAndClear(slots, disposeFullSlots, trackFullWeakDisposal, hasGraphContainerToken),
    containerView,
    resolutionChains,
    uninitialized: UNINITIALIZED,
    resolving: RESOLVING,
    emptySlotsFactory: EMPTY_SLOTS_FACTORY,
    noopDispose: NOOP_DISPOSE,
    onDisposalError: options.onDisposalError,
    instanceVisitor: options.instanceVisitor,
    buildSlotCreator,
    wrapSlotMemo,
  };

  const PLAN_CACHE_VAL = Symbol('nextrush:di:planLeaf');
  const NO_CTX_KEY = Symbol('nextrush:di:noCtx');
  type PlanTrieNode = Map<unknown, unknown>;
  const routePlanCache: PlanTrieNode = new Map();

  const compileRoutePlan = (
    rootTokens: readonly Token[],
    planOptions?: RoutePlanOptions,
  ): CompiledRoutePlan => {
    let node: PlanTrieNode = routePlanCache;
    for (const tok of rootTokens) {
      let next = node.get(tok) as PlanTrieNode | undefined;
      if (!next) {
        next = new Map();
        node.set(tok, next);
      }
      node = next;
    }
    const ctxKey = planOptions?.contextToken ?? NO_CTX_KEY;
    let leaf = node.get(ctxKey) as PlanTrieNode | undefined;
    if (!leaf) {
      leaf = new Map();
      node.set(ctxKey, leaf);
    }
    const cached = leaf.get(PLAN_CACHE_VAL) as CompiledRoutePlan | undefined;
    if (cached) return cached;
    const plan = compileRoutePlanForGraph(plannerCtx, rootTokens, planOptions);
    leaf.set(PLAN_CACHE_VAL, plan);
    return plan;
  };

  let initPromise: Promise<void> | undefined;
  let shutdownPromise: Promise<Error[]> | undefined;

  return Object.freeze<CompiledContainer>({
    requestSlotCount,
    hasLifecycleHooks,
    hasRequestDisposers,

    has(tokenInput: TokenInput): boolean {
      const token = unwrapToken(tokenInput);
      return records.has(token);
    },

    effectiveScopeOf(tokenInput: TokenInput): Scope {
      const token = unwrapToken(tokenInput);
      const found = effectiveScopes.get(token);
      if (!found) throw new DependencyResolutionError(token);
      return found;
    },

    isLazyOf(tokenInput: TokenInput): boolean {
      const token = unwrapToken(tokenInput);
      if (!records.has(token)) throw new DependencyResolutionError(token);
      return lazySingletons.has(token);
    },

    usesRequestScopeOf(tokenInput: TokenInput): boolean {
      const token = unwrapToken(tokenInput);
      if (!records.has(token)) throw new DependencyResolutionError(token);
      return usesRequestScope.get(token) ?? false;
    },

    getSlotId(tokenInput: TokenInput): number | undefined {
      return slotIds.get(unwrapToken(tokenInput));
    },

    getSingleton<T>(tokenInput: TokenInput<T>): T {
      const token = unwrapToken(tokenInput);
      if (!records.has(token)) throw new DependencyResolutionError(token);
      const eff = effectiveScopes.get(token)!;
      if (eff !== 'singleton') {
        throw new InvalidProviderError(
          token,
          `cannot read ${formatToken(token)} via getSingleton() because its effectiveScope is "${eff}"`,
        );
      }
      if (lazySingletons.has(token) && !singletons.has(token)) {
        return rawResolvers.get(token)!(undefined, undefined) as T;
      }
      return singletons.get(token) as T;
    },

    createRequestScope(): RequestScope {
      return new ArrayRequestScope(createRawSlots(), disposeFullSlots);
    },

    createRawSlots,

    resolveInRequest<T>(tokenInput: TokenInput<T>, scope: RequestScope): T {
      const token = unwrapToken(tokenInput);
      const resolver = rawResolvers.get(token);
      if (!resolver) throw new DependencyResolutionError(token);
      const maybeScope = scope as RequestScope | undefined;
      if (!maybeScope || !Array.isArray(maybeScope.slots)) {
        throw new InvalidProviderError(
          token,
          'resolveInRequest() requires an active RequestScope created by createRequestScope()',
        );
      }
      if (DISPOSED_SLOT_ARRAYS.has(maybeScope.slots)) {
        throw new InvalidProviderError(
          token,
          'cannot resolve into a RequestScope that has already been disposed',
        );
      }
      return resolver(maybeScope.slots) as T;
    },

    disposeRequestScope(scope: RequestScope): void | Promise<void> {
      const maybeScope = scope as RequestScope | undefined;
      if (!maybeScope || !Array.isArray(maybeScope.slots)) return undefined;
      const inFlight = DISPOSING_SLOT_PROMISES.get(maybeScope.slots);
      if (inFlight !== undefined) return inFlight;
      if (DISPOSED_SLOT_ARRAYS.has(maybeScope.slots)) return undefined;
      if (!hasRequestDisposers) {
        finalizeSlotsReset(maybeScope.slots, true, hasGraphContainerToken);
        return undefined;
      }
      return runDisposeAndClear(maybeScope.slots, disposeFullSlots, true, hasGraphContainerToken);
    },

    getResolver<T>(tokenInput: TokenInput<T>): (scope?: RequestScope) => T {
      const token = unwrapToken(tokenInput);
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

    getRawResolver<T>(tokenInput: TokenInput<T>): (slots?: unknown[]) => T {
      const token = unwrapToken(tokenInput);
      const resolver = rawResolvers.get(token);
      if (!resolver) throw new DependencyResolutionError(token);
      return resolver as (slots?: unknown[]) => T;
    },

    compileRoutePlan,

    inspect(): ContainerInspection {
      return buildContainerInspection(
        topoOrder,
        records,
        effectiveScopes,
        depsByToken,
        usesRequestScope,
        singletons,
        requestSlotCount,
        hasLifecycleHooks,
        hasRequestDisposers,
        lazySingletons,
      );
    },

    init(): Promise<void> {
      initPromise ??= runInitHooks(orderedSingletonInstances);
      return initPromise;
    },

    shutdown(shutdownOptions?: ShutdownOptions): Promise<Error[]> {
      shutdownPromise ??= runShutdownHooks(orderedSingletonInstances, shutdownOptions);
      return shutdownPromise;
    },

    async [Symbol.asyncDispose](): Promise<void> {
      shutdownPromise ??= runShutdownHooks(orderedSingletonInstances);
      await shutdownPromise;
    },
  });
}
